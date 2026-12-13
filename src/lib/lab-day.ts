/**
 * Lab-day alerts: rules (pure, no phone APIs; tested by scripts/sensor-motion-selftest.ts).
 * The phone side (saving, the fasting reminder, the arrival geofence) is in lab-day-run.ts.
 *
 * - A lab visit is a list of tests, a lab (Labcorp, Quest or another place), where it is, and a day.
 * - Fasting: the evening before, a reminder if any test needs fasting. NEEDS CLINICIAN REVIEW: the
 *   hours below follow common Labcorp/Quest instructions; the lab's own order always wins.
 * - Arrival: "Bring your order and ID. Your price: $39." Price from data/lab-tests.ts.
 * - Notifications never name a test when any test in the visit is sensitive (STI, pregnancy).
 */
import { getLabTest, LAB_TESTS, type LabId, type LabTestId } from '@/data/lab-tests';

export type LabPlace = { name: string; lat: number; lng: number; address?: string };
export type LabVisit = {
  tests: LabTestId[];
  lab: LabId | null;
  place: LabPlace | null;
  /** YYYY-MM-DD, local. */
  date: string;
  /** HH:MM, local, if known. */
  time: string | null;
  source: 'manual' | 'plan' | 'report';
};

/** Hours without food before the test. 0 = no fasting needed. */
export const FASTING_HOURS: Record<LabTestId, number> = {
  a1c: 0,
  lipid: 9,
  cmp: 8,
  cbc: 0,
  tsh: 0,
  vitd: 0,
  b12: 0,
  urine: 0,
  sti: 0,
  pregnancy: 0,
  fit: 0,
};

/** Tests whose names never go on the Lock Screen. */
export const SENSITIVE_TESTS = new Set<LabTestId>(['sti', 'pregnancy']);

export const fastingHours = (v: Pick<LabVisit, 'tests'>) => Math.max(0, ...v.tests.map((t) => FASTING_HOURS[t] ?? 0));
export const isSensitive = (v: Pick<LabVisit, 'tests'>) => v.tests.some((t) => SENSITIVE_TESTS.has(t));

/** Cash price for the visit at the chosen lab, or the lowest lab when none is chosen. null if unknown. */
export function visitPrice(v: Pick<LabVisit, 'tests' | 'lab'>): number | null {
  if (!v.tests.length) return null;
  let sum = 0;
  for (const id of v.tests) {
    const t = getLabTest(id);
    if (!t) return null;
    const at = v.lab ? t.offers.find((o) => o.lab === v.lab) : null;
    sum += at ? at.price : Math.min(...t.offers.map((o) => o.price));
  }
  return sum;
}

const DEFAULT_TIME = '08:00';
const at = (date: string, hhmm: string) => {
  const t = new Date(`${date}T${hhmm}:00`).getTime();
  return Number.isFinite(t) ? t : NaN;
};

/** When the visit starts (morning by default: most fasting tests are done early). */
export const visitStart = (v: Pick<LabVisit, 'date' | 'time'>) => at(v.date, v.time || DEFAULT_TIME);

/** Last time to eat: start minus fasting hours. null when no fasting is needed. */
export function stopEatingAt(v: Pick<LabVisit, 'tests' | 'date' | 'time'>): number | null {
  const h = fastingHours(v);
  if (!h) return null;
  const s = visitStart(v);
  return Number.isFinite(s) ? s - h * 3_600_000 : null;
}

/**
 * When to send the fasting reminder: 7 pm the evening before, or 2 hours before the last time to eat
 * if that's earlier. null when no fasting is needed or the time has passed.
 */
export function fastingReminderAt(v: Pick<LabVisit, 'tests' | 'date' | 'time'>, now: number): number | null {
  const stop = stopEatingAt(v);
  if (stop == null) return null;
  const d = new Date(`${v.date}T19:00:00`);
  d.setDate(d.getDate() - 1);
  const when = Math.min(d.getTime(), stop - 2 * 3_600_000);
  return when > now ? when : null;
}

/** Only once per visit, and only on the day of the visit (or the day after, for a late booking). */
export const ARRIVAL_COOLDOWN_MS = 6 * 3_600_000;
/** Any saved place (pharmacy or lab): at most one notice per 6 hours, not every time you walk past. */
export const arrivalCooledDown = (lastAt: number | null, now: number) => lastAt == null || now - lastAt >= ARRIVAL_COOLDOWN_MS;
export function arrivalShouldFire(v: Pick<LabVisit, 'date'> | null, now: number, lastAt: number | null): boolean {
  if (!v) return false;
  if (!arrivalCooledDown(lastAt, now)) return false;
  const dayStart = at(v.date, '00:00');
  if (!Number.isFinite(dayStart)) return false;
  return now >= dayStart - 3_600_000 && now < dayStart + 2 * 86_400_000;
}

/** Translator for a lab-day key (so notifications can be built in the person's language). */
export type LabDayTr = (key: string, vars?: Record<string, string | number>) => string;

const clock = (t: number) => {
  const d = new Date(t);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return { h12: `${((h + 11) % 12) + 1}:${m} ${h < 12 ? 'AM' : 'PM'}`, h24: `${h}:${m}` };
};

/** The fasting reminder's words. No test names when anything is sensitive. */
export function fastingText(v: LabVisit, tr: LabDayTr, testName: (id: LabTestId) => string, use24h = false): { title: string; body: string } {
  const stop = stopEatingAt(v);
  const time = stop == null ? '' : use24h ? clock(stop).h24 : clock(stop).h12;
  const names = isSensitive(v) ? '' : v.tests.filter((t) => FASTING_HOURS[t] > 0).map(testName).join(', ');
  return {
    title: tr('nFastTitle'),
    body: names ? tr('nFastBodyNamed', { tests: names, time, hours: fastingHours(v) }) : tr('nFastBody', { time, hours: fastingHours(v) }),
  };
}

/** The arrival notice: "Bring your order and ID. Your price: $39." Never names a test. */
export function arrivalText(v: LabVisit, tr: LabDayTr): { title: string; body: string } {
  const price = visitPrice(v);
  return {
    title: tr('nArriveTitle'),
    body: price != null ? tr('nArriveBody', { price: `$${price}` }) : tr('nArriveBodyNoPrice'),
  };
}

/* ---------------- finding an upcoming lab visit ---------------- */

const TEST_WORDS: [LabTestId, RegExp][] = [
  ['a1c', /a1c|hba1c|glycated|glycohemoglobin/i],
  ['lipid', /lipid|cholesterol|colesterol/i],
  ['cmp', /\bcmp\b|metabolic panel|metab[oó]lico/i],
  ['cbc', /\bcbc\b|blood count|hemograma/i],
  ['tsh', /\btsh\b|thyroid|tiroides/i],
  ['vitd', /vitamin d|vitamina d|25-?oh/i],
  ['b12', /\bb-?12\b|cobalamin/i],
  ['urine', /urinalysis|urine analysis|\bua\b|orina/i],
  ['sti', /\bstd\b|\bsti\b|chlamydia|gonorrh|syphilis|\bhiv\b|trichomon/i],
  ['pregnancy', /\bhcg\b|pregnan|embarazo/i],
];

/** Ordered tests named on a lab order or report, as the app's test ids. */
export function testsFromOrder(items: string[]): LabTestId[] {
  const out = new Set<LabTestId>();
  for (const s of items) for (const [id, re] of TEST_WORDS) if (re.test(s)) out.add(id);
  return LAB_TESTS.map((t) => t.id).filter((id) => out.has(id));
}

export type LabHint = { tests: LabTestId[]; source: LabVisit['source'] } | null;

/**
 * Is a lab visit probably coming up? In order: a saved lab report or order still waiting for results
 * (preliminary, or no results yet), then the first-steps blood-work step that was opened but not done.
 */
export function labHint(i: { reports: { status: string | null; resultCount: number; ordered: string[] }[]; planOpened: boolean; planDone: boolean; planTests: LabTestId[] }): LabHint {
  for (const r of i.reports) {
    if (r.status === 'preliminary' || (r.resultCount === 0 && r.ordered.length)) {
      const tests = testsFromOrder(r.ordered);
      if (tests.length) return { tests, source: 'report' };
    }
  }
  if (i.planOpened && !i.planDone && i.planTests.length) return { tests: i.planTests, source: 'plan' };
  return null;
}
