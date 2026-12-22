/**
 * The Diabetes page (tools/diabetes.tsx, owner, Dec 2026): the eating plan (diabetes-plan.ts), today's carbs, the
 * person's diabetes medicines with reminders and "Took it", their numbers, signs to watch, fasting, swaps and the
 * checkups to keep up. This file is the pure core (scripts/diabetes-selftest.ts) plus one loader at the bottom.
 *
 * Safety rules, said in code: fasting or very low carb with insulin or a sulfonylurea can cause low blood sugar;
 * keto or very low carb with an SGLT2 medicine can cause ketoacidosis even with normal sugar. Neither blocks saving,
 * and nothing here ever says stop or switch a medicine. Reminder notifications never name a medicine.
 */
import type { MessageKey, Vars } from '@/i18n';
import { cleanPlan, type DiabetesPlan } from '@/lib/diabetes-plan';
import { diabetesMed, medsWithoutReminder, type DiabetesMedFamily } from '@/lib/diabetes-words';
import { mealsFromFacts, type FoodFact } from '@/lib/food-label';
import { markDone, type ShotRow } from '@/lib/record-tools';
import { isSugarCondition, sugarMedKind, sugarWhy, type SugarCondition, type SugarLab } from '@/lib/sugar-foods';

type T = (key: MessageKey, vars?: Vars) => string;

/* ---------------- the eating plan ---------------- */

/** 50 g a day or less counts as very low carb. */
export const VERY_LOW_CARB = 50;
export type PlanCaution = { kind: 'low' | 'dka'; med: string };

/**
 * The cautions for this plan and their own medicines, the ketoacidosis ones first:
 * - insulin or a sulfonylurea, with eating hours (fasting) or a very low carb goal: low blood sugar;
 * - an SGLT2 medicine, with keto, a very low carb goal or a long daily fast: ketoacidosis even with normal sugar.
 */
export function planCautions(p: Partial<DiabetesPlan> | null, meds: readonly string[]): PlanCaution[] {
  if (!p) return [];
  const plan = cleanPlan(p);
  const veryLow = plan.perDay != null && plan.perDay <= VERY_LOW_CARB;
  const fasting = !!plan.windowStart;
  // A long daily fast (eating hours of 6 or fewer, so 18 hours or more without food) counts with an SGLT2 medicine:
  // the labels list prolonged fasting as a ketoacidosis risk. A 16:8 window does not trigger it.
  const longFast = fasting && windowHours(plan) <= 6;
  const out: PlanCaution[] = [];
  for (const m of meds) {
    const k = sugarMedKind(m);
    const med = m.trim();
    if ((k === 'insulin' || k === 'sulfonylurea') && (fasting || veryLow) && !out.some((c) => c.kind === 'low' && c.med === med)) out.push({ kind: 'low', med });
    if (k === 'sglt2' && (plan.style === 'keto' || veryLow || longFast) && !out.some((c) => c.kind === 'dka' && c.med === med)) out.push({ kind: 'dka', med });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'dka' ? -1 : 1));
}

/** Keto, very low carb or eating hours: pregnancy, breastfeeding, under 18 or kidney disease should ask first (any medicines). */
export function planNeedsAsk(p: Partial<DiabetesPlan> | null): boolean {
  if (!p) return false;
  const plan = cleanPlan(p);
  return plan.style === 'keto' || (plan.perDay != null && plan.perDay <= VERY_LOW_CARB) || !!plan.windowStart;
}

function windowHours(p: DiabetesPlan): number {
  if (!p.windowStart || !p.windowEnd) return 24;
  const a = minsOf(p.windowStart);
  const b = minsOf(p.windowEnd);
  return ((b - a + 1440) % 1440) / 60;
}

function minsOf(s: string) {
  return Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
}
/** Inside the eating hours now, and the time the window closes (inside) or next opens (outside). Null with no hours. */
export function windowNow(p: DiabetesPlan | null, at: Date): { inside: boolean; next: string } | null {
  if (!p?.windowStart || !p.windowEnd) return null;
  const t = at.getHours() * 60 + at.getMinutes();
  const a = minsOf(p.windowStart);
  const b = minsOf(p.windowEnd);
  const inside = a < b ? t >= a && t < b : t >= a || t < b;
  return { inside, next: inside ? p.windowEnd : p.windowStart };
}

/** "13:30" → "1:30 PM" in their language. */
export function clock(hhmm: string, locale = 'en-US'): string {
  return new Date(2000, 0, 1, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5))).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

/** Minutes since midnight ↔ "HH:MM". */
export const hhmm = (m: number) => `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((m % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;
export const minutesOf = minsOf;

const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Carbs eaten on `day` (the "I ate this" foods), net when the plan counts net carbs, against the day's goal. */
export function carbsToday(facts: readonly FoodFact[], day: string, plan: DiabetesPlan | null): { eaten: number; goal: number | null; left: number | null; meals: number; net: boolean } {
  const meals = mealsFromFacts(facts).filter((m) => ymd(m.t) === day);
  const net = !!plan?.net;
  const eaten = Math.round(meals.reduce((s, m) => s + ((net ? (m.net ?? m.carbs) : m.carbs) ?? 0), 0));
  const goal = plan?.perDay ?? null;
  return { eaten, goal, left: goal == null ? null : goal - eaten, meals: meals.length, net };
}

/* ---------------- numbers ---------------- */

export type SugarReading = { t: number; kind: string; mgdl?: number };
/** Time in range (70–180 mg/dL) over the last 14 days, from 5 readings or more. Null with fewer. */
export function timeInRange(readings: readonly SugarReading[], now: number): { n: number; inRange: number; low: number; high: number } | null {
  const xs = readings.filter((r) => r.kind === 'glucose' && typeof r.mgdl === 'number' && r.mgdl > 0 && now - r.t <= 14 * 86_400_000 && r.t <= now + 60_000);
  if (xs.length < 5) return null;
  const low = xs.filter((r) => r.mgdl! < 70).length;
  const high = xs.filter((r) => r.mgdl! > 180).length;
  const pct = (k: number) => Math.round((k / xs.length) * 100);
  return { n: xs.length, low: pct(low), high: pct(high), inRange: 100 - pct(low) - pct(high) };
}

/* ---------------- checkups ---------------- */

export type CheckupId = 'a1c' | 'kidney' | 'eye' | 'foot' | 'cholesterol' | 'flu' | 'pneumonia' | 'hepb';
export type Checkup = { id: CheckupId; status: 'due' | 'done' | 'none'; last?: string; route: string; promise: 'labs' | 'doctor' };
export type CheckupLab = { test_key: string; name?: string | null; value?: number | null; observed_on: string | null };
export type CheckupInput = { labs: readonly CheckupLab[]; procedures: readonly ShotRow[]; vaccines: readonly ShotRow[]; eyeLast?: string | null; today: string };

const DAY = 86_400_000;
const ageDays = (d: string, today: string) => Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${d.slice(0, 10)}T12:00:00`)) / DAY);
const isDay = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}/.test(d);
const newest = (ds: (string | null | undefined)[]) => ds.filter(isDay).map((d) => d.slice(0, 10)).sort().pop();

const A1C = (l: CheckupLab) => /a1c/i.test(l.test_key) || /a1c/i.test(l.name ?? '');
const EGFR = (l: CheckupLab) => /^e?gfr$/i.test(l.test_key) || /\b(egfr|glomerular)\b/i.test(l.name ?? '');
const UACR = (l: CheckupLab) => /uacr|acr|microalb/i.test(l.test_key) || /albumin.{0,12}creatinine|microalbumin|uacr/i.test(l.name ?? '');
const LIPID = (l: CheckupLab) => /^(ldl|chol|hdl|tg|lipid)$/i.test(l.test_key) || /\b(cholesterol|ldl|lipid)\b/i.test(l.name ?? '');
const EYE = /\b(eye exam|dilated|retina\w*|ophthalm\w*|optomet\w*|examen de (los )?ojos|egzamen je)\b/i;
const FOOT = /\b(foot exam|monofilament|podiat\w*|examen de (los )?pies|egzamen pye)\b/i;

/**
 * The checkups people with diabetes keep up (American Diabetes Association Standards of Care): A1c every 6 months
 * (3 when the last was 7 or more), kidney tests (eGFR and the urine albumin-to-creatinine ratio) yearly, a dilated eye
 * exam yearly, a foot exam at each visit (yearly here), cholesterol yearly, and the flu, pneumonia and hepatitis B
 * shots (the shots are checked the same way as Prevention: record-tools.ts markDone, flu by season).
 */
export function checkups(x: CheckupInput): Checkup[] {
  const within = (d: string | undefined, days: number): Checkup['status'] => (!d ? 'none' : ageDays(d, x.today) <= days ? 'done' : 'due');
  const labDays = (f: (l: CheckupLab) => boolean) => newest(x.labs.filter(f).map((l) => l.observed_on));
  const a1cRows = x.labs.filter((l) => A1C(l) && isDay(l.observed_on)).sort((a, b) => (b.observed_on! > a.observed_on! ? 1 : -1));
  const a1c = a1cRows[0];
  const a1cEvery = a1c && typeof a1c.value === 'number' && a1c.value >= 7 ? 92 : 183;
  const egfr = labDays(EGFR);
  const uacr = labDays(UACR);
  const kidneyLast = newest([egfr, uacr]);
  const kidney: Checkup['status'] = !kidneyLast ? 'none' : within(egfr, 365) === 'done' && within(uacr, 365) === 'done' ? 'done' : 'due';
  const eyeLast = newest([x.eyeLast, ...x.procedures.filter((p) => EYE.test(p.name)).map((p) => p.done_on ?? p.given_on)]);
  const footLast = newest(x.procedures.filter((p) => FOOT.test(p.name)).map((p) => p.done_on ?? p.given_on));
  const lipid = labDays(LIPID);
  const shots = markDone([{ title: 'flu shot' }, { title: 'pneumonia vaccine' }, { title: 'hepatitis B vaccine' }], [...x.vaccines, ...x.procedures], x.today);
  const shot = (i: number): Pick<Checkup, 'status' | 'last'> => {
    const s = shots[i];
    const on = /(\d{4}-\d{2}-\d{2})/.exec(s.inRecords ?? '')?.[1];
    return { status: s.doneAs ? 'done' : on ? 'due' : 'none', ...(on ? { last: on } : {}) };
  };
  const lab = (test: string) => `/tools/lab-tests?test=${test}`;
  const out: Checkup[] = [
    { id: 'a1c', status: within(a1c?.observed_on?.slice(0, 10), a1cEvery), route: lab('a1c'), promise: 'labs', ...(a1c ? { last: a1c.observed_on!.slice(0, 10) } : {}) },
    { id: 'kidney', status: kidney, route: lab('cmp'), promise: 'labs', ...(kidneyLast ? { last: kidneyLast } : {}) },
    { id: 'eye', status: within(eyeLast, 365), route: '/need/doctor', promise: 'doctor', ...(eyeLast ? { last: eyeLast } : {}) },
    { id: 'foot', status: within(footLast, 365), route: '/need/doctor', promise: 'doctor', ...(footLast ? { last: footLast } : {}) },
    { id: 'cholesterol', status: within(lipid, 365), route: lab('lipid'), promise: 'labs', ...(lipid ? { last: lipid } : {}) },
    { id: 'flu', ...shot(0), route: '/tools/prevention', promise: 'doctor' },
    { id: 'pneumonia', ...shot(1), route: '/tools/prevention', promise: 'doctor' },
    { id: 'hepb', ...shot(2), route: '/tools/prevention', promise: 'doctor' },
  ];
  return out;
}

/* ---------------- who it is for, and the Home step ---------------- */

/**
 * A saved sentence that says THEY have it: not "I don't have diabetes", not "my mom has diabetes", not "no family history".
 */
export function saysOwnDiabetes(text: string): boolean {
  const s = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/\b(no|not|don'?t|doesn'?t|never|without|ruled out|negative for|no tengo|no tiene|nunca|sin|pa gen|pa)\b[^.;,]{0,25}(pre-?)?(diabet|dyabet)/.test(s)) return false;
  if (/\b(mom|mother|dad|father|brother|sister|son|daughter|wife|husband|grand\w*|aunt|uncle|cousin|family|parent|friend|mama|madre|padre|papa|hermano|hermana|hijo|hija|abuel\w*|familia|tia|tio|manman|fre|pitit|fanmi)\b[^.;]{0,30}(diabet|dyabet)/.test(s)) return false;
  return true;
}

/** Diabetes or prediabetes on their list, an A1c of 5.7 or more, a high glucose, a diabetes medicine, or they said so. */
export function hasDiabetes(x: { conditions: readonly SugarCondition[]; labs: readonly SugarLab[]; meds: readonly string[]; said?: readonly string[]; today: string }): boolean {
  if (sugarWhy(x)) return true;
  return (x.said ?? []).some((s) => isSugarCondition(s));
}

/* ---------------- reminders ---------------- */

/** The notification's words: never the medicine's name or anything about health (it shows on the Lock Screen). */
export const reminderWords = (t: T) => ({ title: t('diabetes.remindTitle'), body: t('diabetes.remindBody') });
export const REMIND_ROUTE = (medId: string) => `/tools/diabetes?took=${encodeURIComponent(medId)}`;

/** The last time a weekly reminder was due before `now` (weekday 1 = Sunday … 7 = Saturday). */
export function lastWeeklyDue(weekday: number, hour: number, minute: number, now: Date): Date {
  const d = new Date(now);
  d.setHours(hour, minute, 0, 0);
  const back = (now.getDay() + 1 - weekday + 7) % 7;
  d.setDate(d.getDate() - back);
  if (d.getTime() > now.getTime()) d.setDate(d.getDate() - 7);
  return d;
}

/**
 * A weekly dose looks missed: its day passed more than a day ago and no dose of it was tapped since 12 hours before.
 * The page then says to check the label or ask the pharmacist (no dosing rules of its own).
 */
export function weeklyMissed(r: { weekday: number; hour: number; minute: number }, doses: readonly { t: number }[], now: Date): boolean {
  const due = lastWeeklyDue(r.weekday, r.hour, r.minute, now).getTime();
  if (now.getTime() - due < DAY) return false;
  return !doses.some((d) => d.t >= due - 12 * 3_600_000);
}

/* ---------------- the chat (matchers in diabetes-words.ts, light for app-features.ts) ---------------- */

export { carbGoalSaid, diabetesMed, isDiabetesPageAsk, medsWithoutReminder, needsSetup, type DiabetesMedFamily, type ReminderLite } from '@/lib/diabetes-words';


/** The plan in a short line in their language: "30 g carbs a day, 10 g a meal". */
export function planWords(p: Partial<DiabetesPlan>, t: T): string {
  const unit = p.net ? t('diabetes.unitNet') : t('diabetes.unitTotal');
  return [
    p.perDay != null ? t('diabetes.wordsDay', { n: p.perDay, unit }) : '',
    p.perMeal != null ? t('diabetes.wordsMeal', { n: p.perMeal, unit }) : '',
    p.perSnack != null ? t('diabetes.wordsSnack', { n: p.perSnack, unit }) : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** A caution in their language, naming their own medicine. */
export const cautionWords = (c: PlanCaution, t: T) => t(c.kind === 'dka' ? 'diabetes.cautionDka' : 'diabetes.cautionLow', { med: c.med });

/* ---------------- the loader ---------------- */

export type DiabetesMedRow = { id: string; name: string; family: DiabetesMedFamily; weekly: boolean };
export type DiabetesData = {
  plan: DiabetesPlan | null;
  meds: string[];
  dmeds: DiabetesMedRow[];
  has: boolean;
  facts: FoodFact[];
  a1c: import('@/lib/lab-store').LabSeries | null;
  checkups: Checkup[];
};

/** Everything the page reads from their record. Nothing on web (no database). */
export async function loadDiabetes(pid: string, today: string): Promise<DiabetesData> {
  const { dbAvailable } = await import('@/lib/db');
  const none: DiabetesData = { plan: null, meds: [], dmeds: [], has: false, facts: [], a1c: null, checkups: checkups({ labs: [], procedures: [], vaccines: [], today }) };
  if (!dbAvailable) return none;
  const repo = await import('@/lib/repo');
  const { planFromFacts } = await import('@/lib/diabetes-plan');
  const { loadLabSeries } = await import('@/lib/lab-store');
  const [conditions, medRows, labs, facts, procedures, vaccines, series] = await Promise.all([
    repo.conditions.list(pid),
    repo.medications.list(pid),
    repo.labResults.list(pid),
    repo.looseFacts.list(pid),
    repo.procedures.list(pid).catch(() => []),
    repo.vaccines.list(pid).catch(() => []),
    loadLabSeries(pid).catch(() => []),
  ]);
  const live = medRows.filter((m) => !m.stopped_on);
  const meds = live.map((m) => m.display || m.raw_text || '').filter(Boolean);
  const dmeds = live.flatMap((m) => {
    const name = (m.display || m.raw_text || '').trim();
    const k = name ? diabetesMed(name) : null;
    return k ? [{ id: m.id, name, ...k }] : [];
  });
  let eyeLast: string | undefined;
  try {
    const { loadDentalEye } = await import('@/lib/dental-eye-store');
    eyeLast = (await loadDentalEye(pid)).eye.last?.on;
  } catch {}
  // Something they said or saved about it ("I have type 2 diabetes"), not a meal or a reading.
  const said = facts.filter((f) => /diabet|dyabet/i.test(f.text) && !/food:ate/.test(f.tags ?? '') && saysOwnDiabetes(f.text)).map((f) => f.text);
  return {
    plan: planFromFacts(facts),
    meds,
    dmeds,
    has: hasDiabetes({ conditions, labs, meds, said, today }),
    facts,
    a1c: series.find((s) => s.key === 'a1c') ?? null,
    checkups: checkups({
      labs,
      procedures: procedures.map((p) => ({ name: p.name, done_on: p.done_on, status: p.status ?? undefined })),
      vaccines: vaccines.map((v) => ({ name: v.name, given_on: v.given_on, status: v.status ?? undefined })),
      eyeLast,
      today,
    }),
  };
}

/** For Home's next step (next-steps/facts.ts): diabetes in the record, a plan saved, diabetes medicines with no reminder. */
export async function diabetesStepFacts(pid: string, today: string): Promise<{ has: boolean; planSaved: boolean; medsNoReminder: number } | undefined> {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) return undefined;
  const repo = await import('@/lib/repo');
  const { planFromFacts } = await import('@/lib/diabetes-plan');
  const { loadReminders } = await import('@/lib/reminders');
  const [conditions, medRows, labs, facts, reminders] = await Promise.all([repo.conditions.list(pid), repo.medications.list(pid), repo.labResults.list(pid), repo.looseFacts.list(pid), loadReminders().catch(() => [])]);
  const live = medRows.filter((m) => !m.stopped_on).map((m) => ({ id: m.id, name: (m.display || m.raw_text || '').trim() })).filter((m) => m.name);
  const said = facts.filter((f) => /diabet|dyabet/i.test(f.text) && !/food:ate/.test(f.tags ?? '') && saysOwnDiabetes(f.text)).map((f) => f.text);
  return {
    has: hasDiabetes({ conditions, labs, meds: live.map((m) => m.name), said, today }),
    planSaved: !!planFromFacts(facts),
    medsNoReminder: medsWithoutReminder(live, reminders).length,
  };
}
