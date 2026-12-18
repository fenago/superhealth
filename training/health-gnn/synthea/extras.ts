/**
 * Label file for the nine build-50 prediction heads (gnn-build-50.md §4a "Prediction heads", §5): one person's
 * FULL Synthea history (before noise and before the partial-record cut), as a compact, time-stamped event log.
 *
 * These are training labels only. They are never graph rows and never reach the phone: the model's inputs stay the
 * noisy partial graph in graphs-NNNNN; the trainer picks a cutoff day per person, masks the graph to what was known
 * before it, and reads the labels (what happened after it) from here.
 *
 * Pure: no I/O, no randomness. It reads Synthea's own rows (not the mapped rows), so it can never change the graph
 * or the noise stream: shards made with and without it are identical apart from the extra file.
 *
 * Days are integer days since 1970-01-01 (UTC). Money is US dollars, rounded to cents. SNOMED codes are not kept
 * (only cleaned descriptions, as the phone names things); RxNorm and LOINC codes are kept.
 */
import type { Rec } from './csv';
import { cleanDesc, type SyntheaPerson, type SyntheaRefs } from './map';

export const EXTRAS_VERSION = 2;
// v2 (the frozen converter, every head's labels): + patient context (race, ethnicity, income, county, lifetime
// expenses/coverage), plan-year out-of-pocket and premiums (patient_expenses.csv), encounter stop day, payer and
// organization, survey and social-history observations, allergies, devices, imaging. Deductibles are not exported by
// Synthea; the trainer reads "deductible reached" from when the payer starts paying within a plan year (enc[4]).

/** Vital signs kept with values (LOINC): systolic, diastolic, BMI, weight, height. */
export const VITAL_CODES = new Set(['8480-6', '8462-4', '39156-5', '29463-7', '8302-2']);

const DAY = 86_400_000;
export const dayNum = (s: string | undefined): number | null => {
  if (!s) return null;
  const t = Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s);
  return Number.isFinite(t) ? Math.floor(t / DAY) : null;
};
const money = (s: string | undefined): number => {
  const x = Number(s);
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
};
const num = (s: string | undefined): number | null => {
  if (s == null || s === '') return null;
  const x = Number(s);
  return Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null;
};
const tag = (s: string) => (/\(([^()]+)\)\s*$/.exec(s)?.[1] ?? '').toLowerCase();

export type Extras = {
  person: string;
  v: number;
  /** last day with any encounter (the record's "today") */
  end: number | null;
  birth: number | null;
  sex: string;
  /** v2: race, ethnicity, income, county, lifetime healthcare expenses and coverage (patients.csv) */
  ctx?: { race: string; eth: string; income: number | null; county: string; spent: number; covered: number };
  /** v2: plan years [start day, payer name, out of pocket, premiums paid, covered by payer] (patient_expenses.csv) */
  exp?: (string | number | null)[][];
  /** v2: survey + social-history observations [day, loinc, number|null, text|null] */
  obs?: (string | number | null)[][];
  /** v2: allergies [start, stop|null, description, type, category] */
  alg?: (string | number | null)[][];
  /** v2: devices [start, stop|null, description] */
  dev?: (string | number | null)[][];
  /** v2: imaging [day, modality, body site] */
  img?: (string | number | null)[][];
  /** [start, end|null, payer name, payer ownership, plan ownership] */
  pay: (string | number | null)[][];
  /** [day, class, base cost, total claim cost, payer coverage, description, reason|null,
   *   v2: stop day, payer name, organization id] */
  enc: (string | number | null)[][];
  /** [start, stop|null, rxnorm, description, base cost (per dispense), payer coverage, dispenses, total cost, reason|null] */
  med: (string | number | null)[][];
  /** [start, stop|null, description, semantic tag] */
  cond: (string | number | null)[][];
  /** [day, loinc, value|null] (laboratory observations) */
  lab: (string | number | null)[][];
  /** loinc -> description, for the codes in `lab` */
  labn: Record<string, string>;
  /** [day, loinc, value] for VITAL_CODES */
  vit: (string | number | null)[][];
  /** [day, description, base cost] */
  imm: (string | number | null)[][];
  /** [day, description, base cost, reason|null] */
  proc: (string | number | null)[][];
  /** [start, stop|null, description, reason|null] */
  plan: (string | number | null)[][];
};

export function extrasOf(p: SyntheaPerson, refs: SyntheaRefs): Extras {
  const F = (k: string): Rec[] => p.files[k] ?? [];
  const r = (s: string | undefined) => (s ? cleanDesc(s) : null);
  const enc = F('encounters').map((e) => [
    dayNum(e.START),
    e.ENCOUNTERCLASS || '',
    money(e.BASE_ENCOUNTER_COST),
    money(e.TOTAL_CLAIM_COST),
    money(e.PAYER_COVERAGE),
    cleanDesc(e.DESCRIPTION || ''),
    r(e.REASONDESCRIPTION),
    dayNum(e.STOP),
    refs.payers.get(e.PAYER)?.NAME ?? null,
    e.ORGANIZATION || null,
  ]);
  let end: number | null = null;
  for (const e of enc) if (typeof e[0] === 'number' && (end == null || e[0] > end)) end = e[0];
  const lab: (string | number | null)[][] = [];
  const labn: Record<string, string> = {};
  const vit: (string | number | null)[][] = [];
  const obs: (string | number | null)[][] = [];
  for (const o of F('observations')) {
    if (o.CATEGORY === 'laboratory') {
      lab.push([dayNum(o.DATE), o.CODE, o.TYPE === 'numeric' ? num(o.VALUE) : null]);
      if (o.CODE && !labn[o.CODE]) labn[o.CODE] = o.DESCRIPTION;
    } else if (o.CATEGORY === 'vital-signs' && VITAL_CODES.has(o.CODE)) {
      const v = num(o.VALUE);
      if (v != null) vit.push([dayNum(o.DATE), o.CODE, v]);
    } else if (o.CATEGORY === 'survey' || o.CATEGORY === 'social-history') {
      const v = o.TYPE === 'numeric' ? num(o.VALUE) : null;
      obs.push([dayNum(o.DATE), o.CODE, v, v == null ? cleanDesc(o.VALUE || '').slice(0, 60) : null]);
      if (o.CODE && !labn[o.CODE]) labn[o.CODE] = o.DESCRIPTION;
    }
  }
  return {
    person: p.patient.Id,
    v: EXTRAS_VERSION,
    end,
    birth: dayNum(p.patient.BIRTHDATE),
    sex: p.patient.GENDER === 'F' ? 'F' : 'M',
    ctx: {
      race: p.patient.RACE || '',
      eth: p.patient.ETHNICITY || '',
      income: num(p.patient.INCOME),
      county: p.patient.COUNTY || '',
      spent: money(p.patient.HEALTHCARE_EXPENSES),
      covered: money(p.patient.HEALTHCARE_COVERAGE),
    },
    exp: F('patient_expenses').map((x) => [
      dayNum(x.YEAR),
      refs.payers.get(x.PAYER_ID)?.NAME ?? null,
      money(x.HEALTHCARE_EXPENSES),
      money(x.INSURANCE_COSTS),
      money(x.COVERED_COSTS),
    ]),
    obs,
    alg: F('allergies').map((a) => [dayNum(a.START), dayNum(a.STOP), cleanDesc(a.DESCRIPTION || ''), a.TYPE || '', a.CATEGORY || '']),
    dev: F('devices').map((d) => [dayNum(d.START), dayNum(d.STOP), cleanDesc(d.DESCRIPTION || '')]),
    img: F('imaging_studies').map((i) => [dayNum(i.DATE), i.MODALITY_DESCRIPTION || '', cleanDesc(i.BODYSITE_DESCRIPTION || '')]),
    pay: F('payer_transitions').map((t) => {
      const py = refs.payers.get(t.PAYER);
      return [dayNum(t.START_DATE), dayNum(t.END_DATE), py?.NAME ?? null, py?.OWNERSHIP ?? null, t.PLAN_OWNERSHIP || null];
    }),
    enc,
    med: F('medications').map((m) => [
      dayNum(m.START),
      dayNum(m.STOP),
      m.CODE,
      m.DESCRIPTION,
      money(m.BASE_COST),
      money(m.PAYER_COVERAGE),
      Number(m.DISPENSES) || 0,
      money(m.TOTALCOST),
      r(m.REASONDESCRIPTION),
    ]),
    cond: F('conditions').map((c) => [dayNum(c.START), dayNum(c.STOP), cleanDesc(c.DESCRIPTION), tag(c.DESCRIPTION)]),
    lab,
    labn,
    vit,
    imm: F('immunizations').map((v) => [dayNum(v.DATE), v.DESCRIPTION, money(v.BASE_COST)]),
    proc: F('procedures').map((x) => [dayNum(x.START), cleanDesc(x.DESCRIPTION), money(x.BASE_COST), r(x.REASONDESCRIPTION)]),
    plan: F('careplans').map((c) => [dayNum(c.START), dayNum(c.STOP), cleanDesc(c.DESCRIPTION), r(c.REASONDESCRIPTION)]),
  };
}
