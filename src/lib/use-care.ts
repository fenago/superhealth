import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { getBloodType, type BloodAnswer } from '@/lib/blood-type';
import { CARE_COSTS } from '@/lib/care-costs';
import { careTeamOf, lastVisit, pharmaciesOf, type CareMember } from '@/lib/care-team';
import { buildCues, OUT_FLAG, type Cue, type CueInput } from '@/lib/cues';
import { loadPharmacy, type Pharmacy } from '@/lib/pharmacy';
import { loadRefills, refillDaysLeft } from '@/lib/refills';
import { isSensitiveName } from '@/lib/sensitive';
import { buildCandidates, isDue, loadCheckIn, pickQuestions, type CheckInInput, type CheckInState, type CheckQ } from '@/lib/profile-checkin';
import { backfillPastedVisits } from '@/lib/visit-backfill';
import { doseOf, loadYou, useYou, type YouData } from '@/lib/you';
import { areaOf } from '@/lib/dental-eye';

/**
 * Everything the You dashboard, Home's For-you and the check-in need about the person's care, built
 * from the record: care team, preferred pharmacy, last visit, cues (cues.ts) and check-in questions
 * (profile-checkin.ts). Reads only this phone.
 */
export const todayLocal = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** questionBoost: the graph model's next-question scores per item (screen state, worked out from the graph). */
type Extras = { blood: BloodAnswer | null; lowMeds: { name: string; daysLeft: number }[]; kvPharmacy: Pharmacy | null; checkIn: CheckInState | null; questionBoost?: Record<string, number> };
const NO_EXTRAS: Extras = { blood: null, lowMeds: [], kvPharmacy: null, checkIn: null };

async function loadExtras(personId: string): Promise<Extras> {
  const [blood, refills, kvPharmacy, checkIn] = await Promise.all([
    getBloodType(personId),
    loadRefills(personId).catch(() => []),
    personId === 'me' ? loadPharmacy().catch(() => null) : Promise.resolve(null),
    loadCheckIn(personId),
  ]);
  // The refill tracker (tools/refills.tsx): this person's prescriptions with a fill day and supply.
  const lowMeds: Extras['lowMeds'] = refills.map((r) => ({ name: r.name, daysLeft: refillDaysLeft(r) }));
  return { blood, lowMeds, kvPharmacy, checkIn, questionBoost: questionBoost(personId) };
}

/**
 * The graph model's view of which check-in questions would help most (health-graph/learn.ts checkInBoost): never
 * waited for. The last answer is used and a fresh one is worked out behind, for the next time the screen loads.
 */
const boosts = new Map<string, Record<string, number>>();
function questionBoost(personId: string): Record<string, number> {
  import('@/lib/health-graph/learn')
    .then((L) => L.checkInBoost(personId))
    .then((b) => void boosts.set(personId, b))
    .catch(() => {});
  return boosts.get(personId) ?? {};
}

export type CareSummary = {
  doctors: CareMember[];
  pharmacy: CareMember | null;
  /** The pharmacy saved on the arrival-tip screen (tools/pharmacy), when none is in the record. */
  kvPharmacy: Pharmacy | null;
  lastVisit: ReturnType<typeof lastVisit>;
  cues: Cue[];
  blood: BloodAnswer | null;
  questions: CheckQ[];
  checkInDue: boolean;
  /** Short lines about what's new (no sensitive results), for the check-in's AI questions. */
  recentText: string[];
};

function followUps(d: YouData) {
  // Dental and eye follow-ups ("next cleaning") are their own steps (dental-eye.ts), not "call your doctor".
  return d.visits
    .filter((v) => v.values.follow_up_on && !areaOf(`${v.title} ${v.values.doctor ?? ''}`))
    .map((v) => ({ on: v.values.follow_up_on, what: v.values.follow_up ?? '', doctor: v.values.doctor ?? '' }));
}

export function cueInputFrom(d: YouData, x: Extras, today = todayLocal()): CueInput {
  return {
    today,
    doctors: careTeamOf(d).filter((m) => m.kind !== 'telehealth').map((m) => ({ id: m.id, name: m.name, isPrimary: m.isPrimary })),
    hasPharmacy: pharmaciesOf(d).length > 0 || !!x.kvPharmacy,
    lastVisitOn: lastVisit(d)?.date ?? null,
    followUps: followUps(d),
    // Never a private result (HIV, STI, pregnancy…): these cues name the test, and the top one shows on Home.
    labsOut: d.labs.filter((l) => OUT_FLAG.test((l.values.flag ?? '').trim()) && l.values.sensitive !== '1' && !isSensitiveName(l.values.name || l.title)).map((l) => ({ test: l.values.name || l.values.test_key?.toUpperCase() || l.title, date: l.values.observed_on ?? '' })),
    hasLabs: d.labs.length > 0,
    lowMeds: x.lowMeds,
    tele: { low: CARE_COSTS.tele.low, high: CARE_COSTS.tele.high },
  };
}

const daysSince = (ms: number, today: string) => Math.max(0, Math.round((Date.parse(`${today}T12:00:00`) - ms) / 86_400_000));

/** What's new in the record lately, for the check-in. Sensitive results (HIV, STI, pregnancy, drug tests) never. */
export function recentOf(d: YouData, today = todayLocal()): NonNullable<CheckInInput['recent']> {
  const recent = (ms: number, n: number) => daysSince(ms, today) <= n;
  return {
    flagged: d.labs
      .filter((l) => recent(l.createdAt, 21) && OUT_FLAG.test((l.values.flag ?? '').trim()) && l.values.sensitive !== '1' && !isSensitiveName(l.values.name || l.title))
      .map((l) => {
        const f = (l.values.flag ?? '').trim().toUpperCase();
        return { id: l.id, label: l.values.name || l.title, flag: (f.startsWith('H') ? 'H' : f.startsWith('L') ? 'L' : 'A') as 'H' | 'L' | 'A', date: l.values.observed_on ?? '', days: daysSince(l.createdAt, today) };
      }),
    meds: d.meds.filter((m) => !m.stoppedOn && recent(m.createdAt, 30)).map((m) => ({ id: m.ids[0], name: shortName(m.title), days: daysSince(m.createdAt, today) })),
    // Only a real diagnosis: not one the record lists as possible, not a private one, not a fact (smoking, a screening score).
    conditions: d.conditions
      .filter((c) => recent(c.createdAt, 30) && !c.unconfirmed && c.values.sensitive !== '1' && (c.values.category || 'condition') === 'condition' && !isSensitiveName(c.title))
      .map((c) => ({ id: c.id, name: shortName(c.title), days: daysSince(c.createdAt, today) })),
    visits: d.visits
      .filter((v) => recent(v.createdAt, 30))
      .map((v) => ({ id: v.id, date: v.values.visited_on || new Date(v.createdAt).toISOString().slice(0, 10), days: daysSince(v.createdAt, today), hasFollowUp: !!(v.values.follow_up_on || v.values.follow_up) })),
  };
}

/** What's new lately, in short lines for the AI (sensitive results and facts left out). */
/** A saved name as a question can say it: the first part only ("Type 2 diabetes. Allergic to…" → "Type 2 diabetes"). */
const shortName = (s: string) => s.split(/[.;\n]\s/)[0].replace(/[.;\s]+$/, '').slice(0, 60);

export function recentLines(d: YouData, today = todayLocal()): string[] {
  const r = recentOf(d, today);
  const value = new Map(d.labs.map((l) => [l.id, `${l.values.value_text ?? ''} ${l.values.unit ?? ''}`.trim()]));
  return [
    ...(r.flagged ?? []).map((l) => `Lab result ${l.label} ${value.get(l.id) ?? ''} (${l.flag === 'H' ? 'high' : l.flag === 'L' ? 'low' : 'out of range'}) on ${l.date}`),
    ...(r.meds ?? []).map((m) => `Added the medicine ${m.name} ${m.days} days ago`),
    ...(r.conditions ?? []).map((c) => `Added the condition ${c.name} ${c.days} days ago`),
    ...d.visits.filter((v) => (r.visits ?? []).some((x) => x.id === v.id)).map((v) => `Doctor visit on ${v.values.visited_on || ''}: ${v.title.slice(0, 120)}`),
    ...d.loose.filter((f) => daysSince(f.createdAt, today) <= 30 && !isSensitiveName(f.title)).slice(0, 5).map((f) => `Said: ${f.title.slice(0, 120)}`),
  ];
}

export function checkInInputFrom(d: YouData, x: Extras, today = todayLocal()): CheckInInput {
  const visit = lastVisit(d)?.date ?? null;
  const newest = new Map<string, { test: string; label: string; date: string }>();
  for (const l of d.labs) {
    const test = l.values.test_key ?? '';
    const date = l.values.observed_on || new Date(l.createdAt).toISOString().slice(0, 10);
    const had = newest.get(test);
    if (test && (!had || had.date < date)) newest.set(test, { test, label: l.title, date });
  }
  return {
    today,
    doctors: careTeamOf(d).map((m) => ({ id: m.id, name: m.name, phone: m.phone, role: m.role, isPrimary: m.isPrimary })),
    meds: d.meds.filter((m) => !m.stoppedOn).map((m) => ({ id: m.ids[0], name: m.title, hasDose: !!doseOf(d, m) })),
    labs: [...newest.values()],
    bloodType: x.blood,
    hasPharmacy: pharmaciesOf(d).length > 0 || !!x.kvPharmacy,
    allergiesKnown: d.allergies.length > 0 || d.none.includes('allergies'),
    supplementsKnown: d.meds.some((m) => /\b(vitamin|supplement|multivitamin|fish oil|omega|biotin|calcium|iron|magnesium|zinc|probiotic|turmeric|herb)/i.test(m.title)),
    lastVisitOn: visit,
    followUpsDue: followUps(d)
      .filter((f) => f.on < today && (!visit || visit < f.on))
      .map((f) => f.on),
    insuranceKnown: !!d.person?.insurance && d.person.insurance !== 'unknown',
    recent: recentOf(d, today),
    personal: d.loose
      .filter((f) => (f.values.category ?? 'other') !== 'other')
      .map((f) => ({ id: f.id, text: f.title, date: f.values.happened_on && /^\d{4}-\d{2}-\d{2}$/.test(f.values.happened_on) ? f.values.happened_on : new Date(f.createdAt).toISOString().slice(0, 10) })),
  };
}

export function summarize(d: YouData | null, x: Extras): CareSummary | null {
  if (!d) return null;
  const pharmacies = pharmaciesOf(d);
  const qs = pickQuestions(buildCandidates(checkInInputFrom(d, x)), x.checkIn?.asked ?? {}, Date.now(), 6, x.questionBoost);
  return {
    doctors: careTeamOf(d),
    pharmacy: pharmacies[0] ?? null,
    kvPharmacy: x.kvPharmacy,
    lastVisit: lastVisit(d),
    cues: buildCues(cueInputFrom(d, x)),
    blood: x.blood,
    questions: qs,
    checkInDue: !!x.checkIn && isDue(x.checkIn) && qs.length >= 2,
    recentText: recentLines(d),
  };
}

/** For screens: the person's You data plus the care summary. Refreshes on focus and on record changes. */
export function useCare(personId: string) {
  const you = useYou(personId);
  const [extras, setExtras] = useState<Extras>(NO_EXTRAS);
  const reload = useCallback(() => {
    loadExtras(personId)
      .then(setExtras)
      .catch(() => {});
  }, [personId]);
  // Reload when the screen comes back, and whenever the record changes (blood type, check-in).
  useFocusEffect(reload);
  const data = you.data;
  useEffect(() => {
    if (data) reload();
  }, [data, reload]);
  // Once: visits in notes pasted before visits were read from them (visit-backfill.ts).
  useEffect(() => {
    backfillPastedVisits(personId).catch(() => {});
  }, [personId]);
  const care = useMemo(() => summarize(data, extras), [data, extras]);
  return { data, care, reload };
}

/** Outside React (Home's For-you): the summary once. */
export async function loadCareSummary(personId: string): Promise<CareSummary | null> {
  const [d, x] = await Promise.all([loadYou(personId), loadExtras(personId)]);
  return summarize(d, x);
}
