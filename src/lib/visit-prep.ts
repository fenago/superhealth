import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Calendar from 'expo-calendar/legacy';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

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

/** Saved question lists, by calendar event id. */
const QKEY = 'hsl-visit-questions';
export async function loadQuestions(): Promise<Record<string, string[]>> {
  return JSON.parse((await AsyncStorage.getItem(QKEY)) ?? '{}');
}
export async function saveQuestions(id: string, qs: string[]) {
  const all = await loadQuestions();
  all[id] = qs;
  await AsyncStorage.setItem(QKEY, JSON.stringify(all));
}
