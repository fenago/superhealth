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

import functools
import hashlib
import io
import math
import json
import os
import random
import re
import unicodedata
from datetime import date
from typing import Iterator

import numpy as np
import torch
import zstandard
from rapidfuzz.distance import Levenshtein

import tasks as T

# ---- contract with the converter (refuse anything else, §5) -------------------------------------------------
SCHEMA_REV = 'h1-w8f76s:apx'  # v51: + treats, works at, family member, fulfils, corrects, tracks, matters for
CONVERTER_PREFIX = 'synthea-convert/'
TODAY = date(2026, 12, 15).toordinal()  # the converter's TODAY / NOW

# health-graph/schema.ts kinds and rels for SCHEMA_REV, in schema order. id 0 = unknown.
KINDS = ['person', 'condition', 'symptom', 'family_history', 'allergy', 'medicine', 'supplement', 'doctor',
         'pharmacy', 'lab', 'clinic', 'vaccine', 'procedure', 'vital', 'prescription', 'price', 'visit',
         'visit_summary', 'lab_report', 'lab_result', 'coverage', 'bill', 'order', 'document', 'fact',
         'chat_summary', 'series', 'lab_test', 'lab_panel', 'insurance', 'seller', 'device', 'substance',
         'relative', 'topic', 'drug_group', 'place', 'group']
RELS = ['is', 'came from', 'mentions', 'mentioned with', 'about', 'same as', 'in group', 'prescribed by', 'written by',
        'filled at', 'prescription for', 'with', 'summary of', 'tested at', 'in report', 'ordered by', 'sent to',
        'from visit', 'billed by', 'for visit', 'under coverage', 'card photo', 'billed to', 'done by', 'treats', 'works at',
        'given at', 'price of', 'price at', 'part of', 'allergic to', 'family member has', 'is person', 'covered by',
        'family member', 'fulfils', 'corrects', 'tracks', 'earlier result', 'doses of', 'can use', 'follow up for',
        'for', 'test for', 'visit for', 'referral for', 'started at', 'stopped at', 'stopped because', 'ordered',
        'referred to', 'side effect of', 'switched to', 'monitors', 'can affect test', 'interacts with',
        'contraindicated with', 'cross reacts with', 'matters for',
        # negative evidence (v2): the person's own "Different" / "No" answers, as typed message edges (never counted in
        # the degree features). rejected_same: a -> b the person said are different things; rejected_link: a -> b a
        # suggested link the person said No to.
        'rejected_same', 'rejected_link']
NEG_RELS = ['rejected_same', 'rejected_link']
REJECT_P = {'rejected_same': 0.3, 'rejected_link': 0.5}  # training: share of known negatives shown as answers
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
    'treats': 2, 'matters for': 2,
    'prescribed by': 3, 'written by': 3, 'ordered by': 3, 'works at': 3, 'fulfils': 1, 'corrects': 1, 'tracks': 1,
    'family member': 5,
    'with': 3, 'tested at': 3, 'done by': 3, 'given at': 3,
    'filled at': 3, 'sent to': 3, 'referred to': 3, 'started at': 3, 'stopped at': 3, 'ordered': 3,
    'about': 4, 'mentions': 4, 'mentioned with': 4,
    'allergic to': 5, 'family member has': 5, 'is person': 5,
    'price of': 6, 'price at': 6, 'billed by': 6, 'billed to': 6, 'under coverage': 6, 'covered by': 6,
    'card photo': 6, 'can use': 6,
}  # anything else: 7

# Link head rels. §7b allows nine; the converter labels only 'for' and 'visit for'. 'prescribed by' is scored for
# the oddity head only (seller written down as the prescriber); it is never suggested (LINK_SUGGEST).
# v51 'test for': a lab result to the condition it watches (gold: the reason of the visit it was drawn at).
LINK_RELS = ['for', 'visit for', 'prescribed by', 'test for']
LINK_SUGGEST = {'for': True, 'visit for': True, 'prescribed by': False, 'test for': True}
LINK_SRC = {'for': {'medicine', 'supplement', 'prescription', 'device'},
            'visit for': {'visit', 'visit_summary', 'procedure'},
            'prescribed by': {'medicine', 'supplement'},
            'test for': {'lab_result'}}
LINK_DST_BY = {'for': {'condition', 'symptom'}, 'visit for': {'condition', 'symptom'}, 'prescribed by': {'doctor'},
               'test for': {'condition', 'symptom'}}
LINK_DST = {'condition', 'symptom'}
# Code-hash embedding (encoder input): the identity of a medicine, condition, test… as the phone keys it.
HASH_BUCKETS = 4096
HASH_KINDS = {'medicine', 'supplement', 'condition', 'symptom', 'lab_test', 'lab_panel', 'vaccine', 'procedure',
              'allergy', 'substance', 'vital', 'family_history', 'insurance'}
# Same-thing head: things of the same kind. §7b rule 6 switches it off for medicines and supplements (gate).
SAME_KINDS = {'doctor', 'clinic', 'medicine', 'supplement', 'lab_test', 'condition', 'symptom', 'procedure',
              'vaccine', 'allergy', 'substance', 'insurance'}
SAME_GATED_OFF = {'medicine', 'supplement'}
SHARED_KINDS = {'doctor', 'visit'}  # shared-neighbor pair fact (§4b)
EMBEDDERS = ['embeddinggemma-2-740m', 'embeddinggemma-2-text-270m']
VEC_DIM = 256

FEAT_NAMES = (['layer:record', 'layer:thing', 'layer:source', 'layer:other', 'state:current', 'state:past',
               'state:mentioned', 'origin:record', 'origin:rule', 'origin:other', 'suggested', 'has_code']
              + [f'deg:{i}' for i in range(8)] + ['t:first', 't:last', 't:span', 't:ended']
              # negative evidence (v2): the person said "none" (no allergies / medicines / conditions); person nodes only
              + ['none:allergies', 'none:medicines', 'none:conditions'])
NONE_FACTS = ['allergies', 'medicines', 'conditions']
LINK_FACTS = ['comention', 'days_apart', 'days_missing', 'shared_doctor_visit', 'name_cos', 'has_name_cos', 'prior']
# v51 `prior`: the two names usually go together for this link (kg/treats-pairs.json for 'for'); the phone computes
# the same from names (LearnerOpts.prior, src/lib/health-graph/treats-prior.ts). Knowledge only, never a link alone.
PRIOR_RELS = {'for'}
SAME_FACTS = ['folded_equal', 'edit_sim', 'token_jaccard', 'same_code', 'same_npi', 'same_address', 'name_cos',
              'has_name_cos']
N_FEAT = len(FEAT_NAMES)

# compact column positions (manifest compact_columns)
N_ID, N_LAYER, N_KIND, N_KEY, N_NAME, N_CS, N_CODE, N_FIRST, N_LAST, N_ENDED, N_SENS, N_SUG, N_PROPS = range(13)
E_ID, E_A, E_REL, E_B, E_CONF, E_W, E_SUG, E_FROM, E_UNTIL, E_SENS, E_ORIGIN = range(11)


# ---- small pure helpers (mirror these in features.ts) --------------------------------------------------------
@functools.lru_cache(maxsize=1 << 16)
def _day(s: str) -> int | None:
    if len(s) < 4 or not s[:4].isdigit():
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


def day(s) -> int | None:
    return _day(s) if s and isinstance(s, str) else None


def day_slow(s) -> int | None:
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
    return math.log1p(max(0.0, days)) / 10.0


def fold(s: str) -> str:
    s = unicodedata.normalize('NFKD', s or '').encode('ascii', 'ignore').decode().lower()
    return ' '.join(''.join(c if c.isalnum() else ' ' for c in s).split())


@functools.lru_cache(maxsize=1)
def _treats() -> list[tuple[set[str], list[set[str]]]]:
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'kg', 'treats-pairs.json')
    pairs = json.load(open(p))['pairs']
    return [(_words(k), [_words(d) for d in v]) for k, v in pairs.items()]


TREATS_FILLER = {'mellitus', 'disease', 'diseases', 'disorder', 'disorders', 'syndrome', 'of', 'the', 'and', 'nos', 'unspecified'}


def _words(s: str) -> frozenset:
    """A name's words without filler, plurals made single (same rule as treats-prior.ts `words`)."""
    one = lambda w: w[:-1] if len(w) > 5 and w.endswith('s') and not w.endswith('ss') and not w.endswith('is') else w  # noqa: E731
    return frozenset(one(w) for w in fold(s).split() if w not in TREATS_FILLER)


@functools.lru_cache(maxsize=200_000)
def treats_prior(med: str, cond: str) -> float:
    """1 when a medicine named like `med` treats or eases a disease named like `cond` (every word of the medicine key
    in the medicine's name, every word of a disease name in the condition's). Same rule as treats-prior.ts."""
    mw, cw = _words(med), _words(cond)
    if not mw or not cw:
        return 0.0
    for key, ds in _treats():
        if key <= mw and any(d <= cw for d in ds):
            return 1.0
    return 0.0


NAME_FORM_SHARE = 0.2  # v51: doctors' names as reports and labels print them


def name_form(name: str, rng) -> str:
    """One printed form of a person's name: "PATEL, ANITA", "A PATEL", "DR. ANITA PATEL", "Patel" (the label and
    report forms the notes-only test found, docs/benchmarks/graph-bench/README.md)."""
    w = [x for x in re.sub(r'\b(dr|md|do|np|pa)\b\.?', ' ', name, flags=re.I).split() if x.strip(',.')]
    if len(w) < 2:
        return name
    first, last = w[0].strip(','), w[-1].strip(',')
    return rng.choice([f'{last.upper()}, {first.upper()}', f'{first[0].upper()} {last.upper()}', f'DR. {first.upper()} {last.upper()}', last])


def trigrams(f: str) -> set[str]:
    f = f' {f} '
    return {f[i:i + 3] for i in range(len(f) - 2)}


def jacc(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def h32(s: str) -> int:
    """FNV-1a 32-bit over UTF-16 code units (noise.ts h32; the phone mirrors this)."""
    h = 0x811c9dc5
    b = s.encode('utf-16-le')
    for i in range(0, len(b), 2):
        h = ((h ^ (b[i] | b[i + 1] << 8)) * 0x01000193) & 0xffffffff
    return h


CODE_SYSTEMS = ['rxnorm', 'loinc', 'snomed', 'icd10', 'cvx']  # not 'name'; not npi (one-off ids: no meaning to learn,
#                                                            and thousands of them would drown the 4,095 buckets)
# What the APP writes on a thing with this name (synthea/app_codes.ts runs the app's own lookup): {kind: {name: 'sys:code'}}
APP_CODES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app_codes.json')))
# The general code the app gives a plain word ("diabetes") for a specific Synthea name. Only codes in src/data/codes.ts.
GENERAL_CODES = [(re.compile(rx), code) for rx, code in [
    (r'^essential hypertension$', 'snomed:38341003'),
    (r'^(diabetes mellitus type 2|type 2 diabetes|t2dm)$', 'snomed:73211009'),
    (r'^(hyperlipidemia|hld)$', 'snomed:13644009'),
    (r'^ischemic heart disease$', 'snomed:53741008'),
    (r'^obstructive sleep apnea', 'icd10:G47.30'),
    (r'^chronic kidney disease stage', 'icd10:N18.9'),
    (r'osteoarthritis of', 'icd10:M19.90'),
    (r'^atopic dermatitis$', 'icd10:L30.9'),
    (r'^human immunodeficiency virus', 'snomed:86406008'),
    (r'^childhood asthma$', 'icd10:J45.909'),
    (r'^major depressi', 'icd10:F32.A'),
    (r'congestive heart failure', 'icd10:I50.9'),
    (r'migraine', 'icd10:G43.909'),
    (r"alzheimer's disease", 'icd10:F03.90'),
    (r'^chronic low back pain$', 'icd10:M54.50'),
    (r'^body mass index [34]0\+', 'icd10:E66.9'),
    (r'allergic rhinitis', 'icd10:J30.9'),
]]
CODE_STYLES = ['app', 'general', 'exact', 'none']
CODE_STYLE = os.environ.get('CODE_STYLE', 'app')  # eval only; training always mixes
CODE_P = {'drop': 0.15, 'general': 0.4, 'product': 0.35}


def thing_code(n: list, style: str = 'app', rng: random.Random | None = None) -> str | None:
    """The code key a thing gets. The shards hold product-level RxNorm, LOINC for labs and no condition or vaccine codes,
    which is not what the phone holds, so the key is worked out here. rng given (training), per thing: no code (p 0.15);
    else, where one exists, the general code (p 0.4); medicines: the product code (p 0.35, a saved rxcui); else the app's.
    Eval styles: app = as the phone codes this name; general = the general code where there is one, else app;
    exact = only what the shard holds; none = no codes at all."""
    own = hash_key(n, None)
    if style == 'none' or (rng is not None and rng.random() < CODE_P['drop']):
        return None
    if style == 'exact' or n[N_KIND] == 'lab_test':
        return own
    name = (n[N_NAME] or '').lower().strip()
    app = APP_CODES.get(n[N_KIND], {}).get(name)
    gen = next((c for rx, c in GENERAL_CODES if rx.search(name)), None) if n[N_KIND] in ('condition', 'symptom') else None
    if rng is None:
        return gen if gen and style == 'general' else app
    if gen and rng.random() < CODE_P['general']:
        return gen
    if own and n[N_KIND] == 'medicine' and rng.random() < CODE_P['product']:
        return own
    return app


def thing_codes(g: dict, style: str = 'app', rng: random.Random | None = None) -> dict:
    """{thing id: key or None}, decided once per person so a thing, its records and the past views all agree."""
    return {n[0]: thing_code(n, style, rng) for n in g['nodes'] if n[N_LAYER] == 'thing'}


def with_codes(g: dict, codes: dict) -> dict:
    """The graph with these codes written on its things, the way the phone stores them (export's reference people)."""
    out = []
    for n in g['nodes']:
        if n[0] in codes:
            n = list(n)
            n[N_CS], n[N_CODE] = codes[n[0]].split(':', 1) if codes[n[0]] else (None, None)
        out.append(n)
    return {**g, 'nodes': out}


TIME_FEATURES = ['t:both_dated', 't:gap', 't:order', 't:edge_dated', 't:edge_age']


def hash_key(n: list, thing: list | None) -> str | None:
    """The standard code a node carries (its own, else its thing's for a record): '<system>:<code>' with the system
    lower-cased and trimmed and the code trimmed; None (bucket 0) when it has none. Any node kind."""
    for t in (n, thing):
        if t is None:
            continue
        cs = (t[N_CS] or '').strip().lower()
        code = str(t[N_CODE]).strip() if t[N_CODE] is not None else ''
        if cs in CODE_SYSTEMS and code:
            return f'{cs}:{code}'
    return None


def node_day(n: list) -> int | None:
    return day(n[N_LAST]) or day(n[N_FIRST])


def edge_time(na: list, nb: list, e: list, today: int) -> list[float]:
    """The 5 time numbers of a message edge a -> b (v2 'time on links'; the reverse message negates t:order):
    t:both_dated = 1 if both nodes have a date (last_on, else first_on); t:gap = log1p(|db - da|) / 10;
    t:order = sign(db - da); t:edge_dated = 1 if the edge has valid_from; t:edge_age = log1p(max(0, today - te)) / 10
    with te = valid_from, else the later node date (0 when neither)."""
    da, db = node_day(na), node_day(nb)
    both = da is not None and db is not None
    te = day(e[E_FROM])
    t = te if te is not None else max([x for x in (da, db) if x is not None], default=None)
    return [1.0 if both else 0.0, lg(abs(db - da)) if both else 0.0,
            float(np.sign(db - da)) if both else 0.0, 1.0 if te is not None else 0.0,
            lg(max(0, today - t)) if t is not None else 0.0]


@functools.lru_cache(maxsize=1 << 18)
def hash_bucket(key: str | None) -> int:
    return 0 if key is None else 1 + h32(key) % (HASH_BUCKETS - 1)


def misspell(s: str, rng: random.Random) -> str:
    """noise.ts misspell: a dropped, doubled or swapped letter in the longest word."""
    w = s.split(' ')
    k = max(range(len(w)), key=lambda i: len(w[i])) if w else 0
    x = w[k] if w else ''
    if len(x) < 5 or not x.isalpha():
        return s
    i = 1 + rng.randrange(len(x) - 2)
    u = rng.random()
    w[k] = x[:i] + x[i + 1:] if u < 1 / 3 else x[:i] + x[i] + x[i:] if u < 2 / 3 else x[:i] + x[i + 1] + x[i] + x[i + 2:]
    return ' '.join(w)


def last_token_equal(a: str, b: str) -> bool:
    """Look-alike doctors: same last name (hard negatives for the same-thing head)."""
    ta, tb = a.split(), b.split()
    return bool(ta and tb and len(ta[-1]) > 2 and ta[-1] == tb[-1])


def none_said(g: dict, x: dict, show: dict, cut: int | None = None) -> list[str]:
    """Which "none" answers are TRUE for this graph as of `cut` (ordinal day; None = the whole history). Only what had
    started by the cut counts: a flag read off the full history would tell a past view what never happens later."""
    began = lambda r: r[0] is None or cut is None or T.ep2ord(r[0]) <= cut  # noqa: E731  (undated: assume it was there)
    has = {'allergies': any(began(r) for r in x.get('alg') or []),
           'medicines': any(began(r) for r in x.get('med') or []),
           # Synthea also files life events and to-dos as conditions ('situation', 'finding'); people mean disorders
           'conditions': any(began(r) and r[3] == 'disorder' for r in x.get('cond') or [])}
    kinds = {n[N_KIND] for n in g['nodes'] if n[N_LAYER] == 'record'}  # never contradict what the graph itself holds
    held = {'allergies': 'allergy' in kinds, 'medicines': 'medicine' in kinds, 'conditions': 'condition' in kinds}
    return [k for k in NONE_FACTS if show.get(k) and not has[k] and not held[k]]


def with_none(g: dict, said: list[str]) -> dict:
    """The graph with props.none = said on its person nodes."""
    if not said:
        return g
    return {**g, 'nodes': [n if n[N_KIND] != 'person' else list(n[:N_PROPS]) + [{**(n[N_PROPS] or {}), 'none': said}]
                           + list(n[N_PROPS + 1:]) for n in g['nodes']]}


def none_show(person: str, rng: random.Random | None) -> dict:
    """Which questions this person answered (people don't always): a coin each in training, a hash in eval. Decided
    once per person, so the main graph and its past views agree."""
    return {k: (rng.random() < 0.5 if rng is not None else h32(f'{person}:{k}') % 2 == 0) for k in NONE_FACTS}


def inject_negatives(g: dict, lab: dict, rng: random.Random) -> dict:
    """Training stand-in for the person's own "Different" / "No" answers, as edges in the graph the way the phone holds
    them: never_same pairs (look-alikes from noise v2) become 'rejected_same' (p 0.3); for each link rel, half the time,
    one random record pair that is neither stated nor a gold link becomes 'rejected_link'. Never used in eval."""
    ids = {n[0]: n for n in g['nodes'] if not n[N_SENS]}
    add = []
    for pr in lab.get('pairs', []):
        if pr['kind'] == 'never_same' and pr.get('a_node') in ids and pr.get('b_node') in ids \
                and rng.random() < REJECT_P['rejected_same']:
            add.append([f"neg:{len(add)}", pr['a_node'], 'rejected_same', pr['b_node'], 1, 1, 0, None, None, 0, 'decision:test'])
    # over half the gold links are not stated in the graph (that is what the model learns to find): check the labels too
    true = {(e[E_A], e[E_B]) for e in g['edges'] if e[E_REL] in LINK_RELS} | {(l['a_node'], l['b_node']) for l in lab['labels']}
    for r in ('for', 'visit for'):
        A = [n[0] for n in ids.values() if n[N_LAYER] == 'record' and n[N_KIND] in LINK_SRC[r]]
        B = [n[0] for n in ids.values() if n[N_LAYER] == 'record' and n[N_KIND] in LINK_DST_BY[r]]
        if A and B and rng.random() < REJECT_P['rejected_link']:
            a, b = A[rng.randrange(len(A))], B[rng.randrange(len(B))]
            if a != b and (a, b) not in true:
                add.append([f"neg:{len(add)}", a, 'rejected_link', b, 1, 1, 0, None, None, 0, 'decision:test'])
    return {**g, 'edges': list(g['edges']) + add} if add else g


def node_features(n: list, inc_origin: set[str], deg: np.ndarray, today: int = TODAY) -> list[float]:
    layer = n[N_LAYER]
    props = n[N_PROPS] or {}
    past = bool(n[N_ENDED]) or props.get('clinical_status') in ('resolved', 'inactive', 'stopped')
    mentioned = layer == 'thing' and not inc_origin  # a thing nothing points at but a passage
    f = [layer == 'record', layer == 'thing', layer == 'source', layer not in ('record', 'thing', 'source'),
         not past and not mentioned, past, mentioned and not past,
         'record' in inc_origin, 'rule' in inc_origin, bool(inc_origin - {'record', 'rule'}),
         bool(n[N_SUG]), n[N_CODE] is not None]
    f = [float(x) for x in f] + [math.log1p(d) for d in deg.tolist()]
    first, last, ended = day(n[N_FIRST]), day(n[N_LAST]), day(n[N_ENDED])
    f += [lg(today - first) if first else 0.0, lg(today - last) if last else 0.0,
          lg(last - first) if first and last else 0.0, 1.0 if (ended or n[N_ENDED]) else 0.0]
    said = set((props.get('none') or [])) if n[N_KIND] == 'person' and isinstance(props, dict) else set()
    f += [1.0 if k in said else 0.0 for k in NONE_FACTS]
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


def shard_pairs(d: str) -> list[tuple[str, str, str | None]]:
    """(graphs, labels, extras|None) per shard file; extras exist from converter 0.2.0 (batches b053 on)."""
    gs = sorted(f for f in os.listdir(d) if f.startswith('graphs-') and f.endswith('.jsonl.zst'))
    out = []
    for g in gs:
        e = os.path.join(d, g.replace('graphs-', 'extras-'))
        out.append((os.path.join(d, g), os.path.join(d, g.replace('graphs-', 'labels-')), e if os.path.exists(e) else None))
    return out


def has_extras(dirs: list[str]) -> int:
    """People whose shards carry the extras file (the nine+five prediction heads train on them only)."""
    n = 0
    for d in dirs:
        m = json.load(open(os.path.join(d, 'manifest.json')))
        if m.get('extras'):
            n += int(m['extras'].get('people', 0))
    return n


def lines(path: str) -> Iterator[str]:
    with open(path, 'rb') as fh:
        yield from io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding='utf-8')


def split_of(person: str, seed: int, val: float = 0.1, test: float = 0.1) -> str:
    u = int.from_bytes(hashlib.blake2b(f'{seed}:{person}'.encode(), digest_size=8).digest(), 'big') / 2**64
    return 'val' if u < val else 'test' if u < val + test else 'train'


def iter_people(dirs: list[str], split: str | None, seed: int, worker: int = 0, workers: int = 1,
                shuffle_files: random.Random | None = None, limit: int | None = None,
                extras: bool = False, only_extras: bool = False) -> Iterator[tuple]:
    """Yields (graph, labels) for one person at a time, or (graph, labels, extras|None) with extras=True. split=None -> every person (held-out dirs).
    With at least as many shard files as workers, each worker reads its own files; otherwise every worker reads
    every file and parses only every k-th line."""
    pairs = [p for d in dirs for p in shard_pairs(d)]
    if only_extras:
        pairs = [p for p in pairs if p[2]]
    if shuffle_files:
        shuffle_files.shuffle(pairs)
    by_file = len(pairs) >= workers
    if by_file:
        pairs = pairs[worker::workers]
    i = n = 0
    for gp, lp, xp in pairs:
        xs = lines(xp) if (extras and xp) else None
        for gl, ll in zip(lines(gp), lines(lp)):
            xl = next(xs) if xs is not None else None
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
            if extras:
                x = json.loads(xl) if xl is not None else None
                if x is not None and x['person'] != g['person']:
                    raise SystemExit(f'{xp}: extras out of step at line {i}')
                yield g, lab, x
            else:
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
                 neg_cap: int = 256, mask_p: float = 0.5, today: int = TODAY) -> dict | None:
    """mode: 'train' (mask some known why-links as extra positives, sample negatives),
             'eval'  (all candidates; positives = gold links the graph does not hold),
             'odd'   (all why-links removed from the input; the converter's corrupted edges (seller written down as
                      the prescriber), else one known link rewired; score existing links),
             'view'  (node inputs only: the time-cut graphs of the prediction heads, tasks.py; `today` = the cut)."""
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
    corrupt: set[tuple] = set()
    if mode == 'train':
        drop = {k for k in known if rng.random() < mask_p}
    elif mode == 'odd':
        made = {(o['a_node'], o['rel'], o['b_node']) for o in lab.get('odd', []) if o.get('a_node') in idx
                and o.get('b_node') in idx and o['rel'] in LINK_RELS}
        corrupt = made & known
        if not corrupt:
            ks = sorted(k for k in known if k[1] in ('for', 'visit for'))
            if len(ks) < 2:
                return None
            a, r, b = ks[rng.randrange(len(ks))]
            alts = [nodes[j][0] for j in range(len(nodes)) if rec(j) and kinds[j] in LINK_DST_BY[r]
                    and nodes[j][0] != b and (a, r, nodes[j][0]) not in known]
            if not alts:
                return None
            c = (a, r, alts[rng.randrange(len(alts))])
            corrupt = {c}
            known = (known - {(a, r, b)}) | {c}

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
    src, dst, rel, tf = [], [], [], []
    for e in inp:
        a, b = idx[e[E_A]], idx[e[E_B]]
        src.append(a); dst.append(b); rel.append(REL_ID.get(e[E_REL], N_REL - 1))
        tf.append(edge_time(nodes[a], nodes[b], e, today))
        if e[E_REL] in NEG_RELS:  # answers: message edges only (no degree, origin or adjacency)
            continue
        f = FAMILIES.get(e[E_REL], 7)
        deg[a, f] += 1
        deg[b, f] += 1
        origins[b].add(str(e[E_ORIGIN]).split(':')[0])
        if e[E_REL] != 'is':
            adj[a].add(b); adj[b].add(a)
    feat = np.array([node_features(n, origins[i], deg[i], today) for i, n in enumerate(nodes)], np.float32)
    kind = np.array([KIND_ID.get(k, 0) for k in kinds], np.int64)
    by_id = {n[0]: n for n in nodes}
    codes = g.get('codes')  # training and eval: the app-style codes (thing_codes); else what the graph itself holds
    hk = np.array([hash_bucket(codes.get(thing_of.get(n[0], n[0])) if codes is not None else
                               hash_key(n, by_id.get(thing_of.get(n[0], '')))) for n in nodes], np.int64)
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

    if mode == 'view':
        z = np.zeros(0, np.int64)
        return dict(person=g['person'], n=len(nodes), kind=kind, feat=feat, vec=vec, hk=hk,
                    src=np.array(src, np.int64), dst=np.array(dst, np.int64), rel=np.array(rel, np.int64),
                    tf=np.array(tf, np.float32).reshape(-1, len(TIME_FEATURES)),
                    la=z, lb=z, lr=z, lf=np.zeros((0, len(LINK_FACTS)), np.float32), ly=np.zeros(0, np.float32),
                    lrule=np.zeros(0, np.float32), sa=z, sb=z, sf=np.zeros((0, len(SAME_FACTS)), np.float32),
                    sy=np.zeros(0, np.float32), sk=z, n_gold_link=0, n_gold_by_rel={r: 0 for r in LINK_RELS},
                    n_gold_same=0, n_gold_same_missed=0, n_rules_same=0, n_rules_never_merged=0, n_never_same=0,
                    ids=[n[0] for n in nodes])

    # link pairs
    la, lb, lr, lf, ly, lrule = [], [], [], [], [], []
    recs = [i for i in range(len(nodes)) if rec(i)]
    for r_i, r in enumerate(LINK_RELS):
        A = [i for i in recs if kinds[i] in LINK_SRC[r]]
        B = [i for i in recs if kinds[i] in LINK_DST_BY[r]]
        if mode == 'odd':
            pairs = [(idx[k[0]], idx[k[2]]) for k in sorted(known) if k[1] == r]
            ys = [1.0 if (nodes[a][0], r, nodes[b][0]) in corrupt else 0.0 for a, b in pairs]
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
                       float(np.log1p(len(sa & sb))), c, hc,
                       treats_prior(nodes[a][N_NAME] or '', nodes[b][N_NAME] or '') if r in PRIOR_RELS else 0.0])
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
                nm = nodes[i][N_NAME] or ''
                if mode == 'train' and rng.random() < 0.08:  # typo augmentation (noise.ts v2 for older shards)
                    nm = misspell(nm, rng)
                if mode == 'train' and k == 'doctor' and rng.random() < NAME_FORM_SHARE:
                    nm = name_form(nm, rng)
                f = fold(nm)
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
                    ok = (same_code or (mode == 'train' and lab_k == 'never_same') or jacc(fo[i][1], fo[j][1]) >= 0.4
                          or jacc(fo[i][2], fo[j][2]) >= 0.5 or last_token_equal(fo[i][0], fo[j][0]))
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
        person=g['person'], n=len(nodes), kind=kind, feat=feat, vec=vec, hk=hk, n_rejected=sum(1 for e in inp if e[E_REL] in NEG_RELS),
        src=i64(src), dst=i64(dst), rel=i64(rel), tf=np.array(tf, np.float32).reshape(-1, len(TIME_FEATURES)),
        la=i64(la), lb=i64(lb), lr=i64(lr), lf=f32(lf, len(LINK_FACTS)), ly=np.array(ly, np.float32),
        lrule=np.array(lrule, np.float32),
        sa=i64(sa_), sb=i64(sb_), sf=f32(sf, len(SAME_FACTS)), sy=np.array(sy, np.float32), sk=i64(sk),
        n_gold_link=len(gold_hidden),
        n_gold_by_rel={r: sum(1 for k in gold_hidden if k[1] == r) for r in LINK_RELS},
        n_hard_neg=sum(1 for v in (same.values() if mode != 'odd' else []) if v == 'never_same'),
        n_gold_same=sum(1 for v in (same.values() if mode != 'odd' else []) if v == 'same'),
        n_gold_same_missed=sgold_miss,
        n_rules_same=sum(1 for p in lab['pairs'] if p['kind'] == 'same' and p['a_thing'] and p['a_thing'] == p['b_thing']),
        n_rules_never_merged=sum(1 for p in lab['pairs'] if p['kind'] == 'never_same' and p['a_thing'] and p['a_thing'] == p['b_thing']),
        n_never_same=sum(1 for p in lab['pairs'] if p['kind'] == 'never_same'),
        ids=[n[0] for n in nodes],
        **rerank_groups(nodes, src, dst, kind, rng if mode == 'train' else random.Random(f"rr:{g['person']}"), today),
    )


def collate(ps: list[dict]) -> dict:
    """Concatenate people into one disjoint graph; pair indices are shifted, `lp`/`sp` give the person.
    Each person's time-cut views (p['views'], prediction heads) are appended after all main graphs; `gid` gives the
    graph of every node, `pnode` the person node of every graph, `heads` the rows of every prediction head."""
    graphs = list(ps) + [v[0] for p in ps for v in p.get('views', [])]
    off = np.cumsum([0] + [p['n'] for p in graphs[:-1]])
    G = len(graphs)
    cat = lambda k: np.concatenate([p[k] for p in ps])  # noqa: E731
    sh = lambda k: np.concatenate([p[k] + o for p, o in zip(ps, off)])  # noqa: E731
    per = lambda k: np.concatenate([np.full(len(p[k]), i, np.int64) for i, p in enumerate(ps)])  # noqa: E731
    b = {k: torch.from_numpy(cat(k)) for k in ('lr', 'lf', 'ly', 'lrule', 'sf', 'sy', 'sk')}
    b.update({k: torch.from_numpy(sh(k)) for k in ('la', 'lb', 'sa', 'sb')})
    gcat = lambda k: np.concatenate([p[k] for p in graphs])  # noqa: E731
    b['kind'] = torch.from_numpy(gcat('kind'))
    b['feat'] = torch.from_numpy(gcat('feat'))
    b['hk'] = torch.from_numpy(gcat('hk'))
    b['rel'] = torch.from_numpy(gcat('rel'))
    b['tf'] = torch.from_numpy(gcat('tf'))
    b['src'] = torch.from_numpy(np.concatenate([p['src'] + o for p, o in zip(graphs, off)]))
    b['dst'] = torch.from_numpy(np.concatenate([p['dst'] + o for p, o in zip(graphs, off)]))
    b['gid'] = torch.from_numpy(np.concatenate([np.full(p['n'], i, np.int64) for i, p in enumerate(graphs)]))
    b['ngraph'] = G
    b['rq_ids'] = torch.from_numpy(np.concatenate([p.get('rq_ids', np.zeros(0, np.int64)) + o for p, o in zip(ps, off)]))
    b['rq_x'] = torch.from_numpy(np.concatenate([p.get('rq_x', np.zeros((0, 5), np.float32)) for p in ps]))
    b['rq_y'] = torch.from_numpy(np.concatenate([p.get('rq_y', np.zeros(0, np.float32)) for p in ps]))
    b['rq_g'] = torch.from_numpy(np.concatenate([p.get('rq_g', np.zeros(0, np.int64)) + RR_QUERIES * i for i, p in enumerate(ps)]))
    b['lp'] = torch.from_numpy(per('la'))
    b['sp'] = torch.from_numpy(per('sa'))
    b['vec'] = (torch.from_numpy(np.concatenate([p['vec'] if p['vec'] is not None else np.zeros((p['n'], VEC_DIM), np.float32) for p in graphs]))
                if any(p['vec'] is not None for p in graphs) else None)
    # prediction heads
    pnode = np.zeros(G, np.int64)
    ngrp = []
    rows = {h: [] for h in T.HEADS}
    gi = len(ps)
    for i, p in enumerate(ps):
        pnode[i] = off[i] + p.get('pidx', 0)
        ngrp.append(np.full(p['n'], -1, np.int64))
    for p in ps:
        for v, R, fg in p.get('views', []):
            o = off[gi]
            pnode[gi] = o + int(R['_person'])
            ngrp.append(fg)
            for h, r in R.items():
                if h.startswith('_') or not len(r['a']):
                    continue
                rows[h].append(dict(g=np.full(len(r['a']), gi, np.int64), a=np.where(r['a'] >= 0, r['a'] + o, -1),
                                    b=np.where(r['b'] >= 0, r['b'] + o, -1), item=r['item'], f=r['f'], y=r['y'], w=r['w']))
            gi += 1
    b['pnode'] = torch.from_numpy(pnode)
    b['ngrp'] = torch.from_numpy(np.concatenate(ngrp))
    heads = {}
    for h, xs in rows.items():
        if xs:
            heads[h] = {k: torch.from_numpy(np.concatenate([x[k] for x in xs])) for k in ('g', 'a', 'b', 'item', 'f', 'y', 'w')}
    b['heads'] = heads
    b['people'] = len(ps)
    b['task_people'] = sum(1 for p in ps if p.get('views'))
    b['nodes'] = int(sum(p['n'] for p in graphs))
    b['meta'] = [{k: p[k] for k in p if k.startswith('n_') or k == 'person'} for p in ps]
    b['ids'] = [p['ids'] for p in ps]
    return b


EMPTY_LAB = {'labels': [], 'pairs': [], 'odd': []}


RR_K = 12          # candidates per search
RR_QUERIES = 3     # searches per person
RR_POOL = 160      # names scored per search (a random sample on big graphs)
RERANK_FEATURES = ['fusion', 'words', 'vector', 'hops', 'recency', 'focus']
RERANK_RECIPE = ('fusion = 1 - rank / n over the n candidates in today\'s fused order; words = token Jaccard of the '
                 'folded question and node name; vector = cosine of question and name vectors (0 if none); hops = '
                 'min(hops from the person node, 3) / 3; recency = log1p(days since last_on, else first_on) / 10; '
                 'focus = 1 if the conversation named the node in its last few turns, else 0')
FOCUS_P = 0.35    # v51: share of synthetic searches that follow up on something just talked about


def rerank_groups(nodes, src, dst, kind, rng, today) -> dict:
    """Synthetic searches for the re-rank head: the question is a node's name made messy (a typo, a dropped word,
    lower case); the candidates are the K nodes whose names share most words / letter triples with it (today's
    fusion order); the answer is the node the question came from. No vectors in training shards, so `vector` = 0
    and the question-vector term is zero unless --name-vectors is given."""
    z = dict(rq_ids=np.zeros(0, np.int64), rq_x=np.zeros((0, len(RERANK_FEATURES)), np.float32),
             rq_y=np.zeros(0, np.float32), rq_g=np.zeros(0, np.int64))
    named = [i for i, n in enumerate(nodes) if n[N_NAME] and len(n[N_NAME]) >= 4 and n[N_LAYER] == 'record']
    if len(named) < RR_K:
        return z
    pk = KIND_ID.get('person', -1)
    me = next((i for i, x in enumerate(kind.tolist()) if x == pk), 0)
    adj: dict[int, list[int]] = {}
    for a, b in zip(src, dst):
        adj.setdefault(a, []).append(b); adj.setdefault(b, []).append(a)
    hop = {me: 0}
    front = [me]
    for k in (1, 2, 3):
        nxt = []
        for u in front:
            for v in adj.get(u, []):
                if v not in hop:
                    hop[v] = k; nxt.append(v)
        front = nxt
    fo: dict[int, str] = {}
    tok: dict = {}
    tri: dict = {}

    class _Lazy(dict):
        def __init__(self, f):
            super().__init__(); self.f = f

        def __missing__(self, i):
            v = self[i] = self.f(i)
            return v
    fo = _Lazy(lambda i: fold(nodes[i][N_NAME]))
    tok = _Lazy(lambda i: set(fo[i].split()))
    tri = _Lazy(lambda i: trigrams(fo[i]))
    ids, xs, ys, gs = [], [], [], []
    for q in range(RR_QUERIES):
        t = named[rng.randrange(len(named))]
        name = nodes[t][N_NAME]
        if rng.random() < 0.5:
            name = misspell(name, rng)
        w = name.split()
        if len(w) > 1 and rng.random() < 0.6:  # people type a word or two, not the whole name
            k = 1 + rng.randrange(min(2, len(w) - 1))
            j = rng.randrange(len(w) - k + 1)
            w = w[j:j + k]
        qf = fold(' '.join(w))
        qt, q3 = set(qf.split()), trigrams(qf)
        pool = named if len(named) <= RR_POOL else rng.sample(named, RR_POOL)  # cost cap (synthetic searches)
        sc = sorted(pool, key=lambda i: -(jacc(qt, tok[i]) + jacc(q3, tri[i]) + 1e-3 * rng.random()))[:RR_K]
        if t not in sc:
            sc[-1] = t
        # today's fused order is imperfect (vector and word lists disagree): jitter the lexical order
        sc.sort(key=lambda i: -(jacc(qt, tok[i]) + jacc(q3, tri[i]) + rng.gauss(0, 0.35)))
        # a conversation names a few things; a follow-up question often means one of them ("is that one safe?")
        talked = set(rng.sample(sc, min(len(sc), rng.randrange(0, 3))))
        if rng.random() < FOCUS_P:
            talked.add(t)
        for r, i in enumerate(sc):
            n = nodes[i]
            dd = day(n[N_LAST]) or day(n[N_FIRST])
            ids.append(i); gs.append(q); ys.append(1.0 if i == t else 0.0)
            xs.append([1 - r / len(sc), jacc(qt, tok[i]), 0.0, min(hop.get(i, 3), 3) / 3,
                       lg(today - dd) if dd is not None else 1.0, float(i in talked)])
    return dict(rq_ids=np.array(ids, np.int64), rq_x=np.array(xs, np.float32), rq_y=np.array(ys, np.float32),
                rq_g=np.array(gs, np.int64))


def person_index(p: dict) -> int:
    """The person node the heads read: the first node of kind 'person' (the phone runtime's rule)."""
    k = KIND_ID.get('person', -1)
    return next((i for i, x in enumerate(p['kind'].tolist()) if x == k), 0)


TASK_ERRORS: dict[str, int] = {}


def with_tasks(p: dict, g: dict, x: dict | None, rng: random.Random, vecs) -> dict:
    """Attach the prediction-head views (tasks.py) to a built person."""
    p['pidx'] = person_index(p)
    if x is None:
        return p
    try:
        raw = {**g, 'nodes': [n if n[N_KIND] != 'person' or 'none' not in (n[N_PROPS] or {}) else
                              list(n[:N_PROPS]) + [{k: v for k, v in n[N_PROPS].items() if k != 'none'}] + list(n[N_PROPS + 1:])
                              for n in g['nodes']]}
        # the "none" answers are worked out again as of each view's own date (no look-ahead)
        out = T.person_tasks(raw, x, rng, lambda gv, t: build_person(
            {**with_none(gv, none_said(gv, x, g.get('show') or {}, t)), **({'codes': g['codes']} if 'codes' in g else {})}, EMPTY_LAB, 'view', rng, vecs, today=t), day)
    except Exception as e:  # noqa: BLE001  one odd record must never stop a 10-epoch run: skip its prediction heads
        TASK_ERRORS[type(e).__name__] = TASK_ERRORS.get(type(e).__name__, 0) + 1
        if TASK_ERRORS[type(e).__name__] <= 3:
            print(f'[tasks] skipped {g["person"]}: {type(e).__name__}: {e}', flush=True)
        out = None
    if out:
        views = []
        for pv, R, fg in out:
            A = T.rows_to_arrays(R)
            A['_person'] = person_index(pv)
            views.append((pv, A, fg))
        p['views'] = views
    return p


class PeopleStream(torch.utils.data.IterableDataset):
    """Batches of people for one split. Each DataLoader worker reads every k-th line of every shard.
    tasks: 'all' (every person; prediction heads for people with extras), 'only' (people with extras only),
    'none' (no prediction heads)."""

    def __init__(self, dirs, split, seed, batch, mode='train', limit=None, epoch=0, vectors=None, tasks='all'):
        self.dirs, self.split, self.seed, self.batch, self.mode = dirs, split, seed, batch, mode
        self.limit, self.epoch, self.vectors, self.tasks = limit, epoch, vectors, tasks

    def __iter__(self):
        wi = torch.utils.data.get_worker_info()
        w, k = (wi.id, wi.num_workers) if wi else (0, 1)
        rng = random.Random(f'{self.seed}:{self.epoch}:{w}:{self.mode}')
        limit = -(-self.limit // k) if self.limit else None
        vecs = NameVectors(self.vectors) if self.vectors else None
        want = self.tasks != 'none' and self.mode in ('train', 'eval')
        it = iter_people(self.dirs, self.split, self.seed, w, k,
                         random.Random(f'{self.seed}:{self.epoch}') if self.mode == 'train' else None, limit,
                         extras=True, only_extras=self.tasks == 'only')
        buf: list[dict] = []
        pool: list[dict] = []
        for g, lab, x in it:
            # its own random stream: switching codes on or off leaves every other random choice as it was
            g = {**g, 'codes': thing_codes(g, CODE_STYLE, random.Random(f"{self.seed}:{self.epoch}:codes:{g['person']}")
                                           if self.mode == 'train' else None)}
            if self.mode in ('train', 'eval'):
                train = self.mode == 'train'
                show = none_show(g['person'], rng if train else None) if x and 'alg' in x else {}
                if train:
                    g = inject_negatives(g, lab, rng)
                if show:
                    g = {**with_none(g, none_said(g, x, show)), 'show': show}
            p = build_person(g, lab, self.mode, rng, vecs)
            if p is None:
                continue
            p = with_tasks(p, g, x if want else None, rng, vecs)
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


# batches carry ~100 small tensors (one per head field); the default fd-passing strategy runs out of descriptors
torch.multiprocessing.set_sharing_strategy('file_system')


def loader(dirs, split, seed, batch, mode='train', limit=None, epoch=0, workers=0, vectors=None, tasks='all'):
    ds = PeopleStream(dirs, split, seed, batch, mode, limit, epoch, vectors, tasks)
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
