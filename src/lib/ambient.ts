import { Platform } from 'react-native';

import { addNightCell, cellCenter, cellOf, haversineM, homeCell, isNight, lifeSpaceLevel, luxMinutes, outsideMinutes, walkingSegments, walkingSpeed, weeklyLifeSpace, type Fix, type LuxSample } from '@/lib/ambient-math';
import { dbAvailable } from '@/lib/db';
import AsyncStorage from '@/lib/store';

/**
 * Outdoors and daylight (src/app/(home,you,map,more,ask)/tools/outdoors.tsx). Off until the person turns them on.
 *
 * What is saved, as daily readings in the person's record (vitals, which the graph is built from):
 * - 'Outdoor walking speed' (m/s, from steady walking stretches while a walk is recorded),
 * - 'Time outside' (minutes a day with open-sky GPS while a walk is recorded),
 * - 'Life-space' (farthest distance from home that day, km) and 'Life-space level' (0–5, the week),
 * - 'Time in daylight' (Android light sensor, minutes over 1,000 lux while the app is open),
 * - 'Flights climbed' (barometer, only when the health store has no count).
 * Never saved anywhere: coordinates, routes or an address. "Home" is a ~150 m grid cell worked out on
 * the phone from where it usually is at night (or set by the person), kept only as this setting.
 *
 * Location is "while using the app" only: a fix when the app opens (at most every 10 minutes) and a
 * live track while the person records a walk. No background location (see the build notes).
 */
const KEY = 'hsl-ambient-v1';

export type AmbientSettings = {
  outdoors: boolean;
  daylight: boolean;
  /** Center of the home grid cell (never an exact address). */
  home: { lat: number; lng: number } | null;
  homeBy: 'auto' | 'me' | null;
  /** How often each ~150 m cell was seen at night, to find home. At most 12 cells. */
  night: Record<string, number>;
};
const DEFAULTS: AmbientSettings = { outdoors: false, daylight: false, home: null, homeBy: null, night: {} };

export const daylightSensorSupported = Platform.OS === 'android';
export const outdoorsSupported = Platform.OS !== 'web';

export async function loadAmbient(): Promise<AmbientSettings> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null');
    return v && typeof v === 'object' ? { ...DEFAULTS, ...v } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

const listeners = new Set<() => void>();
export function onAmbient(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export async function saveAmbient(patch: Partial<AmbientSettings>): Promise<AmbientSettings> {
  const next = { ...(await loadAmbient()), ...patch };
  // Turning Outdoors off forgets home and the night cells too.
  if (patch.outdoors === false) Object.assign(next, { home: null, homeBy: null, night: {} });
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
  return next;
}

/** Use this ~150 m area as home (the grid cell's center, never the exact spot). */
export async function setHomeHere(lat: number, lng: number) {
  return saveAmbient({ home: cellCenter(cellOf(lat, lng)), homeBy: 'me' });
}

// ---------------------------------------------------------------- saving daily readings

const pid = (): string => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('@/lib/people') as typeof import('@/lib/people')).activeId();
  } catch {
    return 'me';
  }
};
type DV = typeof import('@/lib/daily-vitals');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const dv = (): DV | null => (dbAvailable ? (require('@/lib/daily-vitals') as DV) : null);
const today = () => new Date().toLocaleDateString('en-CA');
const mondayOf = (d: Date) => {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return m.toLocaleDateString('en-CA');
};

/** A day's reading made on this phone (not from the health store), saved or updated. */
async function saveDay(name: string, value: string, unit: string, id: string, tool: string, extra: { value_num?: number | null; value2_num?: number | null; context?: string | null; day?: string } = {}) {
  const m = dv();
  if (!m) return null;
  const day = extra.day ?? today();
  return m.upsertVital(pid(), {
    name,
    value_text: value,
    value_num: extra.value_num,
    value2_num: extra.value2_num,
    unit,
    measured_on: day,
    measured_at: Date.now(),
    external_source: 'manual',
    external_id: `${id}:${day}`,
    source: 'other',
    source_detail: tool,
    context: extra.context ?? null,
  });
}

/** Today's saved value of one of these readings (number), or null. */
async function savedToday(id: string): Promise<{ v: number; v2: number | null } | null> {
  const m = dv();
  if (!m) return null;
  const k = await m.knownVitals(pid());
  const row = k.get(`manual:${id}:${today()}`);
  if (!row || row.deleted_at || row.status === 'rejected') return null;
  const v = row.value_num ?? parseFloat(row.value_text);
  return Number.isFinite(v) ? { v, v2: row.value2_num ?? null } : null;
}

// ---------------------------------------------------------------- flights (barometer fallback)

/** Today's flights from the barometer, saved earlier today (to add a new session to). */
export async function barometerFlightsToday(): Promise<number> {
  return (await savedToday('baro-flights'))?.v ?? 0;
}
/** Saves today's barometer flights (the whole day's count so far). */
export async function saveBarometerFlights(total: number) {
  if (total <= 0) return;
  await saveDay('Flights climbed', String(Math.round(total)), 'flights', 'baro-flights', 'barometer', { context: 'Counted by the phone’s barometer while Super Health was open' }).catch(() => null);
}

// ---------------------------------------------------------------- life-space and walks

/**
 * One location fix while the app is open. At night it counts toward finding home; when home is known,
 * today's farthest distance from home (and the week's life-space level) is updated. The fix itself
 * is never saved.
 */
export async function noteFix(fix: Fix): Promise<void> {
  const s = await loadAmbient();
  if (!s.outdoors) return;
  if (fix.acc != null && fix.acc > 200) return;
  let home = s.home;
  if (isNight(new Date(fix.t))) {
    const night = addNightCell(s.night, cellOf(fix.lat, fix.lng));
    const found = s.homeBy === 'me' ? null : homeCell(night);
    const patch: Partial<AmbientSettings> = { night };
    if (found) {
      home = cellCenter(found);
      Object.assign(patch, { home, homeBy: 'auto' });
    }
    await saveAmbient(patch);
  }
  if (!home) return;
  const km = Math.round((haversineM(home, fix) / 1000) * 100) / 100;
  const before = await savedToday('life-space');
  if (before && before.v >= km) return;
  await saveDay('Life-space', String(km), 'km', 'life-space', 'outdoors', { context: `Farthest from home today: life-space level ${lifeSpaceLevel(km)} of 5` });
  await saveWeekLevel();
}

/** The week's life-space level (UAB/UCLA levels 0–5) from the last 7 days' farthest distances. */
async function saveWeekLevel() {
  const m = dv();
  if (!m) return;
  const k = await m.knownVitals(pid());
  const now = new Date();
  const days = Array.from({ length: 7 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - i).toLocaleDateString('en-CA')).map((day) => {
    const r = k.get(`manual:life-space:${day}`);
    return { day, km: r && !r.deleted_at && r.status !== 'rejected' ? (r.value_num ?? null) : null };
  });
  const w = weeklyLifeSpace(days);
  await saveDay('Life-space level', String(w.level), 'level', 'life-space-level', 'outdoors', {
    day: mondayOf(now),
    context: `Last 7 days: farthest ${w.farthestKm ?? 0} km from home, out on ${w.daysOut} days. Levels: 1 home, 2 yard, 3 neighborhood, 4 town, 5 beyond town.`,
  });
}

export type WalkResult = { speed: number | null; segments: number; minutesOutside: number; saved: boolean };

/**
 * A recorded walk: steady stretches give today's outdoor walking speed (time-weighted with any
 * earlier walk today), and open-sky minutes add to today's time outside. The track is not kept.
 */
export async function saveWalk(fixes: Fix[]): Promise<WalkResult> {
  const segs = walkingSegments(fixes);
  const speed = walkingSpeed(segs);
  const mins = outsideMinutes(fixes);
  let saved = false;
  if (speed != null) {
    const secs = segs.reduce((a, x) => a + x.seconds, 0);
    const before = await savedToday('walk-speed');
    const allSecs = secs + (before?.v2 ?? 0);
    const day = before?.v2 ? Math.round(((before.v * before.v2 + speed * secs) / allSecs) * 100) / 100 : speed;
    const r = await saveDay('Outdoor walking speed', day.toFixed(2), 'm/s', 'walk-speed', 'outdoors', {
      value_num: day,
      value2_num: Math.round(allSecs),
      context: `From ${Math.round(allSecs / 60)} min of steady walking outdoors (GPS)`,
    });
    saved = r === 'added' || r === 'updated';
  }
  if (mins > 0) {
    const before = (await savedToday('time-outside'))?.v ?? 0;
    const r = await saveDay('Time outside', String(Math.round(before + mins)), 'min', 'time-outside', 'outdoors', { context: 'Recorded walks with open-sky GPS' });
    saved = saved || r === 'added' || r === 'updated';
  }
  // The walk's end point also counts for life-space.
  const last = fixes[fixes.length - 1];
  if (last) await noteFix(last).catch(() => {});
  return { speed, segments: segs.length, minutesOutside: mins, saved };
}

// ---------------------------------------------------------------- daylight (Android light sensor)

let luxBuf: LuxSample[] = [];
/** Adds a light reading; about once a minute, today's daylight minutes are saved. */
export async function noteLux(s: LuxSample): Promise<void> {
  luxBuf.push(s);
  if (luxBuf.length < 2 || s.t - luxBuf[0].t < 60_000) return;
  const mins = luxMinutes(luxBuf);
  luxBuf = [luxBuf[luxBuf.length - 1]];
  if (mins <= 0) return;
  const before = (await savedToday('light'))?.v ?? 0;
  await saveDay('Time in daylight', String(Math.round(before + mins)), 'min', 'light', 'light-sensor', { context: 'Minutes over 1,000 lux on the phone’s light sensor while Super Health was open' }).catch(() => null);
}
export const resetLux = () => {
  luxBuf = [];
};

/** Today's numbers for the screen. */
export async function todayAmbient(): Promise<{ speed: number | null; outside: number | null; lifeKm: number | null; light: number | null; flights: number | null }> {
  const [a, b, c, d, e] = await Promise.all(['walk-speed', 'time-outside', 'life-space', 'light', 'baro-flights'].map((id) => savedToday(id).catch(() => null)));
  return { speed: a?.v ?? null, outside: b?.v ?? null, lifeKm: c?.v ?? null, light: d?.v ?? null, flights: e?.v ?? null };
}

/** This week's life-space level as saved, or null. */
export async function weekLevel(): Promise<number | null> {
  const m = dv();
  if (!m) return null;
  const k = await m.knownVitals(pid());
  const r = k.get(`manual:life-space-level:${mondayOf(new Date())}`);
  return r && !r.deleted_at ? (r.value_num ?? null) : null;
}
