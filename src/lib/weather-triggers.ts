/* eslint-disable @typescript-eslint/no-require-imports */
import { Platform } from 'react-native';

import { NWS_USER_AGENT, nwsUrl, parseNws, type OfficialAlert } from '@/lib/official-weather';
import { dailyFromHourly, roundCoord, type DayWeather, type Hourly } from '@/lib/triggers';

/**
 * Weather for the triggers tool. Two sources:
 * - The phone's barometer (expo-sensors Barometer), for "air pressure right now". Many Android
 *   phones and all simulators have none, so this can be null.
 * - Open-Meteo (free, no key): hourly pressure, temperature, feels-like and humidity, plus air
 *   quality and pollen, for the last 14 days and the next 2. Only coordinates rounded to 0.1°
 *   (about 7 miles) are sent. Nothing else: no name, no id, no symptoms.
 * - National Weather Service (no key): official heat, cold, storm and air alerts for the same
 *   rounded point (fetchOfficialAlerts, below). The barometer stays the main pressure source.
 * - AirNow (optional key, lib/airnow.ts): the official AQI when a key is saved.
 */

/** Average a few seconds of barometer readings (hPa). null when there's no barometer. */
export async function readBarometer(ms = 2500): Promise<number | null> {
  if (Platform.OS === 'web') return null;
  let Barometer: any;
  try {
    Barometer = require('expo-sensors').Barometer;
  } catch {
    return null;
  }
  const ok = await Barometer.isAvailableAsync().catch(() => false);
  if (!ok) return null;
  return new Promise((resolve) => {
    const xs: number[] = [];
    Barometer.setUpdateInterval(250);
    const sub = Barometer.addListener((m: { pressure: number }) => {
      if (Number.isFinite(m.pressure) && m.pressure > 300 && m.pressure < 1200) xs.push(m.pressure);
    });
    setTimeout(() => {
      sub.remove();
      resolve(xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    }, ms);
  });
}

export type WeatherPack = {
  /** Daily summaries keyed YYYY-MM-DD (past 14 days, today, tomorrow). */
  days: Record<string, DayWeather>;
  today: string;
  tomorrow: string;
  /** The forecast's pressure for the current hour (hPa). */
  pressureNow: number | null;
  feelsNow: number | null;
  humidityNow: number | null;
  aqiNow: number | null;
  pollenNow: number | null;
};

const POLLEN = ['alder_pollen', 'birch_pollen', 'grass_pollen', 'mugwort_pollen', 'olive_pollen', 'ragweed_pollen'];

export async function fetchWeather(lat: number, lon: number): Promise<WeatherPack | null> {
  const la = roundCoord(lat);
  const lo = roundCoord(lon);
  const [w, a] = await Promise.all([
    fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&hourly=surface_pressure,temperature_2m,apparent_temperature,relative_humidity_2m&past_days=14&forecast_days=2&temperature_unit=fahrenheit&timezone=auto`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${la}&longitude=${lo}&hourly=us_aqi,${POLLEN.join(',')}&past_days=14&forecast_days=2&timezone=auto`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);
  const times: string[] | undefined = w?.hourly?.time;
  if (!times?.length) return null;
  // Line air quality up with the weather by time.
  const aIdx = new Map<string, number>(((a?.hourly?.time ?? []) as string[]).map((t, i) => [t, i]));
  const aq = (k: string) => times.map((t) => (aIdx.has(t) ? (a.hourly[k]?.[aIdx.get(t)!] ?? null) : null)) as (number | null)[];
  const pollen = times.map((_, i) => {
    const vals = POLLEN.map((k) => aq(k)[i]).filter((x): x is number => x != null);
    return vals.length ? Math.max(...vals) : null;
  });
  const h: Hourly = {
    time: times,
    pressure: w.hourly.surface_pressure,
    temp: w.hourly.temperature_2m,
    feels: w.hourly.apparent_temperature,
    humidity: w.hourly.relative_humidity_2m,
    aqi: aq('us_aqi'),
    pollen,
  };
  const days = dailyFromHourly(h);
  // "Now" in the place's own time zone, from the API's offset.
  const offset = Number(w.utc_offset_seconds) || 0;
  const local = new Date(Date.now() + offset * 1000).toISOString().slice(0, 13) + ':00';
  const i = Math.max(0, times.indexOf(local));
  const today = local.slice(0, 10);
  const tm = new Date(`${today}T12:00:00Z`);
  tm.setUTCDate(tm.getUTCDate() + 1);
  return {
    days,
    today,
    tomorrow: tm.toISOString().slice(0, 10),
    pressureNow: h.pressure?.[i] ?? null,
    feelsNow: h.feels?.[i] ?? null,
    humidityNow: h.humidity?.[i] ?? null,
    aqiNow: h.aqi?.[i] ?? null,
    pollenNow: pollen[i] ?? null,
  };
}

/* ---------------- official alerts (National Weather Service) ---------------- */

let nwsCache: { at: number; url: string; v: OfficialAlert[] } | null = null;

/**
 * Active official alerts for the rounded point (0.1°), with a generic User-Agent and nothing else.
 * Cached 10 minutes. null when the service can't be reached (so the screen can say so); [] when
 * there are none. Outside the US the NWS returns nothing.
 */
export async function fetchOfficialAlerts(lat: number, lon: number): Promise<{ alerts: OfficialAlert[]; at: Date } | null> {
  const url = nwsUrl(lat, lon);
  if (nwsCache && nwsCache.url === url && Date.now() - nwsCache.at < 10 * 60_000) return { alerts: nwsCache.v, at: new Date(nwsCache.at) };
  // Browsers don't allow setting User-Agent; the web preview sends its own.
  const headers: Record<string, string> = { Accept: 'application/geo+json', ...(Platform.OS === 'web' ? {} : { 'User-Agent': NWS_USER_AGENT }) };
  const j = await fetch(url, { headers })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!j) return null;
  const v = parseNws(j);
  nwsCache = { at: Date.now(), url, v };
  return { alerts: v, at: new Date() };
}
