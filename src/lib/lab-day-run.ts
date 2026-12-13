/* eslint-disable @typescript-eslint/no-require-imports */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { LabTestId } from '@/data/lab-tests';
import { translate, translateOr, type MessageKey } from '@/i18n';
import { askArrivalPermissions, defineArrivalTask, ensureChannel, geofenceSupported, isWatching, notifyNow, stopWatching, watchPlace, type ArrivalProblem } from '@/lib/geofence';
import type { Lang } from '@/lib/i18n';
import { arrivalShouldFire, arrivalText, fastingReminderAt, fastingText, labHint, type LabHint, type LabVisit } from '@/lib/lab-day';
import AsyncStorage from '@/lib/store';

/**
 * Lab-day alerts, the phone side (rules are in lab-day.ts):
 * - saves the visit on this phone,
 * - schedules the fasting reminder for the evening before (a local notification),
 * - watches for arriving at the lab (lib/geofence.ts) and shows "Bring your order and ID. Your price: $39."
 * Everything is in the person's language; nothing leaves the phone.
 */
export const LAB_TASK = 'hsl-lab-arrival';
const KEY = 'hsl-lab-visit';
const LAST = 'hsl-lab-arrival-last';
const FAST_ID = 'hsl-lab-fast-id';
export const LAB_CHANNEL = 'arrivals';

async function lang(): Promise<Lang> {
  const v = await AsyncStorage.getItem('hsl-lang').catch(() => null);
  return v === 'es' || v === 'ht' ? v : 'en';
}
const trFor = (l: Lang) => (k: string, vars?: Record<string, string | number>) => translate(`labday.${k}` as MessageKey, l, vars);
const testName = (l: Lang) => (id: LabTestId) => translateOr(`labs.t_${id}`, l, id.toUpperCase());

export async function loadVisit(): Promise<LabVisit | null> {
  const s = await AsyncStorage.getItem(KEY).catch(() => null);
  try {
    return s ? (JSON.parse(s) as LabVisit) : null;
  } catch {
    return null;
  }
}

/** Must run when the app's code loads (root layout), so the phone can wake the app on arrival. */
export function defineLabDayTask() {
  defineArrivalTask(LAB_TASK, async () => {
    const v = await loadVisit();
    const last = Number(await AsyncStorage.getItem(LAST)) || null;
    if (!arrivalShouldFire(v, Date.now(), last) || !v) return;
    await AsyncStorage.setItem(LAST, String(Date.now()));
    const l = await lang();
    const n = arrivalText(v, trFor(l));
    await notifyNow({ title: n.title, body: n.body, data: { url: '/tools/lab-day' } }, LAB_CHANNEL);
  });
}

async function cancelFasting() {
  const old = await AsyncStorage.getItem(FAST_ID).catch(() => null);
  if (old) await Notifications.cancelScheduledNotificationAsync(old).catch(() => {});
  await AsyncStorage.removeItem(FAST_ID).catch(() => {});
}

/** Schedule (or replace) the fasting reminder. Returns when it will show, or null when none is needed. */
async function scheduleFasting(v: LabVisit, l: Lang): Promise<number | null> {
  await cancelFasting();
  const when = fastingReminderAt(v, Date.now());
  if (when == null || Platform.OS === 'web') return null;
  await ensureChannel(LAB_CHANNEL, translate('labday.channel', l));
  const n = fastingText(v, trFor(l), testName(l));
  const id = await Notifications.scheduleNotificationAsync({
    content: { title: n.title, body: n.body, data: { url: '/tools/lab-day' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(when), channelId: LAB_CHANNEL },
  });
  await AsyncStorage.setItem(FAST_ID, id);
  return when;
}

export type ArmResult = { problem: ArrivalProblem; reminderAt: number | null; watching: boolean };

/** Save the visit, schedule the fasting reminder, and watch the lab's place if one is set. */
export async function armVisit(v: LabVisit, l: Lang): Promise<ArmResult> {
  await AsyncStorage.setItem(KEY, JSON.stringify(v));
  await AsyncStorage.removeItem(LAST).catch(() => {});
  let problem: ArrivalProblem = '';
  if (v.place) {
    problem = await askArrivalPermissions();
    if (!problem) {
      await ensureChannel(LAB_CHANNEL, translate('labday.channel', l));
      await watchPlace(LAB_TASK, 'lab', v.place.lat, v.place.lng);
    }
  } else if (Platform.OS !== 'web') {
    const n = await Notifications.requestPermissionsAsync().catch(() => ({ granted: false }));
    if (!n.granted) problem = 'notifications';
  }
  const reminderAt = problem === 'notifications' ? null : await scheduleFasting(v, l).catch(() => null);
  return { problem, reminderAt, watching: await isWatching(LAB_TASK) };
}

export async function forgetVisit() {
  await AsyncStorage.removeItem(KEY);
  await cancelFasting();
  await stopWatching(LAB_TASK);
}

export const labWatching = () => isWatching(LAB_TASK);
export const labArrivalSupported = geofenceSupported;

/** Is a lab visit probably coming up? Reads saved lab reports and the first-steps plan. */
export async function findLabHint(plan: { opened: boolean; done: boolean; tests: LabTestId[] }): Promise<LabHint> {
  let reports: { status: string | null; resultCount: number; ordered: string[] }[] = [];
  try {
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    const rows = await repo.labReports.list('me');
    reports = rows.slice(0, 5).map((r) => {
      let ordered: string[] = [];
      try {
        ordered = r.ordered_items ? (JSON.parse(r.ordered_items) as string[]) : [];
      } catch {
        ordered = [];
      }
      return { status: r.report_status ?? null, resultCount: r.result_count, ordered };
    });
  } catch {
    reports = [];
  }
  return labHint({ reports, planOpened: plan.opened, planDone: plan.done, planTests: plan.tests });
}
