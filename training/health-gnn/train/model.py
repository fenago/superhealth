"""The build-50 graph model (gnn-build-50.md §4a, §4b, §4d). Plain PyTorch: index_add_ scatter only, so the
phone's TypeScript runtime can mirror every op with typed arrays.

  input   kind embedding (16) + 24 node numbers (§4c) + name vector projected 256 -> 64 (one projection per
          embedder model id; dropped 30% of the time in training) -> Linear -> d
  layers  2 x relation-aware GraphSAGE: mean per (relation, direction), relation weights from 4 shared bases
          (R-GCN basis decomposition), + self weight, residual, layer norm
  heads   link   DistMult diagonal per relation + MLP over 6 pair facts
          same   MLP over [|ha - hb|, ha * hb, 8 string facts]
          odd    = 1 - link probability of an existing link scored with the why-links left out (no own weights)
          rerank MLP over (question . node, fusion, words, vector, hops, recency); no training data yet
"""
from __future__ import annotations

import torch
from torch import nn

import data as D

MAX_PARAMS = 250_000  # §4d: 150k-250k numbers -> 0.3-0.5 MB at float16 (hard cap 2 MB)
RERANK_IN = 6


def mlp(i, h, o=1):
    return nn.Sequential(nn.Linear(i, h), nn.ReLU(), nn.Linear(h, o))


class RelSage(nn.Module):
    def __init__(self, d: int, n_rel: int, bases: int):
        super().__init__()
        self.n_rel = n_rel
        self.coef = nn.Parameter(torch.randn(n_rel, bases) / bases ** 0.5)
        self.basis = nn.Parameter(torch.randn(bases, d, d) / d ** 0.5)
        self.self_w = nn.Linear(d, d)
        self.norm = nn.LayerNorm(d)

    def forward(self, h, src, dst, rel, deg_inv):
        # mean per (dst, rel): each message weighted by coef[rel, b] / |N_rel(dst)|
        c = self.coef[rel] * deg_inv.unsqueeze(1)                    # [E, B]
        msg = h.float()[src].unsqueeze(1) * c.unsqueeze(2)            # [E, B, d]
        m = torch.zeros(h.shape[0], *msg.shape[1:], device=h.device, dtype=msg.dtype).index_add_(0, dst, msg)
        agg = torch.einsum('nbd,bde->ne', m, self.basis)
        return self.norm(h + torch.relu(self.self_w(h) + agg))


class HealthGNN(nn.Module):
    def __init__(self, d: int = 48, bases: int = 4, layers: int = 2, vec_drop: float = 0.3):
        super().__init__()
        self.cfg = dict(d=d, bases=bases, layers=layers, vec_drop=vec_drop)
        self.n_rel2 = 2 * D.N_REL  # both directions
        self.kind = nn.Embedding(len(D.KINDS) + 1, 16)
        self.vproj = nn.Parameter(torch.randn(len(D.EMBEDDERS), D.VEC_DIM, 64) / D.VEC_DIM ** 0.5)
        self.inp = nn.Linear(16 + D.N_FEAT + 64, d)
        self.layers = nn.ModuleList([RelSage(d, self.n_rel2, bases) for _ in range(layers)])
        self.link_diag = nn.Parameter(torch.ones(len(D.LINK_RELS), d) * 0.1)
        self.link_mlp = mlp(len(D.LINK_FACTS) + len(D.LINK_RELS), 32)
        self.link_bias = nn.Parameter(torch.zeros(len(D.LINK_RELS)))
        self.same_mlp = mlp(2 * d + len(D.SAME_FACTS), 64)
        self.rr_node = nn.Linear(d, 64)
        self.rr_mlp = mlp(RERANK_IN, 32)
        n = self.n_params()
        assert n <= MAX_PARAMS, f'{n} parameters > {MAX_PARAMS} (§4d budget)'

    def n_params(self) -> int:
        return sum(p.numel() for p in self.parameters())

    def encode(self, b: dict, embedder: int = 0) -> torch.Tensor:
        n = b['kind'].shape[0]
        v = torch.zeros(n, 64, device=b['kind'].device)
        if b.get('vec') is not None:
            vec = b['vec']
            if self.training and self.cfg['vec_drop'] > 0:
                keep = (torch.rand(n, 1, device=vec.device) >= self.cfg['vec_drop']).float()
                vec = vec * keep
            v = vec @ self.vproj[embedder]
        h = self.inp(torch.cat([self.kind(b['kind']), b['feat'], v], 1))
        # both directions; mean normalizer per (dst, rel)
        src = torch.cat([b['src'], b['dst']])
        dst = torch.cat([b['dst'], b['src']])
        rel = torch.cat([b['rel'], b['rel'] + D.N_REL])
        key = dst * self.n_rel2 + rel
        cnt = torch.zeros(n * self.n_rel2, device=h.device).index_add_(0, key, torch.ones_like(key, dtype=torch.float))
        deg_inv = 1.0 / cnt[key]
        for layer in self.layers:
            h = layer(h, src, dst, rel, deg_inv)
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

    def forward(self, b: dict):
        h = self.encode(b)
        return h, self.link_logit(h, b['la'], b['lb'], b['lr'], b['lf']), self.same_logit(h, b['sa'], b['sb'], b['sf'])


def to(b: dict, dev) -> dict:
    return {k: (v.to(dev, non_blocking=True) if torch.is_tensor(v) else v) for k, v in b.items()}


if __name__ == '__main__':
    for d in (48, 64):
        m = HealthGNN(d)
        print(f'd={d}: {m.n_params():,} params, {m.n_params() * 2 / 1e6:.3f} MB at float16')
