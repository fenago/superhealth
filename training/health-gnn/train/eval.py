"""Evaluate a checkpoint (gnn-build-50.md §7): per-head metrics on test + held-out people, thresholds set on
validation people, and the rules-only comparison (§7c). Writes OUT/report.json and OUT/report.md.

  python eval.py --ckpt OUT/best.pt --shards DIR [--heldout DIR] --out OUT [--max-people N] [--device cpu]

Definitions (all on record-level pairs the person's graph does not already state):
  link universe   kind-allowed pairs (medicine->condition/symptom for 'for'; visit/procedure->... for 'visit for')
  positive        a gold link the converter hid (or that derive did not produce)
  gate (§7b 4)    'for' and 'visit for' are proof-required: shown only if a passage names both ends
  rules-only      today's rule-made suggested edge for that pair (origin rule:*)
  same universe   things of the same kind whose names overlap (token or trigram Jaccard) or share a code;
                  gate (§7b 6) drops medicines and supplements
  oddity          per person, one stated why-link is rewired to a wrong condition (seeded); every stated
                  why-link is scored with all why-links left out of the input; oddity = 1 - link probability
"""
from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np
import torch

import data as D
import eval_heads as EH
from metrics import at, average_precision, ece, roc_auc, threshold_for_precision
from model import HealthGNN, fold_rare_codes, to

TARGET = {'link': 0.9, 'same': 0.95, 'odd': 0.8}
R = lambda x, n=4: None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), n)  # noqa: E731


def load(ckpt, dev):
    ck = torch.load(ckpt, map_location=dev, weights_only=False)
    if ck['schema_rev'] != D.SCHEMA_REV:
        raise SystemExit(f'checkpoint schema rev {ck["schema_rev"]} != {D.SCHEMA_REV}')
    m = HealthGNN(**{k: ck['cfg'][k] for k in ('d', 'bases', 'layers')}, heads=ck['cfg'].get('heads', True), code_hash=ck['cfg'].get('code_hash', False), edge_time=ck['cfg'].get('edge_time', False)).to(dev)
    m.load_state_dict(fold_rare_codes(ck['model'], ck.get('code_seen'))); m.eval()
    return m, ck


@torch.no_grad()
def collect(model, dirs, split, mode, args, dev, seed_extra=0):
    """Scores + labels + per-person counts for one set."""
    L = {k: [] for k in ('s', 'y', 'r', 'gate', 'rule', 'p')}
    S = {k: [] for k in ('s', 'y', 'k', 'p')}
    meta, base = [], 0
    for b in D.loader(dirs, split, args.seed + seed_extra, args.batch, mode, args.max_people, 0, args.workers, None, 'none'):
        b = to(b, dev)
        _, ll, sl = model(b)
        L['s'].append(torch.sigmoid(ll.float()).cpu().numpy()); L['y'].append(b['ly'].cpu().numpy())
        L['r'].append(b['lr'].cpu().numpy()); L['gate'].append(b['lf'][:, 0].cpu().numpy() > 0)
        L['rule'].append(b['lrule'].cpu().numpy() > 0); L['p'].append(b['lp'].cpu().numpy() + base)
        S['s'].append(torch.sigmoid(sl.float()).cpu().numpy()); S['y'].append(b['sy'].cpu().numpy())
        S['k'].append(b['sk'].cpu().numpy()); S['p'].append(b['sp'].cpu().numpy() + base)
        meta += b['meta']; base += b['people']
    cat = lambda d: {k: (np.concatenate(v) if v else np.zeros(0)) for k, v in d.items()}  # noqa: E731
    return cat(L), cat(S), meta


def link_thresholds(L):
    out = {}
    for ri, r in enumerate(D.LINK_RELS):
        m = L['r'] == ri
        g = m & L['gate']
        out[r] = {'gated': threshold_for_precision(L['y'][g], L['s'][g], TARGET['link']),
                  'raw': threshold_for_precision(L['y'][m], L['s'][m], TARGET['link'])}
    return out


def same_gate(S):
    off = np.array([D.KIND_ID[k] for k in D.SAME_GATED_OFF])
    return ~np.isin(S['k'], off)


def link_report(L, meta, th):
    people = max(len(meta), 1)
    out = {}
    for ri, r in enumerate(D.LINK_RELS):
        m = L['r'] == ri
        gold = sum(x['n_gold_by_rel'][r] for x in meta)
        y, s, gate, rule = L['y'][m], L['s'][m], L['gate'][m], L['rule'][m]
        t = th[r]['gated']
        model = at(y[gate], s[gate], t)
        raw = at(y, s, th[r]['raw'])
        rules = {'shown': int(rule.sum()), 'correct': int(y[rule].sum()),
                 'precision': R(y[rule].mean()) if rule.any() else None}
        shown_u = rule | (gate & (s >= t)) if t is not None else rule
        union = {'shown': int(shown_u.sum()), 'correct': int(y[shown_u].sum()),
                 'precision': R(y[shown_u].mean()) if shown_u.any() else None}
        for d in (model, raw, rules, union):
            d['recall_of_gold'] = R(d['correct'] / gold) if gold else None
            d['questions_per_person'] = R(d['shown'] / people, 3)
            d['questions_per_correct'] = R(d['shown'] / d['correct'], 2) if d['correct'] else None
        out[r] = {'pairs': int(m.sum()), 'gold_hidden': gold, 'gold_in_universe': int(y.sum()),
                  'gold_with_proof_passage': int(y[gate].sum()), 'ap': R(average_precision(y, s)),
                  'auc': R(roc_auc(y, s)), 'ap_gated': R(average_precision(y[gate], s[gate])),
                  'ece': R(ece(y, s)), 'threshold': R(t), 'model_gated': model,
                  'model_no_gate': {**raw, 'threshold': R(th[r]['raw']), 'note': 'not shippable: ignores the proof gate'},
                  'rules_only': rules, 'rules_plus_model': union}
    return out


def same_report(S, meta, t):
    people = max(len(meta), 1)
    g = same_gate(S)
    y, s = S['y'], S['s']
    shown = g & (s >= t) if t is not None else np.zeros(len(y), bool)
    by_kind = {}
    for k in np.unique(S['k']):
        m = S['k'] == k
        name = D.KINDS[k - 1]
        by_kind[name] = {'pairs': int(m.sum()), 'gold': int(y[m].sum()), 'ap': R(average_precision(y[m], s[m])),
                         'shown': int((shown & m).sum()), 'correct': int(y[shown & m].sum()),
                         'gated_off': name in D.SAME_GATED_OFF}
    gold_model_side = int(y.sum()) + sum(x['n_gold_same_missed'] for x in meta)
    rules_merged = sum(x['n_rules_same'] for x in meta)
    all_gold = gold_model_side + rules_merged
    model = at(y[g], s[g], t)
    model['questions_per_person'] = R(model['shown'] / people, 3)
    return {'pairs': int(len(y)), 'gold_pairs_total': all_gold,
            'rules_only': {'merged_by_derive': rules_merged, 'recall_of_gold': R(rules_merged / all_gold) if all_gold else None,
                           'never_same_wrongly_merged': sum(x['n_rules_never_merged'] for x in meta)},
            'gold_left_for_model': gold_model_side,
            'gold_missed_by_candidate_rules': sum(x['n_gold_same_missed'] for x in meta),
            'ap': R(average_precision(y, s)), 'auc': R(roc_auc(y, s)), 'ap_gated': R(average_precision(y[g], s[g])),
            'threshold': R(t), 'model_gated': model,
            'rules_plus_model_recall': R((rules_merged + model['correct']) / all_gold) if all_gold else None,
            'never_same_pairs': sum(x['n_never_same'] for x in meta),
            'never_same_note': 'all are family_history vs condition: different kinds, never a candidate (gate 7 by construction)',
            'by_kind': by_kind}


def odd_report(L, t):
    y, s, p = L['y'], 1 - L['s'], L['p']
    people = np.unique(p)
    top1, rand1, flags_c, flags_n = 0, 0.0, 0, 0
    for q in people:
        m = p == q
        ys, ss = y[m], s[m]
        top1 += int(ys[np.argmax(ss)] > 0)
        rand1 += ys.sum() / len(ys)
        if t is not None:
            o = np.argsort(-ss)[:3]
            o = o[ss[o] >= t]
            flags_n += len(o); flags_c += int(ys[o].sum())
    n = max(len(people), 1)
    return {'people': int(len(people)), 'links_scored': int(len(y)), 'auc': R(roc_auc(y, s)),
            'top1_hit_rate': R(top1 / n), 'rules_only_top1': R(rand1 / n),
            'rules_note': 'no rule flags a well-typed but wrong why-link today, so rules = a random pick',
            'threshold': R(t), 'flags_top3_per_person': flags_n,
            'precision_top3_at_threshold': R(flags_c / flags_n) if flags_n else None}


def honest(rep) -> list[str]:
    out = []
    for name, sets in rep['sets'].items():
        for r, x in sets['link'].items():
            if not D.LINK_SUGGEST.get(r):
                continue  # scored for the oddity head only, never suggested
            mg, ru = x['model_gated'], x['rules_only']
            if x['threshold'] is None:
                out.append(f'{name} / {r}: no threshold reaches precision {TARGET["link"]} on validation with the proof '
                           f'gate, so the model shows nothing; rules find {ru["correct"]} of {x["gold_hidden"]}.')
            elif mg['correct'] <= ru['correct']:
                out.append(f'{name} / {r}: model finds {mg["correct"]} gold links vs rules {ru["correct"]}: not better.')
            elif mg['precision'] is not None and mg['precision'] < TARGET['link']:
                out.append(f'{name} / {r}: precision {mg["precision"]} misses the {TARGET["link"]} bar on this set.')
            if x['gold_hidden'] and x['gold_with_proof_passage'] / x['gold_hidden'] < 0.5:
                out.append(f'{name} / {r}: only {x["gold_with_proof_passage"]} of {x["gold_hidden"]} hidden gold links have a '
                           'passage naming both ends, so the proof gate caps recall there no matter the model.')
        s = sets['same']
        if s['threshold'] is None:
            out.append(f'{name} / same-thing: no threshold reaches {TARGET["same"]} precision; shows nothing.')
        elif s['model_gated']['precision'] is not None and s['model_gated']['precision'] < TARGET['same']:
            out.append(f'{name} / same-thing: precision {s["model_gated"]["precision"]} misses the {TARGET["same"]} bar.')
        o = sets['odd']
        if o['top1_hit_rate'] is not None and o['top1_hit_rate'] <= (o['rules_only_top1'] or 0) * 1.5:
            out.append(f'{name} / oddity: top-1 {o["top1_hit_rate"]} is not clearly above a random pick ({o["rules_only_top1"]}).')
        if o['precision_top3_at_threshold'] is None or o['precision_top3_at_threshold'] < TARGET['odd']:
            out.append(f'{name} / oddity: precision at the threshold ({o["precision_top3_at_threshold"]}) is under {TARGET["odd"]}.')
    for name, sets in rep['sets'].items():
        r = sets.get('rerank') or {}
        if r.get('searches') and (r.get('mrr') or 0) <= (r.get('mrr_fusion_order') or 0):
            out.append(f'{name} / re-rank: MRR {r["mrr"]} does not beat today\'s fused order ({r["mrr_fusion_order"]}).')
    out.append('re-rank is trained and measured on synthetic searches (messy node names), not real questions.')
    out.append('oddity: shards from converter >= 0.3.0 add the converter\'s seller-written-as-prescriber edges as '
               'positives; the rest are corruptions made here.')
    return out


def md(rep) -> str:
    L = ['# Build-50 graph model: evaluation', '',
         f'Checkpoint `{rep["ckpt"]}` (epoch {rep["epoch"]}, {rep["params"]:,} parameters, schema `{D.SCHEMA_REV}`).',
         f'Thresholds set on {rep["val_people"]} validation people: precision ≥ {TARGET["link"]} per link rel with the '
         f'proof gate, ≥ {TARGET["same"]} same-thing, ≥ {TARGET["odd"]} oddity. Synthetic people only.', '']
    for name, s in rep['sets'].items():
        L += [f'## {name} ({s["people"]} people)', '', '### Link (§4a), rules-only vs model (§7c)', '',
              '| rel | gold hidden | with proof passage | AP | who | shown | correct | precision | recall | questions/person | questions/correct |',
              '|---|---|---|---|---|---|---|---|---|---|---|']
        for r, x in s['link'].items():
            for who, k in (('rules only', 'rules_only'), ('model (gated)', 'model_gated'), ('rules + model', 'rules_plus_model'),
                           ('model, no gate (not shippable)', 'model_no_gate')):
                d = x[k]
                L.append(f'| {r} | {x["gold_hidden"]} | {x["gold_with_proof_passage"]} | {x["ap"]} | {who} | {d["shown"]} | '
                         f'{d["correct"]} | {d["precision"]} | {d["recall_of_gold"]} | {d["questions_per_person"]} | {d["questions_per_correct"]} |')
        sm = s['same']
        L += ['', '### Same thing', '',
              f'- gold pairs: {sm["gold_pairs_total"]}; rules (derive merges) find {sm["rules_only"]["merged_by_derive"]} '
              f'(recall {sm["rules_only"]["recall_of_gold"]}), wrongly merged never-same: {sm["rules_only"]["never_same_wrongly_merged"]}',
              f'- left for the model: {sm["gold_left_for_model"]} ({sm["gold_missed_by_candidate_rules"]} never become candidates)',
              f'- model (gated, no medicines): AP {sm["ap_gated"]}, threshold {sm["threshold"]}, shown {sm["model_gated"]["shown"]}, '
              f'correct {sm["model_gated"]["correct"]}, precision {sm["model_gated"]["precision"]}; rules + model recall {sm["rules_plus_model_recall"]}',
              '', '| kind | pairs | gold | AP | shown | correct | gated off |', '|---|---|---|---|---|---|---|']
        for k, v in sm['by_kind'].items():
            L.append(f'| {k} | {v["pairs"]} | {v["gold"]} | {v["ap"]} | {v["shown"]} | {v["correct"]} | {v["gated_off"]} |')
        o = s['odd']
        L += ['', '### Oddity', '',
              f'- {o["people"]} people, {o["links_scored"]} links scored, AUC {o["auc"]}',
              f'- wrong link ranked first: model {o["top1_hit_rate"]} vs rules (random) {o["rules_only_top1"]}',
              f'- top-3 flags at threshold {o["threshold"]}: {o["flags_top3_per_person"]} shown, precision {o["precision_top3_at_threshold"]}', '']
        rr = s.get('rerank') or {}
        if rr.get('searches'):
            L += ['### Re-rank (synthetic searches)', '', f"- {rr['searches']} searches: MRR {rr['mrr']} vs fused order "
                  f"{rr['mrr_fusion_order']}; top-1 {rr['top1']} vs {rr['top1_fusion_order']}", '']
        if s.get('heads'):
            L += ['', '### Prediction heads (time split; see tasks.py)', '', '```json', json.dumps(s['heads'], indent=1)[:20000], '```', '']
    L += ['## Where the model does NOT beat rules (or misses the bar)', ''] + [f'- {x}' for x in rep['honest']]
    return '\n'.join(L) + '\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', required=True)
    ap.add_argument('--shards', action='append', required=True)
    ap.add_argument('--heldout', action='append', default=[], help='held-out shard dir (e.g. Colorado), repeatable')
    ap.add_argument('--out', required=True)
    ap.add_argument('--max-people', type=int, default=None)
    ap.add_argument('--batch', type=int, default=64)
    ap.add_argument('--workers', type=int, default=0)
    ap.add_argument('--device', default='cpu')
    args = ap.parse_args()
    args.out = D.out_dir(args.out)
    dev = torch.device(args.device)
    model, ck = load(args.ckpt, dev)
    args.seed = ck['args']['seed']
    for d in args.shards + args.heldout:
        D.read_manifest(d)
    t0 = time.time()
    vL, vS, vmeta = collect(model, args.shards, 'val', 'eval', args, dev)
    oL, _, _ = collect(model, args.shards, 'val', 'odd', args, dev, 1)
    th = link_thresholds(vL)
    g = same_gate(vS)
    th_same = threshold_for_precision(vS['y'][g], vS['s'][g], TARGET['same'])
    th_odd = threshold_for_precision(oL['y'], 1 - oL['s'], TARGET['odd'])
    # (d) Platt calibration of the four graph heads on validation people (probabilities stay ordered, thresholds
    # above are on the raw probabilities and stay valid; the calibrated numbers are what "confident" means)
    lg = lambda p: np.log(np.clip(p, 1e-6, 1 - 1e-6) / np.clip(1 - p, 1e-6, 1))  # noqa: E731
    cal_old = {'link': {}, 'same': None, 'odd': None}
    for ri, r in enumerate(D.LINK_RELS):
        m = (vL['r'] == ri) & vL['gate']
        a_, b_ = EH.platt(lg(vL['s'][m]), vL['y'][m])
        cal_old['link'][r] = {'a': R(a_, 5), 'b': R(b_, 5)}
    a_, b_ = EH.platt(lg(vS['s'][g]), vS['y'][g])
    cal_old['same'] = {'a': R(a_, 5), 'b': R(b_, 5)}
    a_, b_ = EH.platt(lg(1 - oL['s']), oL['y'])
    cal_old['odd'] = {'a': R(a_, 5), 'b': R(b_, 5), 'note': 'on logit(1 - link probability)'}
    has_heads = bool(model.heads) and D.has_extras(args.shards) > 0
    hv = EH.collect(model, args.shards, 'val', args, dev) if has_heads else {}
    hfit = EH.fit(hv) if hv else {}
    pop = {k: hv[k]['y'][:, :hv[k]['o'].shape[1]].mean(0) for k in ('missing_labs', 'next_care_step') if k in hv}
    sets = {}
    for name, dirs, split in [('test', args.shards, 'test')] + ([('heldout', args.heldout, None)] if args.heldout else []):
        L, S, meta = collect(model, dirs, split, 'eval', args, dev)
        O, _, _ = collect(model, dirs, split, 'odd', args, dev, 1)
        sets[name] = {'people': len(meta), 'link': link_report(L, meta, th), 'same': same_report(S, meta, th_same),
                      'odd': odd_report(O, th_odd), 'rerank': EH.rerank_report(model, dirs, split, args, dev)}
        if has_heads or (name == 'heldout' and model.heads and D.has_extras(dirs)):
            hd = EH.collect(model, dirs, split, args, dev)
            sets[name]['heads'] = {h: EH.report(h, d, hfit, pop) for h, d in hd.items()}
    rep = {'ckpt': os.path.abspath(args.ckpt), 'epoch': ck['epoch'], 'params': model.n_params(), 'schema_rev': D.SCHEMA_REV,
           'val_people': len(vmeta), 'targets': TARGET,
           'thresholds': {'link': {r: {k: R(v) for k, v in x.items()} for r, x in th.items()}, 'same': R(th_same), 'odd': R(th_odd)},
           'calibration': cal_old, 'heads_fit': hfit, 'heads_target_precision': EH.TARGET,
           'heads_val_rows': {h: int(len(d['o'])) for h, d in hv.items()},
           'sets': sets, 'heldout_note': None if args.heldout else
           'no held-out state shards given (§7a wants Colorado people converted separately; pass --heldout DIR)',
           'seconds': round(time.time() - t0, 1)}
    rep['honest'] = honest(rep) + EH.honest({k: v.get('heads', {}) for k, v in sets.items()})
    json.dump(rep, open(os.path.join(args.out, 'report.json'), 'w'), indent=1)
    open(os.path.join(args.out, 'report.md'), 'w').write(md(rep))
    print(md(rep))


if __name__ == '__main__':
    main()
