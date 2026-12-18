"""Train the build-50 graph model (gnn-build-50.md §4f) on converter shards.

  python train.py --shards DIR [--shards DIR2 ...] --out DIR [--epochs 10] [--batch 64] [--device auto]
                  [--max-people N] [--workers 8] [--resume] [--name-vectors names.npz]

Four graph heads (link, same thing, oddity, re-rank) on every person; the fourteen prediction heads (tasks.py) on
people whose shards carry the extras file (converter >= 0.2.0). --tasks only|none|all picks who is read.

One JSON line per --log-every steps and per epoch (to stdout and OUT/log.jsonl), with people/sec.
Checkpoints every epoch (OUT/epoch-NNN.pt, OUT/last.pt, OUT/best.pt); --resume continues after the last
finished epoch. Mixed precision (bf16, or fp16 + scaler) on CUDA only.
"""
from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np
import torch
from torch.nn import functional as F

import data as D
import heads as HL
from metrics import average_precision, roc_auc
from model import HealthGNN, to


def pick_device(s: str) -> torch.device:
    if s != 'auto':
        return torch.device(s)
    if torch.cuda.is_available():
        return torch.device('cuda')
    if torch.backends.mps.is_available():
        return torch.device('mps')
    return torch.device('cpu')


def code_sha() -> str:
    """sha256 (16 hex) of the trainer's own .py and .sh files: which training code made a checkpoint."""
    import hashlib
    here = os.path.dirname(os.path.abspath(__file__))
    h = hashlib.sha256()
    for f in sorted(os.listdir(here)):
        if f.endswith(('.py', '.sh')) and not f.startswith('test_'):
            h.update(f.encode() + b'\0' + open(os.path.join(here, f), 'rb').read() + b'\0')
    return h.hexdigest()[:16]


def git_head() -> str | None:
    import subprocess
    try:
        r = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=os.path.dirname(os.path.abspath(__file__)),
                           capture_output=True, text=True, timeout=5)
        return r.stdout.strip() or None
    except Exception:  # noqa: BLE001  (the Lambda box has no git checkout)
        return None


def loss_of(model, b, task_w: float = 1.0):
    h, ll, sl = model(b)
    lk = F.binary_cross_entropy_with_logits(ll, b['ly']) if ll.numel() else ll.sum()
    ls = F.binary_cross_entropy_with_logits(sl, b['sy']) if sl.numel() else sl.sum()
    hl, outs = HL.head_losses(model, h, b) if task_w > 0 else ({}, {})
    lt = sum(hl.values()) if hl else ll.sum() * 0
    total = lk + ls + task_w * lt
    lr, _ = HL.rerank_loss(model, h, b)
    if lr is not None:
        hl['rerank'] = lr * 0.5
        total = total + hl['rerank']
    return total, lk, ls, ll, sl, hl, outs


@torch.no_grad()
def validate(model, args, dev, limit):
    model.eval()
    ys = {'link': [], 'same': [], 'rel': []}
    ps = {'link': [], 'same': []}
    hsum: dict[str, list] = {}
    rr: list = []
    hy: dict[str, list] = {}
    n = 0
    for b in D.loader(args.shards, 'val', args.seed, args.batch, 'eval', limit, 0, args.workers, args.name_vectors,
                      args.tasks):
        b = to(b, dev)
        h, ll, sl = model(b)
        hl, outs = HL.head_losses(model, h, b)
        _, rs = HL.rerank_loss(model, h, b)
        if rs is not None:
            rr.append((rs.float().cpu().numpy(), b['rq_y'].cpu().numpy(), b['rq_g'].cpu().numpy() + 10_000_000 * len(rr),
                       b['rq_x'][:, 0].cpu().numpy()))
        for k, v in hl.items():
            hsum.setdefault(k, []).append(float(v))
        for k in ('er_visit_12m', 'repeat_too_soon', 'side_effect'):
            if k in outs:
                hy.setdefault(k, []).append((outs[k][:, 0].float().cpu().numpy(), b['heads'][k]['y'][:, 0].cpu().numpy()))
        ys['link'].append(b['ly'].cpu()); ps['link'].append(ll.float().cpu()); ys['rel'].append(b['lr'].cpu())
        ys['same'].append(b['sy'].cpu()); ps['same'].append(sl.float().cpu())
        n += b['people']
    model.train()
    out = {'val_people': n}
    cat = lambda xs: torch.cat(xs).numpy() if xs else np.zeros(0)  # noqa: E731
    y, p, r = cat(ys['link']), cat(ps['link']), cat(ys['rel'])
    aps = []
    for i, rel in enumerate(D.LINK_RELS):  # per relation: pooled AP is dominated by the biggest rel
        m = r == i
        aps.append(average_precision(y[m], p[m]))
        out[f'val_ap_link[{rel}]'] = round(aps[-1], 4)
        out[f'val_pos_link[{rel}]'] = int(y[m].sum())
    out['val_ap_link'] = round(float(np.nanmean(aps)) if not all(np.isnan(aps)) else 0.0, 4)
    y, p = cat(ys['same']), cat(ps['same'])
    out['val_ap_same'] = round(average_precision(y, p), 4) if y.sum() else 0.0
    out['val_pos_same'] = int(y.sum())
    for k, v in hsum.items():
        out[f'val_loss[{k}]'] = round(float(np.mean(v)), 4)
    if rr:
        s_, y_, g_, f_ = (np.concatenate([x[k] for x in rr]) for k in range(4))
        out['val_mrr[rerank]'] = round(HL.mrr(s_, y_, g_), 4)
        out['val_mrr[rerank_fusion_order]'] = round(HL.mrr(f_, y_, g_), 4)
    out['val_loss_heads'] = round(float(sum(np.mean(v) for v in hsum.values())), 4) if hsum else None
    for k, v in hy.items():
        out[f'val_auc[{k}]'] = round(roc_auc(np.concatenate([a for a, _ in v]), np.concatenate([b for _, b in v])), 4)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shards', action='append', required=True, help='shard dir (repeatable)')
    ap.add_argument('--out', required=True)
    ap.add_argument('--epochs', type=int, default=10)
    ap.add_argument('--batch', type=int, default=64, help='people per step')
    ap.add_argument('--lr', type=float, default=3e-3)
    ap.add_argument('--hidden', type=int, default=48)
    ap.add_argument('--device', default='auto')
    ap.add_argument('--workers', type=int, default=0)
    ap.add_argument('--max-people', type=int, default=None, help='cap on training people per epoch (smoke runs)')
    ap.add_argument('--val-people', type=int, default=2000)
    ap.add_argument('--seed', type=int, default=50)
    ap.add_argument('--log-every', type=int, default=20)
    ap.add_argument('--resume', action='store_true')
    ap.add_argument('--name-vectors', default=None)
    ap.add_argument('--schema-rev', default=D.SCHEMA_REV)
    ap.add_argument('--tasks', default='all', choices=['all', 'only', 'none'],
                    help='prediction heads: all people (heads where extras exist) | only people with extras | none')
    ap.add_argument('--task-weight', type=float, default=1.0)
    ap.add_argument('--code-hash', action='store_true',
                    help='add the 4,096-bucket code-hash embedding to the encoder (needs the phone runtime to read hk)')
    ap.add_argument('--edge-time', action='store_true', help='v2 time on links: 5 time numbers added to every message')
    args = ap.parse_args()
    args.out = D.out_dir(args.out)
    manifests = [D.read_manifest(d, args.schema_rev) for d in args.shards]
    dev = pick_device(args.device)
    torch.manual_seed(args.seed)

    model = HealthGNN(args.hidden, heads=args.tasks != 'none', code_hash=args.code_hash, edge_time=args.edge_time).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    amp_dtype = None
    if dev.type == 'cuda':
        amp_dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    scaler = torch.amp.GradScaler('cuda', enabled=amp_dtype == torch.float16)
    start, step, best = 0, 0, -1.0
    code_seen = np.zeros(D.HASH_BUCKETS, np.int64)  # nodes per code bucket in training (fold_rare_codes)
    last = os.path.join(args.out, 'last.pt')
    if args.resume and os.path.exists(last):
        ck = torch.load(last, map_location=dev, weights_only=False)
        model.load_state_dict(ck['model']); opt.load_state_dict(ck['opt'])
        start, step, best = ck['epoch'] + 1, ck['step'], ck['best']
        code_seen = ck.get('code_seen', code_seen)
    logf = open(os.path.join(args.out, 'log.jsonl'), 'a')

    def log(rec):
        rec = {'t': round(time.time(), 1), **rec}
        print(json.dumps(rec), flush=True)
        logf.write(json.dumps(rec) + '\n'); logf.flush()

    log({'event': 'start', 'device': str(dev), 'amp': str(amp_dtype), 'params': model.n_params(),
         'fp16_mb': round(model.n_params() * 2 / 1e6, 3), 'start_epoch': start, 'args': vars(args),
         'shards_people': sum(m['people'] for m in manifests), 'extras_people': D.has_extras(args.shards),
         'torch': torch.__version__})
    for ep in range(start, args.epochs):
        t0 = time.time()
        tw, people, nodes, k = time.time(), 0, 0, 0
        agg = np.zeros(4)
        hagg: dict[str, float] = {}
        ep_people = ep_nodes = ep_task = 0
        for b in D.loader(args.shards, 'train', args.seed, args.batch, 'train', args.max_people, ep, args.workers,
                          args.name_vectors, args.tasks):
            code_seen += np.bincount(b['hk'].numpy(), minlength=D.HASH_BUCKETS)
            b = to(b, dev)
            with torch.autocast(dev.type, dtype=amp_dtype, enabled=amp_dtype is not None):
                loss, lk, ls, _, _, hl, _ = loss_of(model, b, args.task_weight if args.tasks != 'none' else 0)
            for kk, vv in hl.items():
                hagg[kk] = hagg.get(kk, 0.0) + float(vv)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt); scaler.update()
            step += 1; k += 1
            people += b['people']; nodes += b['nodes']
            ep_people += b['people']; ep_nodes += b['nodes']; ep_task += b['task_people']
            agg += [loss.item(), lk.item(), ls.item(), float(sum(hl.values())) if hl else 0.0]
            if step % args.log_every == 0:
                dt = time.time() - tw
                log({'event': 'step', 'epoch': ep, 'step': step, 'loss': round(agg[0] / k, 4),
                     'loss_link': round(agg[1] / k, 4), 'loss_same': round(agg[2] / k, 4),
                     'loss_heads': round(agg[3] / k, 4), **{f'loss[{kk}]': round(vv / k, 4) for kk, vv in hagg.items()},
                     'people_per_s': round(people / dt, 1), 'nodes_per_s': round(nodes / dt)})
                tw, people, nodes, k, agg, hagg = time.time(), 0, 0, 0, np.zeros(4), {}
        train_s = time.time() - t0
        v = validate(model, args, dev, args.val_people)
        score = v['val_ap_link'] + v['val_ap_same'] - 0.1 * (v['val_loss_heads'] or 0.0)
        ck = {'model': model.state_dict(), 'opt': opt.state_dict(), 'epoch': ep, 'step': step, 'best': max(best, score),
              'code_seen': code_seen, 'cfg': model.cfg, 'args': vars(args), 'schema_rev': args.schema_rev, 'val': v,
              'converter': manifests[0]['converter'],
              'stamp': {'trained_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
                        'converter_version': sorted({str(m.get('converter_version')) for m in manifests}),
                        'converter': sorted({str(m.get('converter')) for m in manifests}),
                        'train_code_sha256': code_sha(), 'git_head': git_head()}}
        torch.save(ck, os.path.join(args.out, f'epoch-{ep:03d}.pt'))
        torch.save(ck, last)
        if score > best:
            best = score
            torch.save(ck, os.path.join(args.out, 'best.pt'))
        log({'event': 'epoch', 'epoch': ep, 'step': step, 'train_people': ep_people, 'train_task_people': ep_task,
             'train_s': round(train_s, 1),
             'people_per_s': round(ep_people / max(train_s, 1e-9), 1), 'nodes_per_s': round(ep_nodes / max(train_s, 1e-9)),
             'epoch_s': round(time.time() - t0, 1), **v, 'best': round(best, 4)})


if __name__ == '__main__':
    main()
