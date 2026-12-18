"""Same-thing thresholds, one per kind (doctor, clinic, ...), refitted on validation people.

One shared threshold hid a weak kind behind a strong one (build 50: clinics 99%, doctors 90%, together 94.8%).
Fits on 'val' at TARGET + MARGIN, scores on 'test' and the held-out state, and writes report.json with
thresholds.same = {kind: t | null}; a kind with fewer than MIN_GOLD true pairs gets null (never shown).

  python refit_same.py --ckpt RUN/best.pt --shards DIR... --heldout DIR --report RUN/report.json --out DIR
"""
import argparse, json, os
import numpy as np, torch
import data as D
from eval import TARGET, R, collect, load, threshold_for_precision

MARGIN, MIN_GOLD = 0.01, 200

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', required=True); ap.add_argument('--shards', action='append', required=True)
    ap.add_argument('--heldout', action='append', default=[]); ap.add_argument('--report', required=True)
    ap.add_argument('--out', required=True); ap.add_argument('--max-people', type=int, default=None)
    ap.add_argument('--batch', type=int, default=64); ap.add_argument('--workers', type=int, default=0)
    ap.add_argument('--device', default='cpu')
    a = ap.parse_args(); dev = torch.device(a.device)
    model, ck = load(a.ckpt, dev); a.seed = ck['args']['seed']
    for d in a.shards + a.heldout: D.read_manifest(d)
    _, V, vmeta = collect(model, a.shards, 'val', 'eval', a, dev)
    rep = json.load(open(a.report)); old = rep['thresholds']['same']
    th = {}
    for i, k in enumerate(D.KINDS):
        m = V['k'] == i + 1
        ok = k not in D.SAME_GATED_OFF and V['y'][m].sum() >= MIN_GOLD
        t = threshold_for_precision(V['y'][m], V['s'][m], TARGET['same'] + MARGIN) if ok else None
        if t is not None and isinstance(old, float): t = max(t, old)  # only ever stricter than the shared one
        if m.any(): th[k] = None if t is None else R(t)
    res = {'val_people': len(vmeta), 'target': TARGET['same'] + MARGIN, 'shared_threshold_before': old, 'sets': {}}
    for name, dirs, split in [('test', a.shards, 'test')] + ([('heldout', a.heldout, None)] if a.heldout else []):
        _, S, meta = collect(model, dirs, split, 'eval', a, dev)
        out, n, c, gold = {}, 0, 0, 0
        for k, t in th.items():
            m = S['k'] == D.KINDS.index(k) + 1
            if t is None: continue
            sh = m & (S['s'] >= t); b = m & (S['s'] >= old) if isinstance(old, float) else sh
            out[k] = {'shown': int(sh.sum()), 'correct': int(S['y'][sh].sum()), 'precision': R(S['y'][sh].mean()),
                      'recall': R(S['y'][sh].sum() / S['y'][m].sum()), 'precision_before': R(S['y'][b].mean())}
            n += out[k]['shown']; c += out[k]['correct']
        res['sets'][name] = {'people': len(meta), 'precision': R(c / n), 'shown': n, 'by_kind': out}
    rep['thresholds']['same'] = th; rep['same_refit'] = res
    os.makedirs(a.out, exist_ok=True); json.dump(rep, open(os.path.join(a.out, 'report.json'), 'w'), indent=1)
    print(json.dumps({'thresholds': th, **res}, indent=1))

if __name__ == '__main__': main()
