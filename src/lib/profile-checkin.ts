import type { MessageKey } from '@/i18n';
import { learningAllowed, learningAllowedNow, learnPrefs } from '@/lib/learn-prefs';

/**
 * Check-ins after the first profile: every couple of days, 2 to 6 quick questions (Home card, an
 * optional notification), mostly answered with a tap. Never more than 6, and none when there's
 * nothing worth asking.
 *
 * What's asked, in this order:
 *  1. What's new in the record: a result out of range saved lately, a medicine or condition just
 *     added, a recent visit. Each is asked once (never about sensitive results).
 *  2. Gaps and staleness: a doctor without a phone, a medicine with no dose time, an A1C over a year
 *     old, no primary doctor, blood type… Asked again after a month at the soonest.
 *  3. A small bank of tap-only questions about daily life (sleep, exercise, smoking, checkups),
 *     each asked again after about 4 months.
 * With the AI on, the screen adds up to 2 of its own clarifying questions from the same recent
 * records (checkin-ai.ts), still with tap answers and still within the 6.
 *
 * This part is pure (scripts/care-selftest.ts): buildCandidates + pickQuestions. It works with no AI.
 * The screen (src/app/(home,you,map,more,ask)/you/checkin.tsx) saves answers through a confirm list (nothing saved
 * until the person says yes).
 */
export type QKind = 'text' | 'phone' | 'yesno' | 'doctor' | 'blood' | 'role' | 'choice' | 'yesmore' | 'talk';
/** A tap answer: its label, and the fact it saves about the person (in their words), if any. */
export type QOption = { label: MessageKey | string; fact?: MessageKey | string; stop?: boolean };
export type CheckQ = {
  /** Stable id: same gap → same id, so "not the same six" can be checked. */
  id: string;
  kind: QKind;
  text: MessageKey;
  vars: Record<string, string>;
  /** Shown under the question ("Not sure? An old lab report…"). */
  help?: MessageKey;
  /** What the answer updates. */
  target?: { doctorId?: string; medId?: string; name?: string; test?: string };
  /** Lower first. */
  priority: number;
  /** Tap answers ('choice'). Labels and facts are message keys, or plain text from the AI. */
  options?: QOption[];
  /** Where a fact from this question goes on the profile. */
  category?: 'lifestyle' | 'preference' | 'access' | 'other';
  /** From something new in the record: asked once, before anything else. */
  fresh?: boolean;
  /** Days before it may be asked again (fresh ones: never). */
  again?: number;
  /** Written by the AI (its text is plain words, not message keys). */
  ai?: boolean;
};

export type CheckInInput = {
  today: string; // YYYY-MM-DD
  doctors: { id: string; name: string; phone: string; role: string | null; isPrimary: boolean }[];
  meds: { id: string; name: string; hasDose: boolean }[];
  /** Newest result per test. */
  labs: { test: string; label: string; date: string }[];
  bloodType: string | null;
  hasPharmacy: boolean;
  /** Allergies listed, or "no known allergies" said. */
  allergiesKnown: boolean;
  /** Vitamins or supplements listed. When false, ask once in a while (they can change lab results). */
  supplementsKnown?: boolean;
  lastVisitOn: string | null;
  /** Follow-up dates that passed. */
  followUpsDue: string[];
  insuranceKnown: boolean;
  /** Confirmed personal facts (fears, preferences, access…), to confirm or refresh when stale. */
  personal?: { id: string; text: string; date: string }[];
  /** New in the record lately (days = how long ago it was added). Sensitive results left out. */
  recent?: {
    flagged?: { id: string; label: string; flag: 'H' | 'L' | 'A'; date: string; days: number }[];
    meds?: { id: string; name: string; days: number }[];
    conditions?: { id: string; name: string; days: number }[];
    visits?: { id: string; date: string; days: number; hasFollowUp: boolean }[];
  };
};

const opt = (label: MessageKey, fact?: MessageKey, stop?: boolean): QOption => ({ label, ...(fact ? { fact } : {}), ...(stop ? { stop } : {}) });

/** Daily life, tap answers only, asked again after about 4 months. */
export const LIFE_BANK: CheckQ[] = (
  [
  { id: 'life:sleep', kind: 'choice', text: 'care.q_sleep', vars: {}, options: [opt('care.o_sleep1', 'care.f_sleep1'), opt('care.o_sleep2', 'care.f_sleep2'), opt('care.o_sleep3', 'care.f_sleep3')] },
  { id: 'life:move', kind: 'choice', text: 'care.q_move', vars: {}, options: [opt('care.o_move1', 'care.f_move1'), opt('care.o_move2', 'care.f_move2'), opt('care.o_move3', 'care.f_move3')] },
  { id: 'life:smoke', kind: 'choice', text: 'care.q_smoke', vars: {}, options: [opt('care.o_smoke1', 'care.f_smoke1'), opt('care.o_smoke2', 'care.f_smoke2'), opt('care.o_smoke3', 'care.f_smoke3')] },
  { id: 'life:drink', kind: 'choice', text: 'care.q_drink', vars: {}, options: [opt('care.o_drink1', 'care.f_drink1'), opt('care.o_drink2', 'care.f_drink2'), opt('care.o_drink3', 'care.f_drink3')] },
  { id: 'life:stress', kind: 'choice', text: 'care.q_stress', vars: {}, options: [opt('care.o_stress1', 'care.f_stress1'), opt('care.o_stress2', 'care.f_stress2'), opt('care.o_stress3', 'care.f_stress3')] },
  { id: 'life:dentist', kind: 'choice', text: 'care.q_dentist', vars: {}, options: [opt('care.o_when1', 'care.f_dentist1'), opt('care.o_when2', 'care.f_dentist2'), opt('care.o_when3', 'care.f_dentist3')] },
  { id: 'life:eyes', kind: 'choice', text: 'care.q_eyes', vars: {}, options: [opt('care.o_when1', 'care.f_eyes1'), opt('care.o_when2', 'care.f_eyes2'), opt('care.o_when3', 'care.f_eyes3')] },
  { id: 'life:flu', kind: 'choice', text: 'care.q_flu', vars: {}, options: [opt('care.ciYes', 'care.f_flu1'), opt('care.ciNo', 'care.f_flu2'), opt('care.o_notSure')] },
  ] as Omit<CheckQ, 'priority'>[]
).map((q, i) => ({ ...q, category: 'lifestyle' as const, again: 120, priority: 70 + i }));

/** The open question: tap the mic and just talk. In about every other check-in (talking says a lot). */
export const TALK_Q: CheckQ = { id: 'talk', kind: 'talk', text: 'care.q_talk', vars: {}, help: 'care.ciTalkHint', again: 4, priority: 90 };

/** Questions about what's new in the record. Asked once each. */
export function freshQuestions(r: NonNullable<CheckInInput['recent']>): CheckQ[] {
  const q: CheckQ[] = [];
  for (const l of (r.flagged ?? []).filter((x) => x.days <= 21).slice(0, 2)) {
    const how: MessageKey = l.flag === 'H' ? 'care.ciHigh' : l.flag === 'L' ? 'care.ciLow' : 'care.ciOut';
    q.push({
      id: `lab:${l.id}`,
      kind: 'choice',
      text: 'care.q_labTalk',
      vars: { test: l.label, date: l.date, how },
      options: [opt('care.o_talked', 'care.f_talked'), opt('care.o_notYet', 'care.f_notYet'), opt('care.o_noDoc')],
      category: 'other',
      fresh: true,
      priority: 2,
    });
  }
  for (const m of (r.meds ?? []).filter((x) => x.days >= 3 && x.days <= 30).slice(0, 2))
    q.push({
      id: `newMed:${m.id}`,
      kind: 'choice',
      text: 'care.q_medGoing',
      vars: { med: m.name },
      target: { medId: m.id, name: m.name },
      options: [opt('care.o_medFine'), opt('care.o_medSide', 'care.f_medSide'), opt('care.o_medStopped', undefined, true), opt('care.o_medNotYet')],
      category: 'other',
      fresh: true,
      priority: 3,
    });
  for (const c of (r.conditions ?? []).filter((x) => x.days <= 30).slice(0, 1))
    q.push({
      id: `newDx:${c.id}`,
      kind: 'choice',
      text: 'care.q_dxWho',
      vars: { name: c.name },
      options: [opt('care.o_dxDoctor', 'care.f_dxDoctor'), opt('care.o_dxThink', 'care.f_dxThink')],
      category: 'other',
      fresh: true,
      priority: 4,
    });
  for (const v of (r.visits ?? []).filter((x) => x.days <= 30 && !x.hasFollowUp).slice(0, 1))
    q.push({
      id: `visit:${v.id}`,
      kind: 'choice',
      text: 'care.q_visitAgain',
      vars: { date: v.date },
      options: [opt('care.ciYes', 'care.f_visitAgain'), opt('care.ciNo'), opt('care.o_notSure')],
      category: 'other',
      fresh: true,
      priority: 5,
    });
  return q;
}

const ageDays = (date: string, today: string) => Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${date}T12:00:00`)) / 86_400_000);

/** Every question that fits this profile right now, most useful first. */
export function buildCandidates(i: CheckInInput): CheckQ[] {
  const q: CheckQ[] = [];
  if (!i.bloodType) q.push({ id: 'blood', kind: 'blood', text: 'care.q_blood', vars: {}, help: 'care.bloodHelp', priority: 30 });
  if (!i.doctors.length) q.push({ id: 'noDoctor', kind: 'text', text: 'care.q_noDoctor', vars: {}, priority: 10 });
  if (i.doctors.length > 1 && !i.doctors.some((d) => d.isPrimary)) q.push({ id: 'primary', kind: 'doctor', text: 'care.q_primary', vars: {}, priority: 15 });
  for (const d of i.doctors.slice(0, 4)) {
    if (!d.phone) q.push({ id: `docPhone:${d.id}`, kind: 'phone', text: 'care.q_docPhone', vars: { name: d.name }, target: { doctorId: d.id, name: d.name }, priority: 20 });
    if (!d.role) q.push({ id: `docRole:${d.id}`, kind: 'role', text: 'care.q_docRole', vars: { name: d.name }, target: { doctorId: d.id, name: d.name }, priority: 40 });
  }
  for (const f of i.followUpsDue.slice(0, 1)) q.push({ id: `followUp:${f}`, kind: 'yesno', text: 'care.q_followUp', vars: { date: f }, priority: 12 });
  for (const m of i.meds.slice(0, 6)) {
    if (!m.hasDose) q.push({ id: `dose:${m.id}`, kind: 'text', text: 'care.q_doseTime', vars: { med: m.name }, target: { medId: m.id, name: m.name }, priority: 25 });
    q.push({ id: `still:${m.id}`, kind: 'yesno', text: 'care.q_still', vars: { med: m.name }, target: { medId: m.id, name: m.name }, priority: 60 });
  }
  const a1c = i.labs.find((l) => /^(a1c|hba1c)$/i.test(l.test));
  if (a1c && ageDays(a1c.date, i.today) > 365) q.push({ id: 'a1c', kind: 'text', text: 'care.q_a1c', vars: { date: a1c.date }, target: { test: 'a1c' }, priority: 18 });
  else {
    const newest = [...i.labs].sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!newest) q.push({ id: 'labsNone', kind: 'text', text: 'care.q_labsNone', vars: {}, help: 'care.q_labsHelp', priority: 35 });
    else if (ageDays(newest.date, i.today) > 365) q.push({ id: 'labsOld', kind: 'text', text: 'care.q_labsOld', vars: { date: newest.date }, help: 'care.q_labsHelp', priority: 35 });
  }
  if (!i.hasPharmacy) q.push({ id: 'pharmacy', kind: 'text', text: 'care.q_pharmacy', vars: {}, priority: 45 });
  if (i.supplementsKnown === false) q.push({ id: 'supplements', kind: 'text', text: 'care.q_supplements', vars: {}, help: 'care.q_supplementsHelp', priority: 27 });
  if (!i.allergiesKnown) q.push({ id: 'allergies', kind: 'text', text: 'care.q_allergies', vars: {}, priority: 28 });
  if (!i.lastVisitOn || ageDays(i.lastVisitOn, i.today) > 365) q.push({ id: 'lastVisit', kind: 'text', text: 'care.q_lastVisit', vars: {}, priority: 50 });
  if (!i.insuranceKnown) q.push({ id: 'insurance', kind: 'text', text: 'care.q_insurance', vars: {}, priority: 55 });
  // Personal facts older than 3 months: still true?
  for (const f of (i.personal ?? []).filter((x) => ageDays(x.date, i.today) > 90).slice(0, 2))
    q.push({ id: `fact:${f.id}`, kind: 'yesno', text: 'care.q_factStill', vars: { text: f.text }, target: { name: f.text }, priority: 48 });
  // Always worth asking now and then: Yes / No, and "Yes" opens a box to say more.
  // Fill in the blank: new people on the care team (read for names, confirmed before saving).
  q.push({ id: 'newProvider', kind: 'text', text: 'care.q_newProvider', vars: {}, help: 'care.q_newProviderHelp', priority: 54, again: 30 });
  q.push({ id: 'symptoms', kind: 'yesmore', text: 'care.q_symptoms', vars: {}, priority: 52, again: 14 });
  q.push({ id: 'newDx', kind: 'yesmore', text: 'care.q_newDx', vars: {}, priority: 58, again: 30 });
  q.push({ id: 'newMeds', kind: 'yesmore', text: 'care.q_newMeds', vars: {}, priority: 59, again: 30 });
  if (i.recent) q.push(...freshQuestions(i.recent));
  q.push(...LIFE_BANK, TALK_Q);
  return q.sort((a, b) => a.priority - b.priority);
}

/** The check-in questions (ids) that ask what an item of the graph model's next-question head asks. */
export const CHECKIN_QUESTION_ITEMS: { test: (id: string) => boolean; item: string }[] = [
  { test: (id) => id === 'a1c', item: 'a1c_result' },
  { test: (id) => id === 'insurance', item: 'coverage' },
  { test: (id) => id === 'lastVisit', item: 'recent_visits' },
  { test: (id) => id === 'newMeds' || id.startsWith('still:') || id.startsWith('dose:'), item: 'medicine_list' },
  { test: (id) => id === 'newDx', item: 'condition_list' },
];
export const checkInItem = (id: string): string | null => CHECKIN_QUESTION_ITEMS.find((m) => m.test(id))?.item ?? null;
/** Most priority points the model's boost can give one question (a gentle nudge among gaps, never ahead of something new). */
export const MODEL_BOOST = 8;

/** Days a gap question waits before it is asked again. */
export const GAP_AGAIN_DAYS = 30;

/**
 * 2 to 6 questions: everything new first (up to 6), then gaps and daily life to make a short set.
 * A question asked before waits its turn (fresh ones are never asked twice). Fewer than 2 worth
 * asking: none at all. `boost`: the graph model's next-question scores per item (0..1, health-graph/learn.ts
 * checkInBoost); a question it thinks would help moves up by at most MODEL_BOOST points, and breaks ties.
 */
export function pickQuestions(cands: CheckQ[], asked: Record<string, number> = {}, now = Date.now(), max = 6, boost: Record<string, number> = {}): CheckQ[] {
  const ok = (c: CheckQ) => {
    const at = asked[c.id];
    if (!at) return true;
    if (c.fresh) return false;
    return now - at >= (c.again ?? GAP_AGAIN_DAYS) * 86_400_000;
  };
  const lift = (c: CheckQ) => (c.fresh ? 0 : Math.max(0, Math.min(1, boost[checkInItem(c.id) ?? ''] ?? 0)));
  const open = cands.filter(ok).sort((a, b) => a.priority - MODEL_BOOST * lift(a) - (b.priority - MODEL_BOOST * lift(b)) || lift(b) - lift(a));
  const talk = open.find((c) => c.kind === 'talk');
  const fresh = open.filter((c) => c.fresh).slice(0, max);
  // A mix, not all typing: profile gaps and daily-life taps take turns.
  const gaps = open.filter((c) => !c.fresh && c.kind !== 'talk' && c.category !== 'lifestyle');
  const life = open.filter((c) => !c.fresh && c.category === 'lifestyle');
  const rest: CheckQ[] = [];
  for (let k = 0; k < Math.max(gaps.length, life.length); k++) rest.push(...(gaps[k] ? [gaps[k]] : []), ...(life[k] ? [life[k]] : []));
  // Something new: ask about it, plus one more. Nothing new: a short set of 3.
  const total = Math.min(max, fresh.length ? Math.max(2, fresh.length + 1) : 3);
  // The talk question, when it's due, takes the last place (so it's never more than the 2 to 6).
  const taps = [...fresh, ...rest].slice(0, talk ? total - 1 : total);
  const out = talk && taps.length ? [...taps, talk] : taps;
  return out.length >= 2 ? out : [];
}

/* ---------------- when to offer it (storage loaded lazily, so the above stays pure) ---------------- */

/** A check-in every couple of days, when there's something worth asking. */
export const CHECKIN_EVERY_DAYS = 2;
/** The reminder notification is rarer than the Home card: once a week at most. */
export const REMIND_EVERY_DAYS = 7;
export type CheckInState = { lastAt: number; lastIds: string[]; snoozeUntil: number; remind: boolean; notifId?: string; asked: Record<string, number> };
const EMPTY: CheckInState = { lastAt: 0, lastIds: [], snoozeUntil: 0, remind: false, asked: {} };
const key = (pid: string) => `hsl-profile-checkin-v1-${pid}`;

/** Due again (every couple of days), and only while "Learn about me" allows check-ins. */
export function isDue(s: CheckInState, now = Date.now()): boolean {
  if (!learningAllowed('checkins', learnPrefs(), now)) return false;
  return now >= s.snoozeUntil && now - s.lastAt >= CHECKIN_EVERY_DAYS * 86_400_000;
}

export async function loadCheckIn(personId: string): Promise<CheckInState> {
  try {
    const AsyncStorage = (await import('@/lib/store')).default;
    const v = await AsyncStorage.getItem(key(personId));
    if (!v) return { ...EMPTY };
    const s = { ...EMPTY, ...JSON.parse(v) } as CheckInState;
    // Saved before the asked history existed: last time's questions count as asked then.
    if (!Object.keys(s.asked ?? {}).length && s.lastIds.length) s.asked = Object.fromEntries(s.lastIds.map((id) => [id, s.lastAt]));
    return s;
  } catch {
    return { ...EMPTY };
  }
}
async function saveState(personId: string, s: CheckInState) {
  const AsyncStorage = (await import('@/lib/store')).default;
  await AsyncStorage.setItem(key(personId), JSON.stringify(s)).catch(() => {});
}

/** "Not now": ask again in 2 days. */
export async function snoozeCheckIn(personId: string) {
  const s = await loadCheckIn(personId);
  await saveState(personId, { ...s, snoozeUntil: Date.now() + CHECKIN_EVERY_DAYS * 86_400_000 });
}

/** After a check-in: remember which questions were asked, and set the next reminder if wanted. */
export async function finishCheckIn(personId: string, askedIds: string[], title: string, body: string) {
  const s = await loadCheckIn(personId);
  const now = Date.now();
  // Remember when each was asked (a year back is plenty).
  const asked = Object.fromEntries(Object.entries({ ...s.asked, ...Object.fromEntries(askedIds.map((id) => [id, now])) }).filter(([, at]) => now - at < 365 * 86_400_000));
  const next: CheckInState = { ...s, lastAt: now, lastIds: askedIds, snoozeUntil: 0, asked };
  await saveState(personId, next);
  if (next.remind) await scheduleReminder(personId, true, title, body);
}

/** Turn the check-in notification (once a week at most) on or off. Returns false when notifications aren't allowed. */
export async function scheduleReminder(personId: string, on: boolean, title: string, body: string): Promise<boolean> {
  const s = await loadCheckIn(personId);
  try {
    // Not `await import('react-native')`: that loads every module in it, and an old one throws.
    if (process.env.EXPO_OS === 'web') {
      await saveState(personId, { ...s, remind: on });
      return true;
    }
    const Notifications = await import('expo-notifications');
    if (s.notifId) await Notifications.cancelScheduledNotificationAsync(s.notifId).catch(() => {});
    if (!on) {
      await saveState(personId, { ...s, remind: false, notifId: undefined });
      return true;
    }
    // Check-ins switched off in "Learn about me": no notification.
    if (!(await learningAllowedNow('checkins'))) return false;
    const { askPermission } = await import('@/lib/reminders');
    if (!(await askPermission())) return false;
    const at = Math.max(Date.now() + 60_000, (s.lastAt || Date.now()) + REMIND_EVERY_DAYS * 86_400_000);
    const notifId = await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { url: '/you/checkin' } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
    });
    await saveState(personId, { ...s, remind: true, notifId });
    return true;
  } catch {
    return false;
  }
}

/** Cancel the scheduled check-in notification only (the person's "remind me" choice stays). */
export async function cancelCheckInNotice(personId: string) {
  const s = await loadCheckIn(personId);
  if (!s.notifId) return;
  try {
    const Notifications = await import('expo-notifications');
    await Notifications.cancelScheduledNotificationAsync(s.notifId).catch(() => {});
  } catch {}
  await saveState(personId, { ...s, notifId: undefined });
}
