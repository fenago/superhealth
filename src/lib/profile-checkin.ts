import type { MessageKey } from '@/i18n';
import { learningAllowed, learningAllowedNow, learnPrefs } from '@/lib/learn-prefs';

/**
 * Periodic check-in: every ~2 weeks, "6 quick questions to fine-tune your profile" (Home card, an
 * optional notification). Questions come from gaps and staleness in the profile (a doctor without a
 * phone, a medicine with no dose time, an A1C over a year old, no primary doctor, blood type…), and
 * never the same six as last time (asked history is kept per person).
 *
 * This part is pure (scripts/care-selftest.ts): buildCandidates + pickQuestions. It works with no AI.
 * The screen (src/app/(you)/you/checkin.tsx) can ask the AI to word them more personally, and saves
 * answers through the same confirm list as "Tell us" (nothing saved until the person says yes).
 */
export type QKind = 'text' | 'phone' | 'yesno' | 'doctor' | 'blood' | 'role';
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
};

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
  // Always worth asking now and then.
  q.push({ id: 'symptoms', kind: 'text', text: 'care.q_symptoms', vars: {}, priority: 52 });
  q.push({ id: 'newDx', kind: 'text', text: 'care.q_newDx', vars: {}, priority: 58 });
  q.push({ id: 'newMeds', kind: 'text', text: 'care.q_newMeds', vars: {}, priority: 59 });
  return q.sort((a, b) => a.priority - b.priority);
}

/**
 * Pick `n` questions, never exactly the set asked last time: questions not asked last time come
 * first; last time's are used only to fill up, and at least one is swapped when there are enough.
 */
export function pickQuestions(cands: CheckQ[], lastIds: string[], n = 6): CheckQ[] {
  const last = new Set(lastIds);
  const fresh = cands.filter((c) => !last.has(c.id));
  const old = cands.filter((c) => last.has(c.id));
  let out = [...fresh.slice(0, n), ...old].slice(0, n);
  const same = out.length === last.size && out.every((c) => last.has(c.id));
  if (same && out.length > 1) out = out.slice(0, -1);
  return out.sort((a, b) => a.priority - b.priority);
}

/* ---------------- when to offer it (storage loaded lazily, so the above stays pure) ---------------- */

export const CHECKIN_EVERY_DAYS = 14;
export type CheckInState = { lastAt: number; lastIds: string[]; snoozeUntil: number; remind: boolean; notifId?: string };
const EMPTY: CheckInState = { lastAt: 0, lastIds: [], snoozeUntil: 0, remind: false };
const key = (pid: string) => `hsl-profile-checkin-v1-${pid}`;

/** Due again (every 2 weeks), and only while "Learn about me" allows two-week check-ins. */
export function isDue(s: CheckInState, now = Date.now()): boolean {
  if (!learningAllowed('checkins', learnPrefs(), now)) return false;
  return now >= s.snoozeUntil && now - s.lastAt >= CHECKIN_EVERY_DAYS * 86_400_000;
}

export async function loadCheckIn(personId: string): Promise<CheckInState> {
  try {
    const AsyncStorage = (await import('@/lib/store')).default;
    const v = await AsyncStorage.getItem(key(personId));
    return v ? { ...EMPTY, ...JSON.parse(v) } : { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}
async function saveState(personId: string, s: CheckInState) {
  const AsyncStorage = (await import('@/lib/store')).default;
  await AsyncStorage.setItem(key(personId), JSON.stringify(s)).catch(() => {});
}

/** "Not now": ask again in 3 days. */
export async function snoozeCheckIn(personId: string) {
  const s = await loadCheckIn(personId);
  await saveState(personId, { ...s, snoozeUntil: Date.now() + 3 * 86_400_000 });
}

/** After a check-in: remember which questions were asked, and set the next reminder if wanted. */
export async function finishCheckIn(personId: string, askedIds: string[], title: string, body: string) {
  const s = await loadCheckIn(personId);
  const next: CheckInState = { ...s, lastAt: Date.now(), lastIds: askedIds, snoozeUntil: 0 };
  await saveState(personId, next);
  if (next.remind) await scheduleReminder(personId, true, title, body);
}

/** Turn the every-2-weeks notification on or off. Returns false when notifications aren't allowed. */
export async function scheduleReminder(personId: string, on: boolean, title: string, body: string): Promise<boolean> {
  const s = await loadCheckIn(personId);
  try {
    const { Platform } = await import('react-native');
    if (Platform.OS === 'web') {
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
    const at = Math.max(Date.now() + 60_000, (s.lastAt || Date.now()) + CHECKIN_EVERY_DAYS * 86_400_000);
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
