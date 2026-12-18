/* eslint-disable @typescript-eslint/no-require-imports */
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
/** Web only (no database there): the whole saved pharmacy. On phones it is the care_contacts row. */
const KEY = 'hsl-pharmacy';
/** Phones: the arrival settings only: which care_contacts row the phone watches and the notice's tips (no health data). */
const WATCH = 'hsl-pharmacy-watch';
const LAST = 'hsl-pharmacy-last';
const CHANNEL = 'arrivals';

export type Pharmacy = { name: string; lat: number; lng: number; tips: string };
type Watch = { contactId: string | null; tips: string };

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

type Row = { id: string; name: string; lat: number | null; lng: number | null };
const onPhone = () => {
  try {
    return (require('@/lib/db') as typeof import('@/lib/db')).dbAvailable;
  } catch {
    return false;
  }
};
const conn = () => (require('@/lib/repo/base') as typeof import('@/lib/repo/base')).db();
const COLS = 'id, name, lat, lng';
const LIVE = "person_id = 'me' AND kind = 'pharmacy' AND deleted_at IS NULL AND status != 'rejected'";

/** The watched pharmacy on the care team: the saved row, else the owner's preferred one; or null. */
async function carePharmacy(contactId?: string | null): Promise<Row | null> {
  try {
    if (!onPhone()) return null;
    const byId = contactId ? await conn().getFirstAsync<Row>(`SELECT ${COLS} FROM care_contacts WHERE id = ? AND ${LIVE}`, contactId) : null;
    return byId ?? (await conn().getFirstAsync<Row>(`SELECT ${COLS} FROM care_contacts WHERE ${LIVE} ORDER BY is_primary DESC, updated_at DESC LIMIT 1`));
  } catch {
    return null;
  }
}

const parse = <T>(s: string | null | undefined): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
};

/**
 * Once: a pharmacy saved only in the old kv blob goes onto the care team (by name, never a second copy, and
 * never taking "preferred" from one the person chose since); its tips stay as the arrival setting; the blob goes.
 */
async function moveOnce(): Promise<void> {
  const old = parse<Pharmacy>(await AsyncStorage.getItem(KEY).catch(() => null));
  if (!old?.name) return;
  const repo = require('@/lib/repo') as typeof import('@/lib/repo');
  const hit = await conn().getFirstAsync<Row>(`SELECT ${COLS} FROM care_contacts WHERE ${LIVE} AND lower(trim(name)) = ?`, old.name.trim().toLowerCase());
  let id = hit?.id ?? null;
  if (hit && hit.lat == null && old.lat) await repo.careContacts.update(hit.id, { lat: old.lat, lng: old.lng });
  if (!hit) {
    const primary = await conn().getFirstAsync<{ id: string }>(`SELECT id FROM care_contacts WHERE ${LIVE} AND is_primary = 1`);
    id = (await repo.careContacts.add('me', { kind: 'pharmacy', name: old.name.trim().slice(0, 200), role: 'pharmacist', lat: old.lat, lng: old.lng, is_primary: primary ? 0 : 1, status: 'confirmed', source: 'migrated', source_detail: 'kv_pharmacy' })).id;
  }
  if (!(await AsyncStorage.getItem(WATCH))) await AsyncStorage.setItem(WATCH, JSON.stringify({ contactId: id, tips: old.tips ?? '' } satisfies Watch));
  await AsyncStorage.removeItem(KEY);
}

/** Copy the old pharmacy blob onto the care team (phones; safe to call any time). */
export async function movePharmacyOnce(): Promise<void> {
  if (onPhone()) await moveOnce().catch((e) => console.warn('pharmacy move', e));
}

/**
 * The saved pharmacy. On phones the care team (care_contacts) is the record: name and place come from that
 * row; kv keeps only which row is watched and the arrival tips.
 */
export async function loadPharmacy(): Promise<Pharmacy | null> {
  if (!onPhone()) return parse<Pharmacy>(await AsyncStorage.getItem(KEY).catch(() => null));
  await movePharmacyOnce();
  const w = parse<Watch>(await AsyncStorage.getItem(WATCH).catch(() => null));
  const row = await carePharmacy(w?.contactId);
  if (!row) return null;
  return { name: row.name, lat: row.lat ?? 0, lng: row.lng ?? 0, tips: w && (!w.contactId || w.contactId === row.id) ? w.tips : '' };
}

/** Put the pharmacy on the care team as the preferred one (by name; never a second copy). Returns its id. */
async function saveToCareTeam(p: Pharmacy): Promise<string | null> {
  try {
    if (!onPhone()) return null;
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    const hit = await conn().getFirstAsync<{ id: string }>(`SELECT id FROM care_contacts WHERE ${LIVE} AND lower(trim(name)) = ?`, p.name.trim().toLowerCase());
    const others = await conn().getAllAsync<{ id: string }>(`SELECT id FROM care_contacts WHERE ${LIVE} AND is_primary = 1`);
    for (const o of others) if (o.id !== hit?.id) await repo.careContacts.update(o.id, { is_primary: 0 });
    if (hit) {
      await repo.careContacts.update(hit.id, { lat: p.lat, lng: p.lng, is_primary: 1, status: 'confirmed' });
      return hit.id;
    }
    return (await repo.careContacts.add('me', { kind: 'pharmacy', name: p.name.trim().slice(0, 200), role: 'pharmacist', lat: p.lat, lng: p.lng, is_primary: 1, status: 'confirmed', source: 'typed' })).id;
  } catch (e) {
    console.warn('pharmacy → care team', e);
    return null;
  }
}

const PROBLEM = {
  unsupported: 'Saved. Arrival notices need the full Super Health app.',
  location: 'Saved, but location is off, so the phone can’t tell when you arrive.',
  always: 'Saved. To get the notice when you arrive, allow location “Always” for Super Health in Settings.',
  notifications: 'Saved, but notifications are off, so the tip can’t show.',
} as const;

/** Saves the pharmacy and asks the phone to watch for arriving there. Returns a problem to show, or ''. */
export async function savePharmacy(p: Pharmacy): Promise<string> {
  if (onPhone()) {
    await movePharmacyOnce();
    await AsyncStorage.setItem(WATCH, JSON.stringify({ contactId: await saveToCareTeam(p), tips: p.tips } satisfies Watch));
  } else await AsyncStorage.setItem(KEY, JSON.stringify(p));
  const problem = await askArrivalPermissions();
  if (problem) return PROBLEM[problem];
  await watchPlace(TASK, 'pharmacy', p.lat, p.lng);
  return '';
}

/** Stops the arrival tips. The pharmacy stays on the care team (remove it there). */
export async function removePharmacy() {
  await AsyncStorage.removeItem(KEY);
  await AsyncStorage.removeItem(WATCH);
  await stopWatching(TASK);
}

export async function watching(): Promise<boolean> {
  return isWatching(TASK);
}
