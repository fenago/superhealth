import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { airNowUrl, parseAirNow, type AirNowReading } from '@/lib/official-weather';

/**
 * AirNow (U.S. EPA) official air quality, build 30 row 17. Needs a free API key that nobody has made
 * yet, so it is optional: the key is pasted in Settings → Premium search and kept in the phone's
 * secure storage (expo-secure-store), never in the app's code. With no key, nothing is sent and
 * the app keeps using Open-Meteo's air quality. Only the location rounded to 0.1° is sent.
 */
export const AIRNOW_KEY_URL = 'https://docs.airnowapi.org/';
const KEY = 'hsl-airnow-key';
const secure = Platform.OS !== 'web';
let mem: string | null = null; // web preview only: kept for the session, never stored

export async function getAirNowKey(): Promise<string | null> {
  try {
    return secure ? await SecureStore.getItemAsync(KEY) : mem;
  } catch {
    return null;
  }
}
export async function setAirNowKey(k: string) {
  const v = k.trim();
  if (secure) await SecureStore.setItemAsync(KEY, v);
  else mem = v;
}
export async function clearAirNowKey() {
  if (secure) await SecureStore.deleteItemAsync(KEY).catch(() => {});
  mem = null;
}
export const hasAirNow = async () => !!(await getAirNowKey());

let cache: { at: number; k: string; v: AirNowReading | null } | null = null;

/** The official AQI near a point, or null (no key, no station nearby, or offline). Cached 30 minutes. */
export async function fetchAirNow(lat: number, lon: number): Promise<{ reading: AirNowReading; at: Date } | null> {
  const key = await getAirNowKey();
  if (!key) return null;
  const url = airNowUrl(lat, lon, key);
  if (cache && cache.k === url && Date.now() - cache.at < 30 * 60_000) return cache.v ? { reading: cache.v, at: new Date(cache.at) } : null;
  const v = await fetch(url)
    .then((r) => (r.ok ? r.json() : null))
    .then(parseAirNow)
    .catch(() => null);
  cache = { at: Date.now(), k: url, v };
  return v ? { reading: v, at: new Date() } : null;
}

/** Does the saved key work? A real request for a central US point (no personal location). */
export async function testAirNowKey(): Promise<boolean> {
  const key = await getAirNowKey();
  if (!key) return false;
  const r = await fetch(airNowUrl(39.1, -94.6, key)).catch(() => null);
  if (!r?.ok) return false;
  const j = await r.json().catch(() => null);
  return Array.isArray(j);
}
