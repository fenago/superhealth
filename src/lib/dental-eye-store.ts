/**
 * Loads and saves teeth and eyes (dental-eye.ts) through the person's records, so the health graph gets every part:
 * the visit (visit_summaries), work done (procedures), prescriptions and eye pressure (vitals) and "wears glasses"
 * (one lifestyle fact). Works on the web preview too (you.ts keeps the same rows there).
 */
import { loadBody } from '@/lib/body-basics';
import { dbAvailable } from '@/lib/db';
import { cadence, dentalEyeFrom, QUICK, quickFrom, quickOf, visitPlan, WEAR_TAG, WEAR_TEXT, wearOf, type Context, type DentalEye, type QuickTag, type VisitInput } from '@/lib/dental-eye';
import { isSensitiveName } from '@/lib/sensitive';
import { todayLocal } from '@/lib/use-care';
import { addRow, loadYou, removeRow, type YouData } from '@/lib/you';

async function ageOf(person: string): Promise<number | undefined> {
  if (!dbAvailable) return undefined;
  const { people } = await import('@/lib/repo');
  const y = (await people.get(person).catch(() => null))?.birth_year;
  return y ? new Date().getFullYear() - y : undefined;
}

/** The context the due dates and reasons come from, out of the person's own record. */
export async function contextOf(person: string, you?: YouData): Promise<Context> {
  const d = you ?? (await loadYou(person));
  const [body, age] = await Promise.all([loadBody(person).catch(() => null), ageOf(person)]);
  // Found by its words (the tag is kept in the record, but the row values here don't carry tags).
  const wearRow = d.loose.find((r) => !!wearOf(r.values.text ?? r.title));
  return {
    today: todayLocal(),
    age,
    conditions: d.conditions.filter((c) => !c.unconfirmed && c.values.sensitive !== '1' && (c.values.category || 'condition') === 'condition' && !isSensitiveName(c.title)).map((c) => c.title),
    meds: d.meds.filter((m) => !m.stoppedOn && m.values.sensitive !== '1').map((m) => m.title),
    smokes: body?.smoke === 'current',
    wears: wearRow ? wearOf(wearRow.values.text ?? wearRow.title) : undefined,
    quick: quickFrom(d.loose.map((r) => r.values.text ?? r.title)),
  };
}

export async function loadDentalEye(person: string, you?: YouData): Promise<DentalEye> {
  const d = you ?? (await loadYou(person));
  return dentalEyeFrom(d.visits, d.procedures, d.vitals, await contextOf(person, d));
}

/** Save one visit as records. Returns what was written, so the card can say it. */
export async function saveDentalEyeVisit(person: string, v: VisitInput): Promise<{ visit: boolean; procedures: number; readings: number }> {
  const ctx = await contextOf(person);
  const plan = visitPlan(v, cadence(v.area, ctx).every);
  const extra = { found: plan.visit.found, tests: plan.visit.tests, follow_up: plan.visit.follow_up, follow_up_on: plan.visit.follow_up_on };
  let procs = 0;
  for (const p of plan.procedures) if (await addRow('procedures', person, { name: p.name, done_on: p.done_on }, { notes: p.notes, facility: p.facility, kind: 'procedure' }, true)) procs++;
  let reads = 0;
  for (const r of plan.vitals) if (await addRow('vitals', person, { name: r.name, value_text: r.value_text, unit: r.unit, measured_on: r.measured_on }, { status: 'confirmed' }, true)) reads++;
  // The visit last, and not quiet: every screen showing the record reloads once.
  const id = await addRow('visits', person, { summary: plan.visit.summary, visited_on: plan.visit.visited_on, doctor: plan.visit.doctor ?? '' }, extra);
  return { visit: !!id, procedures: procs, readings: reads };
}

/** Glasses, contacts, both or neither: one fact, replaced on change. */
/** null clears the answer (a second tap on the chosen chip). */
export async function saveWear(person: string, wears: NonNullable<Context['wears']> | null) {
  const d = await loadYou(person);
  const old = d.loose.filter((r) => !!wearOf(r.values.text ?? r.title));
  if (old.length) await removeRow('loose', old.map((r) => r.id));
  if (!wears) return;
  await addRow('loose', person, { text: WEAR_TEXT[wears] }, { category: 'lifestyle', tags: JSON.stringify([WEAR_TAG]) });
}

/** One quick question's answer (QUICK): one fact, replaced on change; null clears it. */
export async function saveQuick(person: string, tag: QuickTag, option: string | null) {
  const d = await loadYou(person);
  const old = d.loose.filter((r) => quickOf(r.values.text ?? r.title)?.tag === tag);
  if (old.length) await removeRow('loose', old.map((r) => r.id));
  const words = option ? (QUICK[tag].options as Record<string, string>)[option] : undefined;
  if (!words) return;
  await addRow('loose', person, { text: words }, { category: 'lifestyle', tags: JSON.stringify([tag]) });
}
