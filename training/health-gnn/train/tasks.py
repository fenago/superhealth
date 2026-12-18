"""The fourteen build-50 prediction heads (gnn-build-50.md §4a "Prediction heads", §7d): time-split labels.

For a person whose shard has an extras file (converter >= 0.2.0, extras.ts: the FULL Synthea history), pick a cutoff
day per person, cut the noisy partial graph back to what was known on that day (`view`), and read what happened after
it from the extras. The model only ever sees the cut graph (phone-shaped); the extras are labels only.

  cutoff C1 = the record's last day - 365   (12-month and 90-day heads)
  cutoff C3 = the record's last day - 1095  (3-year early-risk head)

Every label rule is a small function below, so a reviewer can read exactly what each head learns. Every input a head
uses ("facts") is something the phone has (its own graph, the person's birth year, sex and coverage), never extras.

Head spec (HEADS) follows the phone runtime's .pgw header contract (export.py writes it):
  type   binary | ranking | regression | pairwise
  on     person | node | pair
  input  parts in order: person, pool, h, h_a, h_b, abs_diff, prod, item, facts
  items  a vocabulary; with item_emb the MLP runs once per item, otherwise it outputs n_items * len(outputs) item-major
  outputs [(name, kind)] with kind logit | value | log_std
"""
from __future__ import annotations

import math
import re
from datetime import date

import numpy as np

EPOCH = date(1970, 1, 1).toordinal()
YEAR = 365

# ---- vocabularies -------------------------------------------------------------------------------------------------
LAB_GROUPS: dict[str, set[str]] = {
    'cbc': {'718-7', '6690-2', '789-8', '4544-3', '777-3', '787-2', '785-6', '786-4', '788-0', '32623-1', '32207-3', '20570-8'},
    'lipid_panel': {'2093-3', '18262-6', '2085-9', '2571-8', '13457-7'},
    'metabolic_panel': {'2339-0', '2947-0', '6298-4', '2069-3', '38483-4', '6299-2', '20565-8', '49765-1', '2951-2',
                        '2823-3', '2160-0', '2345-7', '2075-0', '3094-0', '2028-9', '17861-6'},
    'a1c': {'4548-4'},
    'egfr': {'33914-3', '62238-1', '98979-8'},
    'liver_panel': {'1742-6', '1920-8', '6768-6', '1975-2', '2885-2', '1751-7', '10834-0'},
    'urinalysis': {'5799-2', '5794-3', '2514-8', '5803-2', '5802-4', '5811-5', '5804-0', '5792-7', '20454-5', '5770-3', '25428-4'},
    'urine_albumin': {'14959-1', '9318-7', '14957-5'},
    'urine_culture': {'630-4', '5769-5', '5787-7', '8247-9', '24124-0', '5821-4', '13945-1'},
    'tsh': {'3016-3', '3024-7'},
    'inr': {'6301-6', '34714-6', '5902-2'},
    'psa': {'2857-1'},
    'vitamin_b12': {'2132-9'},
    'allergy_ige': set(),  # any loinc whose name has "IgE" (see lab_group)
}
LAB_ITEMS = list(LAB_GROUPS)
_LOINC_GROUP = {c: g for g, cs in LAB_GROUPS.items() for c in cs}


def lab_group(loinc: str | None, name: str = '') -> str | None:
    if loinc and loinc in _LOINC_GROUP:
        return _LOINC_GROUP[loinc]
    if 'IgE' in (name or ''):
        return 'allergy_ige'
    return None


# guideline pairs (weak positives): medicine or condition words -> lab groups. Public, well-known monitoring pairs.
GUIDE_MED: list[tuple[re.Pattern, list[str]]] = [
    (re.compile(r'metformin', re.I), ['a1c', 'metabolic_panel', 'egfr', 'vitamin_b12']),
    (re.compile(r'insulin|glipizide|glyburide|glimepiride|sitagliptin|liraglutide|semaglutide|empagliflozin|canagliflozin|dapagliflozin', re.I), ['a1c', 'metabolic_panel']),
    (re.compile(r'statin\b|simvastatin|atorvastatin|rosuvastatin|pravastatin|lovastatin', re.I), ['lipid_panel', 'liver_panel']),
    (re.compile(r'lisinopril|enalapril|ramipril|benazepril|captopril|losartan|valsartan|irbesartan|olmesartan', re.I), ['metabolic_panel', 'egfr']),
    (re.compile(r'hydrochlorothiazide|furosemide|chlorthalidone|spironolactone|\bhctz\b', re.I), ['metabolic_panel']),
    (re.compile(r'warfarin|coumadin', re.I), ['inr']),
    (re.compile(r'levothyroxine|synthroid', re.I), ['tsh']),
]
GUIDE_COND: list[tuple[re.Pattern, list[str]]] = [
    (re.compile(r'diabet|t2dm|dm2|prediabet', re.I), ['a1c', 'lipid_panel', 'egfr', 'urine_albumin']),
    (re.compile(r'hypertens|\bhtn\b|high blood pressure', re.I), ['metabolic_panel', 'lipid_panel']),
    (re.compile(r'kidney|\bckd\b', re.I), ['egfr', 'metabolic_panel', 'urine_albumin', 'cbc']),
    (re.compile(r'hyperlipid|cholesterol|\bhld\b', re.I), ['lipid_panel']),
    (re.compile(r'anemia|anaemia', re.I), ['cbc']),
    (re.compile(r'hypothyroid', re.I), ['tsh']),
]

# lab value trajectory: measure -> (loincs, mean, std, unit conversions to the canonical unit)
TRAJ: dict[str, dict] = {
    'a1c': {'codes': {'4548-4'}, 'mean': 6.0, 'std': 1.2},
    'ldl': {'codes': {'18262-6', '13457-7'}, 'mean': 110.0, 'std': 35.0, 'conv': {'mmol': 38.67}},
    'egfr': {'codes': {'33914-3', '62238-1', '98979-8'}, 'mean': 80.0, 'std': 25.0},
    'creatinine': {'codes': {'38483-4', '2160-0'}, 'mean': 1.0, 'std': 0.4, 'conv': {'umol': 1 / 88.42}},
    'systolic_bp': {'codes': {'8480-6'}, 'mean': 125.0, 'std': 15.0, 'vital': re.compile(r'^systolic blood pressure', re.I)},
    'diastolic_bp': {'codes': {'8462-4'}, 'mean': 80.0, 'std': 10.0, 'vital': re.compile(r'^diastolic blood pressure', re.I)},
}
TRAJ_ITEMS = list(TRAJ)
_TRAJ_CODE = {c: m for m, v in TRAJ.items() for c in v['codes']}

MED_CLASS = {
    'statin': re.compile(r'statin\b|simvastatin|atorvastatin|rosuvastatin|pravastatin|lovastatin', re.I),
    'glucose': re.compile(r'metformin|insulin|glipizide|glyburide|glimepiride|sitagliptin|liraglutide|semaglutide|gliflozin', re.I),
    'acearb': re.compile(r'pril\b|sartan\b|lisinopril|losartan', re.I),
    'bp_other': re.compile(r'hydrochlorothiazide|hctz|amlodipine|metoprolol|atenolol|carvedilol|nifedipine|chlorthalidone|furosemide', re.I),
}

CARE_ITEMS: list[tuple[str, str, re.Pattern]] = [  # (item, source, pattern)
    ('flu_vaccine', 'imm', re.compile(r'influenza', re.I)),
    ('tetanus_vaccine', 'imm', re.compile(r'^td\b|tdap|dtap', re.I)),
    ('covid_vaccine', 'imm', re.compile(r'covid', re.I)),
    ('pneumococcal_vaccine', 'imm', re.compile(r'pneumococcal', re.I)),
    ('shingles_vaccine', 'imm', re.compile(r'zoster', re.I)),
    ('hpv_vaccine', 'imm', re.compile(r'\bhpv\b', re.I)),
    ('hepatitis_vaccine', 'imm', re.compile(r'hep [ab]', re.I)),
    ('childhood_vaccine', 'imm', re.compile(r'\bmmr\b|varicella|ipv|hib|rotavirus|meningococcal', re.I)),
    ('dental_cleaning', 'proc', re.compile(r'plaque and calculus|^dental care$|examination of gingivae', re.I)),
    ('depression_screening', 'proc', re.compile(r'depression screening', re.I)),
    ('anxiety_check', 'proc', re.compile(r'assessment of anxiety', re.I)),
    ('substance_use_check', 'proc', re.compile(r'substance use|drug abuse|alcohol use', re.I)),
    ('colon_screening', 'proc', re.compile(r'colonoscopy|occult blood', re.I)),
    ('cervical_screening', 'proc', re.compile(r'cytopathology.*smear|papanicolaou|cervical', re.I)),
    ('mammogram', 'proc', re.compile(r'mammogra', re.I)),
    ('bone_density', 'proc', re.compile(r'bone density|dual-energy|dxa', re.I)),
    ('medicine_review', 'proc', re.compile(r'medication reconciliation', re.I)),
    ('wellness_visit', 'enc', re.compile(r'^wellness\|', re.I)),
    ('follow_up_visit', 'enc', re.compile(r'follow-up', re.I)),
    ('check_up', 'enc', re.compile(r'\|encounter for check up', re.I)),
]
CARE_NAMES = [c[0] for c in CARE_ITEMS]

RISK_ITEMS = ['diabetes', 'kidney_disease', 'high_blood_pressure']
RISK_RE = {
    'diabetes': re.compile(r'^diabetes mellitus type 2$|^diabetes$|disorder of kidney due to diabetes|diabetic', re.I),
    'kidney_disease': re.compile(r'chronic kidney disease|end-stage renal', re.I),
    'high_blood_pressure': re.compile(r'hypertension', re.I),
}
VISIT_TYPES = ['primary_care', 'urgent_care', 'er', 'telehealth', 'hospital_stay']
ENC_TYPE = {'ambulatory': 'primary_care', 'wellness': 'primary_care', 'outpatient': 'primary_care',
            'urgentcare': 'urgent_care', 'emergency': 'er', 'virtual': 'telehealth', 'inpatient': 'hospital_stay'}
WHERE_ITEMS = ['primary_care', 'urgent_care', 'telehealth', 'er']
FACT_KINDS = ['a1c_result', 'blood_pressure', 'cholesterol_result', 'kidney_result', 'medicine_list', 'condition_list',
              'coverage', 'recent_visits']
GOAL_ACTIONS = ['more_visits', 'regular_refills', 'new_test', 'new_medicine', 'care_plan', 'telehealth_visit']
PAYERS = ['none_or_unknown', 'medicare', 'medicaid', 'dual', 'private']
PCTX = ['age_100', 'sex_f'] + [f'payer:{p}' for p in PAYERS] + ['log_meds', 'log_conditions', 'log_visits', 'log_labs']
INJURY = re.compile(r'fracture|laceration|sprain|concussion|injury|burn|bite|dental|tooth|teeth|gingiv|caries|pregnan|'
                    r'miscarriage|employment|education|housing|abuse|violence|criminal|stress|isolation|'
                    r'labor force|unemploy|transport|received|misuses|risk activity|reports of|body mass index|'
                    r'medication review', re.I)

# ---- head specs (the phone's .pgw contract; export.py writes them as header.heads) ---------------------------------
OUT_LOGIT = ('p', 'logit')
HEADS: dict[str, dict] = {
    'missing_labs': dict(type='ranking', on='person', input=['person', 'pool', 'facts'], items=LAB_ITEMS, item_emb=False,
                         facts=PCTX, outputs=[OUT_LOGIT],
                         note='which lab tests the record should have and lacks; rank only groups not done in the last 12 months',
                         phrasing='"you may be due for ..."; offer the lab-test price, never say the result'),
    'lab_trajectory': dict(type='regression', on='person', input=['person', 'pool', 'item', 'facts'], items=TRAJ_ITEMS,
                           item_emb=True, facts=['last_z', 'days_since_last', 'slope_z', 'has_slope', 'n_values',
                                                 'horizon', 'on_statin', 'on_glucose_med', 'on_ace_arb', 'on_bp_other'],
                           outputs=[('next_z', 'value'), ('log_std', 'log_std')], z=1.2816,
                           scale={m: [v['mean'], v['std']] for m, v in TRAJ.items()},
                           note='next value = mean + std * next_z; 80% interval = next_z +- z * exp(log_std)'),
    'next_care_step': dict(type='ranking', on='person', input=['person', 'pool', 'facts'], items=CARE_NAMES,
                           item_emb=False, facts=PCTX, outputs=[OUT_LOGIT],
                           phrasing='"people like you often have this next"; a reminder to ask, never an order'),
    'er_visit_12m': dict(type='binary', on='person', input=['person', 'pool', 'facts'], facts=PCTX, outputs=[OUT_LOGIT],
                         phrasing='never show the number; only "a primary care visit could help"'),
    'early_risk_3y': dict(type='binary', on='person', input=['person', 'pool', 'facts'], items=RISK_ITEMS, item_emb=False,
                          facts=PCTX, outputs=[OUT_LOGIT],
                          phrasing='"worth asking your doctor about a test"; never a diagnosis; only for people without the condition'),
    'medicine_savings': dict(type='regression', on='node', kinds=['medicine'],
                             input=['h', 'person', 'facts'],
                             facts=[f'payer:{p}' for p in PAYERS] + ['days_on_medicine', 'brand_name'],
                             outputs=[('oop_month', 'value'), ('big_savings', 'logit')],
                             scale={'oop_month': [3.0, 1.5]},
                             note='oop_month = expm1(3 + 1.5 * value) dollars/month the person pays; savings = that minus the app price file'),
    'refill_gap': dict(type='binary', on='node', kinds=['medicine'], input=['h', 'person', 'facts'],
                       facts=[f'payer:{p}' for p in PAYERS] + ['days_on_medicine', 'brand_name'],
                       outputs=[('gap_90d', 'logit'), ('days_to_gap', 'value')], scale={'days_to_gap': [0.0, 6.0]},
                       note='days_to_gap = expm1(6 * value), trained with censoring at 365 days'),
    'side_effect': dict(type='pairwise', on='pair', a_kinds=['medicine'], b_kinds=['condition', 'symptom'],
                        input=['h_a', 'h_b', 'prod', 'facts'],
                        facts=['days_after_start', 'b_is_symptom', 'comention', 'stated_reason'], outputs=[OUT_LOGIT],
                        phrasing='"ask your doctor or pharmacist if it could be related"; never "side effect of"'),
    'cost_of_care': dict(type='regression', on='person', input=['person', 'pool', 'item', 'facts'], items=VISIT_TYPES,
                       item_emb=True, facts=[f'payer:{p}' for p in PAYERS] + ['age_100'],
                       outputs=[('log_cost', 'value'), ('log_std', 'log_std')], z=1.2816, scale={'log_cost': [4.0, 1.5]},
                       note='out-of-pocket dollars = expm1(4 + 1.5 * log_cost); labs are not costed in Synthea'),
    'next_question': dict(type='ranking', on='person', input=['person', 'pool', 'item', 'facts'], items=FACT_KINDS,
                          item_emb=True, facts=PCTX, outputs=[('value_of_info', 'value')],
                          note='expected drop in the other heads\' loss if this fact were added; ask the top one'),
    'repeat_too_soon': dict(type='binary', on='node', kinds=['lab_result'], input=['h', 'person', 'facts'],
                            facts=['log_days_since_same_test', 'has_earlier_same_test'], outputs=[OUT_LOGIT],
                            phrasing='"ask if you need it again"'),
    'oop_year': dict(type='regression', on='person', input=['person', 'pool', 'facts'],
                       facts=[f'payer:{p}' for p in PAYERS] + ['age_100'],
                       outputs=[('log_total', 'value'), ('log_std', 'log_std'), ('first_quarter_share', 'value'),
                                ('deductible_month', 'value')],
                       z=1.2816, scale={'log_total': [6.0, 2.0]},
                       note='dollars = expm1(6 + 2 * log_total); deductible_month * 12 = months until the plan starts '
                            'paying (>= 12: not this year; insured people only; Synthea applies plan deductibles but does '
                            'not export them, so the label is the first payer-paid visit after a patient-paid one)'),
    'helped_reach_goal': dict(type='ranking', on='person', input=['person', 'pool', 'item', 'facts'], items=GOAL_ACTIONS,
                         item_emb=True, facts=['above_bp_goal', 'above_a1c_goal', 'last_sbp_z', 'last_a1c_z'],
                         outputs=[OUT_LOGIT],
                         phrasing='"people with your pattern often..."; never medical advice'),
    'where_to_go': dict(type='ranking', on='node', kinds=['condition', 'symptom'], input=['h', 'person', 'facts'],
                        items=WHERE_ITEMS, item_emb=False, facts=PCTX, outputs=[OUT_LOGIT], norm='softmax',
                        phrasing='911 / emergency rules are hard-coded in the app and always win; this only orders '
                                 'non-emergency options'),
    # v51: is a medicine or condition still current, when the record never wrote an end? Free text rarely says "I
    # stopped"; the input view has every end date blanked (the answer), so the head reads it from timing and context.
    'still_current': dict(type='binary', on='node', kinds=['medicine', 'condition', 'symptom'], input=['h', 'person', 'facts'],
                          facts=['log_days_since_first', 'log_days_since_last', 'has_last', 'log_mentions', 'is_medicine'],
                          outputs=[OUT_LOGIT],
                          phrasing='a question to the person ("Still taking this?"), never a change to the record'),
}
HEAD_NAMES = list(HEADS)


def n_out(spec) -> int:
    k = len(spec['outputs'])
    return k * len(spec['items']) if spec.get('items') and not spec.get('item_emb') else k


def n_targets(name) -> int:
    """Columns of the per-row target matrix."""
    s = HEADS[name]
    K = len(s.get('items') or [])
    return {'missing_labs': 2 * K, 'lab_trajectory': 2, 'next_care_step': 2 * K, 'er_visit_12m': 2,
            'early_risk_3y': K, 'medicine_savings': 2, 'refill_gap': 3, 'side_effect': 1, 'cost_of_care': 1,
            'next_question': 1, 'repeat_too_soon': 1, 'oop_year': 3, 'helped_reach_goal': 1, 'where_to_go': K,
            'still_current': 1}[name]


def n_weights(name) -> int:
    s = HEADS[name]
    K = len(s.get('items') or [])
    return {'missing_labs': K, 'next_care_step': K, 'early_risk_3y': K, 'where_to_go': 1, 'medicine_savings': 2,
            'refill_gap': 2, 'oop_year': 2}.get(name, 1)


# ---- small helpers -------------------------------------------------------------------------------------------------
def ep2ord(d):
    return None if d is None else d + EPOCH


def fold(s: str) -> str:
    return ' '.join(re.sub(r'[^a-z0-9]+', ' ', (s or '').lower()).split())


def payer_type(names: list[str]) -> str:
    t = ' '.join(names).lower()
    if not t:
        return 'none_or_unknown'
    if 'dual' in t:
        return 'dual'
    if 'medicaid' in t:
        return 'medicaid'
    if 'medicare' in t:
        return 'medicare'
    if 'no_insurance' in t:
        return 'none_or_unknown'
    return 'private'


def onehot(x, vocab):
    return [1.0 if x == v else 0.0 for v in vocab]


VITAL_RE = re.compile(r'^([^:]+):\s*(-?\d+(?:\.\d+)?)')


# ---- the time-cut view of a graph ----------------------------------------------------------------------------------
def view(g: dict, cut: int, day) -> dict:
    """The graph as the phone would have held it on `cut` (ordinal day): nodes first seen later are gone, last-seen
    and end dates are clamped, edges and passages after the cut are gone."""
    iso = date.fromordinal(cut).isoformat()
    nodes, keep = [], set()
    for n in g['nodes']:
        f = day(n[7])
        if f is not None and f > cut:
            continue
        n = list(n)
        last = day(n[8])
        if last is not None and last > cut:
            n[8] = iso
            if isinstance(n[12], dict) and n[12].get('clinical_status') in ('resolved', 'inactive'):
                n[12] = {**n[12], 'clinical_status': 'active'}
        e = day(n[9])
        if e is not None and e > cut:
            n[9] = None
        nodes.append(n)
        keep.add(n[0])
    edges = [e for e in g['edges'] if e[1] in keep and e[3] in keep and not ((day(e[7]) or 0) > cut)]
    passages = [p for p in g['passages'] if not ((day(p[3]) or 0) > cut)]
    pk = {p[0] for p in passages}
    return {'person': g['person'], 'nodes': nodes, 'edges': edges, 'proofs': [],
            'passages': passages, 'mentions': [m for m in g['mentions'] if m[1] in pk and m[0] in keep]}


STATE_SHARE = 0.5  # people who also get the blanked view (one more build each)


def state_view(gv: dict) -> dict:
    """A view with the answer taken out: no end dates, no resolved status, no link end dates on medicines and
    conditions. What is left is what a phone holding only notes has: when a thing was first and last mentioned."""
    nodes, hide = [], set()
    for n in gv['nodes']:
        if n[2] in ('medicine', 'condition'):
            n = list(n)
            n[9] = None
            if isinstance(n[12], dict) and n[12].get('clinical_status') in ('resolved', 'inactive'):
                n[12] = {**n[12], 'clinical_status': 'active'}
            hide.add(n[0])
        nodes.append(n)
    edges = []
    for e in gv['edges']:
        if (e[1] in hide or e[3] in hide) and len(e) > 8 and e[8] is not None:
            e = list(e)
            e[8] = None
        edges.append(e)
    return {**gv, 'nodes': nodes, 'edges': edges}


# ---- per-person facts the phone has --------------------------------------------------------------------------------
class ViewInfo:
    """What the heads read off a built view (same node order as data.build_person)."""

    def __init__(self, gv: dict, p: dict, cut: int, birth: int | None, sex: str, day):
        self.cut = cut
        nodes = [n for n in gv['nodes'] if not n[10]]
        self.nodes = nodes
        self.idx = {n[0]: i for i, n in enumerate(nodes)}
        thing_of = {e[1]: e[3] for e in gv['edges'] if e[2] == 'is'}
        self.thing = thing_of
        byid = {n[0]: n for n in nodes}
        self.byid = byid
        self.person = next((i for i, n in enumerate(nodes) if n[2] == 'person' and n[1] == 'record'
                            and n[3] == f'people:{gv["person"]}'), next((i for i, n in enumerate(nodes) if n[2] == 'person'), 0))
        self.day = day
        rec = lambda k: [i for i, n in enumerate(nodes) if n[1] == 'record' and n[2] == k]  # noqa: E731
        self.meds = rec('medicine')
        self.conds = [i for i, n in enumerate(nodes) if n[1] == 'record' and n[2] in ('condition', 'symptom')]
        self.visits = rec('visit')
        self.labs = rec('lab_result')
        self.vitals = rec('vital')
        cov = [n[4] for n in nodes if n[2] in ('insurance', 'coverage')]
        self.payer = payer_type(cov)
        age = (cut - birth) / 365.25 / 100 if birth else 0.4
        self.pctx = [age, 1.0 if sex == 'F' else 0.0] + onehot(self.payer, PAYERS) + [
            math.log1p(len(x)) / 5 for x in (self.meds, self.conds, self.visits, self.labs)]
        self.payer5 = onehot(self.payer, PAYERS)
        self.age = age
        self.med_names = ' | '.join(nodes[i][4] or '' for i in self.meds)
        self.cond_names = ' | '.join(nodes[i][4] or '' for i in self.conds)
        # measure values (canonical units) and lab groups by day
        self.values: dict[str, list[tuple[int, float]]] = {m: [] for m in TRAJ}
        self.lab_rows = []  # (node index, group, day)
        for i in self.labs:
            n = nodes[i]
            t = byid.get(thing_of.get(n[0], ''))
            code = t[6] if t and t[5] == 'loinc' else None
            d = day(n[7])
            grp = lab_group(code, t[4] if t else '')
            if grp and d:
                self.lab_rows.append((i, grp, d))
            m = _TRAJ_CODE.get(code or '')
            v = (n[12] or {}).get('value') if isinstance(n[12], dict) else None
            if m and d and isinstance(v, (int, float)):
                unit = str((n[12] or {}).get('unit') or '').lower()
                for k, f in TRAJ[m].get('conv', {}).items():
                    if k in unit:
                        v = v * f
                self.values[m].append((d, float(v)))
        for i in self.vitals:
            n = nodes[i]
            mm = VITAL_RE.match(n[4] or '')
            d = day(n[7])
            if not mm or not d:
                continue
            for m in ('systolic_bp', 'diastolic_bp'):
                if TRAJ[m]['vital'].match(mm.group(1).strip()):
                    self.values[m].append((d, float(mm.group(2))))
        for v in self.values.values():
            v.sort()
        self.med_flags = [1.0 if r.search(self.med_names) else 0.0 for r in MED_CLASS.values()]

    def med_code(self, i):
        t = self.byid.get(self.thing.get(self.nodes[i][0], ''))
        return t[6] if t and t[5] == 'rxnorm' else None


def fact_groups(vi: ViewInfo) -> np.ndarray:
    """Node -> FACT_KINDS index (-1 none): what `next_question` hides to measure a fact's value."""
    gid = np.full(len(vi.nodes), -1, np.int64)
    k = {n: i for i, n in enumerate(FACT_KINDS)}
    for i, grp, _ in vi.lab_rows:
        if grp == 'a1c':
            gid[i] = k['a1c_result']
        elif grp == 'lipid_panel':
            gid[i] = k['cholesterol_result']
        elif grp in ('egfr', 'metabolic_panel', 'urine_albumin'):
            gid[i] = k['kidney_result']
    for i in vi.vitals:
        if re.match(r'^(systolic|diastolic) blood pressure', vi.nodes[i][4] or '', re.I):
            gid[i] = k['blood_pressure']
    for i, n in enumerate(vi.nodes):
        if n[2] in ('medicine', 'supplement'):
            gid[i] = k['medicine_list']
        elif n[2] in ('condition', 'symptom'):
            gid[i] = k['condition_list']
        elif n[2] in ('coverage', 'insurance'):
            gid[i] = k['coverage']
        elif n[2] in ('visit', 'visit_summary') and n[1] == 'record' and (vi.day(n[7]) or 0) > vi.cut - 365:
            gid[i] = k['recent_visits']
    return gid


# ---- the extras, indexed -------------------------------------------------------------------------------------------
class History:
    def __init__(self, x: dict):
        self.x = x
        self.end = ep2ord(x['end'])
        self.birth = ep2ord(x['birth'])
        self.sex = x['sex']
        o = ep2ord
        self.enc = [(o(e[0]), e[1], e[2], e[3], e[4], e[5], e[6]) for e in x['enc'] if e[0] is not None]
        self.med = [(o(m[0]), o(m[1]), m[2], m[3], m[4], m[5], m[6], m[7], m[8]) for m in x['med'] if m[0] is not None]
        self.cond = [(o(c[0]), o(c[1]), c[2], c[3]) for c in x['cond'] if c[0] is not None]
        self.labn = x.get('labn', {})
        self.lab = [(o(r[0]), lab_group(r[1], self.labn.get(r[1], '')), r[1], r[2]) for r in x['lab'] if r[0] is not None]
        self.vit = [(o(r[0]), r[1], r[2]) for r in x['vit'] if r[0] is not None]
        self.imm = [(o(r[0]), r[1], r[2]) for r in x['imm'] if r[0] is not None]
        self.proc = [(o(r[0]), r[1], r[2], r[3]) for r in x['proc'] if r[0] is not None]
        self.plan = [(o(r[0]), o(r[1]), r[2], r[3]) for r in x['plan'] if r[0] is not None]

    def onset(self, rx: re.Pattern) -> int | None:
        ds = [c[0] for c in self.cond if rx.search(c[2])]
        return min(ds) if ds else None

    def conds_at(self, d):
        return [c[2] for c in self.cond if c[0] <= d and (c[1] is None or c[1] >= d)]

    def meds_at(self, d):
        return [m[3] for m in self.med if m[0] <= d and (m[1] is None or m[1] >= d)]

    def coverage(self, code, at):
        """The continuous run of a medicine's rows (gaps <= 30 days joined) that covers `at`: (start, end|None)."""
        rows = sorted(((m[0], m[1]) for m in self.med if m[2] == code), key=lambda r: (r[0], r[1] if r[1] is not None else 10 ** 9))
        run = None
        for s, e in rows:
            if run and s <= (run[1] if run[1] is not None else s) + 30:
                run = (run[0], None if e is None or run[1] is None else max(run[1], e))
            else:
                if run and run[0] <= at and (run[1] is None or run[1] >= at):
                    return run
                run = (s, e)
        if run and run[0] <= at and (run[1] is None or run[1] >= at):
            return run
        return None

    def oop(self, lo, hi):
        """Out-of-pocket dollars in (lo, hi]: encounters (claim minus payer) + medicines prorated by days."""
        t = sum(max(0.0, e[3] - e[4]) for e in self.enc if lo < e[0] <= hi)
        for m in self.med:
            s, e = m[0], m[1] if m[1] is not None else max(m[0] + 30, hi)
            ov = min(e, hi) - max(s, lo)
            if ov > 0:
                t += max(0.0, m[7] - m[5]) * ov / max(1, e - s)
        return t


# ---- labels --------------------------------------------------------------------------------------------------------
def typical_interval(grp: str, conds: list[str], meds: list[str]) -> int:
    c, m = ' '.join(conds).lower(), ' '.join(meds).lower()
    diab = bool(re.search(r'diabet', c))
    ckd = 'kidney' in c
    if grp == 'a1c':
        return 90 if diab else 365
    if grp == 'lipid_panel':
        return 180 if MED_CLASS['statin'].search(m) else 365
    if grp in ('metabolic_panel', 'egfr'):
        return 90 if ckd else 180 if (MED_CLASS['acearb'].search(m) or diab or 'hydrochlorothiazide' in m) else 365
    if grp == 'cbc':
        return 90 if ('anemia' in c or ckd) else 365
    if grp == 'tsh':
        return 180 if 'levothyroxine' in m else 365
    if grp == 'urine_albumin':
        return 365
    if grp == 'liver_panel':
        return 365
    return 0  # not judged


def person_tasks(g: dict, x: dict, rng, build, day, max_rows: int = 32) -> list[tuple[dict, dict]] | None:
    """-> [(built view, {head: rows})] for the C1 view and (if eligible) the C3 view. `build(gv, today)` builds the
    model inputs of a view (data.build_person in 'view' mode). Rows per head: dict of lists g/a/b/item/f/y/w."""
    H = History(x)
    if H.end is None or H.birth is None:
        return None
    out = []
    C1 = H.end - YEAR
    if C1 - H.birth < 365 or not any(e[0] <= C1 for e in H.enc):
        return None
    gv = view(g, C1, day)
    p = build(gv, C1)
    if p is None:
        return None
    vi = ViewInfo(gv, p, C1, H.birth, H.sex, day)
    R = {h: {k: [] for k in ('a', 'b', 'item', 'f', 'y', 'w')} for h in HEADS}

    def add(h, a=-1, b=-1, item=-1, f=(), y=(), w=(1.0,)):
        r = R[h]
        r['a'].append(a); r['b'].append(b); r['item'].append(item); r['f'].append(list(f)); r['y'].append(list(y))
        r['w'].append(list(w))

    P = vi.person
    lo, hi = C1, C1 + YEAR
    # 1. missing labs
    recent = {grp for _, grp, d in vi.lab_rows if d > C1 - YEAR}
    future = {r[1] for r in H.lab if r[1] and lo < r[0] <= hi}
    guide = set()
    for rx, gs in GUIDE_MED:
        if rx.search(vi.med_names):
            guide.update(gs)
    for rx, gs in GUIDE_COND:
        if rx.search(vi.cond_names):
            guide.update(gs)
    add('missing_labs', a=P, f=vi.pctx, y=[1.0 if k in future else 0.0 for k in LAB_ITEMS]
        + [1.0 if k in guide else 0.0 for k in LAB_ITEMS], w=[0.0 if k in recent else 1.0 for k in LAB_ITEMS])
    # 2. lab trajectory
    truth = {m: [] for m in TRAJ}
    for d, grp, code, v in H.lab:
        m = _TRAJ_CODE.get(code)
        if m and v is not None and lo < d <= hi:
            truth[m].append((d, v))
    for d, code, v in H.vit:
        m = _TRAJ_CODE.get(code)
        if m and lo < d <= hi:
            truth[m].append((d, v))
    for mi, m in enumerate(TRAJ_ITEMS):
        vs, ts = vi.values[m], sorted((t for t in truth[m] if t[1] is not None), key=lambda t: t[0])
        if not vs or not ts:
            continue
        mu, sd = TRAJ[m]['mean'], TRAJ[m]['std']
        last_d, last = vs[-1]
        slope = (last - vs[-2][1]) / sd if len(vs) > 1 else 0.0
        td, tv = ts[0]
        add('lab_trajectory', a=P, item=mi,
            f=[(last - mu) / sd, math.log1p(max(0, C1 - last_d)) / 6, max(-3, min(3, slope)), float(len(vs) > 1),
               math.log1p(len(vs)) / 3, math.log1p(td - C1) / 6] + vi.med_flags,
            y=[(tv - mu) / sd, (last - mu) / sd])
    # 3. next care step
    ev = []
    for d, desc, _ in H.imm:
        ev.append((d, 'imm', desc))
    for d, desc, _, _ in H.proc:
        ev.append((d, 'proc', desc))
    for e in H.enc:
        ev.append((e[0], 'enc', f'{e[1]}|{e[5]}'))
    occurs, first = {}, None
    for d, src, desc in sorted(ev, key=lambda r: (r[0], str(r[1]), str(r[2]))):
        if not (lo < d <= hi):
            continue
        for ci, (name, s, rx) in enumerate(CARE_ITEMS):
            if s == src and rx.search(desc) and ci not in occurs:
                occurs[ci] = d
                if first is None:
                    first = ci
    add('next_care_step', a=P, f=vi.pctx, y=[1.0 if i in occurs else 0.0 for i in range(len(CARE_ITEMS))]
        + [1.0 if i == first else 0.0 for i in range(len(CARE_ITEMS))], w=[1.0] * len(CARE_ITEMS))
    # 4. ER / hospital in 12 months (+ the full-history rule baseline: any in the year before)
    er = any(e[1] in ('emergency', 'inpatient') and lo < e[0] <= hi for e in H.enc)
    er_before = any(e[1] in ('emergency', 'inpatient') and lo - YEAR < e[0] <= lo for e in H.enc)
    add('er_visit_12m', a=P, f=vi.pctx, y=[float(er), float(er_before)])
    # 6, 7. medicine savings and refill gaps (record medicine nodes with an RxNorm code, active at the cut)
    n_med = 0
    for i in vi.meds:
        code = vi.med_code(i)
        if not code:
            continue
        rows = [m for m in H.med if m[2] == code]
        if not any(m[0] <= C1 and (m[1] is None or m[1] > C1) for m in rows):
            continue
        n = vi.nodes[i]
        f0 = day(n[7])
        f = vi.payer5 + [math.log1p(max(0, C1 - f0)) / 8 if f0 else 0.0, 1.0 if '[' in (n[4] or '') else 0.0]
        oop = days = 0.0
        for m in rows:
            s, e = m[0], m[1] if m[1] is not None else hi
            ov = min(e, hi) - max(s, lo)
            if ov > 0:
                oop += max(0.0, m[7] - m[5]) * ov / max(1, e - s)
                days += ov
        if days >= 30:
            om = oop / (days / 30.44)
            add('medicine_savings', a=i, f=f, y=[(math.log1p(om) - 3) / 1.5, float(om >= 30)], w=[1.0, 1.0])
        run = H.coverage(code, C1)
        if run and C1 - run[0] >= 60:  # chronic: covered at least 60 days before the cut
            end = run[1]
            gap = end is not None and end <= C1 + 90
            dd = (end - C1) if end is not None else 999
            cens = 1.0 if dd > 365 else 0.0
            add('refill_gap', a=i, f=f, y=[float(gap), math.log1p(min(dd, 365)) / 6, cens], w=[1.0, 1.0])
        n_med += 1
        if n_med >= max_rows:
            break
    # 8. possible side effect (timing + exclusions; Synthea has no adverse-event model, see README)
    reason_of = {}
    for m in H.med:
        if m[8]:
            reason_of.setdefault(m[2], set()).add(fold(m[8]))
    onset = {}
    for c in H.cond:
        k = fold(c[2])
        onset[k] = min(onset.get(k, c[0]), c[0])
    stated = {(e[1], e[3]) for e in gv['edges'] if e[2] == 'for'}
    pas = {}
    for mm in gv['mentions']:
        pas.setdefault(mm[0], set()).add(mm[1])
    pairs = []
    for i in vi.meds:
        code = vi.med_code(i)
        ms = day(vi.nodes[i][7])
        if not code or not ms:
            continue
        starts = [m[0] for m in H.med if m[2] == code]
        if not starts or min(starts) < ms - 31:  # only medicines whose first start the view shows
            continue
        s0 = min(starts)
        for j in vi.conds:
            nj = vi.nodes[j]
            k = fold(nj[4])
            on = onset.get(k)
            if on is None:
                continue
            dt = on - s0
            if not (-180 <= dt <= 180):
                continue
            pos = (1 <= dt <= 90 and k not in reason_of.get(code, set()) and not INJURY.search(nj[4] or '')
                   and not RISK_RE['high_blood_pressure'].search(nj[4] or ''))
            com = bool(pas.get(vi.nodes[i][0], set()) & pas.get(nj[0], set()))
            pairs.append((i, j, [math.copysign(math.log1p(abs(dt)), dt) / 6, float(nj[2] == 'symptom'), float(com),
                                 float((vi.nodes[i][0], nj[0]) in stated)], float(pos)))
    rng.shuffle(pairs)
    for i, j, f, y in pairs[:max_rows]:
        add('side_effect', a=i, b=j, f=f, y=[y])
    # 9. visit cost by type (the person's out-of-pocket per visit, two years back and one forward)
    by = {}
    for e in H.enc:
        t = ENC_TYPE.get(e[1])
        if t and lo - 2 * YEAR < e[0] <= hi:
            by.setdefault(t, []).append(max(0.0, e[3] - e[4]))
    for ti, t in enumerate(VISIT_TYPES):
        if t in by:
            add('cost_of_care', a=P, item=ti, f=vi.payer5 + [vi.age],
                y=[(math.log1p(float(np.mean(by[t]))) - 4) / 1.5])
    # 13. next question: one fact kind present in this view (its value is measured on the GPU)
    fg = fact_groups(vi)
    present = sorted(set(int(k) for k in fg if k >= 0))
    if present:
        add('next_question', a=P, item=present[rng.randrange(len(present))], f=vi.pctx, y=[0.0])
    # 14. test repeated too soon
    n14 = 0
    hist = {}
    for d, grp, _, _ in H.lab:
        if grp:
            hist.setdefault(grp, set()).add(d)
    hist = {k: sorted(v) for k, v in hist.items()}
    seen_view: dict[str, list[int]] = {}
    for i, grp, d in sorted(vi.lab_rows, key=lambda r: r[2]):
        prev_view = seen_view.get(grp)
        seen_view.setdefault(grp, []).append(d)
        ds = hist.get(grp)
        if not ds or n14 >= max_rows:
            continue
        near = min(ds, key=lambda z: abs(z - d))
        if abs(near - d) > 31:
            continue
        earlier = [z for z in ds if z < near]
        if not earlier:
            continue
        typ = typical_interval(grp, H.conds_at(near), H.meds_at(near))
        if not typ:
            continue
        gap = near - earlier[-1]
        vg = d - prev_view[-1] if prev_view else 0
        add('repeat_too_soon', a=i, f=[math.log1p(max(0, vg)) / 6, float(bool(prev_view))], y=[float(gap < 0.5 * typ)])
        n14 += 1
    # 15. yearly out-of-pocket
    tot = H.oop(lo, hi)
    q1 = H.oop(lo, lo + 91)
    # deductible reached: the first visit in the year the payer pays for, after the person paid one in full
    yr = sorted((e for e in H.enc if lo < e[0] <= hi and e[3] > 0), key=lambda e: e[0])
    insured = vi.payer != 'none_or_unknown' and any(e[4] > 0 for e in H.enc if e[0] <= hi)
    dm, paid_self = 1.0, False
    for e in yr:
        if e[4] <= 0.01:
            paid_self = True
        elif paid_self:
            dm = min(1.0, (e[0] - lo) / 365)
            break
    else:
        dm = 0.0 if yr and not paid_self else 1.0
    add('oop_year', a=P, f=vi.payer5 + [vi.age],
        y=[(math.log1p(tot) - 6) / 2, q1 / tot if tot > 0 else 0.25, dm], w=[1.0, float(insured)])
    # 16. what helped people like you reach goal
    sbp, dbp, a1c = vi.values['systolic_bp'], vi.values['diastolic_bp'], vi.values['a1c']
    above_bp = bool(sbp and dbp and (sbp[-1][1] >= 140 or dbp[-1][1] >= 90))
    above_a1c = bool(a1c and a1c[-1][1] >= 7.0)
    if above_bp or above_a1c:
        ok = True
        if above_bp:
            bpd = {}
            for d, code, v in H.vit:
                if lo + 30 < d <= hi and code in ('8480-6', '8462-4'):
                    bpd.setdefault(d, {})[code] = v
            ok &= any(v.get('8480-6', 999) < 140 and v.get('8462-4', 999) < 90 for v in bpd.values())
        if above_a1c:
            ok &= any(r[2] == '4548-4' and r[3] is not None and r[3] < 7 and lo + 30 < r[0] <= hi for r in H.lab)
        w6 = C1 + 182
        visits = lambda a, b: sum(1 for e in H.enc if a < e[0] <= b and e[1] in ('ambulatory', 'wellness', 'outpatient', 'virtual'))  # noqa: E731
        chronic = [m[2] for m in H.med if m[0] <= C1 - 60 and (m[1] is None or m[1] > C1)]
        before_groups = {r[1] for r in H.lab if r[1] and C1 - YEAR < r[0] <= C1}
        before_codes = {m[2] for m in H.med if m[0] <= C1}
        taken = {
            'more_visits': visits(C1, w6) >= visits(C1 - 182, C1) + 2,
            'regular_refills': bool(chronic) and all((H.coverage(c, C1) or (0, 0))[1] is None
                                                     or (H.coverage(c, C1) or (0, 0))[1] >= w6 for c in set(chronic)),
            'new_test': any(r[1] and r[1] not in before_groups and C1 < r[0] <= w6 for r in H.lab),
            'new_medicine': any(m[2] not in before_codes and C1 < m[0] <= w6 for m in H.med),
            'care_plan': any(C1 < p_[0] <= w6 for p_ in H.plan),
            'telehealth_visit': any(e[1] == 'virtual' and C1 < e[0] <= w6 for e in H.enc),
        }
        f = [float(above_bp), float(above_a1c), (sbp[-1][1] - 125) / 15 if sbp else 0.0, (a1c[-1][1] - 6) / 1.2 if a1c else 0.0]
        for ai, a in enumerate(GOAL_ACTIONS):
            if taken[a]:
                add('helped_reach_goal', a=P, item=ai, f=f, y=[float(ok)])
    # 17. where to go: thing nodes for a problem, the visit classes used for it (escalated visits count as ER)
    encs = sorted(H.enc, key=lambda e: e[0])
    use: dict[str, list[float]] = {}
    for k, e in enumerate(encs):
        if not e[6]:
            continue
        cls = {'ambulatory': 'primary_care', 'outpatient': 'primary_care', 'wellness': 'primary_care',
               'urgentcare': 'urgent_care', 'virtual': 'telehealth', 'emergency': 'er'}.get(e[1])
        if not cls:
            continue
        if cls != 'er' and any(z[1] in ('emergency', 'inpatient') and 0 <= z[0] - e[0] <= 7 for z in encs[k + 1:k + 6]):
            cls = 'er'
        use.setdefault(fold(e[6]), [0.0] * 4)[WHERE_ITEMS.index(cls)] += 1
    n17 = 0
    for i, n in enumerate(vi.nodes):
        if n[1] == 'thing' and n[2] in ('condition', 'symptom') and n17 < max_rows:
            u = use.get(fold(n[4]))
            if u and sum(u) > 0:
                s = sum(u)
                add('where_to_go', a=i, f=vi.pctx, y=[v / s for v in u], w=[min(1.0, s / 3)])
                n17 += 1
    out.append((p, R, fg))

    # 18. still current (v51): the C1 view with every end blanked, so nothing in the input says "ended"
    if rng.random() < STATE_SHARE:
        sv = state_view(gv)
        ps = build(sv, C1)
        if ps is not None:
            vs = ViewInfo(sv, ps, C1, H.birth, H.sex, day)
            RS = {h: {k: [] for k in ('a', 'b', 'item', 'f', 'y', 'w')} for h in HEADS}
            rs = RS['still_current']
            # notes that name the thing (or are the record's own text): the same as the phone's passagesOf of the
            # record and of its thing (learn-facts.ts still_current)
            sens = {pp[0] for pp in sv['passages'] if len(pp) > 5 and pp[5]}
            nm: dict = {}
            for pp in sv['passages']:
                if pp[0] not in sens:
                    nm.setdefault(pp[1], set()).add(pp[0])
            for mm in sv['mentions']:
                if mm[1] not in sens:
                    nm.setdefault(mm[0], set()).add(mm[1])
            thing = {e[1]: e[3] for e in sv['edges'] if e[2] == 'is'}
            rows = []
            for i in vs.meds + vs.conds:
                n = vs.nodes[i]
                f0, l0 = day(n[7]), day(n[8])
                if not f0 or C1 - f0 < 30:
                    continue
                if n[2] == 'medicine':
                    code = vs.med_code(i)
                    if not code:
                        continue
                    y = any(m[2] == code and m[0] <= C1 and (m[1] is None or m[1] > C1) for m in H.med)
                else:
                    k = fold(n[4])
                    hit = [c for c in H.cond if fold(c[2]) == k and c[0] <= C1]
                    if not hit:
                        continue
                    y = any(c[1] is None or c[1] > C1 for c in hit)
                rows.append((i, [math.log1p(C1 - f0) / 8, math.log1p(max(0, C1 - l0)) / 6 if l0 else 0.0, float(bool(l0)),
                                 math.log1p(len(nm.get(n[0], set()) | nm.get(thing.get(n[0]), set()))) / 3, float(n[2] == 'medicine')], float(y)))
            rng.shuffle(rows)
            for i, f, y in rows[:max_rows]:
                rs['a'].append(i); rs['b'].append(-1); rs['item'].append(-1); rs['f'].append(f); rs['y'].append([y])
                rs['w'].append([1.0])
            if rows:
                out.append((ps, RS, np.full(ps['n'], -1, np.int64)))

    # 5. early risk (C3 view)
    C3 = H.end - 3 * YEAR
    if C3 - H.birth >= 18 * 365 and any(e[0] <= C3 for e in H.enc):
        ys, ws = [], []
        for d in RISK_ITEMS:
            on = H.onset(RISK_RE[d])
            ws.append(0.0 if on is not None and on <= C3 else 1.0)
            ys.append(1.0 if on is not None and C3 < on <= H.end else 0.0)
        if sum(ws):
            gv3 = view(g, C3, day)
            p3 = build(gv3, C3)
            if p3 is not None:
                vi3 = ViewInfo(gv3, p3, C3, H.birth, H.sex, day)
                R3 = {h: {k: [] for k in ('a', 'b', 'item', 'f', 'y', 'w')} for h in HEADS}
                r = R3['early_risk_3y']
                r['a'].append(vi3.person); r['b'].append(-1); r['item'].append(-1); r['f'].append(vi3.pctx)
                r['y'].append(ys); r['w'].append(ws)
                out.append((p3, R3, np.full(p3['n'], -1, np.int64)))
    return out


def rows_to_arrays(R: dict) -> dict:
    """Head rows -> numpy (fixed widths per head)."""
    out = {}
    for h, r in R.items():
        n = len(r['a'])
        nf = len(HEADS[h]['facts'])
        out[h] = dict(a=np.array(r['a'], np.int64), b=np.array(r['b'], np.int64), item=np.array(r['item'], np.int64),
                      f=np.array(r['f'], np.float32).reshape(n, nf), y=np.array(r['y'], np.float32).reshape(n, n_targets(h)),
                      w=np.array(r['w'], np.float32).reshape(n, n_weights(h)))
    return out
