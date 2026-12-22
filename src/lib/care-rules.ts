/**
 * "What is due" evaluator (Labs and Doctor promises). Pure TypeScript: no React Native, no AI, no network.
 *
 * Given what we know about a person and today's date, it lists the tests and visits from
 * src/data/care-rules.ts that apply, with a status, the last date, the next date, the facts each one fills
 * and the scores it unlocks. Sorted by clinical priority first, then by data value (how many missing facts
 * it fills, and whether it completes a score like PREVENT). Never a diagnosis: rules say what is due and why.
 *
 * Two entry points:
 * - `evaluate(person, today)`: the plain person shape (selftest, AI tools).
 * - `dueRules(f, today)`: the next-steps engine's shape (docs/architecture/next-steps-engine.md §2d).
 *
 * Minors (under 18) get nothing here: kids' care stays with the well-child picks in src/lib/insights.ts.
 */
import { getLabTest, LAB_NAMES, type LabTestId } from '@/data/lab-tests';
import { labcorpTest } from '@/lib/labcorp-ondemand';
import {
  CARE_RULES,
  COST_NOTES,
  eduFor,
  CONDITION_WORDS,
  MED_CLASS_WORDS,
  SCORES,
  type CareCondition,
  type CareFact,
  type CareRule,
  type CareTest,
  type FamilyFlag,
  type MedClass,
  type Reason,
  type RiskFlag,
  type ScoreId,
  type TestEdu,
  type Who,
} from '@/data/care-rules';

/** 'worth-knowing': genetic tests and talk-first choices (PSA), offered as information, never "due". */
export type CareStatus = 'overdue' | 'due' | 'soon' | 'ok' | 'worth-knowing';
export type Promise3 = 'Labs' | 'Doctor';

export type FactValue = { value?: number | string; date: string };

export type CarePerson = {
  age?: number;
  sex?: 'female' | 'male';
  /** Condition ids or the person's own words ("high blood pressure", "presion alta"). */
  conditions?: string[];
  /** Medicine names ("Glucophage 500 mg") or class ids ("statin"). */
  medicines?: string[];
  /** When a medicine class was started or its dose last changed (ISO date). Keyed by class or medicine name. */
  medStarts?: Record<string, string>;
  smoker?: 'never' | 'current' | 'former';
  packYears?: number;
  quitYearsAgo?: number;
  pregnant?: boolean;
  postmenopausal?: boolean;
  family?: FamilyFlag[];
  risks?: RiskFlag[];
  /** Rule ids the person asked for (genetic panel, PSA talk). */
  requested?: string[];
  /** Last time a test or rule was done, keyed by CareTest.key or rule id (ISO date). */
  lastDone?: Record<string, string>;
  /** Graph facts, keyed like CareFact (range key or catalog id; 'sbp', 'bmi'…). */
  facts?: Record<string, FactValue>;
  /** Computed scores, e.g. { 'prevent-10y': 6.2 } (percent). */
  scores?: Record<string, number>;
};

export type CareDue = {
  rule: CareRule;
  status: CareStatus;
  promise: Promise3;
  /** The test option the dates came from (or the first option when never done). */
  via: CareTest;
  lastDate?: string;
  nextDate?: string;
  feeds: CareFact[];
  unlocks: ScoreId[];
  /** Facts this would fill that are missing or stale today. */
  missingFacts: CareFact[];
  /** Scores that become complete if this is done. */
  completes: ScoreId[];
  /** Things we could not check (e.g. 'bmi' unknown for "overweight"): ask the person. */
  unsure: string[];
  sensitive: boolean;
  /** Why it fits THIS person (age, condition, medicine…): render with reasonText(r, lang). */
  reasons: Reason[];
  /** What the test is, what it tells you, how to get ready. */
  edu?: TestEdu;
  /** Cheapest cash prices from the app's own price lists (Jason Health first on a tie). Empty for visits. */
  cash: CashOption[];
  /** Where to go without insurance when there is no cash lab price. */
  costNote?: (typeof COST_NOTES)[keyof typeof COST_NOTES];
};

export type CashOption = { seller: 'jason' | 'quest' | 'labcorp'; sellerName: string; name: string; price: number; url: string; for: string };

export type ScoreReadiness = { id: ScoreId; ready: boolean; missing: CareFact[]; inAgeRange: boolean };

export type CareResult = { items: CareDue[]; minor: boolean; scores: ScoreReadiness[] };

// ---------- dates (ISO YYYY-MM-DD, UTC, no time zones) ----------

const DAY = 86_400_000;
/** A date known only to the month or year ('2024-03') reads as its first day. */
const toMs = (iso: string) => Date.parse(`${/^\d{4}$/.test(iso) ? `${iso}-01-01` : /^\d{4}-\d{2}$/.test(iso) ? `${iso}-01` : iso.slice(0, 10)}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export function addMonths(iso: string, months: number): string {
  const d = new Date(toMs(iso));
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return toIso(d.getTime());
}
const addDays = (iso: string, days: number) => toIso(toMs(iso) + days * DAY);
const maxIso = (a?: string, b?: string) => (!a ? b : !b ? a : a > b ? a : b);
/** "Soon" means due within this many days. */
export const SOON_DAYS = 60;

// ---------- words → ids ----------

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();

export function conditionsOf(words: string[] = []): Set<CareCondition> {
  const out = new Set<CareCondition>();
  for (const w of words.map(norm)) {
    for (const [id, list] of Object.entries(CONDITION_WORDS) as [CareCondition, string[]][]) {
      if (w === id || list.some((x) => w === norm(x) || (norm(x).length > 3 && w.includes(norm(x))))) out.add(id);
    }
  }
  // "prediabetes" contains "diabetes": keep it from also counting as diabetes.
  if (out.has('prediabetes') && words.every((w) => /pre-?diabet/.test(norm(w)) || !/diabet|dyabet|azucar|sik/.test(norm(w)))) out.delete('diabetes');
  return out;
}

/**
 * The setup choice "High blood sugar, prediabetes or diabetes" (and its es/ht words) doesn't say which one. When
 * that is all they said about blood sugar, the reason reads "high blood sugar", not "prediabetes" or "diabetes".
 */
const VAGUE_SUGAR = /high blood sugar|azucar alta|sik wo/;
export function vagueSugar(words: string[] = []): boolean {
  const sugar = words.map(norm).filter((w) => VAGUE_SUGAR.test(w) || /diabet|dyabet/.test(w));
  return sugar.length > 0 && sugar.every((w) => VAGUE_SUGAR.test(w));
}

export function medClassesOf(names: string[] = []): Set<MedClass> {
  const out = new Set<MedClass>();
  for (const n of names.map(norm)) {
    for (const [cls, words] of Object.entries(MED_CLASS_WORDS) as [MedClass, string[]][]) {
      if (n === cls || words.some((w) => n === w || n.split(/[\s/,+-]+/).includes(w) || (w.includes(' ') && n.includes(w)))) out.add(cls);
    }
  }
  return out;
}

/** Start date for a class: keyed by the class id, or by any medicine name in that class. */
function startOf(p: CarePerson, cls: MedClass): string | undefined {
  let best: string | undefined;
  for (const [k, v] of Object.entries(p.medStarts ?? {})) if (k === cls || medClassesOf([k]).has(cls)) best = maxIso(best, v);
  return best;
}

// ---------- facts ----------

const factDate = (p: CarePerson, f: string) => p.facts?.[f]?.date;
const factNum = (p: CarePerson, f: string): number | undefined => {
  const v = p.scores?.[f] ?? p.facts?.[f]?.value;
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};
const has = (p: CarePerson, f: string) => !!factDate(p, f) || p.scores?.[f] !== undefined;

export function scoreReadiness(p: CarePerson, extra: CareFact[] = []): ScoreReadiness[] {
  const got = (f: CareFact) => has(p, f) || extra.includes(f);
  return SCORES.map((s) => {
    const missing = s.needs.filter((f) => !got(f));
    const inAgeRange = !s.ages || (p.age !== undefined && p.age >= s.ages[0] && p.age <= s.ages[1]);
    return { id: s.id, ready: missing.length === 0 && inAgeRange, missing, inAgeRange };
  });
}

// ---------- who ----------

type Fit = { ok: boolean; unsure: string[]; reasons: Reason[] };

function fits(rule: CareRule, p: CarePerson, conds: Set<CareCondition>, meds: Set<MedClass>): Fit {
  const asked = !!p.requested?.includes(rule.id);
  if (rule.requestOnly && !asked) return { ok: false, unsure: [], reasons: [] };
  for (const w of [rule.who, ...(rule.orWho ?? [])]) {
    const f = fitsWho(w, rule, p, conds, meds, asked);
    if (f.ok) return f;
  }
  return { ok: false, unsure: [], reasons: [] };
}

function fitsWho(w: Who, rule: CareRule, p: CarePerson, conds: Set<CareCondition>, meds: Set<MedClass>, asked: boolean): Fit {
  const no: Fit = { ok: false, unsure: [], reasons: [] };
  const unsure: string[] = [];
  const reasons: Reason[] = [];
  if (w.minAge !== undefined || w.maxAge !== undefined || w.minAgeBySex) {
    if (p.age === undefined) return no;
    if (w.minAge !== undefined && p.age < w.minAge) return no;
    if (w.maxAge !== undefined && p.age > w.maxAge) return no;
    const floor = p.sex ? w.minAgeBySex?.[p.sex] : undefined;
    if (floor !== undefined && p.age < floor) return no;
  }
  if (w.sex && p.sex !== w.sex) return no;
  if (w.conditionsAny && !w.conditionsAny.some((c) => conds.has(c))) return no;
  w.conditionsAny?.filter((c) => conds.has(c)).forEach((id) => reasons.push(id === 'diabetes' || id === 'prediabetes' ? { kind: 'condition', id, sugar: vagueSugar(p.conditions) || undefined } : { kind: 'condition', id }));
  if (w.conditionsNone?.some((c) => conds.has(c))) return no;
  if (w.medsAny && !w.medsAny.some((m) => meds.has(m))) return no;
  w.medsAny?.filter((m) => meds.has(m)).forEach((id) => reasons.push({ kind: 'medicine', id }));
  if (w.pregnant === true && !p.pregnant) return no;
  if (w.pregnant === true) reasons.push({ kind: 'pregnant' });
  if (w.pregnant === false && p.pregnant) return no;
  if (w.postmenopausal && !p.postmenopausal) return no;
  if (w.smoker) {
    const s = p.smoker;
    if (w.smoker === 'current' && s !== 'current') return no;
    if (w.smoker === 'ever' && s !== 'current' && s !== 'former') return no;
    if (w.smoker === 'lung') {
      const recent = s === 'current' || (s === 'former' && p.quitYearsAgo !== undefined && p.quitYearsAgo <= 15);
      if (!recent || (p.packYears ?? 0) < 20) return no;
    }
    reasons.push({ kind: 'smoking' });
  }
  // Family and risk answers: a person's own request stands in for them (e.g. asking about BRCA).
  if (!(rule.onRequest && asked)) {
    if (w.familyAny && !w.familyAny.some((f) => p.family?.includes(f))) return no;
    if (w.riskAny && !w.riskAny.some((r) => p.risks?.includes(r))) return no;
    w.familyAny?.filter((f) => p.family?.includes(f)).forEach((id) => reasons.push({ kind: 'family', id }));
    w.riskAny?.filter((r) => p.risks?.includes(r)).forEach((id) => reasons.push({ kind: 'risk', id }));
  } else if (w.familyAny || w.riskAny) reasons.push({ kind: 'asked' });
  if (w.bmiMin !== undefined) {
    const bmi = factNum(p, 'bmi');
    if (bmi === undefined) unsure.push('bmi');
    else if (bmi < w.bmiMin) return no;
  }
  if (w.factRange) {
    const v = factNum(p, w.factRange.fact);
    if (v === undefined) return no;
    if (w.factRange.min !== undefined && v < w.factRange.min) return no;
    if (w.factRange.maxBelow !== undefined && v >= w.factRange.maxBelow) return no;
    reasons.push({ kind: 'score', fact: w.factRange.fact, value: v });
  }
  if (w.noneOnFile) {
    if (w.noneOnFile.some((f) => has(p, f))) return no;
    if (rule.tests.some((t) => p.lastDone?.[t.key]) || p.lastDone?.[rule.id]) return no;
    reasons.push({ kind: 'nothing-on-file' });
  }
  if (rule.requestOnly) reasons.push({ kind: 'asked' });
  // Age (and sex) last, and only when nothing more specific explains it.
  if (!reasons.length && p.age !== undefined && (w.minAge !== undefined || w.maxAge !== undefined))
    reasons.push(w.sex ? { kind: 'sex-age', sex: w.sex, age: p.age } : { kind: 'age', age: p.age });
  return { ok: true, unsure, reasons };
}

// ---------- cash prices (no insurance) ----------

const SELLER_ORDER = { jason: 0, quest: 1, labcorp: 2 } as const;

/** Cheapest cash offer per orderable part of a test, from lab-tests.ts (Jason/Quest/Labcorp) and Labcorp OnDemand. */
export function cashOptions(t: CareTest): CashOption[] {
  const out: CashOption[] = [];
  for (const id of t.labTest ?? []) {
    const lt = getLabTest(id as LabTestId);
    const best = lt?.offers.slice().sort((a, b) => a.price - b.price || SELLER_ORDER[a.lab] - SELLER_ORDER[b.lab])[0];
    if (best) out.push({ seller: best.lab, sellerName: LAB_NAMES[best.lab], name: best.name, price: best.price, url: best.url, for: id });
  }
  // Labcorp OnDemand only for parts the Jason/Quest list does not cover (e.g. UACR, Lp(a), hepatitis C).
  if (!out.length || t.gap)
    for (const slug of t.labcorp ?? []) {
      const lc = labcorpTest(slug);
      if (lc) out.push({ seller: 'labcorp', sellerName: 'Labcorp OnDemand', name: lc.name, price: lc.price, url: `https://www.ondemand.labcorp.com/lab-tests/${slug}`, for: slug });
    }
  return out;
}

// ---------- when ----------

function monthsFor(rule: CareRule, t: CareTest, p: CarePerson): number | undefined {
  if (rule.intervalBy) {
    const v = factNum(p, rule.intervalBy.fact);
    return v === undefined || v >= rule.intervalBy.atOrAbove ? rule.intervalBy.months : rule.intervalBy.elseMonths;
  }
  return t.intervalMonths;
}

function lastOf(rule: CareRule, t: CareTest, p: CarePerson): string | undefined {
  let last = maxIso(p.lastDone?.[t.key], p.lastDone?.[rule.id]);
  if (t.doneBy?.length) {
    const dates = t.doneBy.map((f) => factDate(p, f));
    // A panel is as old as its oldest required part.
    if (dates.every(Boolean)) last = maxIso(last, (dates as string[]).sort()[0]);
  }
  return last;
}

type When = { status: CareStatus; last?: string; next?: string };

function whenFor(rule: CareRule, t: CareTest, p: CarePerson, today: string): When | null {
  const last = lastOf(rule, t, p);
  if (rule.afterStart) {
    const start = startOf(p, rule.afterStart.med);
    if (!start) return null;
    const lo = addDays(start, rule.afterStart.dueWeeksMin * 7);
    const hi = addDays(start, rule.afterStart.dueWeeksMax * 7);
    if (last && last >= start) return { status: 'ok', last };
    // Long past the window with no check: the yearly rule for this medicine takes over.
    if (today > addMonths(hi, 6)) return null;
    if (today < lo) return { status: 'soon', last, next: lo };
    return { status: today <= hi ? 'due' : 'overdue', last, next: hi };
  }
  // Genetic tests and talk-first choices (PSA, grade C) are never "due": they are worth knowing about.
  if (rule.kind === 'genetic' || (rule.kind === 'optional' && !last)) return last ? { status: 'ok', last } : { status: 'worth-knowing' };
  if (t.once) return last ? { status: 'ok', last } : { status: 'due', next: today };
  const m = monthsFor(rule, t, p);
  if (!last || m === undefined) return { status: 'due', last, next: today };
  const next = addMonths(last, m);
  if (next < today) return { status: 'overdue', last, next };
  if (toMs(next) - toMs(today) <= SOON_DAYS * DAY) return { status: next === today ? 'due' : 'soon', last, next };
  return { status: 'ok', last, next };
}

const RANK: Record<CareStatus, number> = { overdue: 0, due: 1, soon: 2, 'worth-knowing': 3, ok: 4 };

/** Facts this rule fills that are missing today, or older than the rule's own interval. */
function missingFor(rule: CareRule, p: CarePerson, months: number | undefined, today: string): CareFact[] {
  return rule.feeds.filter((f) => {
    const d = factDate(p, f);
    if (!d) return true;
    return months !== undefined && months > 0 && addMonths(d, months) < today;
  });
}

const promiseOf = (t: CareTest): Promise3 => (t.how === 'visit' || t.how === 'imaging' ? 'Doctor' : 'Labs');

/** Higher = fills more of the graph. A completed score counts as two facts. */
export const dataValue = (d: Pick<CareDue, 'missingFacts' | 'completes'>) => d.missingFacts.length + 2 * d.completes.length;

export function evaluate(p: CarePerson, today: string): CareResult {
  const minor = p.age !== undefined && p.age < 18;
  const scores = scoreReadiness(p);
  if (minor) return { items: [], minor, scores };
  const conds = conditionsOf(p.conditions);
  const meds = medClassesOf([...(p.medicines ?? []), ...Object.keys(p.medStarts ?? {})]);
  const before = new Set(scores.filter((s) => s.ready).map((s) => s.id));
  const items: CareDue[] = [];
  for (const rule of CARE_RULES) {
    const fit = fits(rule, p, conds, meds);
    if (!fit.ok) continue;
    let best: { t: CareTest; w: When } | null = null;
    for (const t of rule.tests) {
      const w = whenFor(rule, t, p, today);
      if (!w) continue;
      // The most up-to-date option wins (latest next date; "ok" with no next date beats all).
      const better = !best || RANK[w.status] > RANK[best.w.status] || (w.status === best.w.status && (w.next ?? '9999') > (best.w.next ?? '9999'));
      if (better) best = { t, w };
    }
    if (!best) continue;
    const { t, w } = best;
    const months = t.once ? undefined : monthsFor(rule, t, p);
    const missingFacts = missingFor(rule, p, months, today);
    const after = scoreReadiness(p, rule.feeds);
    const completes = after.filter((s) => s.ready && !before.has(s.id)).map((s) => s.id);
    items.push({
      rule,
      status: w.status,
      promise: promiseOf(t),
      via: t,
      lastDate: w.last,
      nextDate: w.next,
      feeds: rule.feeds,
      unlocks: rule.unlocks,
      missingFacts,
      completes,
      unsure: fit.unsure,
      sensitive: !!rule.sensitive,
      reasons: fit.reasons,
      edu: eduFor(t),
      cash: cashOptions(t),
      costNote: t.cost ? COST_NOTES[t.cost] : undefined,
    });
  }
  items.sort(
    (a, b) =>
      Number(a.status === 'ok') - Number(b.status === 'ok') ||
      Number(a.status === 'worth-knowing') - Number(b.status === 'worth-knowing') ||
      a.rule.priority - b.rule.priority ||
      dataValue(b) - dataValue(a) ||
      RANK[a.status] - RANK[b.status] ||
      a.rule.id.localeCompare(b.rule.id),
  );
  return { items, minor, scores };
}

/** Items that need doing now or soon (not "ok", not "worth knowing"). */
export const actionable = (r: CareResult) => r.items.filter((i) => i.status === 'overdue' || i.status === 'due' || i.status === 'soon');
/** Genetic tests and other "worth knowing about" items: never due, never in notifications. */
export const worthKnowing = (r: CareResult) => r.items.filter((i) => i.status === 'worth-knowing');

/** Safe for Home and notifications: never sensitive (HIV, hepatitis, STI, genetic, pregnancy, lithium), never "worth knowing". */
export const forPublicSurfaces = (items: CareDue[]) => items.filter((i) => !i.sensitive && i.status !== 'worth-knowing' && i.rule.kind !== 'genetic');

/**
 * One blood draw for everything due: the union of lab-catalog ids, Jason/Quest test ids and Labcorp slugs
 * across the due lab items, with the rules it covers. Sensitive items are left out unless asked.
 */
export function oneDraw(items: CareDue[], o: { includeSensitive?: boolean } = {}) {
  const lab = items.filter((i) => (i.status === 'overdue' || i.status === 'due' || i.status === 'soon') && i.via.how === 'lab' && (o.includeSensitive || !i.sensitive));
  const u = <T>(xs: (T[] | undefined)[]) => [...new Set(xs.flatMap((x) => x ?? []))];
  return {
    rules: lab.map((i) => i.rule.id),
    catalog: u(lab.map((i) => i.via.catalog)),
    labTest: u(lab.map((i) => i.via.labTest)),
    labcorp: u(lab.map((i) => i.via.labcorp)),
    gaps: u(lab.map((i) => (i.via.gap ? [i.via.gap] : []))),
    feeds: u(lab.map((i) => i.feeds)),
  };
}

// ---------- next-steps engine adapter ----------

/** The parts of the engine's StepFacts this module reads (docs/architecture/next-steps-engine.md §2b). */
export type StepFactsLike = {
  person: { age?: number; sex?: string; birthDate?: string };
  conditions?: (string | { name: string })[];
  meds?: { name: string; groups?: string[]; startedOn?: string }[];
  /** Keyed by labKeyOf: range key, else lab-catalog id. */
  labs?: Record<string, { last: string; value?: number | string }>;
  vitals?: { sbp?: { v: number; on: string }; bmi?: { v: number; on: string } };
  smoker?: boolean | 'never' | 'current' | 'former';
  packYears?: number;
  quitYearsAgo?: number;
  pregnant?: boolean;
  postmenopausal?: boolean;
  family?: FamilyFlag[];
  risks?: RiskFlag[];
  requested?: string[];
  lastDone?: Record<string, string>;
  scores?: Record<string, number>;
};

export type DueState = 'due' | 'overdue' | 'soon' | 'ok' | 'worth-knowing' | 'not-applicable';
export type DueRule = {
  rule: CareRule;
  state: DueState;
  promise: Promise3;
  lastDone?: string;
  dueOn?: string;
  via?: CareTest;
  missing: CareFact[];
  completes: ScoreId[];
  unsure: string[];
  reasons: Reason[];
  edu?: TestEdu;
  cash: CashOption[];
  costNote?: CareDue['costNote'];
  sensitive: boolean;
};

const ageFrom = (birth: string, today: string) => {
  const b = new Date(toMs(birth));
  const t = new Date(toMs(today));
  let a = t.getUTCFullYear() - b.getUTCFullYear();
  if (t.getUTCMonth() < b.getUTCMonth() || (t.getUTCMonth() === b.getUTCMonth() && t.getUTCDate() < b.getUTCDate())) a--;
  return a;
};

export function toCarePerson(f: StepFactsLike, today: string): CarePerson {
  const facts: Record<string, FactValue> = {};
  for (const [k, v] of Object.entries(f.labs ?? {})) facts[k] = { value: v.value, date: v.last };
  if (f.vitals?.sbp) facts.sbp = { value: f.vitals.sbp.v, date: f.vitals.sbp.on };
  if (f.vitals?.bmi) facts.bmi = { value: f.vitals.bmi.v, date: f.vitals.bmi.on };
  const medStarts: Record<string, string> = {};
  for (const m of f.meds ?? []) if (m.startedOn) medStarts[m.name] = maxIso(medStarts[m.name], m.startedOn)!;
  const sex = f.person.sex === 'female' || f.person.sex === 'male' ? f.person.sex : undefined;
  return {
    age: f.person.age ?? (f.person.birthDate ? ageFrom(f.person.birthDate, today) : undefined),
    sex,
    conditions: (f.conditions ?? []).map((c) => (typeof c === 'string' ? c : c.name)),
    medicines: (f.meds ?? []).flatMap((m) => [m.name, ...(m.groups ?? [])]),
    medStarts,
    smoker: f.smoker === true ? 'current' : f.smoker === false ? 'never' : f.smoker,
    packYears: f.packYears,
    quitYearsAgo: f.quitYearsAgo,
    pregnant: f.pregnant,
    postmenopausal: f.postmenopausal,
    family: f.family,
    risks: f.risks,
    requested: f.requested,
    lastDone: f.lastDone,
    facts,
    scores: f.scores,
  };
}

/** The engine's entry point. Applicable rules only, unless `includeNotApplicable`. */
export function dueRules(f: StepFactsLike, today: string, o: { includeNotApplicable?: boolean } = {}): DueRule[] {
  const r = evaluate(toCarePerson(f, today), today);
  const out: DueRule[] = r.items.map((i) => ({
    rule: i.rule,
    state: i.status,
    promise: i.promise,
    lastDone: i.lastDate,
    dueOn: i.nextDate,
    via: i.via,
    missing: i.missingFacts,
    completes: i.completes,
    unsure: i.unsure,
    reasons: i.reasons,
    edu: i.edu,
    cash: i.cash,
    costNote: i.costNote,
    sensitive: i.sensitive,
  }));
  if (o.includeNotApplicable) {
    const seen = new Set(out.map((d) => d.rule.id));
    for (const rule of CARE_RULES)
      if (!seen.has(rule.id)) out.push({ rule, state: 'not-applicable', promise: promiseOf(rule.tests[0]), missing: [], completes: [], unsure: [], reasons: [], cash: [], sensitive: !!rule.sensitive });
  }
  return out;
}
