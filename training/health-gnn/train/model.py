"""The build-50 graph model (gnn-build-50.md §4a, §4b, §4d). Plain PyTorch: index_add_ scatter only, so the
phone's TypeScript runtime can mirror every op with typed arrays.

  input   kind embedding (16) + code-hash embedding (16; FNV-1a of the thing's rxnorm/loinc code or key, 4,096
          buckets, data.hash_key) + 24 node numbers (§4c) + name vector projected 256 -> 64 (one projection per
          embedder model id; dropped 30% of the time in training) -> Linear -> d
  layers  2 x relation-aware GraphSAGE: mean per (relation, direction), relation weights from 4 shared bases
          (R-GCN basis decomposition), + self weight, residual, layer norm
  heads   link   DistMult diagonal per relation + MLP over 6 pair facts (+ rel one-hot)
          same   MLP over [|ha - hb|, ha * hb, 8 string facts]
          odd    = 1 - link probability of an existing link scored with the why-links left out (no own weights)
          rerank MLP over (question . node, fusion, words, vector, hops, recency); no training data yet
          + fourteen prediction heads (tasks.HEADS): one small MLP each, `heads.<name>` (Linear -> ReLU -> Linear),
          over the parts the spec names (person node, mean pool, node / pair vectors, an item embedding, facts)
"""
from __future__ import annotations

import numpy as np
import torch
from torch import nn

import data as D
import tasks as T

MAX_PARAMS = 250_000  # §4d: 150k-250k numbers -> 0.3-0.5 MB at float16 (hard cap 2 MB)
RERANK_IN = 1 + len(D.RERANK_FEATURES)  # question . node, then the extras
HASH_DIM = 16
ITEM_DIM = 8
HEAD_HIDDEN = 32


def mlp(i, h, o=1):
    return nn.Sequential(nn.Linear(i, h), nn.ReLU(), nn.Linear(h, o))


class RelSage(nn.Module):
    def __init__(self, d: int, n_rel: int, bases: int, edge_time: bool = False):
        super().__init__()
        # v2 time on links: message = h[src] + time(tf) (Linear 5 -> d), when cfg.edge_time
        self.time = nn.Linear(len(D.TIME_FEATURES), d) if edge_time else None
        self.n_rel = n_rel
        self.coef = nn.Parameter(torch.randn(n_rel, bases) / bases ** 0.5)
        self.basis = nn.Parameter(torch.randn(bases, d, d) / d ** 0.5)
        self.self_w = nn.Linear(d, d)
        self.norm = nn.LayerNorm(d)

    def forward(self, h, src, dst, rel, deg_inv, tf=None):
        # mean per (dst, rel): each message weighted by coef[rel, b] / |N_rel(dst)|
        c = self.coef[rel] * deg_inv.unsqueeze(1)                    # [E, B]
        x = h.float()[src]
        if self.time is not None and tf is not None:
            x = x + self.time(tf)
        msg = x.unsqueeze(1) * c.unsqueeze(2)                         # [E, B, d]
        m = torch.zeros(h.shape[0], *msg.shape[1:], device=h.device, dtype=msg.dtype).index_add_(0, dst, msg)
        agg = torch.einsum('nbd,bde->ne', m, self.basis)
        return self.norm(h + torch.relu(self.self_w(h) + agg))


def head_in_dim(spec, d: int) -> int:
    size = {'person': d, 'pool': d, 'h': d, 'h_a': d, 'h_b': d, 'abs_diff': d, 'prod': d, 'item': ITEM_DIM,
            'feat': D.N_FEAT, 'facts': len(spec['facts'])}
    return sum(size[p] for p in spec['input'])


MIN_CODE_SEEN = 200  # node appearances in training below which a code bucket counts as never learned


def fold_rare_codes(state: dict, seen) -> dict:
    """Rows of the code embedding that training (almost) never used are random numbers: give them bucket 0's, "no code",
    so a code the phone has and Synthea never emits does no harm. Used by eval and export alike."""
    if 'code.weight' not in state or seen is None:
        return state
    w = state['code.weight'].clone()
    rare = torch.as_tensor(np.asarray(seen) < MIN_CODE_SEEN, device=w.device)
    w[rare] = w[0].clone()
    return {**state, 'code.weight': w}


class HealthGNN(nn.Module):
    def __init__(self, d: int = 48, bases: int = 4, layers: int = 2, vec_drop: float = 0.3, heads: bool = True,
                 code_hash: bool = False, edge_time: bool = False):
        super().__init__()
        # code_hash: off by default — the phone runtime (src/lib/pocket-graph/learn/gnn.ts) does not read `code` yet
        self.cfg = dict(d=d, bases=bases, layers=layers, vec_drop=vec_drop, heads=heads, code_hash=code_hash,
                        edge_time=edge_time)
        self.n_rel2 = 2 * D.N_REL  # both directions
        self.kind = nn.Embedding(len(D.KINDS) + 1, 16)
        self.code = nn.Embedding(D.HASH_BUCKETS, HASH_DIM) if code_hash else None
        self.vproj = nn.Parameter(torch.randn(len(D.EMBEDDERS), D.VEC_DIM, 64) / D.VEC_DIM ** 0.5)
        self.inp = nn.Linear(16 + (HASH_DIM if code_hash else 0) + D.N_FEAT + 64, d)
        self.layers = nn.ModuleList([RelSage(d, self.n_rel2, bases, edge_time) for _ in range(layers)])
        self.link_diag = nn.Parameter(torch.ones(len(D.LINK_RELS), d) * 0.1)
        self.link_mlp = mlp(len(D.LINK_FACTS) + len(D.LINK_RELS), 32)
        self.link_bias = nn.Parameter(torch.zeros(len(D.LINK_RELS)))
        self.same_mlp = mlp(2 * d + len(D.SAME_FACTS), 64)
        self.rr_node = nn.Linear(d, 64)
        self.rr_mlp = mlp(RERANK_IN, 32)
        self.heads = nn.ModuleDict()
        if heads:  # tensors heads.<name>.<i>.weight and heads.<name>_items.weight (the phone contract)
            for name, spec in T.HEADS.items():
                self.heads[name] = mlp(head_in_dim(spec, d), HEAD_HIDDEN, T.n_out(spec))
                if spec.get('item_emb'):
                    self.heads[f'{name}_items'] = nn.Embedding(len(spec['items']), ITEM_DIM)
        n = self.n_params()
        assert n <= MAX_PARAMS, f'{n} parameters > {MAX_PARAMS} (§4d budget)'

    def n_params(self) -> int:
        return sum(p.numel() for p in self.parameters())

    def encode(self, b: dict, embedder: int = 0, keep: torch.Tensor | None = None) -> torch.Tensor:
        n = b['kind'].shape[0]
        v = torch.zeros(n, 64, device=b['kind'].device)
        if b.get('vec') is not None:
            vec = b['vec']
            if self.training and self.cfg['vec_drop'] > 0:
                k = (torch.rand(n, 1, device=vec.device) >= self.cfg['vec_drop']).float()
                vec = vec * k
            v = vec @ self.vproj[embedder]
        parts = [self.kind(b['kind'])] + ([self.code(b['hk'])] if self.code is not None else []) + [b['feat'], v]
        h = self.inp(torch.cat(parts, 1))
        s0, d0, r0 = b['src'], b['dst'], b['rel']
        t0 = b.get('tf')
        if keep is not None:  # hidden nodes lose all their edges (next_question: "what if this fact were missing")
            m = keep[s0] & keep[d0]
            s0, d0, r0 = s0[m], d0[m], r0[m]
            t0 = t0[m] if t0 is not None else None
        tf = None
        if self.cfg['edge_time'] and t0 is not None:  # reverse messages see the order flipped
            tr = t0.clone(); tr[:, 2] = -tr[:, 2]
            tf = torch.cat([t0, tr])
        # both directions; mean normalizer per (dst, rel)
        src = torch.cat([s0, d0])
        dst = torch.cat([d0, s0])
        rel = torch.cat([r0, r0 + D.N_REL])
        key = dst * self.n_rel2 + rel
        cnt = torch.zeros(n * self.n_rel2, device=h.device).index_add_(0, key, torch.ones_like(key, dtype=torch.float))
        deg_inv = 1.0 / cnt[key]
        for layer in self.layers:
            h = layer(h, src, dst, rel, deg_inv, tf)
        return h

    def link_logit(self, h, a, b, r, facts):
        ha, hb = h[a].float(), h[b].float()
        dm = (ha * self.link_diag[r] * hb).sum(1)
        x = torch.cat([facts, nn.functional.one_hot(r, len(D.LINK_RELS)).float()], 1)
        return dm + self.link_mlp(x).squeeze(1) + self.link_bias[r]

    def same_logit(self, h, a, b, facts):
        ha, hb = h[a].float(), h[b].float()
        return self.same_mlp(torch.cat([(ha - hb).abs(), ha * hb, facts], 1)).squeeze(1)

    def rerank_score(self, h, q64, ids, extra):
        """q64: question vector already projected (vec @ vproj); extra: [K, 5] fusion, words, vector, hops, recency."""
        s = (self.rr_node(h[ids]) * q64).sum(1, keepdim=True)
        return self.rr_mlp(torch.cat([s, extra], 1)).squeeze(1)

    # ---- prediction heads -----------------------------------------------------------------------------------------
    def pool(self, h, b, keep=None):
        w = torch.ones(h.shape[0], 1, device=h.device) if keep is None else keep.float().unsqueeze(1)
        s = torch.zeros(b['ngraph'], h.shape[1], device=h.device).index_add_(0, b['gid'], h.float() * w)
        c = torch.zeros(b['ngraph'], 1, device=h.device).index_add_(0, b['gid'], w)
        return s / c.clamp(min=1)

    def head_input(self, name, h, pooled, b, r):
        spec = T.HEADS[name]
        h = h.float()
        parts = []
        for part in spec['input']:
            if part == 'person':
                parts.append(h[b['pnode'][r['g']]])
            elif part == 'pool':
                parts.append(pooled[r['g']])
            elif part in ('h', 'h_a'):
                parts.append(h[r['a']])
            elif part == 'h_b':
                parts.append(h[r['b']])
            elif part == 'abs_diff':
                parts.append((h[r['a']] - h[r['b']]).abs())
            elif part == 'prod':
                parts.append(h[r['a']] * h[r['b']])
            elif part == 'item':
                parts.append(self.heads[f'{name}_items'](r['item']))
            elif part == 'feat':
                parts.append(b['feat'][r['a']])
            elif part == 'facts':
                parts.append(r['f'])
        return torch.cat(parts, 1)

    def head_out(self, name, h, pooled, b, r):
        """[rows, n_out] raw outputs; items without item_emb come item-major (item * len(outputs) + output)."""
        return self.heads[name](self.head_input(name, h, pooled, b, r))

    def forward(self, b: dict):
        h = self.encode(b)
        return h, self.link_logit(h, b['la'], b['lb'], b['lr'], b['lf']), self.same_logit(h, b['sa'], b['sb'], b['sf'])


def to(b: dict, dev) -> dict:
    out = {}
    for k, v in b.items():
        if torch.is_tensor(v):
            out[k] = v.to(dev, non_blocking=True)
        elif k == 'heads':
            out[k] = {h: {kk: vv.to(dev, non_blocking=True) for kk, vv in r.items()} for h, r in v.items()}
        else:
            out[k] = v
    return out


if __name__ == '__main__':
    for d in (48, 64):
        m = HealthGNN(d)
        for ch in (False, True):
            m = HealthGNN(d, code_hash=ch, edge_time=ch)
            heads = sum(p.numel() for n, p in m.named_parameters() if n.startswith('heads.'))
            print(f'd={d} code_hash=edge_time={ch}: {m.n_params():,} params ({heads:,} in the {len(T.HEADS)} prediction heads), '
                  f'{m.n_params() * 2 / 1e6:.3f} MB at float16')
