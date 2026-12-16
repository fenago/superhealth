import AsyncStorage from '@/lib/store';
import * as Calendar from 'expo-calendar/legacy';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { questionFacts, questionsByEvent, VISIT_Q_REF } from '@/lib/care-rows';
import { dbAvailable } from '@/lib/db';

/**
 * Doctor visits from the phone's calendar. Read on the phone only; nothing is uploaded.
 * The night before, a notification offers to prepare questions; at the visit, one offers the notetaker.
 */
export type Appt = { id: string; title: string; start: number; end: number; location?: string; notes?: string };

const WORDS =
  /\b(dr\.?|doctor|md|do|clinic|medical|health|hospital|appointment|appt|checkup|check-up|physical|visit|cardio\w*|derm\w*|ortho\w*|neuro\w*|onco\w*|gyn\w*|ob\/?gyn|pediatric\w*|dental|dentist|eye|optom\w*|ophthal\w*|therap\w*|lab|labs|blood work|x-ray|mri|ct scan|mammo\w*|colonoscopy|urgent care|telehealth|pharmacy|endo\w*|nephro\w*|gastro\w*|pulmo\w*|podiatr\w*|urolog\w*|psych\w*|rheumat\w*)\b/i;
const NOT = /\b(birthday|lunch|dinner|meeting with team|standup|zoom call|party|flight)\b/i;

export const calendarSupported = Platform.OS !== 'web';
export const CAL_KEY = 'hsl-visit-prep-on';
const SCHEDULED = 'hsl-visit-prep-notifs';
const DAY = 86_400_000;

export const isDoctorVisit = (e: { title?: string; location?: string; notes?: string }) => {
  const s = `${e.title ?? ''} ${e.location ?? ''}`;
  return WORDS.test(s) && !NOT.test(s);
};

export async function calendarAllowed(ask = false) {
  if (!calendarSupported) return false;
  const cur = await Calendar.getCalendarPermissionsAsync();
  if (cur.granted) return true;
  if (!ask) return false;
  return (await Calendar.requestCalendarPermissionsAsync()).granted;
}

/** Doctor visits in the next `days` days, soonest first. */
export async function upcomingVisits(days = 21): Promise<Appt[]> {
  if (!(await calendarAllowed())) return [];
  const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  if (!cals.length) return [];
  const now = new Date();
  const events = await Calendar.getEventsAsync(
    cals.map((c) => c.id),
    now,
    new Date(now.getTime() + days * DAY),
  );
  return events
    .filter((e) => !e.allDay && isDoctorVisit({ title: e.title, location: e.location ?? '' }))
    .map((e) => ({ id: String(e.id), title: e.title, start: new Date(e.startDate).getTime(), end: new Date(e.endDate).getTime(), location: e.location ?? undefined, notes: e.notes ?? undefined }))
    .sort((a, b) => a.start - b.start);
}

/** Night-before and at-the-visit notifications for each upcoming visit. Safe to call often. */
export async function scheduleVisitPrep(): Promise<number> {
  if (!calendarSupported || (await AsyncStorage.getItem(CAL_KEY)) !== '1') return 0;
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  if (!perm?.granted) return 0;
  const old: string[] = JSON.parse((await AsyncStorage.getItem(SCHEDULED)) ?? '[]');
  await Promise.all(old.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
  const ids: string[] = [];
  const visits = await upcomingVisits(14);
  const T = Notifications.SchedulableTriggerInputTypes;
  for (const v of visits.slice(0, 6)) {
    const when = new Date(v.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const eve = new Date(v.start - DAY);
    eve.setHours(19, 7, 0, 0);
    if (eve.getTime() > Date.now())
      ids.push(
        await Notifications.scheduleNotificationAsync({
          content: { title: `Tomorrow ${when}: ${v.title}`, body: 'Two minutes now and you’ll walk in with your questions ready. Tap to prepare.', data: { url: `/tools/visit-prep?id=${encodeURIComponent(v.id)}` } },
          trigger: { type: T.DATE, date: eve },
        }),
      );
    const at = v.start - 5 * 60_000;
    if (at > Date.now())
      ids.push(
        await Notifications.scheduleNotificationAsync({
          content: { title: `${v.title} is starting`, body: 'Want Super Health to take notes so you don’t miss anything? Tap to start the visit notetaker.', data: { url: '/tools/visit' } },
          trigger: { type: T.DATE, date: new Date(at) },
        }),
      );
  }
  await AsyncStorage.setItem(SCHEDULED, JSON.stringify(ids));
  return visits.length;
}

export async function setVisitPrep(on: boolean) {
  await AsyncStorage.setItem(CAL_KEY, on ? '1' : '0');
  if (on) return scheduleVisitPrep();
  const old: string[] = JSON.parse((await AsyncStorage.getItem(SCHEDULED)) ?? '[]');
  await Promise.all(old.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
  await AsyncStorage.removeItem(SCHEDULED);
  return 0;
}

export const visitPrepOn = async () => (await AsyncStorage.getItem(CAL_KEY)) === '1';

/**
 * Saved question lists, by calendar event id ('manual' for a visit typed by hand). Each question is a
 * `facts` row kind care in the person's record (graph-coverage.md G6), linked to the visit by its calendar
 * event id (source_ref visit-q:<id>) and gone a day after the visit. kv (QKEY) is only the web build's
 * stand-in and the source of a one-time copy of lists whose visit is still ahead.
 */
const QKEY = 'hsl-visit-questions';
const QCOPIED = 'hsl-visit-questions-graph';
type Repo = typeof import('@/lib/repo');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const repoNow = (): Repo => require('@/lib/repo') as Repo;
const pidNow = (): string => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('@/lib/people') as typeof import('@/lib/people')).activeId();
  } catch {
    return 'me';
  }
};
/** A list typed by hand has no visit time: kept for 30 days. */
const MANUAL_DAYS = 29;

async function kvQuestions(): Promise<Record<string, string[]>> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(QKEY)) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

async function writeQuestions(personId: string, id: string, qs: string[], start: number | null) {
  const repo = repoNow();
  const ref = `${VISIT_Q_REF}${id}`;
  for (const f of await repo.facts.list(personId, { status: 'all' })) if (f.source_ref === ref) await repo.facts.remove(f.id);
  for (const row of questionFacts(id, qs, start ?? (id === 'manual' ? Date.now() + MANUAL_DAYS * DAY : null))) await repo.facts.add(personId, row);
}

/** Once: old lists are copied for visits still ahead (looked up in the calendar) and the hand-typed one. */
async function copyQuestionsOnce() {
  if (await AsyncStorage.getItem(QCOPIED)) return;
  const old = await kvQuestions();
  const ids = Object.keys(old).filter((k) => Array.isArray(old[k]) && old[k].length);
  if (ids.length) {
    const ahead = new Map((await upcomingVisits(90).catch(() => [] as Appt[])).map((v) => [v.id, v.start]));
    const pid = pidNow();
    for (const id of ids) {
      if (id === 'manual') await writeQuestions(pid, id, old[id], null);
      else if (ahead.has(id)) await writeQuestions(pid, id, old[id], ahead.get(id)!);
    }
  }
  await AsyncStorage.setItem(QCOPIED, '1');
  if (ids.length) await AsyncStorage.removeItem(QKEY);
}

export async function loadQuestions(personId: string = pidNow()): Promise<Record<string, string[]>> {
  if (!dbAvailable) return kvQuestions();
  try {
    await copyQuestionsOnce();
    return questionsByEvent((await repoNow().facts.list(personId)).filter((f) => f.kind === 'care'));
  } catch {
    return {};
  }
}

/** Save the questions for a visit (replaces its earlier list). `start` is the visit's time, when known. */
export async function saveQuestions(id: string, qs: string[], start: number | null = null, personId: string = pidNow()) {
  if (!dbAvailable) {
    const all = await kvQuestions();
    all[id] = qs;
    await AsyncStorage.setItem(QKEY, JSON.stringify(all));
    return;
  }
  await copyQuestionsOnce().catch(() => {});
  await writeQuestions(personId, id, qs, start);
}
