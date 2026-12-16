/* eslint-disable @typescript-eslint/no-require-imports */
import { Linking, Platform } from 'react-native';

import { isHeadphoneSource } from '@/lib/ambient-math';
import type { AccessResult, ExtraSample, ExtraType, HealthSample, HealthStatus, HealthSummary, HealthTrends, HealthType, Reading, Trend } from '@/lib/health-types';
import { inExpoGo } from '@/lib/native';

/**
 * Android adapter: Health Connect through react-native-health-connect. Use it through
 * src/lib/health-source.ts (platform-neutral), not directly. Same shape as health-ios.ts.
 * Loaded lazily so iOS, web and Expo Go never load the native module.
 */
type HC = typeof import('react-native-health-connect');
function hc(): HC | null {
  if (Platform.OS !== 'android' || inExpoGo) return null;
  try {
    return require('react-native-health-connect') as HC;
  } catch {
    return null;
  }
}

/** Health Connect's Play Store listing (needed on Android 13 and older, or when it is out of date). */
export const HC_PACKAGE = 'com.google.android.apps.healthdata';
const PLAY_MARKET = `market://details?id=${HC_PACKAGE}&url=healthconnect%3A%2F%2Fonboarding`;
const PLAY_WEB = `https://play.google.com/store/apps/details?id=${HC_PACKAGE}`;

type RT = 'Steps' | 'HeartRate' | 'RestingHeartRate' | 'BloodPressure' | 'Weight' | 'BloodGlucose' | 'OxygenSaturation' | 'SleepSession' | 'FloorsClimbed' | 'SkinTemperature';
// FloorsClimbed and SkinTemperature feed the extra kinds (readExtra); both are declared in app.json.
const READ: RT[] = ['Steps', 'HeartRate', 'RestingHeartRate', 'BloodPressure', 'Weight', 'BloodGlucose', 'OxygenSaturation', 'SleepSession', 'FloorsClimbed', 'SkinTemperature'];
const RT_OF: Record<HealthType, RT> = {
  steps: 'Steps',
  heartRate: 'HeartRate',
  restingHeartRate: 'RestingHeartRate',
  bloodPressure: 'BloodPressure',
  weight: 'Weight',
  glucose: 'BloodGlucose',
  oxygen: 'OxygenSaturation',
  sleep: 'SleepSession',
};
// Sleep stages that mean asleep: sleeping, light, deep, REM.
const ASLEEP = new Set([2, 4, 5, 6]);
const DAY = 86_400_000;

let ready: Promise<boolean> | null = null;
/** Starts the SDK once. False when Health Connect is missing or out of date. */
function init(): Promise<boolean> {
  const m = hc();
  if (!m) return Promise.resolve(false);
  if (!ready) {
    ready = (async () => {
      const s = await m.getSdkStatus().catch(() => m.SdkAvailabilityStatus.SDK_UNAVAILABLE);
      if (s !== m.SdkAvailabilityStatus.SDK_AVAILABLE) return false;
      return m.initialize().catch(() => false);
    })().then((ok) => {
      if (!ok) ready = null; // try again later (the person may install or update it)
      return ok;
    });
  }
  return ready;
}

/** True on an Android full build. Whether Health Connect is installed is async: see healthStatus(). */
export function healthAvailable(): boolean {
  return !!hc();
}

export async function healthStatus(): Promise<HealthStatus> {
  const m = hc();
  if (!m) return 'unsupported';
  const s = await m.getSdkStatus().catch(() => m.SdkAvailabilityStatus.SDK_UNAVAILABLE);
  if (s === m.SdkAvailabilityStatus.SDK_AVAILABLE) return 'available';
  if (s === m.SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return 'update_required';
  return 'not_installed';
}

/** Opens Health Connect in the Play Store, to install or update it. */
export function openHealthStore() {
  Linking.openURL(PLAY_MARKET).catch(() => Linking.openURL(PLAY_WEB).catch(() => {}));
}

/** Opens Health Connect's own settings, where the person can allow Super Health. */
export function openHealthSettings() {
  const m = hc();
  try {
    if (m) return m.openHealthConnectSettings();
  } catch {}
  Linking.openSettings().catch(() => {});
}

/** Asks for read access to every type. Tells apart: not installed, out of date, and denied. */
export async function requestAccess(): Promise<AccessResult> {
  const m = hc();
  if (!m) return { ok: false, reason: 'unsupported' };
  const st = await healthStatus();
  if (st !== 'available') return { ok: false, reason: st === 'unsupported' ? 'unsupported' : st };
  if (!(await init())) return { ok: false, reason: 'error' };
  try {
    const ask = (types: RT[]) => m.requestPermission(types.map((recordType) => ({ accessType: 'read' as const, recordType })));
    // An older Health Connect may not know SkinTemperature: then ask again without the extra kinds.
    const granted = await ask(READ).catch(() => ask(READ.filter((r) => r !== 'SkinTemperature' && r !== 'FloorsClimbed')));
    // Health Connect stops showing the dialog after two "Don't allow" taps, so none granted means denied.
    return granted.some((p) => p.accessType === 'read') ? { ok: true } : { ok: false, reason: 'denied' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

export async function connectHealth(): Promise<boolean> {
  return (await requestAccess()).ok;
}

const between = (from: Date, to: Date) => ({ operator: 'between' as const, startTime: from.toISOString(), endTime: to.toISOString() });

/** All records of one type in a time range (up to 1000), newest first. Empty when not allowed. */
async function records(type: RT, from: Date, to: Date, max = 1000): Promise<any[]> {
  const m = hc();
  if (!m || !(await init())) return [];
  const out: any[] = [];
  let pageToken: string | undefined;
  try {
    do {
      const r: any = await m.readRecords(type, { timeRangeFilter: between(from, to), ascendingOrder: false, pageSize: Math.min(500, max - out.length), pageToken });
      out.push(...(r.records ?? []));
      pageToken = r.pageToken || undefined;
    } while (pageToken && out.length < max);
  } catch {
    return out;
  }
  return out;
}

const pct = (p: any) => (typeof p === 'number' ? p : Number(p?.value ?? NaN));
const sleepHours = (r: any) => {
  const stages: any[] = r.stages ?? [];
  const ms = stages.length
    ? stages.filter((s) => ASLEEP.has(s.stage)).reduce((a, s) => a + (new Date(s.endTime).getTime() - new Date(s.startTime).getTime()), 0)
    : new Date(r.endTime).getTime() - new Date(r.startTime).getTime();
  return Math.round((ms / 3_600_000) * 100) / 100;
};

/** Raw samples of one type between two dates, newest first. Same units as the iPhone side. */
export function readRange(type: HealthType, from: Date, to: Date): Promise<HealthSample[]> {
  return samples(type, from, to, 1000);
}

async function samples(type: HealthType, from: Date, to: Date, max: number): Promise<HealthSample[]> {
  const xs = await records(RT_OF[type], from, to, max);
  const id = (r: any, i: number) => String(r.metadata?.id ?? `${type}-${r.time ?? r.startTime}-${i}`);
  const at = (r: any) => new Date(r.time ?? r.endTime);
  const out: HealthSample[] = [];
  xs.forEach((r, i) => {
    const start = new Date(r.time ?? r.startTime);
    const end = at(r);
    const base = { id: id(r, i), type, start, end };
    switch (type) {
      case 'steps':
        out.push({ ...base, value: r.count, unit: 'count' });
        break;
      case 'heartRate':
        // One record holds many samples; each becomes its own reading.
        (r.samples ?? []).forEach((s: any, j: number) =>
          out.push({ ...base, id: `${base.id}#${j}`, start: new Date(s.time), end: new Date(s.time), value: s.beatsPerMinute, unit: 'bpm' }),
        );
        break;
      case 'restingHeartRate':
        out.push({ ...base, value: r.beatsPerMinute, unit: 'bpm' });
        break;
      case 'bloodPressure':
        out.push({ ...base, value: Math.round(r.systolic?.inMillimetersOfMercury), value2: Math.round(r.diastolic?.inMillimetersOfMercury), unit: 'mmHg' });
        break;
      case 'weight':
        out.push({ ...base, value: Math.round(r.weight?.inPounds * 10) / 10, unit: 'lb' });
        break;
      case 'glucose':
        out.push({ ...base, value: Math.round(r.level?.inMilligramsPerDeciliter), unit: 'mg/dL' });
        break;
      case 'oxygen':
        out.push({ ...base, value: pct(r.percentage), unit: '%' });
        break;
      case 'sleep':
        out.push({ ...base, value: sleepHours(r), unit: 'h' });
        break;
    }
  });
  return out.filter((s) => Number.isFinite(s.value)).sort((a, b) => b.end.getTime() - a.end.getTime());
}

async function stepsBetween(from: Date, to: Date): Promise<number | undefined> {
  const m = hc();
  if (!m || !(await init())) return undefined;
  try {
    const r: any = await m.aggregateRecord({ recordType: 'Steps', timeRangeFilter: between(from, to) });
    return typeof r?.COUNT_TOTAL === 'number' ? Math.round(r.COUNT_TOTAL) : undefined;
  } catch {
    return undefined;
  }
}

/** Steps for each of the last `days` days (oldest first, today last). Uses Health Connect's totals, which skip double counts. */
export async function stepsPerDay(days: number): Promise<{ start: Date; steps: number }[]> {
  if (!hc() || !(await init())) return [];
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out: { start: Date; steps: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const start = new Date(midnight.getTime() - i * DAY);
    const end = i === 0 ? now : new Date(start.getTime() + DAY);
    out.push({ start, steps: (await stepsBetween(start, end)) ?? 0 });
  }
  return out;
}

/** Each day's average, lowest and highest heart rate, worked out by Health Connect. */
export async function readDailyHeart(from: Date, to: Date): Promise<{ day: string; avg: number; min: number; max: number; end: Date }[]> {
  const m = hc();
  if (!m || !(await init())) return [];
  const out: { day: string; avg: number; min: number; max: number; end: Date }[] = [];
  for (let start = new Date(from.getFullYear(), from.getMonth(), from.getDate()); start < to; start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)) {
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    const end = next < to ? next : to;
    const r: any = await m.aggregateRecord({ recordType: 'HeartRate', timeRangeFilter: between(start, end) }).catch(() => null);
    if (r?.BPM_AVG) out.push({ day: start.toLocaleDateString('en-CA'), avg: r.BPM_AVG, min: r.BPM_MIN ?? r.BPM_AVG, max: r.BPM_MAX ?? r.BPM_AVG, end: new Date(Math.min(end.getTime(), next.getTime() - 1000)) });
  }
  return out;
}

// Health Connect only gives apps 30 days before access was granted unless they ask for history; 90 days covers the rest.
const LOOKBACK = 90 * DAY;

async function latest(type: HealthType): Promise<HealthSample | undefined> {
  const now = new Date();
  return (await samples(type, new Date(now.getTime() - LOOKBACK), now, 1))[0];
}
const asReading = (s?: HealthSample): Reading | undefined => (s ? { value: s.value, unit: s.unit, date: s.end } : undefined);

export async function readHealth(): Promise<HealthSummary> {
  if (!hc() || !(await init())) return {};
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out: HealthSummary = {};
  const steps = await stepsBetween(midnight, now);
  if (steps != null) out.stepsToday = steps;
  const [hr, rhr, w, g, ox, bp] = await Promise.all([latest('heartRate'), latest('restingHeartRate'), latest('weight'), latest('glucose'), latest('oxygen'), latest('bloodPressure')]);
  out.heartRate = asReading(hr);
  out.restingHeartRate = asReading(rhr);
  out.weight = asReading(w);
  out.glucose = asReading(g);
  out.oxygen = asReading(ox);
  if (bp?.value2 != null) out.bloodPressure = { sys: bp.value, dia: bp.value2, date: bp.end };
  // Sleep since 6 pm yesterday.
  const since = new Date(midnight.getTime() - 6 * 60 * 60 * 1000);
  const hours = (await readRange('sleep', since, now)).reduce((a, s) => a + s.value, 0);
  if (hours > 0) out.sleepHours = Math.round(hours * 10) / 10;
  for (const k of Object.keys(out) as (keyof HealthSummary)[]) if (out[k] === undefined) delete out[k];
  return out;
}

export async function healthTrends(): Promise<HealthTrends> {
  const out: HealthTrends = { stepsByDay: [] };
  if (!hc() || !(await init())) return out;
  const now = new Date();
  out.stepsByDay = (await stepsPerDay(7)).map((d) => ({ day: d.start.toLocaleDateString('en-US', { weekday: 'short' }), steps: d.steps }));
  const from = new Date(now.getTime() - 14 * DAY);
  const cut = now.getTime() - 7 * DAY;
  const avg = (a: number[]) => (a.length ? Math.round((a.reduce((t, x) => t + x, 0) / a.length) * 10) / 10 : undefined);
  const trend = (xs: HealthSample[], unit: string, pick: (s: HealthSample) => number | undefined): Trend | undefined => {
    const v = xs.map((s) => ({ t: s.end.getTime(), v: pick(s) })).filter((x): x is { t: number; v: number } => x.v != null);
    if (!v.length) return undefined;
    return { thisWeek: avg(v.filter((x) => x.t >= cut).map((x) => x.v)), lastWeek: avg(v.filter((x) => x.t < cut).map((x) => x.v)), unit, samples: v.length };
  };
  const [rhr, bp, w, g] = await Promise.all([readRange('restingHeartRate', from, now), readRange('bloodPressure', from, now), readRange('weight', from, now), readRange('glucose', from, now)]);
  out.restingHeartRate = trend(rhr, 'count/min', (s) => s.value);
  out.systolic = trend(bp, 'mmHg', (s) => s.value);
  out.diastolic = trend(bp, 'mmHg', (s) => s.value2);
  out.weight = trend(w, 'lb', (s) => s.value);
  out.glucose = trend(g, 'mg/dL', (s) => s.value);
  return out;
}

async function canWrite(type: 'BloodPressure' | 'BloodGlucose'): Promise<boolean> {
  const m = hc();
  if (!m || !(await init())) return false;
  try {
    const granted = await m.requestPermission([{ accessType: 'write', recordType: type }]);
    return granted.some((p) => p.accessType === 'write' && p.recordType === type);
  } catch {
    return false;
  }
}

// 0 = unknown (Health Connect's constants for body position, measurement location, specimen and meal).
const MANUAL = { recordingMethod: 3 } as const;

/** Save a blood pressure reading to Health Connect (asks for write permission first). */
export async function saveBloodPressure(sys: number, dia: number, when = new Date()): Promise<boolean> {
  const m = hc();
  if (!m || !(await canWrite('BloodPressure'))) return false;
  try {
    const ids = await m.insertRecords([
      {
        recordType: 'BloodPressure',
        time: when.toISOString(),
        systolic: { value: sys, unit: 'millimetersOfMercury' },
        diastolic: { value: dia, unit: 'millimetersOfMercury' },
        bodyPosition: 0,
        measurementLocation: 0,
        metadata: MANUAL,
      } as any,
    ]);
    return ids.length > 0;
  } catch {
    return false;
  }
}

/** Save a blood sugar reading (mg/dL) to Health Connect. */
export async function saveGlucose(mgdl: number, when = new Date()): Promise<boolean> {
  const m = hc();
  if (!m || !(await canWrite('BloodGlucose'))) return false;
  try {
    const ids = await m.insertRecords([
      {
        recordType: 'BloodGlucose',
        time: when.toISOString(),
        level: { value: mgdl, unit: 'milligramsPerDeciliter' },
        specimenSource: 0,
        mealType: 0,
        relationToMeal: 0,
        metadata: MANUAL,
      } as any,
    ]);
    return ids.length > 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- extra kinds (health-import importHealthExtras)

/**
 * Extra kinds between two dates, newest first. Health Connect has flights (FloorsClimbed), skin
 * temperature (as a change from the person's baseline) and heart rate with the device that made it.
 * It has no ECG, hearing tests, daylight, breathing disturbances, or sleep apnea or hypertension
 * notifications, so those are always empty here.
 */
export async function readExtra(type: ExtraType, from: Date, to: Date): Promise<ExtraSample[]> {
  const m = hc();
  if (!m || !(await init())) return [];
  switch (type) {
    case 'flights': {
      const out: ExtraSample[] = [];
      const first = new Date(from.getFullYear(), from.getMonth(), from.getDate());
      for (let d = first.getTime(); d < to.getTime(); d += DAY) {
        const start = new Date(d);
        const end = new Date(Math.min(d + DAY, to.getTime()));
        const r: any = await m.aggregateRecord({ recordType: 'FloorsClimbed', timeRangeFilter: between(start, end) }).catch(() => null);
        const n = Math.round(Number(r?.FLOORS_CLIMBED_TOTAL ?? 0));
        if (n > 0) out.push({ id: `flights:${start.toLocaleDateString('en-CA')}`, type, start, end, value: n, unit: 'count' });
      }
      return out.reverse();
    }
    case 'wristTemp': {
      const xs = await records('SkinTemperature', from, to, 200);
      return xs.flatMap((r: any, i: number) => {
        const ds: number[] = (r.deltas ?? []).map((d: any) => Number(d?.delta?.inCelsius)).filter(Number.isFinite);
        if (!ds.length) return [];
        const avg = Math.round((ds.reduce((a, v) => a + v, 0) / ds.length) * 100) / 100;
        return [{ id: String(r.metadata?.id ?? `skin-${r.startTime}-${i}`), type, start: new Date(r.startTime), end: new Date(r.endTime), value: avg, unit: '°C', delta: true, source: r.metadata?.dataOrigin }];
      });
    }
    case 'headphoneHr': {
      const xs = await records('HeartRate', from, to, 500);
      const out: ExtraSample[] = [];
      xs.forEach((r: any, i: number) => {
        const dev = r.metadata?.device;
        const name = [dev?.manufacturer, dev?.model].filter(Boolean).join(' ');
        if (!isHeadphoneSource(name, r.metadata?.dataOrigin)) return;
        (r.samples ?? []).forEach((s: any, j: number) =>
          out.push({ id: `${r.metadata?.id ?? `hr-${r.startTime}-${i}`}#${j}`, type, start: new Date(s.time), end: new Date(s.time), value: Math.round(s.beatsPerMinute), unit: 'bpm', source: name || r.metadata?.dataOrigin }),
        );
      });
      return out.sort((a, b) => b.end.getTime() - a.end.getTime());
    }
    default:
      return [];
  }
}
