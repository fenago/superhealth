"""Evaluation, calibration and thresholds for the fourteen prediction heads (gnn-build-50.md §7d).

  calibration  Platt scaling (p = sigmoid(a * logit + b)) per head, output and item, fitted on validation people
               (the phone contract's `calibration`); ECE before / after on test
  thresholds   the lowest calibrated probability whose precision on validation is >= TARGET (0.8: "confident"
               means usually right); None = the head never says "confident" (it may still rank quietly)
  baselines    each head is compared with a plain rule (popularity, last value, the year before, …) so the report
               says where the model does NOT beat a rule
"""
from __future__ import annotations

import math

import numpy as np
import torch

import data as D
import heads as HL
import tasks as T
from metrics import average_precision, ece, roc_auc, threshold_for_precision
from model import to

TARGET = 0.8
R = lambda x, n=4: None if x is None or (isinstance(x, float) and (math.isnan(x) or math.isinf(x))) else round(float(x), n)  # noqa: E731
sig = lambda z: 1 / (1 + np.exp(-z))  # noqa: E731


@torch.no_grad()
def collect(model, dirs, split, args, dev, limit=None) -> dict:
    """{head: {'o': outputs, 'y', 'w', 'item', 'g', 'f'}} as numpy; g = a global graph number."""
    acc: dict[str, dict[str, list]] = {}
    base = 0
    for b in D.loader(dirs, split, args.seed, args.batch, 'eval', limit or args.max_people, 0, args.workers,
                      None, 'only'):
        b = to(b, dev)
        h = model.encode(b)
        _, outs = HL.head_losses(model, h, b)
        for name, o in outs.items():
            if name == 'next_question_target':
                continue
            r = b['heads'][name]
            a = acc.setdefault(name, {k: [] for k in ('o', 'y', 'w', 'item', 'g', 'f')})
            y = outs['next_question_target'].unsqueeze(1) if name == 'next_question' else r['y']
            a['o'].append(o.float().cpu().numpy()); a['y'].append(y.cpu().numpy()); a['w'].append(r['w'].cpu().numpy())
            a['item'].append(r['item'].cpu().numpy()); a['g'].append(r['g'].cpu().numpy() + base)
            a['f'].append(r['f'].cpu().numpy())
        base += b['ngraph']
    return {h: {k: np.concatenate(v) for k, v in a.items()} for h, a in acc.items()}


def platt(z, y, w=None):
    """(a, b) minimizing weighted log loss of sigmoid(a z + b). Falls back to (1, 0) with too few labels."""
    z, y = np.asarray(z, np.float64), np.asarray(y, np.float64)
    w = np.ones_like(y) if w is None else np.asarray(w, np.float64)
    m = w > 0
    if m.sum() < 20 or y[m].sum() < 3 or y[m].sum() > m.sum() - 3:
        return 1.0, 0.0
    zt, yt, wt = (torch.tensor(x[m]) for x in (z, y, w))
    p = torch.tensor([1.0, 0.0], dtype=torch.float64, requires_grad=True)
    opt = torch.optim.LBFGS([p], max_iter=100, line_search_fn='strong_wolfe')

    def closure():
        opt.zero_grad()
        loss = (torch.nn.functional.binary_cross_entropy_with_logits(p[0] * zt + p[1], yt, reduction='none') * wt).sum() / wt.sum()
        loss.backward()
        return loss
    opt.step(closure)
    a, b = p.detach().tolist()
    # a <= 0 would flip the order of the model's scores: keep the raw scores instead
    return (a, b) if np.isfinite(a) and np.isfinite(b) and a > 0 else (1.0, 0.0)


def _bin(z, y, w, cal):
    m = w > 0
    p0 = sig(z[m]); p1 = sig(cal[0] * z[m] + cal[1]); yy = y[m]
    return dict(n=int(m.sum()), pos=int(yy.sum()), auc=R(roc_auc(yy, p1)), ap=R(average_precision(yy, p1)),
                ece_raw=R(ece(yy, p0)), ece_calibrated=R(ece(yy, p1)), brier=R(np.mean((p1 - yy) ** 2)) if len(yy) else None)


def binary_cells(name, d):
    """[(key, logits, y, w)] for every logit output (and item) of a head."""
    o, y, w = d['o'], d['y'], d['w']
    if name == 'missing_labs':
        K = len(T.LAB_ITEMS)
        return [(it, o[:, k], y[:, k], w[:, k]) for k, it in enumerate(T.LAB_ITEMS)]
    if name == 'next_care_step':
        return [(it, o[:, k], y[:, k], np.ones(len(o))) for k, it in enumerate(T.CARE_NAMES)]
    if name == 'early_risk_3y':
        return [(it, o[:, k], y[:, k], w[:, k]) for k, it in enumerate(T.RISK_ITEMS)]
    if name in ('er_visit_12m', 'side_effect', 'repeat_too_soon', 'still_current'):
        return [(None, o[:, 0], y[:, 0], w[:, 0])]
    if name == 'helped_reach_goal':
        return [(it, o[d['item'] == k, 0], y[d['item'] == k, 0], np.ones(int((d['item'] == k).sum())))
                for k, it in enumerate(T.GOAL_ACTIONS)] + [(None, o[:, 0], y[:, 0], np.ones(len(o)))]
    if name == 'medicine_savings':
        return [(None, o[:, 1], y[:, 1], w[:, 1])]
    if name == 'refill_gap':
        return [(None, o[:, 0], y[:, 0], w[:, 0])]
    return []


def fit(val: dict) -> dict:
    """Calibration and thresholds per head (and item) from validation outputs."""
    out = {}
    for name, d in val.items():
        cal, th = {}, {}
        for key, z, y, w in binary_cells(name, d):
            if len(z) == 0:
                continue
            a, b = platt(z, y, w)
            k = key or '*'
            cal[k] = {'a': R(a, 5), 'b': R(b, 5)}
            m = w > 0
            th[k] = R(threshold_for_precision(y[m], sig(a * z[m] + b), TARGET))
        if name == 'where_to_go':
            cal['*'] = {'a': 1.0, 'b': 0.0, 'note': 'softmax over the four places; not calibrated per place'}
        out[name] = {'calibration': cal, 'thresholds': th}
    return out


def report(name: str, d: dict, cf: dict, train_pop: dict | None = None) -> dict:
    """Metrics for one head on one set, with its rule baseline."""
    o, y, w, it, g, f = d['o'], d['y'], d['w'], d['item'], d['g'], d['f']
    cal = cf.get(name, {}).get('calibration', {})
    rep: dict = {'rows': int(len(o)), 'people': int(len(np.unique(g)))}
    if name in ('missing_labs', 'next_care_step'):
        K = o.shape[1]
        items = T.LAB_ITEMS if name == 'missing_labs' else T.CARE_NAMES
        hard = y[:, :K]
        mask = w if name == 'missing_labs' else np.ones_like(hard)
        rep['ap_all_cells'] = R(average_precision(hard[mask > 0], o[mask > 0]))
        pop = hard.mean(0) if train_pop is None else train_pop[name]
        rep['baseline_popularity_ap'] = R(average_precision(hard[mask > 0], np.broadcast_to(pop, hard.shape)[mask > 0]))
        if name == 'missing_labs':
            guide = y[:, K:]
            rep['baseline_guideline_ap'] = R(average_precision(hard[mask > 0], (guide + 0.01 * pop)[mask > 0]))
        r3 = []
        mrr = []
        for i in range(len(o)):
            s = np.where(mask[i] > 0, o[i], -1e9)
            top = np.argsort(-s)[:3]
            if hard[i][mask[i] > 0].sum():
                r3.append(hard[i][top].sum() / min(3, hard[i][mask[i] > 0].sum()))
            if name == 'next_care_step' and y[i, K:].sum():
                first = int(np.argmax(y[i, K:]))
                mrr.append(1 / (1 + int((s > s[first]).sum())))
        rep['recall_at_3'] = R(np.mean(r3)) if r3 else None
        if mrr:
            rep['mrr_first_next_step'] = R(np.mean(mrr))
            pm = []
            for i in range(len(o)):
                if y[i, K:].sum():
                    first = int(np.argmax(y[i, K:]))
                    pm.append(1 / (1 + int((pop > pop[first]).sum())))
            rep['baseline_popularity_mrr'] = R(np.mean(pm))
        rep['by_item'] = {items[k]: {'pos': int(hard[mask[:, k] > 0, k].sum()), 'ap': R(average_precision(hard[mask[:, k] > 0, k], o[mask[:, k] > 0, k]))}
                          for k in range(K)}
    if name == 'lab_trajectory':
        by = {}
        for k, m in enumerate(T.TRAJ_ITEMS):
            s = it == k
            if not s.any():
                continue
            mu, sd = T.TRAJ[m]['mean'], T.TRAJ[m]['std']
            pred, ls, tv, last = o[s, 0], np.clip(o[s, 1], HL.LOG_STD_MIN, HL.LOG_STD_MAX), y[s, 0], y[s, 1]
            hw = 1.2816 * np.exp(ls)
            dead = 0.05
            dir_true = np.sign(np.where(np.abs(tv - last) < dead, 0, tv - last))
            dir_pred = np.sign(np.where(np.abs(pred - last) < dead, 0, pred - last))
            by[m] = {'n': int(s.sum()), 'mae': R(np.mean(np.abs(pred - tv)) * sd, 3),
                     'baseline_last_value_mae': R(np.mean(np.abs(last - tv)) * sd, 3),
                     'interval80_coverage': R(np.mean(np.abs(pred - tv) <= hw)),
                     'interval80_mean_width': R(np.mean(2 * hw) * sd, 3),
                     'direction_accuracy': R(np.mean(dir_true == dir_pred)), 'unit_note': f'{m} in canonical units'}
        rep['by_measure'] = by
    if name in ('er_visit_12m', 'early_risk_3y', 'side_effect', 'repeat_too_soon', 'helped_reach_goal', 'refill_gap',
                'medicine_savings', 'still_current'):
        cells = {}
        for key, z, yy, ww in binary_cells(name, d):
            if len(z):
                c = cal.get(key or '*', {'a': 1.0, 'b': 0.0})
                cells[key or '*'] = _bin(z, yy, ww, (c['a'], c['b']))
                th = cf.get(name, {}).get('thresholds', {}).get(key or '*')
                if th is not None:
                    m = ww > 0
                    pc = sig(c['a'] * z[m] + c['b'])
                    sh = pc >= th
                    cells[key or '*'].update(threshold=th, shown=int(sh.sum()),
                                             precision_at_threshold=R(yy[m][sh].mean()) if sh.any() else None)
        rep['cells'] = cells
    if name == 'er_visit_12m':
        rep['baseline_er_in_prior_year_full_history_auc'] = R(roc_auc(y[:, 0], y[:, 1]))
    if name == 'side_effect':
        rep['baseline_timing_only_auc'] = R(roc_auc(y[:, 0], -np.abs(f[:, 0] - math.log1p(30) / 6)))
        rep['label_note'] = 'labels are timing + exclusions (Synthea has no adverse-event model; SIDER is blocked by the license filter)'
    if name == 'still_current':
        # The rule a phone would use without the model: mentioned in the last year means current.
        rep['baseline_seen_last_year_auc'] = R(roc_auc(y[:, 0], np.where(f[:, 2] > 0, -f[:, 1], -10.0)))
        rep['baseline_seen_last_year_precision'] = R(y[(f[:, 2] > 0) & (f[:, 1] <= math.log1p(365) / 6), 0].mean())
    if name == 'repeat_too_soon':
        rep['baseline_view_gap_auc'] = R(roc_auc(y[:, 0], np.where(f[:, 1] > 0, -f[:, 0], -10.0)))
    if name == 'medicine_savings':
        tv, pv = np.expm1(3 + 1.5 * y[:, 0]), np.expm1(3 + 1.5 * o[:, 0])
        rep['mae_dollars_per_month'] = R(np.mean(np.abs(tv - pv)), 2)
        rep['median_abs_error_dollars_per_month'] = R(np.median(np.abs(tv - pv)), 2)
        rep['baseline_median_mae'] = R(np.mean(np.abs(tv - np.median(tv))), 2)
        # One sorted pass per score (the per-person scan was quadratic on the million-person scoring); ties pick the
        # first row, as argmax does.
        def first_max(v):
            k = np.lexsort((np.arange(len(g)), -v, g))
            st = np.r_[0, np.flatnonzero(np.diff(g[k])) + 1]
            return k[st], np.diff(np.r_[st, len(g)])
        po, cnt = first_max(o[:, 0])
        py, _ = first_max(y[:, 0])
        two = cnt >= 2
        n2, top = int(two.sum()), int((po[two] == py[two]).sum())
        rep['top1_costliest_medicine'] = R(top / n2) if n2 else None
        rep['people_with_2plus'] = n2
    if name == 'refill_gap':
        unc = y[:, 2] == 0
        rep['days_mae_uncensored'] = R(np.mean(np.abs(np.expm1(6 * o[unc, 1]) - np.expm1(6 * y[unc, 1])))) if unc.any() else None
    if name in ('cost_of_care',):
        by = {}
        for k, t in enumerate(T.VISIT_TYPES):
            s = it == k
            if s.any():
                tv, pv = np.expm1(4 + 1.5 * y[s, 0]), np.expm1(4 + 1.5 * o[s, 0])
                hw = 1.2816 * np.exp(np.clip(o[s, 1], HL.LOG_STD_MIN, HL.LOG_STD_MAX))
                by[t] = {'n': int(s.sum()), 'median_abs_error_dollars': R(np.median(np.abs(tv - pv)), 2),
                         'baseline_median_abs_error': R(np.median(np.abs(tv - np.median(tv))), 2),
                         'interval80_coverage': R(np.mean(np.abs(o[s, 0] - y[s, 0]) <= hw))}
        rep['by_type'] = by
    if name == 'oop_year':
        tv, pv = np.expm1(6 + 2 * y[:, 0]), np.expm1(6 + 2 * o[:, 0])
        hw = 1.2816 * np.exp(np.clip(o[:, 1], HL.LOG_STD_MIN, HL.LOG_STD_MAX))
        rep.update(median_abs_error_dollars=R(np.median(np.abs(tv - pv)), 2),
                   baseline_median_abs_error=R(np.median(np.abs(tv - np.median(tv))), 2),
                   interval80_coverage=R(np.mean(np.abs(o[:, 0] - y[:, 0]) <= hw)),
                   first_quarter_share_mae=R(np.mean(np.abs(o[:, 2] - y[:, 1]))))
        ins = w[:, 1] > 0
        if ins.any():
            rep['deductible_month_mae_months'] = R(np.mean(np.abs(o[ins, 3] - y[ins, 2])) * 12, 2)
            rep['baseline_deductible_month_mae'] = R(np.mean(np.abs(np.median(y[ins, 2]) - y[ins, 2])) * 12, 2)
            rep['insured_rows'] = int(ins.sum())
    if name == 'helped_reach_goal':
        rep['reach_goal_rate_by_action'] = {a: R(y[it == k, 0].mean()) if (it == k).any() else None for k, a in enumerate(T.GOAL_ACTIONS)}
    if name == 'where_to_go':
        pred = np.argmax(o, 1)
        truth = np.argmax(y, 1)
        maj = np.argmax(y.sum(0))
        rep.update(top1_accuracy=R(np.mean(pred == truth)), baseline_majority=R(np.mean(truth == maj)),
                   baseline_majority_place=T.WHERE_ITEMS[int(maj)],
                   cross_entropy=R(float(-(y * (o - np.log(np.exp(o).sum(1, keepdims=True)))).sum(1).mean())))
    if name == 'next_question':
        tv, pv = y[:, 0], o[:, 0]
        rep.update(corr=R(np.corrcoef(tv, pv)[0, 1]) if len(tv) > 2 and tv.std() > 0 and pv.std() > 0 else None,
                   mean_value_of_info=R(tv.mean()),
                   by_fact={k: R(tv[it == i].mean()) if (it == i).any() else None for i, k in enumerate(T.FACT_KINDS)})
    return rep


def honest(sets: dict) -> list[str]:
    out = []
    for sname, heads in sets.items():
        for name, r in heads.items():
            if name in ('missing_labs', 'next_care_step') and r.get('ap_all_cells') is not None:
                if (r.get('baseline_popularity_ap') or 0) >= r['ap_all_cells']:
                    out.append(f'{sname} / {name}: AP {r["ap_all_cells"]} does not beat popularity ({r["baseline_popularity_ap"]}).')
            if name == 'lab_trajectory':
                for m, x in r.get('by_measure', {}).items():
                    if x['mae'] is not None and x['baseline_last_value_mae'] is not None and x['mae'] >= x['baseline_last_value_mae']:
                        out.append(f'{sname} / {name} / {m}: MAE {x["mae"]} does not beat last value ({x["baseline_last_value_mae"]}).')
            if name == 'er_visit_12m':
                c = r.get('cells', {}).get('*', {})
                bl = r.get('baseline_er_in_prior_year_full_history_auc')
                if c.get('auc') is not None and bl is not None and c['auc'] <= bl:
                    out.append(f'{sname} / er_visit_12m: AUC {c["auc"]} <= the prior-year rule on the FULL history ({bl}).')
            if name == 'side_effect':
                out.append(f'{sname} / side_effect: labels are timing rules, not adverse-event truth; AUC '
                           f'{r.get("cells", {}).get("*", {}).get("auc")} vs timing-only {r.get("baseline_timing_only_auc")}.')
            if name == 'where_to_go' and r.get('top1_accuracy') is not None and r['top1_accuracy'] <= (r.get('baseline_majority') or 0):
                out.append(f'{sname} / where_to_go: top-1 {r["top1_accuracy"]} does not beat always "{r["baseline_majority_place"]}" ({r["baseline_majority"]}).')
            for k, c in r.get('cells', {}).items():
                if c.get('threshold') is None and name not in ('helped_reach_goal',):
                    pass
    return out


@torch.no_grad()
def rerank_report(model, dirs, split, args, dev, limit=None) -> dict:
    """Synthetic searches (data.rerank_groups): MRR and top-1 of the model vs today's fused order."""
    S, Y, G, F = [], [], [], []
    base = 0
    for b in D.loader(dirs, split, args.seed, args.batch, 'eval', limit or args.max_people, 0, args.workers, None, 'none'):
        b = to(b, dev)
        if not len(b['rq_ids']):
            continue
        _, s = HL.rerank_loss(model, model.encode(b), b)
        S.append(s.cpu().numpy()); Y.append(b['rq_y'].cpu().numpy()); G.append(b['rq_g'].cpu().numpy() + base)
        F.append(b['rq_x'][:, 0].cpu().numpy())
        base += int(b['rq_g'].max()) + 1
    if not S:
        return {'searches': 0}
    s, y, g, f = (np.concatenate(x) for x in (S, Y, G, F))

    def top1(sc):
        # One sorted pass (the per-search scan was quadratic: hours on the million-person run). Ties keep the
        # first row, as argmax does.
        o = np.lexsort((-sc, g))
        gs = g[o]
        first = np.r_[0, np.flatnonzero(np.diff(gs)) + 1]
        return float(np.mean(y[o][first]))
    return {'searches': int(len(np.unique(g))), 'mrr': R(HL.mrr(s, y, g)), 'mrr_fusion_order': R(HL.mrr(f, y, g)),
            'top1': R(top1(s)), 'top1_fusion_order': R(top1(f)),
            'note': 'synthetic searches (messy node names); no real questions in the data yet'}
