"""Export a checkpoint to the phone's weights format (gnn-build-50.md §4g): a .pgw file, its sha256, and a tiny
reference file so the TypeScript runtime (@pocket-graph/learn) can prove it computes the same numbers.

  python export.py --ckpt OUT/best.pt --shards DIR --out OUT [--report OUT/report.json] [--name health-gnn-50]

.pgw layout (little-endian):
  'PGW1' | uint32 header_bytes | header JSON (UTF-8, space-padded so the payload starts on an 8-byte boundary)
  | float16 payload: the tensors in header order, row-major
The header names every tensor with shape and element offset, the vocabularies, the feature order, the forward
recipe, the per-relation thresholds and the payload's sha256.

<name>.ref.json holds 2 small synthetic test people: their compact graph (input to features.ts), the feature rows
and edge lists this trainer built, and the outputs (node vectors, link and same-thing probabilities) computed in
float32 from the float16-rounded weights, i.e. exactly what the phone loads. Parity bar: max abs diff < 1e-3.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import os
import random
import struct
import time
from datetime import date

import numpy as np
import torch

import data as D
import heads as HL
import tasks as T
from eval import load
from model import HEAD_HIDDEN, ITEM_DIM, HealthGNN

RECIPE = """x = concat(kind_emb[kind] (16), [code[hk] (16) only when cfg.code_hash], feat (features.node order), name_vec @ vproj[embedder] (64; zeros if none)) -> inp
hk = 0 if no key, else 1 + fnv1a32(key over UTF-16 code units) % (hash_buckets - 1); key = the node's thing (records: the
     thing their 'is' edge points at) if its kind is in hash_kinds: 'rxnorm:<code>' / 'loinc:<code>' when code_system is
     rxnorm/loinc, else the thing's key
edges: (src->dst, rel) and (dst->src, rel + N_REL); deg_inv = 1 / count(dst, rel') per edge
per layer: c[e,b] = coef[rel'_e, b] * deg_inv[e]; M[n,b,:] = sum_{e: dst_e = n} c[e,b] * h[src_e];
           agg = sum_b M[:,b,:] @ basis[b]; h = layer_norm(h + relu(self_w(h) + agg))  (eps 1e-5)
link(a,b,r) = sigmoid(sum(h_a * link_diag[r] * h_b) + link_mlp([pair_facts, onehot(r)]) + link_bias[r])
same(a,b)  = sigmoid(same_mlp([|h_a - h_b|, h_a * h_b, string_facts]))
odd(edge)  = 1 - link(edge) with every why-link (LINK_RELS) left out of the input
prediction heads (header.heads): mlp(concat(parts in `input` order)); person = h[person record node 'people:<id>'],
pool = mean of h over all (non-sensitive) nodes of the graph, item = item_emb[item]; features use today = the phone's date
mlp = Linear -> ReLU -> Linear; Linear(x) = x @ weight.T + bias"""

# (e) What the phone needs for on-device learning from Yes / No (gnn-build-50.md §6). The phone keeps the shipped
# weights frozen and fits, per head (and rel or item), a logistic regression over the head's frozen inputs, pulled
# toward the shipped last layer. Decisions from "Accept all" carry less weight than single taps.
PERSONAL = {
    'decision_weights': {'single_tap': 1.0, 'accept_all': 0.3, 'undo': 'remove the label and refit'},
    'min_answers_per_rel': 8,
    'l2_to_base': 10.0,
    'max_raise_logit': 1.0,
    'never_enable': 'anything the safety gates (gnn-build-50.md §7b) switch off',
    'graph_heads': {
        'link': {'frozen_input': 'concat(h_a * link_diag[r] * h_b (d), relu(link_mlp.0(x)) (32))',
                 'base_weights': ['ones(d) (the DistMult sum)', 'link_mlp.2.weight', 'link_mlp.2.bias + link_bias[r]'],
                 'per': 'rel'},
        'same': {'frozen_input': 'relu(same_mlp.0([|h_a-h_b|, h_a*h_b, facts])) (64)', 'base_weights': ['same_mlp.2.weight', 'same_mlp.2.bias']},
        'odd': {'frozen_input': 'as link, with the why-links left out', 'base_weights': 'as link; label = edge_remove / Keep'},
    },
    'prediction_heads': 'for every entry of header.heads: frozen_input = relu(<mlp>.0(input)) (32 numbers); base weights '
                        '= <mlp>.2.weight / .bias rows of the output (and item) being answered',
}


def v2_inputs(model) -> dict:
    """The exact contract of the v2 inputs (docs/architecture/gnn-build-50.md "v2 inputs")."""
    out = {
        'negative_evidence': {
            'none_facts': {'features': ['none:allergies', 'none:medicines', 'none:conditions'],
                           'rule': "person-kind nodes only: 1 if props.none (a list) holds 'allergies' / 'medicines' / "
                                   "'conditions' (the person said they have none), else 0; 0 on every other node"},
            'neg_rels': {'rels': D.NEG_RELS, 'rel_ids': [D.REL_ID[r] for r in D.NEG_RELS],
                         'rule': 'one message edge a -> b per answer (rejected_same: the person said a and b are '
                                 'different; rejected_link: the person said No to the suggested link a rel b); both '
                                 'directions like every edge; NOT counted in the degree features, origins or the '
                                 'link/same candidate rules'},
        },
        'code_hash': {'on': bool(model.cfg.get('code_hash'))},
        'edge_time': {'on': bool(model.cfg.get('edge_time'))},
    }
    if model.cfg.get('code_hash'):
        out['code_hash'].update({
            'tensor': 'code.weight', 'shape': [D.HASH_BUCKETS, 16], 'buckets': D.HASH_BUCKETS,
            'code_systems': D.CODE_SYSTEMS,
            'untrained': 'a bucket training hardly saw holds a copy of bucket 0 (no code), so an unknown code is harmless',
            'key': "'<system>:<code>' from the node's own code_system/code, else (records) its thing's (the node its "
                   "'is' edge points at); system lower-cased and trimmed, code trimmed (case kept); systems outside "
                   "code_systems (e.g. 'name') and empty codes give no key",
            'bucket': '0 if no key, else 1 + (fnv1a32(key) mod (buckets - 1)); fnv1a32 over the UTF-16 code units '
                      '(offset 2166136261, prime 16777619, 32-bit unsigned)',
            'input': 'code.weight[bucket] (16 numbers) between kind_emb and feat in the inp concat'})
    if model.cfg.get('edge_time'):
        out['edge_time'].update({
            'tensors': [f'layers.{l}.time.weight' for l in range(model.cfg['layers'])] + [f'layers.{l}.time.bias' for l in range(model.cfg['layers'])],
            'features': D.TIME_FEATURES,
            'rule': "per stored edge a -> b: da, db = node day (last_on, else first_on; partial dates as the trainer's "
                    "day(): 'YYYY' -> July 1, 'YYYY-MM' -> the 15th); both = da and db known; t:both_dated = both; "
                    't:gap = both ? log1p(|db - da|) / 10 : 0; t:order = both ? sign(db - da) : 0; t:edge_dated = '
                    'valid_from known; te = valid_from, else max of the known node days; t:edge_age = te known ? '
                    'log1p(max(0, today - te)) / 10 : 0; today = header.features.today (the phone: its own date)',
            'message': 'in layer l the message along an edge is (h[src] + layers.l.time(tf)) instead of h[src]; the '
                       'reverse-direction message uses the same tf with t:order negated; everything else unchanged'})
    return out


def heads_header(fit: dict | None) -> list[dict]:
    """header.heads in the phone runtime's contract (one entry per prediction head)."""
    out = []
    for name, sp in T.HEADS.items():
        e = {'name': name, 'type': sp['type'], 'on': sp['on']}
        for k in ('kinds', 'a_kinds', 'b_kinds'):
            if sp.get(k):
                e[k] = sp[k]
        e['input'] = sp['input']
        e['mlp'] = f'heads.{name}'
        if sp.get('items'):
            e['items'] = sp['items']
            if sp.get('item_emb'):
                e['item_emb'] = f'heads.{name}_items.weight'
        outs = []
        for oname, kind in sp['outputs']:
            o = {'name': oname, 'kind': kind}
            if sp.get('scale') and oname in sp['scale'] and not (sp.get('items') and sp.get('item_emb') and name == 'lab_trajectory'):
                o['scale'] = sp['scale'][oname]
            if kind == 'log_std' and name != 'lab_trajectory':  # same units as the head's first value output
                first = sp['outputs'][0][0]
                o['scale'] = [0.0, (sp.get('scale') or {}).get(first, [0.0, 1.0])[1]]
            outs.append(o)
        e['outputs'] = outs
        if sp.get('z'):
            e['z'] = sp['z']
        if name == 'lab_trajectory':
            e['scale'] = sp['scale']
        if sp.get('norm'):
            e['norm'] = sp['norm']
        e['facts'] = sp['facts']
        f = (fit or {}).get(name, {})
        cal = f.get('calibration') or {}
        if cal:
            e['calibration'] = cal['*'] if list(cal) == ['*'] else cal
        th = f.get('thresholds') or {}
        if th:
            e['thresholds'] = th['*'] if list(th) == ['*'] else th
        if f.get('values_off'):
            e['values_off'] = f['values_off']  # value outputs the phone never shows (gate_heads.py)
        for k in ('phrasing', 'note'):
            if sp.get(k):
                e[k] = sp[k]
        e['personal'] = {'frozen_input': f'relu(heads.{name}.0(input))', 'dim': HEAD_HIDDEN,
                         'base_weights': [f'heads.{name}.2.weight', f'heads.{name}.2.bias']}
        e['trained'] = fit is not None and name in (fit or {}) or fit is None
        out.append(e)
    return out


def header_and_payload(model: HealthGNN, ck: dict, thresholds: dict | None, report: dict | None = None):
    tensors, chunks, off = [], [], 0
    for name, t in model.state_dict().items():
        a = t.detach().cpu().float().numpy().astype('<f2')
        tensors.append({'name': name, 'shape': list(a.shape), 'offset': off, 'n': int(a.size)})
        chunks.append(a.tobytes()); off += a.size
    payload = b''.join(chunks)
    head = {
        'format': 'pgw/1', 'dtype': 'float16', 'version': '50.0',
        # model stamp (v2). The runtime's learner id must read model.name (weights.ts used `${header.model}`).
        'model': {'name': 'health-gnn', 'version': '50.0', **(ck.get('stamp') or {}),
                  'cfg': {k: model.cfg.get(k) for k in ('d', 'code_hash', 'edge_time')}},
        'schema_rev': D.SCHEMA_REV, 'converter': ck.get('converter'), 'trained_epoch': ck['epoch'],
        'made_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'cfg': model.cfg, 'params': model.n_params(),
        'vocab': {'kinds': D.KINDS, 'kind_id': 'index + 1; 0 = unknown', 'rels': D.RELS, 'rel_other': D.N_REL - 1,
                  'n_rel': D.N_REL, 'families': D.FAMILIES, 'family_other': 7, 'link_rels': D.LINK_RELS,
                  'link_src': {k: sorted(v) for k, v in D.LINK_SRC.items()},
                  # link_dst: the targets of the suggested rels (the runtime's candidate list); link_dst_by: per rel
                  'link_dst': sorted(set().union(*(v for r, v in D.LINK_DST_BY.items() if D.LINK_SUGGEST.get(r, True)))),
                  'link_dst_by': {k: sorted(v) for k, v in D.LINK_DST_BY.items()}, 'link_suggest': D.LINK_SUGGEST,
                  'shared_kinds': sorted(D.SHARED_KINDS), 'id_system': 'npi',
                  'neg_rels': D.NEG_RELS,
                  'same_kinds': sorted(D.SAME_KINDS), 'same_gated_off': sorted(D.SAME_GATED_OFF),
                  'embedders': D.EMBEDDERS, 'vec_dim': D.VEC_DIM},
        'features': {'node': D.FEAT_NAMES, 'link_pair': D.LINK_FACTS, 'same_pair': D.SAME_FACTS,
                     'today': '2026-12-15', 'note': 'see data.py node_features / build_person; features.ts must match',
                     'rerank': D.RERANK_FEATURES, 'rerank_recipe': D.RERANK_RECIPE},
        'recipe': RECIPE,
        'v2_inputs': v2_inputs(model),
        'heads_trained': {'link': True, 'same': True, 'odd': True, 'rerank': True},
        'rerank_note': 'trained on synthetic searches (a node name made messy; data.rerank_groups); no real queries yet',
        'thresholds_null': 'a null threshold (head, rel or item) means never show; risk heads without one say nothing',
        'thresholds': thresholds,
        'calibration': (report or {}).get('calibration'),
        'heads': heads_header((report or {}).get('heads_fit')) if model.heads else [],
        'personal': PERSONAL,
        'safety': {'er_visit_12m': 'never show the number; only "a primary care visit could help"',
                   'early_risk_3y': '"worth asking your doctor about a test"; never a diagnosis',
                   'side_effect': '"ask your doctor or pharmacist if it could be related"',
                   'where_to_go': '911 and emergency rules are hard-coded in the app and always win; the head never overrides them',
                   'helped_reach_goal': '"people with your pattern often..."; never medical advice',
                   'repeat_too_soon': '"ask if you need it again"',
                   'all': 'suggestions only; every shown item needs a plain reason from the person\'s own records (§7b)'},
        'tensors': tensors, 'payload_sha256': hashlib.sha256(payload).hexdigest(),
    }
    return head, payload


def write_pgw(path, head, payload):
    hb = json.dumps(head, separators=(',', ':')).encode()
    hb += b' ' * ((-(8 + len(hb))) % 8)
    blob = b'PGW1' + struct.pack('<I', len(hb)) + hb + payload
    open(path, 'wb').write(blob)
    sha = hashlib.sha256(blob).hexdigest()
    open(path + '.sha256', 'w').write(f'{sha}  {os.path.basename(path)}\n')
    return sha, len(blob)


def read_pgw(path) -> HealthGNN:
    blob = open(path, 'rb').read()
    assert blob[:4] == b'PGW1'
    n = struct.unpack('<I', blob[4:8])[0]
    head = json.loads(blob[8:8 + n])
    payload = blob[8 + n:]
    assert hashlib.sha256(payload).hexdigest() == head['payload_sha256'], 'payload checksum'
    a = np.frombuffer(payload, '<f2')
    m = HealthGNN(**{k: head['cfg'][k] for k in ('d', 'bases', 'layers')}, heads=head['cfg'].get('heads', True), code_hash=head['cfg'].get('code_hash', False), edge_time=head['cfg'].get('edge_time', False))
    m.load_state_dict({t['name']: torch.from_numpy(a[t['offset']:t['offset'] + t['n']].astype(np.float32).reshape(t['shape']))
                       for t in head['tensors']})
    return m.eval()


_DATE = re.compile(r'(\d{4})-(\d{2})-(\d{2})')


def shift_dates(x, delta: int):
    """Every YYYY-MM-DD inside x (strings, lists, dicts) moved by delta days (views for the parity file)."""
    if isinstance(x, str):
        def f(m):
            try:
                return date.fromordinal(date(int(m[1]), int(m[2]), int(m[3])).toordinal() + delta).isoformat()
            except ValueError:
                return m[0]
        return _DATE.sub(f, x)
    if isinstance(x, list):
        return [shift_dates(v, delta) for v in x]
    if isinstance(x, dict):
        return {k: shift_dates(v, delta) for k, v in x.items()}
    return x


def shift_view(gv: dict, delta: int) -> dict:
    """A view with every date moved by delta days, so its cut day becomes header.features.today. Date fields are read
    with data.day (partial dates 'YYYY' / 'YYYY-MM' become the same full day the trainer used) and written in full."""
    def mv(v):
        d = D.day(v) if isinstance(v, str) else None
        return date.fromordinal(d + delta).isoformat() if d is not None else v

    def row(r, idx):
        r = list(r)
        for i in idx:
            if i < len(r):
                r[i] = mv(r[i])
        return r
    return {**gv, 'nodes': [row(n, (7, 8, 9)) for n in gv['nodes']], 'edges': [row(e, (7, 8)) for e in gv['edges']],
            'passages': [row(p, (3,)) for p in gv['passages']]}


def read_values(spec: dict, raw: np.ndarray, item: str | None) -> list[float]:
    """Mirror of the runtime's readHead (src/lib/pocket-graph/learn/heads.ts): the values in its order."""
    cal = spec.get('calibration') or {}
    if 'a' not in cal:
        cal = cal.get(item or '', {}) if isinstance(cal.get(item or ''), dict) else {}
    a, b = cal.get('a', 1.0), cal.get('b', 0.0)
    scale = spec.get('scale') or {}
    vals: list[float] = []
    mean = std = None
    for o, v in zip(spec['outputs'], raw.tolist()):
        m, sd = o.get('scale') or (scale.get(item) if item is not None and item in scale else None) or [0.0, 1.0]
        if o['kind'] == 'logit':
            vals += [1 / (1 + math.exp(-(a * v + b))), v]
        elif o['kind'] == 'value':
            vals.append(v * sd + m)
            mean = vals[-1] if mean is None else mean
        elif o['kind'] == 'log_std':
            std = math.exp(v) * sd
            vals.append(std)
        else:
            vals.append(v * sd + m)
    if mean is not None and std is not None:
        z = spec.get('z', 1.2816)
        vals += [mean - z * std, mean + z * std]
    return [round(v, 6) for v in vals]


@torch.no_grad()
def reference_views(model, dirs, seed, specs: list[dict], k=8, scan=400):
    """Time-cut views for the prediction heads, in the parity file's format: the view graph has its dates moved so its
    cut day is header.features.today; inputs.heads.<name> = rows {a?, b?, item?, facts}; outputs.heads.<name> = per
    row (x item, the runtime's expansion) the values readHead returns, in its order."""
    if not model.heads:
        return []
    S = {sp['name']: sp for sp in specs}
    out = []
    covered: set[str] = set()
    rng = random.Random(0)
    for g, lab, x in D.iter_people(dirs, None, seed, extras=True, only_extras=True, limit=scan):
        if not (20 <= len(g['nodes']) <= 600) or any(n[D.N_SENS] for n in g['nodes']):
            continue
        end = T.History(x).end
        R = T.person_tasks(g, x, random.Random(1), lambda gv, t: D.build_person(gv, D.EMPTY_LAB, 'view', rng, None, today=t), D.day)
        for vi, (pv0, Rv, _) in enumerate(R or []):
          A = T.rows_to_arrays(Rv)
          state = len(A['still_current']['a']) > 0  # the blanked view (tasks.py §18) at the one-year cut
          cut = end - (3 * T.YEAR if len(A['early_risk_3y']['a']) else T.YEAR)
          new = {h for h in T.HEADS if len(A[h]['a'])} - covered
          if not new and len(out) >= 2:
              continue
          v0 = T.view(g, cut, D.day)
          gv = shift_view(T.state_view(v0) if state else v0, D.TODAY - cut)
          pv = D.build_person(gv, D.EMPTY_LAB, 'view', rng, None)
          if pv['ids'] != pv0['ids'] or np.abs(pv['feat'] - pv0['feat']).max() > 1e-5:
              continue  # a feature that is not relative to today: skip this person (reported by the count)
          b = D.collate([{**pv, 'views': [], 'pidx': D.person_index(pv)}])
          hh = model.encode(b)
          pooled = model.pool(hh, b)
          rows, outs = {}, {}
          for h in T.HEADS:
              r = A[h]
              if not len(r['a']):
                  continue
              sp = T.HEADS[h]
              n_items = len(sp['items']) if sp.get('item_emb') else 1
              rr = {kk: torch.from_numpy(np.asarray(vv)) for kk, vv in r.items()}
              if sp.get('item_emb'):  # the runtime runs every row for every item
                  m = len(r['a'])
                  rr = {kk: v.repeat_interleave(n_items, 0) for kk, v in rr.items()}
                  rr['item'] = torch.arange(n_items).repeat(m)
              rr['g'] = torch.zeros(len(rr['a']), dtype=torch.long)
              o = model.head_out(h, hh, pooled, b, rr).numpy()
              rows[h] = [{**({'a': int(r['a'][i])} if r['a'][i] >= 0 else {}), **({'b': int(r['b'][i])} if r['b'][i] >= 0 else {}),
                          **({'item': int(r['item'][i])} if r['item'][i] >= 0 and not sp.get('item_emb') else {}),
                          'facts': np.round(r['f'][i], 6).tolist()} for i in range(len(r['a']))]
              # the runtime rounds nothing: give it the facts exactly as the model saw them
              vals = []
              for i in range(len(o)):
                  if sp.get('items') and not sp.get('item_emb'):
                      K = len(sp['outputs'])
                      for it, name in enumerate(sp['items']):
                          vals.append(read_values(S[h], o[i, it * K:(it + 1) * K], name))
                  else:
                      item = sp['items'][int(rr['item'][i])] if sp.get('item_emb') else None
                      vals.append(read_values(S[h], o[i], item))
              outs[h] = vals
          out.append({'kind': 'view', 'cut': date.fromordinal(cut).isoformat(),
                      'graph': {kk: gv[kk] for kk in ('person', 'nodes', 'edges', 'passages', 'mentions')},
                      'inputs': {'node_ids': pv['ids'], 'kind': pv['kind'].tolist(), 'feat': np.round(pv['feat'], 6).tolist(),
                                 'src': pv['src'].tolist(), 'dst': pv['dst'].tolist(), 'rel': pv['rel'].tolist(),
                                 'link': {'a': [], 'b': [], 'r': [], 'facts': []}, 'same': {'a': [], 'b': [], 'facts': []},
                                 'person': D.person_index(pv), 'heads': rows},
                      'outputs': {'h': np.round(hh.numpy(), 6).tolist(), 'link_p': [], 'same_p': [], 'heads': outs}})
          covered |= new
        if len(out) >= k or covered == set(T.HEADS):
            break
    return out


@torch.no_grad()
def reference(model, dirs, seed, k=2):
    people = []
    for g, lab, x in D.iter_people(dirs, 'test', seed, extras=True):
        if 15 <= len(g['nodes']) <= 60 and not any(n[D.N_SENS] for n in g['nodes']):
            # v2 negative evidence in the graph itself: answers as rejected_* edges, and "none" facts on the person
            g = D.with_codes(D.inject_negatives(g, lab, random.Random(7)), D.thing_codes(g, 'general'))
            if len(people) == 0:
                g = {**g, 'nodes': [n if n[D.N_KIND] != 'person' else n[:D.N_PROPS] + [{**(n[D.N_PROPS] or {}),
                     'none': ['allergies', 'medicines']}] + n[D.N_PROPS + 1:] for n in g['nodes']]}
            p = D.build_person(g, lab, 'eval', random.Random(0))
            if p and len(p['ly']) and len(p['sy']):
                people.append((g, p))
        if len(people) == k:
            break
    out = []
    for g, p in people:
        b = D.collate([p])
        h, ll, sl = model(b)
        out.append({'graph': {k: g[k] for k in ('person', 'nodes', 'edges', 'passages', 'mentions')},
                    'inputs': {'node_ids': p['ids'], 'kind': p['kind'].tolist(), 'hk': p['hk'].tolist(),
                               'feat': np.round(p['feat'], 6).tolist(),
                               'src': p['src'].tolist(), 'dst': p['dst'].tolist(), 'rel': p['rel'].tolist(),
                               'tf': np.round(p['tf'], 6).tolist(),
                               'link': {'a': p['la'].tolist(), 'b': p['lb'].tolist(), 'r': p['lr'].tolist(),
                                        'facts': np.round(p['lf'], 6).tolist()},
                               'same': {'a': p['sa'].tolist(), 'b': p['sb'].tolist(), 'facts': np.round(p['sf'], 6).tolist()}},
                    'outputs': {'h': np.round(h.numpy(), 6).tolist(),
                                'link_p': np.round(torch.sigmoid(ll).numpy(), 6).tolist(),
                                'same_p': np.round(torch.sigmoid(sl).numpy(), 6).tolist()}})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', required=True)
    ap.add_argument('--shards', action='append', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--report', default=None, help='report.json from eval.py (thresholds go in the header)')
    ap.add_argument('--name', default='health-gnn-50')
    args = ap.parse_args()
    args.out = D.out_dir(args.out)
    model, ck = load(args.ckpt, torch.device('cpu'))
    rep = json.load(open(args.report)) if args.report else None
    th = rep['thresholds'] if rep else None
    head, payload = header_and_payload(model, ck, th, rep)
    path = os.path.join(args.out, f'{args.name}.pgw')
    sha, size = write_pgw(path, head, payload)
    phone = read_pgw(path)  # what the phone will load: float16-rounded weights
    ref = reference(phone, args.shards, ck['args']['seed'])
    # round-trip + precision checks
    worst_fp16 = 0.0
    for r in ref:
        b = D.collate([D.build_person(r['graph'] | {'proofs': []}, {'labels': [], 'pairs': []}, 'eval', random.Random(0))])
        with torch.no_grad():
            h32, l32, s32 = model(b)
        worst_fp16 = max(worst_fp16, float(np.abs(torch.sigmoid(l32).numpy() - np.array(r['outputs']['link_p'])).max(initial=0)))
    ref += reference_views(phone, args.shards, ck['args']['seed'], head['heads'])
    json.dump({'pgw': os.path.basename(path), 'pgw_sha256': sha, 'tolerance': 1e-3, 'today': '2026-12-15',
               'note': 'entries of kind "view" are time-cut graphs for the prediction heads; their features use '
                       'today = the cut day (not stored; recompute from feat) and rows index that view',
               'people': ref},
              open(os.path.join(args.out, f'{args.name}.ref.json'), 'w'), separators=(',', ':'))
    info = {'pgw': path, 'bytes': size, 'sha256': sha, 'params': model.n_params(), 'reference_people': len(ref),
            'heads': len(head['heads']),
            'max_abs_diff_link_p_fp32_vs_fp16_weights': round(worst_fp16, 6)}
    print(json.dumps(info, indent=1))


if __name__ == '__main__':
    main()
