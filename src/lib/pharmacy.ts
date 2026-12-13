import AsyncStorage from '@/lib/store';

import { arrivalCooledDown } from '@/lib/lab-day';
import { askArrivalPermissions, defineArrivalTask, geofenceSupported, isWatching, notifyNow, stopWatching, watchPlace } from '@/lib/geofence';

/**
 * Pharmacy arrival tip. The phone itself watches for arriving at the pharmacy you saved
 * (a geofence, handled by iOS or Android, not by us), then shows a local notice with the tips
 * that were prepared when you saved it. Your location is never sent anywhere or stored over time.
 * Built on the general arrival module, lib/geofence.ts (also used by lab-day alerts).
 */
export const TASK = 'hsl-pharmacy-arrival';
const KEY = 'hsl-pharmacy';
const LAST = 'hsl-pharmacy-last';
const CHANNEL = 'arrivals';

export type Pharmacy = { name: string; lat: number; lng: number; tips: string };

export const arrivalSupported = geofenceSupported;

/** Must run when the app's code loads (root layout), so the phone can wake the app on arrival. */
export function definePharmacyTask() {
  defineArrivalTask(TASK, async () => {
    const last = Number(await AsyncStorage.getItem(LAST)) || 0;
    if (!arrivalCooledDown(last || null, Date.now())) return; // once per visit, not every time you walk past
    const p = await loadPharmacy();
    if (!p) return;
    await AsyncStorage.setItem(LAST, String(Date.now()));
    await notifyNow({ title: `At ${p.name}?`, body: p.tips, data: { url: '/tools/pharmacy' } }, CHANNEL);
  });
}

export async function loadPharmacy(): Promise<Pharmacy | null> {
  const s = await AsyncStorage.getItem(KEY).catch(() => null);
  return s ? JSON.parse(s) : null;
}

const PROBLEM = {
  unsupported: 'Saved. Arrival notices need the full Super Health app.',
  location: 'Saved, but location is off, so the phone can’t tell when you arrive.',
  always: 'Saved. To get the notice when you arrive, allow location “Always” for Super Health in Settings.',
  notifications: 'Saved, but notifications are off, so the tip can’t show.',
} as const;

/** Saves the pharmacy and asks the phone to watch for arriving there. Returns a problem to show, or ''. */
export async function savePharmacy(p: Pharmacy): Promise<string> {
  await AsyncStorage.setItem(KEY, JSON.stringify(p));
  const problem = await askArrivalPermissions();
  if (problem) return PROBLEM[problem];
  await watchPlace(TASK, 'pharmacy', p.lat, p.lng);
  return '';
}

export async function removePharmacy() {
  await AsyncStorage.removeItem(KEY);
  await stopWatching(TASK);
}

export async function watching(): Promise<boolean> {
  return isWatching(TASK);
}
