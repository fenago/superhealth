import { CHEAP_MEDS, shortMed, type HomePick } from '@/lib/home-picks';
import { isSensitiveName } from '@/lib/sensitive';
import { needsSetup } from '@/lib/diabetes-words';
import type { NextStep, StepFacts } from './types';

/**
 * Facts → steps. Pure: scripts/next-steps-selftest.ts. Every line says only what the record says. Nothing private
 * (HIV, STI, pregnancy, drug treatment…) ever becomes a step, nothing here is a diagnosis, and no step asks anyone to
 * start, stop or change a medicine.
 */
const DAY = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
const isDay = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const usd = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;

export const VIDEO_VISIT = '/need/doctor?tele=1';

/** Their own doctor's page (call, portal, book). A video visit only when no doctor is saved. */
export function pickCare(f: Pick<StepFacts, 'doctors'>, named?: string): { own: boolean; name: string; route: string } {
  const want = named?.trim().toLowerCase();
  const own = (want ? f.doctors.find((d) => d.id && d.name.toLowerCase() === want) : undefined) ?? f.doctors.find((d) => d.isPrimary && d.id) ?? f.doctors.find((d) => d.id);
  return own ? { own: true, name: isSensitiveName(own.name) ? '' : own.name, route: `/you/doctor/${own.id}` } : { own: false, name: '', route: VIDEO_VISIT };
}

export function buildSteps(f: StepFacts): NextStep[] {
  const out: NextStep[] = [];
  const visit = isDay(f.lastVisitOn) ? f.lastVisitOn : null;

  const addMed: NextStep = { id: 'start:medicine', promise: 'medicine', source: 'start', title: 'nextstep.startMed_t', why: 'nextstep.startMed_w', action: 'nextstep.startMed_a', vars: {}, route: '/you/meds', impact: 3, effort: 1, cooldownDays: 14, sig: 'none' };
  const addDoctor: NextStep = { id: 'start:doctor', promise: 'doctor', source: 'start', title: 'nextstep.startDoc_t', why: 'nextstep.startDoc_w', action: 'nextstep.startDoc_a', vars: {}, route: '/you/doctor-add', impact: 2, effort: 1, cooldownDays: 30, sig: 'none' };
  // Brand new: one easy thing, not a list of everything that is missing.
  if (f.empty) return [f.noMeds ? addDoctor : addMed];

  // An urgent result stands alone, and leads to the page that says what to do now.
  const shown = f.labsOut.filter((l) => !l.sensitive && !isSensitiveName(l.name) && isDay(l.date));
  const urgent = shown.filter((l) => l.urgent).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (urgent)
    return [{ id: `urgent:${urgent.key}`, promise: 'doctor', source: 'urgent', title: 'nextstep.urgent_t', why: 'nextstep.urgent_w', action: 'nextstep.urgent_a', vars: { test: urgent.name, date: urgent.date }, route: '/tools/lab-results', impact: 5, effort: 1, cooldownDays: 0, sig: urgent.date, visit: true, urgent: true }];

  // A follow-up that passed with no visit since.
  const due = f.followUps
    .filter((x) => isDay(x.due) && x.due < f.today && daysBetween(x.due, f.today) <= 365 && (!visit || visit < x.due) && !isSensitiveName(x.what) && !isSensitiveName(x.doctor))
    .sort((a, b) => b.due.localeCompare(a.due))[0];
  if (due) {
    const c = pickCare(f, due.doctor);
    out.push({ id: `care:followup:${due.key}`, promise: 'doctor', source: 'care', title: 'nextstep.followUp_t', why: c.name ? 'nextstep.followUp_w' : 'nextstep.followUp_w2', action: c.own ? 'nextstep.callOwn_a' : 'nextstep.video_a', vars: { date: due.due, doctor: c.name }, route: c.route, impact: 4, effort: 2, overdueDays: daysBetween(due.due, f.today), cooldownDays: 7, sig: due.due, visit: true });
  }

  // A result outside the usual range with no visit since (the last year).
  for (const l of shown.filter((x) => daysBetween(x.date, f.today) <= 365 && daysBetween(x.date, f.today) >= 0 && (!visit || visit < x.date))) {
    const c = pickCare(f);
    out.push({ id: `result:${l.key}`, promise: 'doctor', source: 'result', title: 'nextstep.result_t', why: c.name ? 'nextstep.result_w' : 'nextstep.result_w2', action: c.own ? 'nextstep.callOwn_a' : 'nextstep.video_a', vars: { test: l.name, date: l.date, doctor: c.name }, route: c.route, impact: 4, effort: 2, overdueDays: Math.min(10, daysBetween(l.date, f.today)), cooldownDays: 14, sig: l.date, visit: true });
  }

  // Running low. A month after the supply ended, the saved fill day is old news, not a warning.
  for (const r of f.refills.filter((x) => x.daysLeft <= 7 && x.daysLeft >= -30 && !x.sensitive && !isSensitiveName(x.name)))
    out.push({ id: `refill:${r.id}`, promise: 'medicine', source: 'refill', title: r.daysLeft <= 0 ? 'nextstep.refillOut_t' : 'nextstep.refill_t', why: 'nextstep.refill_w', action: 'nextstep.refill_a', vars: { name: shortMed(r.name) || r.name, count: Math.max(1, r.daysLeft) }, route: '/tools/refills', impact: r.daysLeft <= 3 ? 5 : 4, effort: 1, overdueDays: Math.max(0, -r.daysLeft), cooldownDays: 2, sig: r.filled });

  // Paying more than a price already saved on this phone; otherwise one medicine whose price is worth a look.
  const meds = f.prices.filter((m) => !m.sensitive && !isSensitiveName(m.name)).map((m) => ({ ...m, name: shortMed(m.name) || m.name }));
  const route = (name: string) => `/tools/cheaper?q=${encodeURIComponent(name)}`;
  const over = meds.filter((m) => m.mine != null && m.low && m.mine - m.low.cents >= 500);
  for (const m of over)
    out.push({ id: `price:${m.id}`, promise: 'medicine', source: 'price', title: 'nextstep.save_t', why: 'nextstep.save_w', action: 'nextstep.save_a', vars: { name: m.name, amount: usd(m.mine! - m.low!.cents), mine: usd(m.mine!), low: usd(m.low!.cents), seller: m.low!.seller, date: m.low!.on }, route: route(m.name), impact: 3, effort: 2, dollarsPerYear: ((m.mine! - m.low!.cents) / 100) * 12, cooldownDays: 30, sig: `${m.mine}-${m.low!.cents}` });
  const look = over.length ? undefined : (meds.find((m) => m.mine == null && m.low && !CHEAP_MEDS.test(m.name)) ?? meds.find((m) => m.mine == null && !CHEAP_MEDS.test(m.name)));
  if (look)
    out.push({ id: `price:${look.id}`, promise: 'medicine', source: 'price', title: 'nextstep.price_t', why: look.low ? 'nextstep.price_w' : 'nextstep.price_w2', action: 'nextstep.save_a', vars: { name: look.name, ...(look.low ? { seller: look.low.seller, low: usd(look.low.cents), date: look.low.on } : {}) }, route: route(look.name), impact: 2, effort: 1, cooldownDays: 60, sig: 'look' });

  // Lab tests the care rules say are due (sensitive and genetic ones never come in).
  for (const d of f.labsDue.filter((x) => !isSensitiveName(x.name)))
    out.push({ id: `rule:${d.part}`, promise: 'labs', source: 'rule', title: 'nextstep.lab_t', why: d.because ? 'nextstep.lab_w' : 'nextstep.lab_w2', action: 'nextstep.lab_a', vars: { test: d.name, because: d.because, seller: d.seller, price: usd(d.price * 100) }, route: d.route, impact: d.overdue ? 4 : 3, effort: 2, cooldownDays: 30, sig: d.lastDone ?? 'never' });

  // Small gaps that are easy to fill. Never asks for a reading they already have from the last year.
  const adult = f.age == null || f.age >= 18;
  if (adult && (!isDay(f.lastBp) || daysBetween(f.lastBp, f.today) > 365))
    out.push({ id: 'number:bp', promise: 'doctor', source: 'number', title: 'nextstep.bp_t', why: f.bpCondition ? 'nextstep.bp_w2' : 'nextstep.bp_w', action: 'nextstep.bp_a', vars: {}, route: '/tools/meter', impact: f.bpCondition ? 3 : 2, effort: 2, cooldownDays: 30, sig: f.lastBp ?? 'none' });
  if (adult && !f.hasWeight) out.push({ id: 'number:weight', promise: 'doctor', source: 'number', title: 'nextstep.weight_t', why: 'nextstep.weight_w', action: 'nextstep.weight_a', vars: {}, route: '/you/profile', impact: 1, effort: 1, cooldownDays: 60, sig: 'none' });
  if (!f.hasMeds && !f.noMeds) out.push({ ...addMed, impact: 2 });
  if (!f.doctors.length) out.push(addDoctor);
  else if (!due && (!visit || daysBetween(visit, f.today) > 365)) {
    const c = pickCare(f);
    out.push({ id: 'care:checkup', promise: 'doctor', source: 'care', title: visit ? 'nextstep.checkup_t' : 'nextstep.checkup_t2', why: c.name ? 'nextstep.checkup_w' : 'nextstep.checkup_w2', action: c.own ? 'nextstep.callOwn_a' : 'nextstep.video_a', vars: { doctor: c.name }, route: c.route, impact: 2, effort: 2, cooldownDays: 30, sig: visit ?? 'none', visit: true });
  }
  // Teeth and eyes: a cleaning or an eye exam that is due, from the last saved visit (dental-eye.ts). Adults only.
  const de = f.dentalEye;
  if (de && adult) {
    if (de.dentalDue)
      out.push({ id: 'care:dental', promise: 'doctor', source: 'care', title: 'teeth.stepDental_t', why: de.dentalLast ? 'teeth.stepDental_w' : 'teeth.stepDental_w2', action: 'teeth.stepDental_a', vars: de.dentalLast ? { date: de.dentalLast } : {}, route: '/you/profile', impact: de.dentalLast ? 2 : 1, effort: 2, cooldownDays: 30, sig: de.dentalLast ?? 'none' });
    if (de.eyeDue)
      out.push({ id: 'care:eye', promise: 'doctor', source: 'care', title: 'teeth.stepEye_t', why: de.eyeLast ? 'teeth.stepEye_w' : 'teeth.stepEye_w2', action: 'teeth.stepEye_a', vars: { ...(de.eyeLast ? { date: de.eyeLast } : {}), because: de.eyeBecause }, route: '/you/profile', impact: de.eyeBecause ? 3 : de.eyeLast ? 2 : 1, effort: 2, cooldownDays: 30, sig: de.eyeLast ?? 'none' });
    // A blood thinner or bone medicine: once, so the dentist hears about it before any work.
    for (const x of de.tell.filter((y) => y.key === 'tellBlood' || y.key === 'tellBone').slice(0, 1))
      out.push({ id: `care:tell:${x.key}`, promise: 'medicine', source: 'care', title: 'teeth.stepTell_t', why: 'teeth.stepTell_w', action: 'teeth.stepTell_a', vars: { med: shortMed(x.med) || x.med }, route: '/you/profile', impact: 1, effort: 1, cooldownDays: 365, sig: x.med });
  }
  // Diabetes or prediabetes, and no eating plan yet or a diabetes medicine with no reminder: set up the Diabetes page.
  // "Not now" rests it two weeks; "Not for me" for good (the sig never changes). Gone once it is filled in.
  const dm = f.diabetes;
  if (dm && needsSetup(dm))
    out.push({ id: 'care:diabetes', promise: 'medicine', source: 'care', title: 'diabetes.step_t', why: 'diabetes.step_w', action: 'diabetes.step_a', vars: {}, route: '/tools/diabetes', impact: 3, effort: 1, cooldownDays: 14, sig: 'setup' });
  if (!f.hasPharmacy && f.hasMeds) out.push({ id: 'care:pharmacy', promise: 'medicine', source: 'care', title: 'nextstep.pharmacy_t', why: 'nextstep.pharmacy_w', action: 'nextstep.pharmacy_a', vars: {}, route: '/you/doctor-add?kind=pharmacy', impact: 1, effort: 1, cooldownDays: 60, sig: 'none' });
  if (!f.hasLabs) out.push({ id: 'care:labs', promise: 'labs', source: 'care', title: 'nextstep.pastLabs_t', why: 'nextstep.pastLabs_w', action: 'nextstep.pastLabs_a', vars: {}, route: '/you/request-labs', impact: 2, effort: 2, cooldownDays: 60, sig: 'none' });
  return out;
}

/** The on-phone model's ideas fill in only where the record itself has nothing to say for that promise. */
export function withPicks(steps: NextStep[], picks: HomePick[]): NextStep[] {
  if (steps.some((s) => s.urgent)) return steps;
  const taken = new Set(steps.filter((s) => s.source !== 'number' && s.source !== 'start').map((s) => s.promise));
  return [
    ...steps,
    ...picks
      .filter((p) => !taken.has(p.promise) && !Object.values(p.vars).some(isSensitiveName))
      .map((p): NextStep => ({ id: `risk:${p.id}`, promise: p.promise, source: 'risk', title: p.title, why: p.why.key, action: p.action, vars: p.vars, route: p.route, impact: 2, effort: 2, cooldownDays: 30, sig: p.id, visit: p.promise === 'doctor', pick: p })),
  ];
}
