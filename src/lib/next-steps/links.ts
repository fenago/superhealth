import { LAB_TESTS } from '@/data/lab-tests';
import type { MessageKey } from '@/i18n';
import { careNoteForMed } from '@/lib/dental-eye';
import { checkFor } from '@/lib/due-checks';
import { shortMed } from '@/lib/home-picks';
import { labKeyOrSlug } from '@/lib/lab-name';
import { meaningKey, normFor, placeOf, urgentFor } from '@/lib/number-meaning';
import { isSensitiveName } from '@/lib/sensitive';
import { isSugarCondition, sugarMedKind } from '@/lib/sugar-foods';
import { diabetesMed } from '@/lib/diabetes-words';
import { vitalNumbers } from '@/lib/vital-numbers';
import type { DoseSchedule } from '@/lib/dose-times';
import type { YouRow } from '@/lib/you';
import { daysBetween, pickCare } from './build';
import { isHidden } from './rank';
import type { LogEntry, NextStep, StepFacts, StepPromise } from './types';

/**
 * Quiet links: the one thing worth doing with the medicine, result or reading on screen, as a small link on it.
 * The same list as "Your next step" (build.ts) seen from one row, plus what is missing from that row ("Add the dose").
 *
 * The rules (scripts/row-links-selftest.ts): one link per row, only with a reason from the person's own record; at most
 * three rows on a page ask for something missing; nothing on a private row that names it elsewhere; nothing beside an
 * urgent number; three days without a tap and it rests. Everything else, rested ones too, waits behind "More".
 * A new feature belongs here, not as another button on Home. Pure: no React Native.
 */
export type LinkDo = { route: string } | { ask: string } | { times: true };
export type RowLink = Pick<NextStep, 'id' | 'promise' | 'source' | 'sig' | 'impact' | 'effort' | 'cooldownDays'> & {
  label: MessageKey;
  vars: Record<string, string | number>;
  sf: string;
  go: LinkDo;
  /** Fills in something the record lacks. */
  gap?: boolean;
  /** The same thing on Home: answered in one place, answered in both. */
  step?: NextStep;
};

type Base = { id: string };
export type Subject =
  | (Base & { kind: 'med'; ids: string[]; name: string; sensitive: boolean; dose: boolean; times: boolean; start: boolean })
  | (Base & { kind: 'lab'; test: string; date: string | null; sensitive: boolean; /** Outside the usual range (typed results carry no printed flag). */ off?: boolean; /** Where a missing date is typed. */ askDate: LinkDo })
  | (Base & { kind: 'reading'; name: string; value: string; context?: string | null; date: string | null; newest: boolean; /** Shown right after the check. */ fresh?: boolean })
  | (Base & { kind: 'visit'; doctor: boolean; date: boolean; followUp: string | null })
  | (Base & { kind: 'contact'; phone: boolean })
  /** A blood sugar condition (diabetes, prediabetes): food help, and its start date if missing. Other conditions are a 'gap'. */
  | (Base & { kind: 'condition'; name: string; since: boolean })
  | (Base & { kind: 'gap'; field: string; label: MessageKey });

export type LinkContext = { facts: StepFacts; steps: NextStep[]; log: LogEntry[]; now: number; sex?: string | null; /** A very high blood pressure this week stands alone: rows only ask for what they lack. */ urgent?: boolean };
/** `top` is shown; `more` waits behind "More". */
export type Picked = { top: RowLink | null; more: RowLink[] };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** When the record can't be read: a row can still be filled in, and nothing is suggested from it. */
export const NO_FACTS: StepFacts = { today: '', empty: true, doctors: [], hasPharmacy: true, hasMeds: true, noMeds: false, hasLabs: true, lastVisitOn: null, followUps: [], labsOut: [], labsDue: [], refills: [], prices: [], lastBp: null, bpCondition: false, hasWeight: true, hasHeight: true };
/** This many rows on one page may ask for something missing. */
export const MAX_ASKS = 3;
/** A link needs this much of a reason to show by itself. */
const SHOWS_AT = 2;

const L = (s: Subject, what: string, promise: StepPromise, impact: number, sf: string, label: string, go: LinkDo, o: Partial<RowLink> = {}): RowLink => ({
  id: `link:${s.kind}:${s.id}:${what}`, promise, source: 'link', sig: o.step?.sig ?? '', impact, effort: 1, cooldownDays: 30, sf, label: `rowlink.${label}` as MessageKey, vars: {}, go, ...o,
});

export function linksFor(s: Subject, x: LinkContext): RowLink[] {
  const { facts: f, steps } = x;
  const step = (id: string) => steps.find((p) => p.id === id);
  const out: RowLink[] = [];

  if (s.kind === 'med') {
    const gap = { gap: true };
    if (!s.times) out.push(L(s, 'times', 'medicine', 3, 'clock', 'times', { times: true }, gap));
    if (!s.dose) out.push(L(s, 'dose', 'medicine', 3, 'plus.circle', 'dose', { ask: 'dose_text' }, gap));
    if (!s.start) out.push(L(s, 'start', 'medicine', 1, 'calendar', 'start', { ask: 'started_on' }, gap));
    // A private medicine is never named to another screen.
    if (s.sensitive || isSensitiveName(s.name)) return out;
    const q = encodeURIComponent(shortMed(s.name) || s.name);
    const refill = f.refills.find((r) => (r.medId ? s.ids.includes(r.medId) : r.name.trim().toLowerCase() === s.name.trim().toLowerCase()));
    const low = refill && step(`refill:${refill.id}`);
    if (low) out.push(L(s, 'refill', 'medicine', 6, 'arrow.clockwise', refill.daysLeft <= 0 ? 'refillOut' : 'refill', { route: low.route }, { step: low, vars: { count: Math.max(1, refill.daysLeft) } }));
    const price = s.ids.map((id) => step(`price:${id}`)).find(Boolean);
    const saves = price?.vars.amount != null;
    if (saves) out.push(L(s, 'save', 'medicine', 5, 'dollarsign.circle', 'save', { route: price!.route }, { step: price, vars: price!.vars }));
    else out.push(L(s, 'price', 'medicine', price ? 2 : 1, 'dollarsign.circle', 'price', { route: `/tools/cheaper?q=${q}` }, { step: price }));
    if (!refill) out.push(L(s, 'count', 'medicine', 1, 'bell', 'count', { route: `/tools/refills?name=${q}` }, gap));
    // Teeth and eyes: a blood thinner, bone medicine or hydroxychloroquine is worth telling the dentist or eye doctor.
    const note = careNoteForMed(s.name);
    if (note) out.push(L(s, note.area === 'dental' ? 'dentist' : 'eyedoc', 'doctor', 2, note.area === 'dental' ? 'mouth' : 'eye', note.area === 'dental' ? 'tellDentist' : 'tellEyeDoc', { route: '/you/profile' }, { step: steps.find((p) => p.id === `care:tell:${note.key}`) }));
    if (f.prices.length > 1) out.push(L(s, 'safe', 'medicine', 1, 'checkmark.shield', 'safe', { route: '/tools/interactions' }));
    // A diabetes medicine: food for blood sugar (sugar-foods.ts; the keto part names this medicine when it matters).
    if (sugarMedKind(s.name)) out.push(L(s, 'food', 'medicine', 2, 'leaf.fill', 'sugarFoods', { route: '/tools/sugar-foods' }));
    // A diabetes medicine: the Diabetes page, where its reminder and "Took it" live (diabetes.ts).
    if (diabetesMed(s.name)) out.push(L(s, 'diabetes', 'medicine', 2, 'drop.fill', 'diabetesPage', { route: '/tools/diabetes' }, { step: step('care:diabetes') }));
    return out;
  }

  if (s.kind === 'lab') {
    if (s.sensitive) return [];
    // An urgent result has its own card, and nothing beside it.
    if (f.labsOut.some((l) => l.urgent)) return [];
    if (!s.date) return [L(s, 'date', 'labs', 3, 'calendar', 'labDate', s.askDate, { gap: true })];
    const out1 = s.off || f.labsOut.some((l) => l.key === s.test && l.date === s.date && !l.sensitive);
    const test = LAB_TESTS.find((t) => t.id === s.test || (t.results as string[]).includes(s.test));
    if (out1) {
      const talk = step(`result:${s.test}`);
      // Their own doctor, until a visit after this result.
      if (!f.lastVisitOn || f.lastVisitOn < s.date) out.push(L(s, 'talk', 'doctor', 5, 'stethoscope', 'talk', { route: talk?.route ?? pickCare(f).route }, { step: talk, sig: s.date }));
      out.push(L(s, 'questions', 'doctor', 2, 'checklist', 'questions', { route: '/tools/visit-prep' }));
    }
    if (test) {
      const due = step(`rule:${test.id}`);
      if (due) out.push(L(s, 'due', 'labs', 4, 'drop.fill', 'labDue', { route: due.route }, { step: due, vars: { price: due.vars.price } }));
      else out.push(L(s, 'again', 'labs', out1 && daysBetween(s.date, f.today) > 90 ? 3 : 1, 'drop.fill', 'labPrice', { route: `/tools/lab-tests?test=${test.id}` }));
    }
    // A high A1c or blood sugar: food that helps (sugar-foods.ts).
    if (out1 && /^(a1c|glu|glucose)$/i.test(s.test)) out.push(L(s, 'food', 'labs', 3, 'leaf.fill', 'sugarFoods', { route: '/tools/sugar-foods' }));
    // An A1c: the Diabetes page (its trend, carb goal and checkups).
    if (/^a1c$/i.test(s.test)) out.push(L(s, 'diabetes', 'labs', 2, 'drop.fill', 'diabetesPage', { route: '/tools/diabetes' }, { step: step('care:diabetes') }));
    return out;
  }

  if (s.kind === 'reading') {
    const key = meaningKey(s.name);
    const [v, v2] = vitalNumbers(s.value);
    const age = s.date && ISO.test(s.date) ? daysBetween(s.date, f.today) : null;
    if (key && v != null && urgentFor(key, v, v2)) return [];
    // A fever in the last 3 days: a home COVID, flu and RSV test (tools/home-tests.tsx), °F or °C.
    if (key === 'temp' && v != null && s.newest && (age == null || age <= 3) && (v >= 100.4 || (v >= 38 && v < 45)))
      out.push(L(s, 'hometest', 'labs', 3, 'testtube.2', 'homeTest', { route: '/tools/home-tests?test=rsvcombo' }));
    const rule = checkFor(s.name);
    const guess = key === 'bpest' || key === 'spo2est';
    const norm = key && !guess && key !== 'sugar' ? normFor(key, { age: f.age, sex: x.sex }, s.context) : null;
    const off = !!norm && v != null && placeOf(v, v2, norm) !== 'inRange';
    if (key === 'bpest') out.push(L(s, 'cuff', 'doctor', 4, 'heart.text.square', 'cuff', { route: '/tools/meter' }));
    if (rule && s.newest && age != null && age >= rule.every) out.push(L(s, 'again', 'doctor', 4, 'arrow.clockwise', 'again', { route: rule.route }, { sig: s.date ?? '' }));
    if (off && s.newest && (age == null || age <= 90)) out.push(L(s, 'share', 'doctor', 3, 'stethoscope', 'share', { route: '/tools/doctor-report' }, { sig: s.date ?? '' }));
    if (/^weight$/i.test(s.name) && s.newest && !f.hasHeight) out.push(L(s, 'height', 'doctor', 3, 'plus.circle', 'height', { route: '/you/profile?edit=1' }, { gap: true }));
    if (s.fresh) out.push(L(s, 'all', 'doctor', 2, 'chart.line.uptrend.xyaxis', 'all', { route: '/you/vitals' }));
    // A blood sugar reading: the Diabetes page (time in range, carbs today).
    if (key === 'sugar') out.push(L(s, 'diabetes', 'doctor', 2, 'drop.fill', 'diabetesPage', { route: '/tools/diabetes' }, { step: step('care:diabetes') }));
    return out;
  }

  if (s.kind === 'visit') {
    const due = /\d{4}-\d{2}-\d{2}/.exec(s.followUp ?? '')?.[0];
    const days = due ? daysBetween(f.today, due) : null;
    if (days != null && days >= 0 && days <= 14) out.push(L(s, 'prep', 'doctor', 4, 'checklist', 'prep', { route: '/tools/visit-prep' }, { sig: due }));
    if (!s.doctor) out.push(L(s, 'doctor', 'doctor', 3, 'plus.circle', 'visitDoctor', { ask: 'doctor' }, { gap: true }));
    if (!s.date) out.push(L(s, 'date', 'doctor', 3, 'calendar', 'visitDate', { ask: 'visited_on' }, { gap: true }));
    return out;
  }
  if (s.kind === 'condition') {
    // The start date asked as before (same id, so a rested ask stays rested), then food for blood sugar.
    if (!s.since) out.push({ ...L(s, 'since', 'doctor', 2, 'plus.circle', '', { ask: 'since' }, { gap: true }), id: `link:gap:${s.id}:since`, label: 'rowlink.since' });
    out.push(L(s, 'food', 'doctor', 2, 'leaf.fill', 'sugarFoods', { route: '/tools/sugar-foods' }));
    // The Diabetes page: carb goal, reminders, numbers and signs, all in one place.
    out.push(L(s, 'diabetes', 'doctor', 3, 'drop.fill', 'diabetesPage', { route: '/tools/diabetes' }, { step: step('care:diabetes') }));
    return out;
  }
  if (s.kind === 'contact') return s.phone ? [] : [L(s, 'phone', 'doctor', 3, 'plus.circle', 'phone', { route: `/you/doctor/${s.id}` }, { gap: true })];
  return [{ ...L(s, s.field, 'doctor', 2, 'plus.circle', '', { ask: s.field }, { gap: true }), label: s.label }];
}

/** What a saved row can be asked about; null when there is nothing (a note, a stopped medicine, something unconfirmed). */
export function subjectOf(row: YouRow, o: { dose?: DoseSchedule | null; newest?: boolean; off?: boolean } = {}): Subject | null {
  const v = row.values;
  const has = (k: string) => !!String(v[k] ?? '').trim();
  const id = row.id;
  const gap = (field: string, label: string): Subject | null => (has(field) ? null : { kind: 'gap', id, field, label: `rowlink.${label}` as MessageKey });
  switch (row.kind) {
    case 'meds':
      return row.stoppedOn ? null : { kind: 'med', id, ids: row.ids, name: row.title, sensitive: v.sensitive === '1' || isSensitiveName(row.title), dose: has('dose_text') || /\d/.test(`${row.title} ${v.raw_text ?? ''}`), times: !!o.dose, start: has('started_on') };
    case 'labs':
      return { kind: 'lab', id, test: /[A-Z]/.test(v.test_key ?? '') ? labKeyOrSlug(v.test_key) : (v.test_key ?? ''), off: o.off, date: ISO.test(v.observed_on ?? '') ? v.observed_on : has('observed_on') ? 'unclear' : null, sensitive: v.sensitive === '1' || isSensitiveName(row.title), askDate: { ask: 'observed_on' } };
    case 'vitals':
      return { kind: 'reading', id, name: v.name ?? '', value: v.value_text ?? '', context: v.context, date: v.measured_on?.slice(0, 10) || null, newest: !!o.newest };
    case 'visits':
      return { kind: 'visit', id, doctor: has('doctor'), date: has('visited_on'), followUp: row.followUp ?? null };
    case 'contacts':
      return row.contactKind && ['doctor', 'clinic', 'pharmacy'].includes(row.contactKind) ? { kind: 'contact', id, phone: has('phone') } : null;
    case 'allergies':
      return gap('reaction', 'reaction');
    case 'conditions':
      if (row.unconfirmed) return null;
      return isSugarCondition(row.title, v.code) ? { kind: 'condition', id, name: row.title, since: has('since') } : gap('since', 'since');
    case 'procedures':
      return gap('done_on', 'doneOn');
    case 'vaccines':
      return gap('given_on', 'givenOn');
    default:
      return null;
  }
}

/** Put away here, or answered on Home. A look at the row never puts Home's card away. */
const rests = (l: RowLink, x: LinkContext) => isHidden(l, x.log, x.now) || (!!l.step && isHidden(l.step, x.log.filter((e) => e.event !== 'shown'), x.now));

/** The links for a whole page of rows, in order. */
export function pickLinks(subjects: (Subject | null)[], x: LinkContext): Map<string, Picked> {
  const got = new Map<string, Picked>();
  let asks = 0;
  for (const s of subjects) {
    if (!s) continue;
    const all = linksFor(s, x).sort((a, b) => b.impact - a.impact);
    const top = all.find((l) => l.impact >= SHOWS_AT && !(x.urgent && !l.gap) && !(l.gap && asks >= MAX_ASKS) && !rests(l, x)) ?? null;
    if (top?.gap) asks++;
    got.set(s.id, { top, more: all.filter((l) => l !== top) });
  }
  return got;
}
