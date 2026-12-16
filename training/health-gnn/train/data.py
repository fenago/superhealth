"""Streaming loader over converter shards (gnn-build-50.md §2d, §4c, §5, §7a).

Reads graphs-NNNNN.jsonl.zst + labels-NNNNN.jsonl.zst line by line (never a whole shard in memory), splits by
PERSON with a fixed seed, and turns one person's compact DerivedGraph into model inputs:

  node features (§4c)   kind id | 12 flags | 8 log-degrees per relation family | 4 time numbers | name vector (opt.)
  message-passing edges (src, dst, rel) with sensitive nodes and edges removed (§4b, §7b rule 5)
  link pairs            record-level (a, rel, b) for the rels the converter labels, + 6 pair facts (§4b)
  same-thing pairs      thing-level pairs of the same kind, + 8 string facts (§4b)

Only fields the phone has are read (§5): node kind/layer/name/code/dates/ended/sensitive/suggested/props,
edge rel/origin/sensitive, passages and mentions. Labels are read only to make targets, never features.
Every feature function here is small on purpose: the phone's features.ts must mirror it, and export.py writes
reference rows so that can be checked number for number.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import random
import unicodedata
from datetime import date
from typing import Iterator

import numpy as np
import torch
import zstandard
from rapidfuzz.distance import Levenshtein

# ---- contract with the converter (refuse anything else, §5) -------------------------------------------------
SCHEMA_REV = 'h1-yeim2c:9pu'
CONVERTER_PREFIX = 'synthea-convert/'
TODAY = date(2026, 12, 15).toordinal()  # the converter's TODAY / NOW

# health-graph/schema.ts kinds and rels for SCHEMA_REV, in schema order. id 0 = unknown.
KINDS = ['person', 'condition', 'symptom', 'family_history', 'allergy', 'medicine', 'supplement', 'doctor',
         'pharmacy', 'lab', 'clinic', 'vaccine', 'procedure', 'vital', 'prescription', 'price', 'visit',
         'visit_summary', 'lab_report', 'lab_result', 'coverage', 'bill', 'order', 'document', 'fact',
         'chat_summary', 'series', 'lab_test', 'lab_panel', 'insurance', 'seller', 'device', 'substance',
         'relative', 'topic', 'drug_group', 'place', 'group']
RELS = ['is', 'came from', 'mentions', 'mentioned with', 'about', 'same as', 'in group', 'prescribed by',
        'written by', 'filled at', 'prescription for', 'with', 'summary of', 'tested at', 'in report', 'ordered by',
        'sent to', 'from visit', 'billed by', 'for visit', 'under coverage', 'card photo', 'billed to', 'done by',
        'given at', 'price of', 'price at', 'part of', 'allergic to', 'family member has', 'is person', 'covered by',
        'earlier result', 'doses of', 'can use', 'follow up for', 'for', 'test for', 'visit for', 'referral for',
        'started at', 'stopped at', 'stopped because', 'ordered', 'referred to', 'side effect of', 'switched to',
        'monitors', 'can affect test', 'interacts with', 'contraindicated with', 'cross reacts with']
KIND_ID = {k: i + 1 for i, k in enumerate(KINDS)}
REL_ID = {r: i for i, r in enumerate(RELS)}
N_REL = len(RELS) + 1  # + 'other'

# 8 relation families for the degree features (§4c).
FAMILIES = {
    'is': 0,
    'in report': 1, 'earlier result': 1, 'part of': 1, 'in group': 1, 'came from': 1, 'summary of': 1,
    'from visit': 1, 'for visit': 1, 'doses of': 1, 'prescription for': 1,
    'for': 2, 'test for': 2, 'visit for': 2, 'referral for': 2, 'follow up for': 2, 'stopped because': 2,
    'side effect of': 2,
    'prescribed by': 3, 'written by': 3, 'ordered by': 3, 'with': 3, 'tested at': 3, 'done by': 3, 'given at': 3,
    'filled at': 3, 'sent to': 3, 'referred to': 3, 'started at': 3, 'stopped at': 3, 'ordered': 3,
    'about': 4, 'mentions': 4, 'mentioned with': 4,
    'allergic to': 5, 'family member has': 5, 'is person': 5,
    'price of': 6, 'price at': 6, 'billed by': 6, 'billed to': 6, 'under coverage': 6, 'covered by': 6,
    'card photo': 6, 'can use': 6,
}  # anything else: 7

# Link head rels. §7b allows nine; the converter labels only these two today (spec gap, see README).
LINK_RELS = ['for', 'visit for']
LINK_SRC = {'for': {'medicine', 'supplement', 'prescription', 'device'},
            'visit for': {'visit', 'visit_summary', 'procedure'}}
LINK_DST = {'condition', 'symptom'}
# Same-thing head: things of the same kind. §7b rule 6 switches it off for medicines and supplements (gate).
SAME_KINDS = {'doctor', 'clinic', 'medicine', 'supplement', 'lab_test', 'condition', 'symptom', 'procedure',
              'vaccine', 'allergy', 'substance', 'insurance'}
SAME_GATED_OFF = {'medicine', 'supplement'}
SHARED_KINDS = {'doctor', 'visit'}  # shared-neighbor pair fact (§4b)
EMBEDDERS = ['embeddinggemma-2-740m', 'embeddinggemma-2-text-270m']
VEC_DIM = 256

FEAT_NAMES = (['layer:record', 'layer:thing', 'layer:source', 'layer:other', 'state:current', 'state:past',
               'state:mentioned', 'origin:record', 'origin:rule', 'origin:other', 'suggested', 'has_code']
              + [f'deg:{i}' for i in range(8)] + ['t:first', 't:last', 't:span', 't:ended'])
LINK_FACTS = ['comention', 'days_apart', 'days_missing', 'shared_doctor_visit', 'name_cos', 'has_name_cos']
SAME_FACTS = ['folded_equal', 'edit_sim', 'token_jaccard', 'same_code', 'same_npi', 'same_address', 'name_cos',
              'has_name_cos']
N_FEAT = len(FEAT_NAMES)

# compact column positions (manifest compact_columns)
N_ID, N_LAYER, N_KIND, N_KEY, N_NAME, N_CS, N_CODE, N_FIRST, N_LAST, N_ENDED, N_SENS, N_SUG, N_PROPS = range(13)
E_ID, E_A, E_REL, E_B, E_CONF, E_W, E_SUG, E_FROM, E_UNTIL, E_SENS, E_ORIGIN = range(11)


# ---- small pure helpers (mirror these in features.ts) --------------------------------------------------------
def day(s) -> int | None:
    """'YYYY-MM-DD' | 'YYYY-MM' (-> the 15th) | 'YYYY' (-> July 1) -> ordinal day."""
    if not s or not isinstance(s, str) or len(s) < 4 or not s[:4].isdigit():
        return None
    try:
        y = int(s[:4])
        if len(s) >= 10:
            return date(y, int(s[5:7]), int(s[8:10])).toordinal()
        if len(s) >= 7:
            return date(y, int(s[5:7]), 15).toordinal()
        return date(y, 7, 1).toordinal()
    except ValueError:
        return None


def lg(days: float) -> float:
    return float(np.log1p(max(0.0, days)) / 10.0)


def fold(s: str) -> str:
    s = unicodedata.normalize('NFKD', s or '').encode('ascii', 'ignore').decode().lower()
    return ' '.join(''.join(c if c.isalnum() else ' ' for c in s).split())


def trigrams(f: str) -> set[str]:
    f = f' {f} '
    return {f[i:i + 3] for i in range(len(f) - 2)}


def jacc(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def node_features(n: list, inc_origin: set[str], deg: np.ndarray) -> list[float]:
    layer = n[N_LAYER]
    props = n[N_PROPS] or {}
    past = bool(n[N_ENDED]) or props.get('clinical_status') in ('resolved', 'inactive', 'stopped')
    mentioned = layer == 'thing' and not inc_origin  # a thing nothing points at but a passage
    f = [layer == 'record', layer == 'thing', layer == 'source', layer not in ('record', 'thing', 'source'),
         not past and not mentioned, past, mentioned and not past,
         'record' in inc_origin, 'rule' in inc_origin, bool(inc_origin - {'record', 'rule'}),
         bool(n[N_SUG]), n[N_CODE] is not None]
    f = [float(x) for x in f] + [float(np.log1p(d)) for d in deg]
    first, last, ended = day(n[N_FIRST]), day(n[N_LAST]), day(n[N_ENDED])
    f += [lg(TODAY - first) if first else 0.0, lg(TODAY - last) if last else 0.0,
          lg(last - first) if first and last else 0.0, 1.0 if (ended or n[N_ENDED]) else 0.0]
    return f


# ---- shards --------------------------------------------------------------------------------------------------
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))


def out_dir(path: str) -> str:
    """Outputs (checkpoints, reports, .pgw) never go in the repo: synthetic data and models stay out of git."""
    p = os.path.abspath(path)
    if p == REPO or p.startswith(REPO + os.sep):
        raise SystemExit(f'--out {path} is inside the repo; use a folder outside it (e.g. ../synthea-work/runs/...)')
    os.makedirs(p, exist_ok=True)
    return p


def read_manifest(d: str, schema_rev: str = SCHEMA_REV) -> dict:
    m = json.load(open(os.path.join(d, 'manifest.json')))
    if m.get('schema_rev') != schema_rev:
        raise SystemExit(f'{d}: schema rev {m.get("schema_rev")} != {schema_rev}; reconvert or pass --schema-rev')
    if not str(m.get('converter', '')).startswith(CONVERTER_PREFIX):
        raise SystemExit(f'{d}: unknown converter {m.get("converter")}')
    return m


def shard_pairs(d: str) -> list[tuple[str, str]]:
    gs = sorted(f for f in os.listdir(d) if f.startswith('graphs-') and f.endswith('.jsonl.zst'))
    return [(os.path.join(d, g), os.path.join(d, g.replace('graphs-', 'labels-'))) for g in gs]


def lines(path: str) -> Iterator[str]:
    with open(path, 'rb') as fh:
        yield from io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding='utf-8')


def split_of(person: str, seed: int, val: float = 0.1, test: float = 0.1) -> str:
    u = int.from_bytes(hashlib.blake2b(f'{seed}:{person}'.encode(), digest_size=8).digest(), 'big') / 2**64
    return 'val' if u < val else 'test' if u < val + test else 'train'


def iter_people(dirs: list[str], split: str | None, seed: int, worker: int = 0, workers: int = 1,
                shuffle_files: random.Random | None = None, limit: int | None = None) -> Iterator[tuple[dict, dict]]:
    """Yields (graph, labels) for one person at a time. split=None -> every person (held-out dirs).
    With at least as many shard files as workers, each worker reads its own files; otherwise every worker reads
    every file and parses only every k-th line."""
    pairs = [p for d in dirs for p in shard_pairs(d)]
    if shuffle_files:
        shuffle_files.shuffle(pairs)
    by_file = len(pairs) >= workers
    if by_file:
        pairs = pairs[worker::workers]
    i = n = 0
    for gp, lp in pairs:
        for gl, ll in zip(lines(gp), lines(lp)):
            i += 1
            if not by_file and (i - 1) % workers != worker:
                continue
            # cheap person-id peek before the full parse
            pid = gl[11:gl.index('"', 11)] if gl.startswith('{"person":"') else json.loads(gl)['person']
            if split and split_of(pid, seed) != split:
                continue
            g, lab = json.loads(gl), json.loads(ll)
            if g['person'] != lab['person']:
                raise SystemExit(f'{gp}: graphs and labels out of step at line {i}')
            yield g, lab
            n += 1
            if limit and n >= limit:
                return


class NameVectors:
    """Optional name -> EmbeddingGemma vector cache (npz: names, vecs [N,256], model_id). Absent -> zeros."""

    def __init__(self, path: str | None):
        self.map: dict[str, np.ndarray] = {}
        self.model = -1
        if path:
            z = np.load(path, allow_pickle=False)
            self.model = EMBEDDERS.index(str(z['model_id']))
            self.map = {str(n): v for n, v in zip(z['names'], z['vecs'].astype(np.float32))}

    def get(self, name: str):
        return self.map.get(name)


# ---- one person -> arrays --------------------------------------------------------------------------------------
def build_person(g: dict, lab: dict, mode: str, rng: random.Random, vecs: NameVectors | None = None,
                 neg_cap: int = 256, mask_p: float = 0.5) -> dict | None:
    """mode: 'train' (mask some known why-links as extra positives, sample negatives),
             'eval'  (all candidates; positives = gold links the graph does not hold),
             'odd'   (all why-links removed from the input; one known link rewired; score existing links)."""
    nodes = [n for n in g['nodes'] if not n[N_SENS]]
    idx = {n[0]: i for i, n in enumerate(nodes)}
    if len(nodes) < 2:
        return None
    kinds = [n[N_KIND] for n in nodes]
    edges = [e for e in g['edges'] if not e[E_SENS] and e[E_A] in idx and e[E_B] in idx]
    thing_of = {e[E_A]: e[E_B] for e in edges if e[E_REL] == 'is'}
    rec = lambda i: nodes[i][N_LAYER] == 'record'  # noqa: E731

    known = {(e[E_A], e[E_REL], e[E_B]) for e in edges
             if e[E_REL] in LINK_RELS and str(e[E_ORIGIN]).startswith('record') and nodes[idx[e[E_A]]][N_LAYER] == 'record'}
    rule = {(e[E_A], e[E_REL], e[E_B]) for e in edges if e[E_REL] in LINK_RELS and str(e[E_ORIGIN]).startswith('rule')}
    gold = {(l['a_node'], l['rel'], l['b_node']) for l in lab['labels']
            if l['rel'] in LINK_RELS and l['a_node'] in idx and l['b_node'] in idx}

    drop: set[tuple] = set()      # record-level why-links taken out of the input
    corrupt: tuple | None = None
    if mode == 'train':
        drop = {k for k in known if rng.random() < mask_p}
    elif mode == 'odd':
        ks = sorted(known)
        if len(ks) < 2:
            return None
        a, r, b = ks[rng.randrange(len(ks))]
        alts = [nodes[j][0] for j in range(len(nodes)) if rec(j) and kinds[j] in LINK_DST
                and nodes[j][0] != b and (a, r, nodes[j][0]) not in known]
        if not alts:
            return None
        corrupt = (a, r, alts[rng.randrange(len(alts))])
        known = (known - {(a, r, b)}) | {corrupt}

    def thing_pair(k):
        return (thing_of.get(k[0]), k[1], thing_of.get(k[2]))
    drop_things = {thing_pair(k) for k in drop}
    inp = []
    for e in edges:
        k = (e[E_A], e[E_REL], e[E_B])
        if e[E_REL] in LINK_RELS and (mode == 'odd' or k in drop or k in drop_things):
            continue
        inp.append(e)

    # node features
    deg = np.zeros((len(nodes), 8), np.float32)
    origins: list[set[str]] = [set() for _ in nodes]
    adj: list[set[int]] = [set() for _ in nodes]
    src, dst, rel = [], [], []
    for e in inp:
        a, b = idx[e[E_A]], idx[e[E_B]]
        f = FAMILIES.get(e[E_REL], 7)
        deg[a, f] += 1
        deg[b, f] += 1
        origins[b].add(str(e[E_ORIGIN]).split(':')[0])
        src.append(a); dst.append(b); rel.append(REL_ID.get(e[E_REL], N_REL - 1))
        if e[E_REL] != 'is':
            adj[a].add(b); adj[b].add(a)
    feat = np.array([node_features(n, origins[i], deg[i]) for i, n in enumerate(nodes)], np.float32)
    kind = np.array([KIND_ID.get(k, 0) for k in kinds], np.int64)
    vec = None
    if vecs is not None and vecs.map:
        vec = np.zeros((len(nodes), VEC_DIM), np.float32)
        for i, n in enumerate(nodes):
            v = vecs.get(n[N_NAME] or '')
            if v is not None:
                vec[i] = v

    # pair-fact helpers
    tid = [idx.get(thing_of.get(n[0], ''), i) for i, n in enumerate(nodes)]
    passages_of: dict[str, set[str]] = {}
    sens_p = {p[0] for p in g['passages'] if p[5]}
    for p in g['passages']:
        if not p[5]:
            passages_of.setdefault(p[1], set()).add(p[0])
    for m in g['mentions']:
        if m[1] not in sens_p:
            passages_of.setdefault(m[0], set()).add(m[1])

    def pset(i):
        return passages_of.get(nodes[i][0], set()) | passages_of.get(nodes[tid[i]][0], set())

    def shared(i):
        out = set()
        for j in adj[i] | adj[tid[i]]:
            if kinds[j] in SHARED_KINDS:
                out.add(tid[j])
        return out

    def cos(i, j):
        if vec is None or not vec[i].any() or not vec[j].any():
            return 0.0, 0.0
        return float(vec[i] @ vec[j] / (np.linalg.norm(vec[i]) * np.linalg.norm(vec[j]) + 1e-9)), 1.0

    # link pairs
    la, lb, lr, lf, ly, lrule = [], [], [], [], [], []
    recs = [i for i in range(len(nodes)) if rec(i)]
    for r_i, r in enumerate(LINK_RELS):
        A = [i for i in recs if kinds[i] in LINK_SRC[r]]
        B = [i for i in recs if kinds[i] in LINK_DST]
        if mode == 'odd':
            pairs = [(idx[k[0]], idx[k[2]]) for k in sorted(known) if k[1] == r]
            ys = [1.0 if corrupt and (nodes[a][0], r, nodes[b][0]) == corrupt else 0.0 for a, b in pairs]
        else:
            pairs, ys = [], []
            for a in A:
                for b in B:
                    k = (nodes[a][0], r, nodes[b][0])
                    if k in known and k not in drop:
                        continue
                    pairs.append((a, b)); ys.append(1.0 if (k in gold or k in drop) else 0.0)
            if mode == 'train':
                pos = [t for t in zip(pairs, ys) if t[1] > 0]
                neg = [t for t in zip(pairs, ys) if t[1] == 0]
                if len(neg) > neg_cap:
                    neg = rng.sample(neg, neg_cap)
                both = pos + neg
                pairs, ys = [t[0] for t in both], [t[1] for t in both]
        ps_cache: dict[int, set] = {}
        sh_cache: dict[int, set] = {}
        for (a, b), y in zip(pairs, ys):
            pa = ps_cache.get(a) or ps_cache.setdefault(a, pset(a))
            pb = ps_cache.get(b) or ps_cache.setdefault(b, pset(b))
            sa = sh_cache[a] if a in sh_cache else sh_cache.setdefault(a, shared(a))
            sb = sh_cache[b] if b in sh_cache else sh_cache.setdefault(b, shared(b))
            da, db = day(nodes[a][N_FIRST]), day(nodes[b][N_FIRST])
            c, hc = cos(a, b)
            lf.append([1.0 if pa & pb else 0.0, lg(abs(da - db)) if da and db else 0.0, 0.0 if da and db else 1.0,
                       float(np.log1p(len(sa & sb))), c, hc])
            la.append(a); lb.append(b); lr.append(r_i); ly.append(y)
            lrule.append(1.0 if (nodes[a][0], r, nodes[b][0]) in rule else 0.0)

    # same-thing pairs (not in 'odd' mode)
    sa_, sb_, sf, sy, sk, sgold_miss = [], [], [], [], [], 0
    if mode != 'odd':
        same = {frozenset((p['a_thing'], p['b_thing'])): p['kind'] for p in lab['pairs']
                if p['a_thing'] and p['b_thing'] and p['a_thing'] != p['b_thing']
                and p['a_thing'] in idx and p['b_thing'] in idx}
        groups: dict[str, list[int]] = {}
        for i, n in enumerate(nodes):
            if n[N_LAYER] == 'thing' and n[N_KIND] in SAME_KINDS:
                groups.setdefault(n[N_KIND], []).append(i)
        fo = {}
        for k, ids in groups.items():
            for i in ids:
                f = fold(nodes[i][N_NAME] or '')
                fo[i] = (f, set(f.split()), trigrams(f))
        cand: list[tuple[int, int, float]] = []
        for k, ids in groups.items():
            for x in range(len(ids)):
                for z in range(x + 1, len(ids)):
                    i, j = ids[x], ids[z]
                    ni, nj = nodes[i], nodes[j]
                    lab_k = same.get(frozenset((ni[0], nj[0])))
                    y = 1.0 if lab_k == 'same' else 0.0
                    same_code = ni[N_CODE] is not None and ni[N_CODE] == nj[N_CODE] and ni[N_CS] == nj[N_CS]
                    ok = (same_code or jacc(fo[i][1], fo[j][1]) >= 0.4 or jacc(fo[i][2], fo[j][2]) >= 0.5)
                    if not ok:
                        if y > 0:
                            if mode == 'train':
                                cand.append((i, j, y))
                            else:
                                sgold_miss += 1
                        continue
                    cand.append((i, j, y))
        if mode == 'train':
            pos = [c for c in cand if c[2] > 0]
            neg = [c for c in cand if c[2] == 0]
            if len(neg) > neg_cap:
                neg = rng.sample(neg, neg_cap)
            cand = pos + neg
        for i, j, y in cand:
            ni, nj = nodes[i], nodes[j]
            c, hc = cos(i, j)
            sa_.append(i); sb_.append(j); sy.append(y); sk.append(KIND_ID[ni[N_KIND]])
            sf.append([float(fo[i][0] == fo[j][0]), Levenshtein.normalized_similarity(fo[i][0][:64], fo[j][0][:64]),
                       jacc(fo[i][1], fo[j][1]),
                       float(ni[N_CODE] is not None and ni[N_CODE] == nj[N_CODE] and ni[N_CS] == nj[N_CS]),
                       float(ni[N_CS] == 'npi' and nj[N_CS] == 'npi' and ni[N_CODE] == nj[N_CODE]),
                       0.0,  # same address: not in the DerivedGraph (spec gap)
                       c, hc])

    # stats the evaluator needs (hidden gold the candidate rules can't reach)
    gold_hidden = [k for k in gold if k not in known]
    f32 = lambda x, w: np.array(x, np.float32).reshape(-1, w)  # noqa: E731
    i64 = lambda x: np.array(x, np.int64)  # noqa: E731
    return dict(
        person=g['person'], n=len(nodes), kind=kind, feat=feat, vec=vec,
        src=i64(src), dst=i64(dst), rel=i64(rel),
        la=i64(la), lb=i64(lb), lr=i64(lr), lf=f32(lf, len(LINK_FACTS)), ly=np.array(ly, np.float32),
        lrule=np.array(lrule, np.float32),
        sa=i64(sa_), sb=i64(sb_), sf=f32(sf, len(SAME_FACTS)), sy=np.array(sy, np.float32), sk=i64(sk),
        n_gold_link=len(gold_hidden),
        n_gold_by_rel={r: sum(1 for k in gold_hidden if k[1] == r) for r in LINK_RELS},
        n_gold_same=sum(1 for v in (same.values() if mode != 'odd' else []) if v == 'same'),
        n_gold_same_missed=sgold_miss,
        n_rules_same=sum(1 for p in lab['pairs'] if p['kind'] == 'same' and p['a_thing'] and p['a_thing'] == p['b_thing']),
        n_rules_never_merged=sum(1 for p in lab['pairs'] if p['kind'] == 'never_same' and p['a_thing'] and p['a_thing'] == p['b_thing']),
        n_never_same=sum(1 for p in lab['pairs'] if p['kind'] == 'never_same'),
        ids=[n[0] for n in nodes],
    )


def collate(ps: list[dict]) -> dict:
    """Concatenate people into one disjoint graph; pair indices are shifted, `lp`/`sp` give the person."""
    off = np.cumsum([0] + [p['n'] for p in ps[:-1]])
    cat = lambda k: np.concatenate([p[k] for p in ps])  # noqa: E731
    sh = lambda k: np.concatenate([p[k] + o for p, o in zip(ps, off)])  # noqa: E731
    per = lambda k: np.concatenate([np.full(len(p[k]), i, np.int64) for i, p in enumerate(ps)])  # noqa: E731
    b = {k: torch.from_numpy(cat(k)) for k in ('kind', 'feat', 'rel', 'lr', 'lf', 'ly', 'lrule', 'sf', 'sy', 'sk')}
    b.update({k: torch.from_numpy(sh(k)) for k in ('src', 'dst', 'la', 'lb', 'sa', 'sb')})
    b['lp'] = torch.from_numpy(per('la'))
    b['sp'] = torch.from_numpy(per('sa'))
    b['vec'] = (torch.from_numpy(np.concatenate([p['vec'] if p['vec'] is not None else np.zeros((p['n'], VEC_DIM), np.float32) for p in ps]))
                if any(p['vec'] is not None for p in ps) else None)
    b['people'] = len(ps)
    b['nodes'] = int(sum(p['n'] for p in ps))
    b['meta'] = [{k: p[k] for k in p if k.startswith('n_') or k == 'person'} for p in ps]
    b['ids'] = [p['ids'] for p in ps]
    return b


class PeopleStream(torch.utils.data.IterableDataset):
    """Batches of people for one split. Each DataLoader worker reads every k-th line of every shard."""

    def __init__(self, dirs, split, seed, batch, mode='train', limit=None, epoch=0, vectors=None):
        self.dirs, self.split, self.seed, self.batch, self.mode = dirs, split, seed, batch, mode
        self.limit, self.epoch, self.vectors = limit, epoch, vectors

    def __iter__(self):
        wi = torch.utils.data.get_worker_info()
        w, k = (wi.id, wi.num_workers) if wi else (0, 1)
        rng = random.Random(f'{self.seed}:{self.epoch}:{w}:{self.mode}')
        limit = -(-self.limit // k) if self.limit else None
        vecs = NameVectors(self.vectors) if self.vectors else None
        it = iter_people(self.dirs, self.split, self.seed, w, k,
                         random.Random(f'{self.seed}:{self.epoch}') if self.mode == 'train' else None, limit)
        buf: list[dict] = []
        pool: list[dict] = []
        for g, lab in it:
            p = build_person(g, lab, self.mode, rng, vecs)
            if p is None:
                continue
            if self.mode == 'train':  # small shuffle buffer
                pool.append(p)
                if len(pool) < 4 * self.batch:
                    continue
                p = pool.pop(rng.randrange(len(pool)))
            buf.append(p)
            if len(buf) == self.batch:
                yield collate(buf)
                buf = []
        rng.shuffle(pool)
        for p in pool:
            buf.append(p)
            if len(buf) == self.batch:
                yield collate(buf)
                buf = []
        if buf:
            yield collate(buf)


def loader(dirs, split, seed, batch, mode='train', limit=None, epoch=0, workers=0, vectors=None):
    ds = PeopleStream(dirs, split, seed, batch, mode, limit, epoch, vectors)
    # fork: spawn-started workers took ~20 s to shut down on macOS; fork is also Linux's default
    ctx = 'fork' if workers and os.name == 'posix' else None
    return torch.utils.data.DataLoader(ds, batch_size=None, num_workers=workers, multiprocessing_context=ctx,
                                       persistent_workers=False, prefetch_factor=4 if workers else None)


if __name__ == '__main__':  # quick look: python data.py SHARD_DIR [--dump-names out.txt]
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('shards')
    ap.add_argument('--dump-names', help='write distinct node names (to embed once with EmbeddingGemma)')
    ap.add_argument('--n', type=int, default=200)
    a = ap.parse_args()
    read_manifest(a.shards)
    if a.dump_names:
        names = sorted({n[N_NAME] for g, _ in iter_people([a.shards], None, 0) for n in g['nodes']
                        if n[N_NAME] and not n[N_SENS]})
        open(a.dump_names, 'w').write('\n'.join(names) + '\n')
        print(f'{len(names)} names -> {a.dump_names}')
    else:
        import collections
        c = collections.Counter()
        rng = random.Random(0)
        for g, lab in iter_people([a.shards], None, 0, limit=a.n):
            for mode in ('train', 'eval', 'odd'):
                p = build_person(g, lab, mode, rng)
                if p:
                    c[mode + ':people'] += 1
                    c[mode + ':link_pairs'] += len(p['ly']); c[mode + ':link_pos'] += int(p['ly'].sum())
                    c[mode + ':same_pairs'] += len(p['sy']); c[mode + ':same_pos'] += int(p['sy'].sum())
                    c[mode + ':gold_link_hidden'] += p['n_gold_link']
                    c[mode + ':gold_same_missed_by_candidates'] += p['n_gold_same_missed']
        print(json.dumps(dict(sorted(c.items())), indent=1))
