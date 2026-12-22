import AsyncStorage from '@/lib/store';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { translate } from '@/i18n';
import type { Lang } from '@/lib/i18n';

/** Reminders are local notifications scheduled on this phone. Nothing goes through a server. */
export type Repeat = 'daily' | 'weekly' | 'once';
export type Reminder = {
  id: string;
  title: string;
  repeat: Repeat;
  hour: number;
  minute: number;
  weekday?: number; // 1 = Sunday ... 7 = Saturday (Apple's numbering)
  date?: number; // for 'once', a timestamp
  notifId?: string;
  /** The alert's second line. Default "Super Health reminder". Never a medicine's name or a health detail. */
  body?: string;
  /** What it is for, as an id ("med:<medication id>"), so a screen can find its own reminders. Never a name. */
  ref?: string;
  /** The screen a tap on the alert opens (components/shortcuts.tsx NotificationRouter). */
  url?: string;
};

/** The alert's words and where a tap goes. */
const content = (r: Reminder): Notifications.NotificationContentInput => ({ title: r.title, body: r.body ?? 'Super Health reminder', sound: true, ...(r.url ? { data: { url: r.url } } : {}) });

const KEY = 'hsl-reminders';
export const supported = Platform.OS !== 'web';

export function initNotifications() {
  if (!supported) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  // Android 8+ shows notifications only through a channel, and Android 13 asks for permission only
  // once a channel exists. Reminders, refills and tips use this default one.
  if (Platform.OS === 'android') {
    nameReminderChannel('en');
    // The person's language is saved by LanguageProvider (lib/i18n.tsx); rename the channel to match.
    AsyncStorage.getItem('hsl-lang')
      .then((l) => (l === 'es' || l === 'ht' ? nameReminderChannel(l) : undefined))
      .catch(() => {});
  }
}

/** Android: create or rename the reminders channel (shown in the phone's notification settings) in `lang`. */
export function nameReminderChannel(lang: Lang) {
  if (Platform.OS !== 'android') return;
  Notifications.setNotificationChannelAsync('default', { name: translate('common.channelReminders', lang), importance: AndroidImportance.HIGH }).catch(() => {});
}

export async function loadReminders(): Promise<Reminder[]> {
  try {
    const s = await AsyncStorage.getItem(KEY);
    return s ? JSON.parse(s) : [];
  } catch {
    return [];
  }
}

async function store(list: Reminder[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(list)).catch(() => {});
}

export async function askPermission(): Promise<boolean> {
  if (!supported) return false;
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  const r = await Notifications.requestPermissionsAsync();
  return r.granted;
}

function trigger(r: Reminder): Notifications.NotificationTriggerInput {
  const T = Notifications.SchedulableTriggerInputTypes;
  if (r.repeat === 'daily') return { type: T.DAILY, hour: r.hour, minute: r.minute };
  if (r.repeat === 'weekly') return { type: T.WEEKLY, weekday: r.weekday ?? 2, hour: r.hour, minute: r.minute };
  return { type: T.DATE, date: r.date ?? Date.now() + 60_000 };
}

export async function addReminder(r: Omit<Reminder, 'id' | 'notifId'>): Promise<Reminder[]> {
  // Unique even when several are added in the same millisecond (one per dose time).
  const rem: Reminder = { ...r, id: `${Date.now()}${Math.random().toString(36).slice(2, 7)}` };
  rem.notifId = await Notifications.scheduleNotificationAsync({
    content: content(rem),
    trigger: trigger(rem),
  });
  const list = [...(await loadReminders()), rem];
  await store(list);
  return list;
}

export async function removeReminder(id: string): Promise<Reminder[]> {
  const list = await loadReminders();
  const r = list.find((x) => x.id === id);
  if (r?.notifId) await Notifications.cancelScheduledNotificationAsync(r.notifId).catch(() => {});
  const next = list.filter((x) => x.id !== id);
  await store(next);
  return next;
}

/**
 * After a restore the list came from the file, but this phone has no alarms for it yet: set them again. The person is
 * asked for permission only if there is something to remind about. False = permission not given, try again next start.
 */
export async function rescheduleReminders(): Promise<boolean> {
  const list = upcoming(await loadReminders());
  if (!supported || !list.length) return true;
  if (!(await askPermission())) return false;
  for (const r of list) {
    if (r.notifId) await Notifications.cancelScheduledNotificationAsync(r.notifId).catch(() => {});
    r.notifId = await Notifications.scheduleNotificationAsync({ content: content(r), trigger: trigger(r) });
  }
  await store(list);
  return true;
}

/** Drop one-time reminders that already went off. */
export function upcoming(list: Reminder[]) {
  return list.filter((r) => r.repeat !== 'once' || (r.date ?? 0) > Date.now());
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function describe(r: Reminder) {
  const t = new Date(2000, 0, 1, r.hour, r.minute).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (r.repeat === 'daily') return `Every day at ${t}`;
  if (r.repeat === 'weekly') return `Every ${WEEKDAYS[(r.weekday ?? 2) - 1]} at ${t}`;
  return new Date(r.date ?? 0).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ` at ${t}`;
}
