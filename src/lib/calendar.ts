import * as Calendar from 'expo-calendar/legacy';
import { Linking, Platform } from 'react-native';

import { translate, type MessageKey } from '@/i18n';
import type { Lang } from '@/lib/i18n';
import AsyncStorage from '@/lib/store';

/**
 * Add events to the phone's own calendar (expo-calendar legacy API, same as visit-prep.ts).
 * The person picks which calendar; events in a Google calendar on the phone also show in Google
 * Calendar. Permission is asked the first time someone taps "Add to my calendar", never on launch.
 * Every event gets an alert 1 hour before. Nothing leaves the phone except through the person's
 * own calendar sync.
 *
 * Medicine reminders are not calendar events: they live in the app (/tools/reminders) so they change
 * when the medicines do. <AddToCalendar kind="meds" /> links there instead.
 */

export type CalKind = 'video' | 'visit' | 'lab' | 'followup' | 'refill';

export type CalEvent = {
  kind?: CalKind;
  title: string;
  start: Date | number;
  /** Defaults to 30 minutes after start for labs and due dates, 1 hour for visits. */
  end?: Date | number;
  notes?: string;
  /** For in-person visits and labs. */
  location?: string;
};

export type PhoneCalendar = { id: string; title: string; color?: string; source: string; isDefault: boolean };
export type Access = 'granted' | 'denied' | 'unsupported';

export const calendarWritable = Platform.OS !== 'web';
const CHOICE = 'hsl-cal-choice';
const HOUR = 3_600_000;

/** Ask for calendar access the first time (from a tap), then remember the answer the OS gives. */
export async function calendarAccess(): Promise<Access> {
  if (!calendarWritable) return 'unsupported';
  try {
    const cur = await Calendar.getCalendarPermissionsAsync();
    if (cur.granted) return 'granted';
    if (cur.status === 'undetermined' || cur.canAskAgain) return (await Calendar.requestCalendarPermissionsAsync()).granted ? 'granted' : 'denied';
    return 'denied';
  } catch {
    return 'denied';
  }
}

/** Calendars on the phone we can add to, the default (or last used) first. */
export async function writableCalendars(): Promise<PhoneCalendar[]> {
  const cals = (await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT)).filter((c) => c.allowsModifications);
  let defId = (await AsyncStorage.getItem(CHOICE).catch(() => null)) ?? '';
  if (!cals.some((c) => c.id === defId)) {
    defId = '';
    if (Platform.OS === 'ios') defId = (await Calendar.getDefaultCalendarAsync().catch(() => null))?.id ?? '';
    else defId = cals.find((c) => c.isPrimary)?.id ?? '';
  }
  return cals
    .map((c) => ({ id: c.id, title: c.title, color: c.color, source: c.source?.name ?? '', isDefault: c.id === defId }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.title.localeCompare(b.title));
}

const toDate = (d: Date | number) => (d instanceof Date ? d : new Date(d));

/** Add one event to the chosen calendar, with an alert 1 hour before. Returns the event id. */
export async function addEvent(calendarId: string, e: CalEvent): Promise<string> {
  const start = toDate(e.start);
  const span = e.kind === 'lab' || e.kind === 'refill' || e.kind === 'followup' ? HOUR / 2 : HOUR;
  const end = e.end != null ? toDate(e.end) : new Date(start.getTime() + span);
  const id = await Calendar.createEventAsync(calendarId, {
    title: e.title,
    startDate: start,
    endDate: end > start ? end : new Date(start.getTime() + span),
    notes: e.notes,
    location: e.location || undefined,
    alarms: [{ relativeOffset: -60 }],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  AsyncStorage.setItem(CHOICE, calendarId).catch(() => {});
  return id;
}

export const openPhoneSettings = () => Linking.openSettings().catch(() => {});

/** What to say when access is off: where to turn it on, step by step. */
export const deniedText = (lang: Lang) => translate(Platform.OS === 'android' ? 'share.calDeniedAndroid' : 'share.calDeniedIos', lang);

const TITLE: Record<CalKind, MessageKey> = { video: 'share.evVideo', visit: 'share.evVisit', lab: 'share.evLab', followup: 'share.evFollow', refill: 'share.evRefill' };
const NOTES: Record<CalKind, MessageKey> = { video: 'share.evVideoNotes', visit: 'share.evVisitNotes', lab: 'share.evLabNotes', followup: 'share.evFollowNotes', refill: 'share.evRefillNotes' };

/** Default title and notes for a kind of event, in the person's language. `med` fills in refill words. */
export function eventWords(kind: CalKind, lang: Lang, med = ''): { title: string; notes: string } {
  return {
    title: translate(TITLE[kind], lang, { med }),
    notes: `${translate(NOTES[kind], lang, { med })}\n\n${translate('share.fromApp', lang)}`,
  };
}

/** Tomorrow at 9:00, on the quarter hour: the starting point for the date and time picker. */
export function defaultStart(): Date {
  const d = new Date(Date.now() + 86_400_000);
  d.setHours(9, 0, 0, 0);
  return d;
}

/** 9:00 on the given day: a sensible time for a refill or follow-up date. */
export function morningOf(d: Date | number): Date {
  const x = new Date(toDate(d));
  x.setHours(9, 0, 0, 0);
  return x;
}
