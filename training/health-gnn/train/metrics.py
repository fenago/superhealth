"""Plain numpy metrics (no sklearn)."""
from __future__ import annotations

import numpy as np


def average_precision(y, s) -> float:
    y, s = np.asarray(y, float), np.asarray(s, float)
    if not len(y) or y.sum() == 0:
        return float('nan')
    o = np.argsort(-s, kind='stable')
    y = y[o]
    tp = np.cumsum(y)
    return float((tp / np.arange(1, len(y) + 1))[y > 0].mean())


def roc_auc(y, s) -> float:
    y, s = np.asarray(y, float), np.asarray(s, float)
    p, n = y.sum(), len(y) - y.sum()
    if p == 0 or n == 0:
        return float('nan')
    r = np.empty(len(s)); o = np.argsort(s, kind='stable'); r[o] = np.arange(1, len(s) + 1)
    # average ranks for ties
    _, inv, cnt = np.unique(s, return_inverse=True, return_counts=True)
    sums = np.bincount(inv, weights=r)
    r = (sums / cnt)[inv]
    return float((r[y > 0].sum() - p * (p + 1) / 2) / (p * n))


def threshold_for_precision(y, s, target: float, min_hits: int = 5):
    """Lowest threshold whose precision (on scores >= t) is >= target, i.e. the most recall at that precision.
    None if no threshold with at least min_hits true positives reaches the target."""
    y, s = np.asarray(y, float), np.asarray(s, float)
    if not len(y):
        return None
    o = np.argsort(-s, kind='stable')
    ys, ss = y[o], s[o]
    tp = np.cumsum(ys)
    prec = tp / np.arange(1, len(ys) + 1)
    best = None
    for i in range(len(ys)):
        if (i + 1 == len(ys) or ss[i + 1] < ss[i]) and prec[i] >= target and tp[i] >= min_hits:
            best = float(ss[i])
    return best


def at(y, s, t):
    y, s = np.asarray(y, float), np.asarray(s, float)
    if t is None:
        return {'shown': 0, 'correct': 0, 'precision': None}
    m = s >= t
    c = int(y[m].sum())
    return {'shown': int(m.sum()), 'correct': c, 'precision': round(c / m.sum(), 4) if m.sum() else None}


def ece(y, p, bins: int = 10) -> float:
    y, p = np.asarray(y, float), np.asarray(p, float)
    if not len(y):
        return float('nan')
    e = 0.0
    for lo in np.linspace(0, 1, bins, endpoint=False):
        m = (p >= lo) & (p < lo + 1 / bins) if lo + 1 / bins < 1 else (p >= lo)
        if m.any():
            e += m.mean() * abs(y[m].mean() - p[m].mean())
    return float(e)
