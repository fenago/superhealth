"""Losses for the prediction heads (tasks.HEADS), per row, so `next_question` can measure how much each
fact helps (value of information = rise in the other heads' loss when that fact is hidden)."""
from __future__ import annotations

import numpy as np
import torch
from torch.nn import functional as F

import tasks as T

LOG_STD_MIN, LOG_STD_MAX = -3.0, 2.0
WEAK = 0.3  # guideline pairs as weak positives (missing_labs)
VOI_FROM = ['missing_labs', 'lab_trajectory', 'next_care_step', 'er_visit_12m', 'oop_year']
WEIGHT = {'next_question': 0.5, 'side_effect': 0.5}


def gauss(mu, log_std, y):
    ls = log_std.clamp(LOG_STD_MIN, LOG_STD_MAX)
    return 0.5 * ((y - mu) / ls.exp()) ** 2 + ls


def bce(logit, y, reduction='none'):
    return F.binary_cross_entropy_with_logits(logit.float(), y, reduction=reduction)


def row_loss(name: str, out: torch.Tensor, r: dict) -> torch.Tensor:
    """[rows] loss (weights applied, averaged over a row's cells)."""
    y, w = r['y'], r['w']
    out = out.float()
    if name == 'missing_labs':
        K = out.shape[1]
        tgt = torch.maximum(y[:, :K], WEAK * y[:, K:])
        return (bce(out, tgt) * w).sum(1) / w.sum(1).clamp(min=1)
    if name == 'next_care_step':
        K = out.shape[1]
        return bce(out, y[:, :K]).mean(1)
    if name == 'early_risk_3y':
        return (bce(out, y) * w).sum(1) / w.sum(1).clamp(min=1)
    if name in ('er_visit_12m', 'side_effect', 'repeat_too_soon', 'helped_reach_goal', 'still_current'):
        return bce(out[:, 0], y[:, 0]) * w[:, 0]
    if name in ('lab_trajectory', 'cost_of_care'):
        return gauss(out[:, 0], out[:, 1], y[:, 0])
    if name == 'medicine_savings':
        return F.smooth_l1_loss(out[:, 0], y[:, 0], reduction='none') * w[:, 0] + bce(out[:, 1], y[:, 1]) * w[:, 1]
    if name == 'refill_gap':
        pred, tgt, cens = out[:, 1], y[:, 1], y[:, 2]
        reg = torch.where(cens > 0, F.relu(tgt - pred) ** 2, (pred - tgt) ** 2)
        return bce(out[:, 0], y[:, 0]) * w[:, 0] + reg * w[:, 1]
    if name == 'oop_year':
        return gauss(out[:, 0], out[:, 1], y[:, 0]) + (out[:, 2] - y[:, 1]) ** 2 + (out[:, 3] - y[:, 2]) ** 2 * w[:, 1]
    if name == 'where_to_go':
        return -(y * F.log_softmax(out, 1)).sum(1) * w[:, 0]
    if name == 'next_question':
        return F.smooth_l1_loss(out[:, 0], y[:, 0], reduction='none')
    raise KeyError(name)


def per_graph(name, out, r, n_graph):
    ls = row_loss(name, out, r)
    return torch.zeros(n_graph, device=ls.device).index_add_(0, r['g'], ls)


def head_losses(model, h, b, voi: bool = True) -> tuple[dict, dict]:
    """-> ({head: mean loss}, {head: raw outputs}). With voi, runs the encoder again with one fact kind hidden per
    task person and trains `next_question` to predict the loss rise (targets detached)."""
    H = b.get('heads') or {}
    if not H:
        return {}, {}
    pooled = model.pool(h, b)
    losses, outs = {}, {}
    for name, r in H.items():
        if name == 'next_question':
            continue
        o = model.head_out(name, h, pooled, b, r)
        outs[name] = o
        losses[name] = row_loss(name, o, r).mean() * WEIGHT.get(name, 1.0)
    if 'next_question' in H:
        r = H['next_question']
        hid = torch.full((b['ngraph'],), -1, dtype=torch.long, device=h.device)
        hid[r['g']] = r['item']
        keep = ~((hid[b['gid']] >= 0) & (b['ngrp'] == hid[b['gid']]))
        h2 = model.encode(b, keep=keep)
        pooled2 = model.pool(h2, b, keep)
        with torch.no_grad():
            d = torch.zeros(b['ngraph'], device=h.device)
            for name in VOI_FROM:
                if name in H:
                    rr = H[name]
                    l1 = per_graph(name, outs[name].detach(), rr, b['ngraph'])
                    l2 = per_graph(name, model.head_out(name, h2, pooled2, b, rr), rr, b['ngraph'])
                    d += l2 - l1
            tgt = (d[r['g']] * 10).clamp(-3, 3)  # scaled: loss units x 10
        r = {**r, 'y': tgt.unsqueeze(1)}
        o = model.head_out('next_question', h2, pooled2, b, r)
        outs['next_question'] = o
        outs['next_question_target'] = tgt
        losses['next_question'] = row_loss('next_question', o, r).mean() * WEIGHT['next_question']
    return losses, outs


def rerank_loss(model, h, b):
    """Listwise softmax over each synthetic search's candidates (data.rerank_groups). -> (loss, scores) or (None, None)."""
    ids = b.get('rq_ids')
    if ids is None or not len(ids):
        return None, None
    q64 = torch.zeros(len(ids), model.rr_node.out_features, device=h.device)
    s = model.rerank_score(h, q64, ids, b['rq_x']).float()
    g = b['rq_g']
    G = int(g.max()) + 1
    mx = torch.full((G,), -1e9, device=s.device).scatter_reduce(0, g, s, 'amax')
    lse = torch.zeros(G, device=s.device).index_add_(0, g, (s - mx[g]).exp()).log() + mx
    pos = torch.zeros(G, device=s.device).index_add_(0, g, s * b['rq_y'])
    has = torch.zeros(G, device=s.device).index_add_(0, g, b['rq_y']) > 0
    return (lse - pos)[has].mean(), s


def mrr(scores, y, g) -> float:
    """Mean reciprocal rank of the answer within each group."""
    # One sorted pass (the per-group scan was quadratic: hours on the million-person scoring). The answer is the
    # group's first positive row, as before.
    scores, y, g = np.asarray(scores), np.asarray(y), np.asarray(g)
    if not len(g):
        return float('nan')
    o = np.argsort(g, kind='stable')
    gs, ys, ss = g[o], y[o], scores[o]
    starts = np.r_[0, np.flatnonzero(np.diff(gs)) + 1]
    n = np.diff(np.r_[starts, len(gs)])
    big = len(gs)
    first = np.minimum.reduceat(np.where(ys > 0, np.arange(len(gs)), big), starts)
    has = first < big
    if not has.any():
        return float('nan')
    t = np.repeat(np.where(has, ss[np.minimum(first, big - 1)], np.inf), n)
    above = np.add.reduceat((ss > t).astype(np.int64), starts)
    return float(np.mean(1 / (1 + above[has])))
