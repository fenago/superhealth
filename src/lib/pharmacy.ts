/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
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

type Row = { id: string; name: string; lat: number | null; lng: number | null };
/** The owner's preferred pharmacy on the care team (care_contacts), or null. */
async function carePharmacy(): Promise<Row | null> {
  try {
    const { dbAvailable } = require('@/lib/db') as typeof import('@/lib/db');
    if (!dbAvailable) return null;
    const { db } = require('@/lib/repo/base') as typeof import('@/lib/repo/base');
    return await db().getFirstAsync<Row>(
      "SELECT id, name, lat, lng FROM care_contacts WHERE person_id = 'me' AND kind = 'pharmacy' AND deleted_at IS NULL AND status != 'rejected' ORDER BY is_primary DESC, updated_at DESC LIMIT 1",
    );
  } catch {
    return null;
  }
}

/**
 * The saved pharmacy. The care team (care_contacts) is the record; the kv copy only keeps the
 * arrival tips and the place the phone watches. Older phones that only have the kv copy still work
 * (the build-29 backfill moves it onto the care team).
 */
export async function loadPharmacy(): Promise<Pharmacy | null> {
  const s = await AsyncStorage.getItem(KEY).catch(() => null);
  let kv: Pharmacy | null = null;
  try {
    kv = s ? JSON.parse(s) : null;
  } catch {}
  const row = await carePharmacy();
  if (!row) return kv;
  const same = kv && kv.name.trim().toLowerCase() === row.name.trim().toLowerCase();
  return { name: row.name, lat: row.lat ?? (same ? kv!.lat : 0), lng: row.lng ?? (same ? kv!.lng : 0), tips: same ? kv!.tips : '' };
}

/** Put the pharmacy on the care team as the preferred one (by name; never a second copy). */
async function saveToCareTeam(p: Pharmacy) {
  try {
    const { dbAvailable } = require('@/lib/db') as typeof import('@/lib/db');
    if (!dbAvailable) return;
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    const { db } = require('@/lib/repo/base') as typeof import('@/lib/repo/base');
    const hit = await db().getFirstAsync<{ id: string }>(
      "SELECT id FROM care_contacts WHERE person_id = 'me' AND kind = 'pharmacy' AND deleted_at IS NULL AND lower(trim(name)) = ?",
      p.name.trim().toLowerCase(),
    );
    const others = await db().getAllAsync<{ id: string }>("SELECT id FROM care_contacts WHERE person_id = 'me' AND kind = 'pharmacy' AND is_primary = 1 AND deleted_at IS NULL");
    for (const o of others) if (o.id !== hit?.id) await repo.careContacts.update(o.id, { is_primary: 0 });
    if (hit) await repo.careContacts.update(hit.id, { lat: p.lat, lng: p.lng, is_primary: 1, status: 'confirmed' });
    else await repo.careContacts.add('me', { kind: 'pharmacy', name: p.name.trim().slice(0, 200), role: 'pharmacist', lat: p.lat, lng: p.lng, is_primary: 1, status: 'confirmed', source: 'typed' });
  } catch (e) {
    console.warn('pharmacy → care team', e);
  }
}

/** Saves the pharmacy and asks the phone to watch for arriving there. Returns a problem to show, or ''. */
export async function savePharmacy(p: Pharmacy): Promise<string> {
  await AsyncStorage.setItem(KEY, JSON.stringify(p));
  await saveToCareTeam(p);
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

/** Stops the arrival tips. The pharmacy stays on the care team (remove it there). */
export async function removePharmacy() {
  await AsyncStorage.removeItem(KEY);
  if (arrivalSupported && (await Location.hasStartedGeofencingAsync(TASK).catch(() => false))) await Location.stopGeofencingAsync(TASK);
}

export async function watching(): Promise<boolean> {
  if (!arrivalSupported) return false;
  return Location.hasStartedGeofencingAsync(TASK).catch(() => false);
}
