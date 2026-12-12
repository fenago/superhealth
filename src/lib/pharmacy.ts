/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { inExpoGo } from '@/lib/native';

/**
 * Pharmacy arrival tip. The phone itself watches for arriving at the pharmacy you saved
 * (a geofence, handled by iOS or Android, not by us), then shows a local notice with the tips
 * that were prepared when you saved it. Your location is never sent anywhere or stored over time.
 */
export const TASK = 'hsl-pharmacy-arrival';
const KEY = 'hsl-pharmacy';
const LAST = 'hsl-pharmacy-last';

export type Pharmacy = { name: string; lat: number; lng: number; tips: string };

export const arrivalSupported = Platform.OS !== 'web' && !inExpoGo;

function tm(): any | null {
  if (!arrivalSupported) return null;
  try {
    return require('expo-task-manager');
  } catch {
    return null;
  }
}

/** Must run when the app's code loads (root layout), so the phone can wake the app on arrival. */
export function definePharmacyTask() {
  const T = tm();
  if (!T || T.isTaskDefined?.(TASK)) return;
  T.defineTask(TASK, async ({ data, error }: { data: any; error: any }) => {
    if (error || data?.eventType !== Location.GeofencingEventType.Enter) return;
    const last = Number(await AsyncStorage.getItem(LAST)) || 0;
    if (Date.now() - last < 6 * 3_600_000) return; // once per visit, not every time you walk past
    const p = await loadPharmacy();
    if (!p) return;
    await AsyncStorage.setItem(LAST, String(Date.now()));
    await Notifications.scheduleNotificationAsync({
      content: { title: `At ${p.name}?`, body: p.tips, data: { url: '/tools/pharmacy' } },
      trigger: null,
    });
  });
}

export async function loadPharmacy(): Promise<Pharmacy | null> {
  const s = await AsyncStorage.getItem(KEY).catch(() => null);
  return s ? JSON.parse(s) : null;
}

/** Saves the pharmacy and asks the phone to watch for arriving there. Returns a problem to show, or ''. */
export async function savePharmacy(p: Pharmacy): Promise<string> {
  await AsyncStorage.setItem(KEY, JSON.stringify(p));
  if (!arrivalSupported) return 'Saved. Arrival notices need the full Super Health app.';
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return 'Saved, but location is off, so the phone can’t tell when you arrive.';
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (!bg.granted) return 'Saved. To get the notice when you arrive, allow location “Always” for Super Health in Settings.';
  const n = await Notifications.requestPermissionsAsync();
  if (!n.granted) return 'Saved, but notifications are off, so the tip can’t show.';
  await Location.startGeofencingAsync(TASK, [{ identifier: 'pharmacy', latitude: p.lat, longitude: p.lng, radius: 150, notifyOnEnter: true, notifyOnExit: false }]);
  return '';
}

export async function removePharmacy() {
  await AsyncStorage.removeItem(KEY);
  if (arrivalSupported && (await Location.hasStartedGeofencingAsync(TASK).catch(() => false))) await Location.stopGeofencingAsync(TASK);
}

export async function watching(): Promise<boolean> {
  if (!arrivalSupported) return false;
  return Location.hasStartedGeofencingAsync(TASK).catch(() => false);
}
