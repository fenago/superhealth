"""pytest for the prediction heads: python -m pytest -q test_heads.py [--shards DIR] (default: the local pilot
converted with extras, SHARDS env var). Runs on CPU in about a minute."""
from __future__ import annotations

import os
import random

import numpy as np
import pytest
import torch

import data as D
import heads as HL
import tasks as T
from model import MAX_PARAMS, HealthGNN

SHARDS = os.environ.get('SHARDS', '')
need = pytest.mark.skipif(not SHARDS or not D.has_extras([SHARDS]), reason='set SHARDS to a shard dir with extras')


def test_contract_shape():
    for name, sp in T.HEADS.items():
        assert sp['type'] in ('binary', 'ranking', 'regression', 'pairwise'), name
        assert sp['on'] in ('person', 'node', 'pair'), name
        assert set(sp['input']) <= {'person', 'pool', 'h', 'h_a', 'h_b', 'abs_diff', 'prod', 'feat', 'item', 'facts'}
        assert ('item' in sp['input']) == bool(sp.get('item_emb')), name
        assert T.n_out(sp) >= 1
        assert sp.get('phrasing') or sp.get('note'), f'{name}: needs app phrasing or a note'
    assert len(T.HEADS) == 15


def test_still_current_view_hides_the_answer():
    g = {'nodes': [['m1', 'record', 'medicine', 0, 'metformin', 0, 0, '2020-01-01', '2021-01-01', '2021-06-01', 0, 0,
                    {'clinical_status': 'resolved'}]],
         'edges': [['e1', 'p', 'takes', 'm1', 1, 1, 0, '2020-01-01', '2021-06-01', 0, 'record']], 'mentions': []}
    v = T.state_view(g)
    assert v['nodes'][0][9] is None and v['nodes'][0][12]['clinical_status'] == 'active'
    assert v['edges'][0][8] is None
    assert g['nodes'][0][9] == '2021-06-01'  # the original is untouched


def test_budget():
    assert HealthGNN(48).n_params() <= MAX_PARAMS
    assert HealthGNN(64).n_params() <= MAX_PARAMS


def test_hash_stable():
    # FNV-1a 32 over UTF-16 units; the phone must give the same numbers
    assert D.h32('') == 0x811C9DC5
    assert D.h32('a') == 0xE40C292C
    assert D.hash_bucket(None) == 0
    assert 1 <= D.hash_bucket('rxnorm:860975') < D.HASH_BUCKETS


def test_misspell_changes_one_word():
    rng = random.Random(1)
    s = D.misspell('metformin hydrochloride 500 MG', rng)
    assert s != 'metformin hydrochloride 500 MG' and len(s.split()) == 4


@need
def test_labels_and_time_split():
    """Views never contain anything after the cut; every head gets rows from a few hundred people."""
    rng = random.Random(0)
    seen = {h: 0 for h in T.HEADS}
    n = 0
    for g, lab, x in D.iter_people([SHARDS], None, 0, extras=True, only_extras=True, limit=150):
        out = T.person_tasks(g, x, rng, lambda gv, t: D.build_person(gv, D.EMPTY_LAB, 'view', rng, None, today=t), D.day)
        n += 1
        for pv, R, fg in out or []:
            A = T.rows_to_arrays(R)
            for h in T.HEADS:
                seen[h] += len(A[h]['a'])
                if len(A[h]['a']):
                    assert np.isfinite(A[h]['y']).all() and np.isfinite(A[h]['f']).all(), h
                    assert (A[h]['a'] < pv['n']).all() and (A[h]['b'] < pv['n']).all(), h
            assert len(fg) == pv['n']
    assert n > 50
    missing = [h for h, c in seen.items() if c == 0 and h not in ('helped_reach_goal',)]
    assert not missing, f'no rows for {missing}'


@need
def test_view_has_nothing_after_cut():
    for g, lab, x in D.iter_people([SHARDS], None, 0, extras=True, only_extras=True, limit=30):
        cut = T.History(x).end - T.YEAR
        gv = T.view(g, cut, D.day)
        for n in gv['nodes']:
            f = D.day(n[D.N_FIRST])
            assert f is None or f <= cut


@need
def test_one_step_all_heads():
    torch.manual_seed(0)
    m = HealthGNN(48)
    opt = torch.optim.AdamW(m.parameters(), 1e-3)
    b = next(iter(D.loader([SHARDS], None, 0, 24, 'train', 48, 0, 0, None, 'only')))
    h, ll, sl = m(b)
    hl, outs = HL.head_losses(m, h, b)
    assert len(hl) >= 10
    loss = sum(hl.values())
    assert torch.isfinite(loss)
    loss.backward()
    opt.step()
    for name in hl:
        assert m.heads[name][0].weight.grad is not None, name


ALL = {k: True for k in D.NONE_FACTS}


def test_none_answers_have_no_look_ahead():
    """A past view may say "none" about things that only start later; it must never reveal that they do (or don't)."""
    g = {'nodes': [['r:p', 'record', 'person', 'people:p', 'P', None, None, None, None, None, 0, 0, {}]]}
    day0 = T.ep2ord(1000)
    x = {'alg': [], 'med': [[1500]], 'cond': [[900, None, 'Medication review due', 'situation'], [1500, None, 'Diabetes', 'disorder']]}
    assert D.none_said(g, x, ALL, day0) == D.NONE_FACTS       # both begin after the cut: still "none" that day
    assert D.none_said(g, x, ALL) == ['allergies']            # today: both have begun
    never = {**x, 'med': [], 'cond': []}
    assert D.none_said(g, never, ALL, day0) == D.none_said(g, x, ALL, day0)  # the future changes nothing
    held = {'nodes': g['nodes'] + [['r:m', 'record', 'medicine', 'm', 'M', None, None, None, None, None, 0, 0, {}]]}
    assert 'medicines' not in D.none_said(held, never, ALL)   # never contradicts the graph


@need
def test_views_get_their_own_none_answers():
    """End to end: the flags inside every built view equal the as-of-that-day truth, not the full-history one."""
    k = [D.FEAT_NAMES.index(f'none:{f}') for f in D.NONE_FACTS]
    seen = differ = 0
    for g, lab, x in D.iter_people([SHARDS], None, 0, extras=True, only_extras=True, limit=150):
        full = D.none_said(g, x, ALL)
        g2 = {**D.with_none(g, full), 'show': ALL}
        p = D.with_tasks(D.build_person(g2, D.EMPTY_LAB, 'view', random.Random(0), None), g2, x, random.Random(0), None)
        end = T.History(x).end
        for (pv, _, _), cut in zip(p.get('views', []), (end - T.YEAR, end - 3 * T.YEAR)):
            want = D.none_said(T.view(g, cut, D.day), x, ALL, cut)
            got = [f for f, i in zip(D.NONE_FACTS, k) if pv['feat'][D.person_index(pv), i] > 0]
            assert got == want
            seen += 1
            differ += want != full
    assert seen > 50 and differ > 0


@need
def test_rejected_links_are_never_true():
    n = 0
    for g, lab, x in D.iter_people([SHARDS], None, 0, extras=True):
        true = {(l['a_node'], l['b_node']) for l in lab['labels']}
        same = {(q['a_node'], q['b_node']) for q in lab['pairs'] if q['kind'] == 'same' and 'a_node' in q}
        for e in D.inject_negatives(g, lab, random.Random(3))['edges'][len(g['edges']):]:
            assert (e[D.E_A], e[D.E_B]) not in (true if e[D.E_REL] == 'rejected_link' else same)
            n += 1
    assert n > 50


def _thing(kind, name, cs=None, code=None):
    return [f't:{name}', 'thing', kind, name, name, cs, code, None, None, None, 0, 0, {}]


def test_codes_match_the_app():
    t = lambda n, st: D.thing_code(n, st)  # noqa: E731
    htn, t2 = _thing('condition', 'Essential hypertension'), _thing('condition', 'Diabetes mellitus type 2')
    assert (t(htn, 'app'), t(htn, 'general')) == ('icd10:I10', 'snomed:38341003')
    assert (t(t2, 'app'), t(t2, 'general')) == ('icd10:E11.9', 'snomed:73211009')
    assert t(_thing('condition', 'high blood pressure'), 'app') == 'snomed:38341003'
    med = _thing('medicine', 'Lisinopril', 'rxnorm', '314076')
    assert (t(med, 'app'), t(med, 'exact'), t(med, 'none')) == ('rxnorm:29046', 'rxnorm:314076', None)
    assert t(_thing('doctor', 'Dr. A', 'npi', '9999857698'), 'app') is None  # one-off ids are never hashed
    seen = {D.thing_code(htn, rng=random.Random(i)) for i in range(60)}
    assert seen == {None, 'icd10:I10', 'snomed:38341003'}  # training sees missing, specific and general


def test_unseen_codes_act_like_no_code():
    from model import fold_rare_codes
    m = HealthGNN(48, code_hash=True)
    seen = np.zeros(D.HASH_BUCKETS, np.int64)
    seen[[0, 7]] = 10_000
    w = fold_rare_codes(m.state_dict(), seen)['code.weight']
    assert torch.equal(w[9], w[0]) and torch.equal(w[7], m.code.weight[7]) and not torch.equal(w[7], w[0])


@need
def test_a_thing_and_its_records_share_one_code():
    for g, lab in D.iter_people([SHARDS], None, 0, limit=20):
        codes = D.thing_codes(g, rng=random.Random(1))
        p = D.build_person({**g, 'codes': codes}, D.EMPTY_LAB, 'view', random.Random(0), None)
        at = {i: k for i, k in zip(p['ids'], p['hk'].tolist())} if 'ids' in p else {}
        q = D.build_person(D.with_codes(g, codes), D.EMPTY_LAB, 'view', random.Random(0), None)
        assert p['hk'].tolist() == q['hk'].tolist()           # codes by map == codes written into the graph
        for e in g['edges']:
            if e[D.E_REL] == 'is' and e[D.E_A] in at and e[D.E_B] in at:
                assert at[e[D.E_A]] == at[e[D.E_B]]
