/* eslint-disable @typescript-eslint/no-require-imports */
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { inExpoGo } from '@/lib/native';

/**
 * Arrival notices for places the person saved (their pharmacy, their lab). The phone itself watches
 * for arriving (a geofence handled by iOS or Android, not by us) and wakes the app to show a local
 * notice. Location is never sent anywhere or stored over time.
 *
 * Each feature uses its own task name, so they don't replace each other's places:
 *   defineArrivalTask(TASK, onEnter)  at module load (root layout), so the phone can wake the app
 *   askArrivalPermissions()           foreground, then "Always", then notifications; returns what's missing
 *   watchPlace(TASK, id, lat, lng)    start or move the geofence
 *   stopWatching(TASK) / isWatching(TASK)
 *
 * Android: notices go to a channel (ensureChannel), background location is enabled in app.json
 * (isAndroidBackgroundLocationEnabled), and on Android 11+ "Allow all the time" opens Settings.
 * iOS: "Always" is needed; if the person picked "Allow Once" the request fails quietly, so the
 * screen sends them to Settings.
 */
export const geofenceSupported = Platform.OS !== 'web' && !inExpoGo;

export type ArrivalProblem = '' | 'unsupported' | 'location' | 'always' | 'notifications';

function tm(): any | null {
  if (!geofenceSupported) return null;
  try {
    return require('expo-task-manager');
  } catch {
    return null;
  }
}

/** Register the background handler for a task. Call at module load. onEnter gets the region id. */
export function defineArrivalTask(task: string, onEnter: (regionId: string) => Promise<void>) {
  const T = tm();
  if (!T || T.isTaskDefined?.(task)) return;
  T.defineTask(task, async ({ data, error }: { data: any; error: any }) => {
    if (error || data?.eventType !== Location.GeofencingEventType.Enter) return;
    await onEnter(String(data?.region?.identifier ?? '')).catch(() => {});
  });
}

/** Ask for what arrival notices need, in order. Returns '' when everything is allowed. */
export async function askArrivalPermissions(): Promise<ArrivalProblem> {
  if (!geofenceSupported) return 'unsupported';
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return 'location';
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (!bg.granted) return 'always';
  const n = await Notifications.requestPermissionsAsync();
  if (!n.granted) return 'notifications';
  return '';
}

export async function watchPlace(task: string, identifier: string, latitude: number, longitude: number, radius = 150) {
  await Location.startGeofencingAsync(task, [{ identifier, latitude, longitude, radius, notifyOnEnter: true, notifyOnExit: false }]);
}

export async function isWatching(task: string): Promise<boolean> {
  if (!geofenceSupported) return false;
  return Location.hasStartedGeofencingAsync(task).catch(() => false);
}

export async function stopWatching(task: string) {
  if (await isWatching(task)) await Location.stopGeofencingAsync(task).catch(() => {});
}

/** Android 8+ shows nothing without a channel. Safe to call often; a no-op elsewhere. */
export async function ensureChannel(id: string, name: string) {
  if (Platform.OS !== 'android') return;
  const N = require('expo-notifications') as typeof import('expo-notifications');
  await N.setNotificationChannelAsync(id, { name, importance: N.AndroidImportance.HIGH }).catch(() => null);
}

/** Show a notice right away (from a geofence task). */
export async function notifyNow(content: Notifications.NotificationContentInput, channelId?: string) {
  if (channelId) await ensureChannel(channelId, content.title ?? 'Super Health');
  await Notifications.scheduleNotificationAsync({ content, trigger: channelId && Platform.OS === 'android' ? { channelId } : null });
}
