/* eslint-disable @typescript-eslint/no-require-imports */
import { sleepNights } from '@/lib/health-days';
import { Linking } from 'react-native';

import { requireOptionalNativeModule } from 'expo';

import { isHeadphoneSource } from '@/lib/ambient-math';
import type { AccessResult, ExtraSample, ExtraType, HealthSample, HealthStatus, HealthSummary, HealthTrends, HealthType, Reading, Trend } from '@/lib/health-types';
import { inExpoGo, isIOS } from '@/lib/native';

export type { HealthSummary, HealthTrends, Reading, Trend };

/**
 * iPhone adapter: Apple Health through @kingstinct/react-native-healthkit. Use it through
 * src/lib/health-source.ts (platform-neutral), not directly.
 * Loaded lazily so Expo Go and web don't try to load the native module.
 */
function hk(): any | null {
  if (!isIOS || inExpoGo) return null;
  try {
    return require('@kingstinct/react-native-healthkit');
  } catch {
    return null;
  }
}

/** Every read that failed, with Apple's own words, so the screen and the log can say why numbers are missing. */
let problems: string[] = [];
const note = <T,>(what: string, instead: T) => (e: unknown): T => {
  const line = `${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
  if (!problems.includes(line) && problems.length < 40) problems.push(line);
  return instead;
};
/** The failures since the last time this was called. */
export function takeProblems(): string[] {
  const out = problems;
  problems = [];
  return out;
}

const Q = {
  steps: 'HKQuantityTypeIdentifierStepCount',
  hr: 'HKQuantityTypeIdentifierHeartRate',
  rhr: 'HKQuantityTypeIdentifierRestingHeartRate',
  sys: 'HKQuantityTypeIdentifierBloodPressureSystolic',
  dia: 'HKQuantityTypeIdentifierBloodPressureDiastolic',
  weight: 'HKQuantityTypeIdentifierBodyMass',
  glucose: 'HKQuantityTypeIdentifierBloodGlucose',
} as const;
const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis';
// Sleep values that mean asleep: unspecified, core, deep, REM.
const ASLEEP = new Set([1, 3, 4, 5]);


export function healthAvailable(): boolean {
  const m = hk();
  try {
    return !!m && m.isHealthDataAvailable();
  } catch {
    return false;
  }
}

/** Extra kinds (health-types.ts ExtraType). Newer ones only exist on newer iOS, so each is checked before asking. */
const X = {
  flights: 'HKQuantityTypeIdentifierFlightsClimbed',
  daylight: 'HKQuantityTypeIdentifierTimeInDaylight', // iOS 17, Apple Watch
  wristTemp: 'HKQuantityTypeIdentifierAppleSleepingWristTemperature', // iOS 16, Apple Watch Series 8+
  breathing: 'HKQuantityTypeIdentifierAppleSleepingBreathingDisturbances', // iOS 18, Apple Watch
  apneaEvent: 'HKCategoryTypeIdentifierSleepApneaEvent', // iOS 18 sleep apnea notification
  bpEvent: 'HKCategoryTypeIdentifierHypertensionEvent', // iOS 26 hypertension notification
  ecg: 'HKElectrocardiogramType',
  audiogram: 'HKAudiogramSampleType',
} as const;

/** The extra types this iPhone's HealthKit knows, so a request never names a type the OS lacks. */
function knownExtras(m: any): string[] {
  return Object.values(X).filter((id) => {
    try {
      return typeof m.isObjectTypeAvailable !== 'function' || m.isObjectTypeAvailable(id);
    } catch {
      return false;
    }
  });
}

export async function connectHealth(): Promise<boolean> {
  const m = hk();
  if (!m) return false;
  return m.requestAuthorization({ toRead: [...Object.values(Q), SLEEP, OXYGEN, ...knownExtras(m)] });
}

async function latest(id: string, unit: string): Promise<Reading | undefined> {
  const m = hk();
  const [s] = await m.queryQuantitySamples(id, { limit: 1, ascending: false, unit }).catch(note(id, []));
  return s ? { value: s.quantity, unit, date: new Date(s.endDate), source: srcName(s) } : undefined;
}

export async function readHealth(): Promise<HealthSummary> {
  const m = hk();
  if (!m) return {};
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out: HealthSummary = {};

  const steps = await m
    .queryStatisticsForQuantity(Q.steps, ['cumulativeSum'], { filter: { date: { startDate: midnight, endDate: now } }, unit: 'count' })
    .catch(note(Q.steps, null));
  if (steps?.sumQuantity?.quantity) out.stepsToday = Math.round(steps.sumQuantity.quantity);

  [out.heartRate, out.restingHeartRate, out.weight, out.glucose] = await Promise.all([
    latest(Q.hr, 'count/min'),
    latest(Q.rhr, 'count/min'),
    latest(Q.weight, 'lb'),
    latest(Q.glucose, 'mg/dL'),
  ]);

  const [sys, dia] = await Promise.all([latest(Q.sys, 'mmHg'), latest(Q.dia, 'mmHg')]);
  if (sys && dia) out.bloodPressure = { sys: Math.round(sys.value), dia: Math.round(dia.value), date: sys.date, source: sys.source };

  const ox = await latest(OXYGEN, '%');
  if (ox) out.oxygen = { ...ox, value: ox.value <= 1 ? ox.value * 100 : ox.value };

  // Sleep since 6 pm yesterday.
  const since = new Date(midnight.getTime() - 6 * 60 * 60 * 1000);
  const sleep = await m.queryCategorySamples(SLEEP, { limit: 0, filter: { date: { startDate: since, endDate: now } } }).catch(note(SLEEP, []));
  // Times a phone and a watch both logged count once.
  const nights = sleepNights(sleep.filter((s: any) => ASLEEP.has(s.value)).map((s: any) => ({ start: new Date(s.startDate), end: new Date(s.endDate) })));
  const hours = nights.sort((a, b) => (a.day < b.day ? 1 : -1))[0]?.hours ?? 0;
  if (hours > 0) out.sleepHours = hours;

  return out;
}

/** Save a blood pressure reading to Apple Health (asks for write permission first). */
export async function saveBloodPressure(sys: number, dia: number, when = new Date()): Promise<boolean> {
  const m = hk();
  if (!m) return false;
  await m.requestAuthorization({ toShare: [Q.sys, Q.dia, Q.glucose], toRead: [] });
  const base = { startDate: when, endDate: when, unit: 'mmHg' };
  const r = await m.saveCorrelationSample(
    'HKCorrelationTypeIdentifierBloodPressure',
    [
      { ...base, quantityType: Q.sys, quantity: sys },
      { ...base, quantityType: Q.dia, quantity: dia },
    ],
    when,
    when,
  );
  return !!r;
}

/** Save a blood sugar reading (mg/dL) to Apple Health. */
export async function saveGlucose(mgdl: number, when = new Date()): Promise<boolean> {
  const m = hk();
  if (!m) return false;
  await m.requestAuthorization({ toShare: [Q.sys, Q.dia, Q.glucose], toRead: [] });
  return !!(await m.saveQuantitySample(Q.glucose, 'mg/dL', mgdl, when, when));
}


/** Week-over-week averages and daily steps for the last 7 days, from Apple Health. */
export async function healthTrends(): Promise<HealthTrends> {
  const m = hk();
  const out: HealthTrends = { stepsByDay: [] };
  if (!m) return out;
  const now = new Date();
  const day = 86_400_000;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let i = 6; i >= 0; i--) {
    const start = new Date(midnight.getTime() - i * day);
    const end = i === 0 ? now : new Date(start.getTime() + day);
    const s = await m.queryStatisticsForQuantity(Q.steps, ['cumulativeSum'], { filter: { date: { startDate: start, endDate: end } }, unit: 'count' }).catch(note(Q.steps, null));
    out.stepsByDay.push({ day: start.toLocaleDateString('en-US', { weekday: 'short' }), steps: Math.round(s?.sumQuantity?.quantity ?? 0) });
  }
  const trend = async (id: string, unit: string): Promise<Trend | undefined> => {
    const xs = await m
      .queryQuantitySamples(id, { limit: 200, ascending: false, unit, filter: { date: { startDate: new Date(now.getTime() - 14 * day), endDate: now } } })
      .catch(note(id, []));
    if (!xs.length) return undefined;
    const avg = (a: any[]) => (a.length ? Math.round((a.reduce((t, x) => t + x.quantity, 0) / a.length) * 10) / 10 : undefined);
    const cut = now.getTime() - 7 * day;
    return { thisWeek: avg(xs.filter((x: any) => new Date(x.endDate).getTime() >= cut)), lastWeek: avg(xs.filter((x: any) => new Date(x.endDate).getTime() < cut)), unit, samples: xs.length };
  };
  [out.restingHeartRate, out.systolic, out.diastolic, out.weight, out.glucose] = await Promise.all([
    trend(Q.rhr, 'count/min'),
    trend(Q.sys, 'mmHg'),
    trend(Q.dia, 'mmHg'),
    trend(Q.weight, 'lb'),
    trend(Q.glucose, 'mg/dL'),
  ]);
  return out;
}

// ---------------------------------------------------------------- platform-neutral extras

export async function healthStatus(): Promise<HealthStatus> {
  return healthAvailable() ? 'available' : 'unsupported';
}

/** Apple never says what was allowed or denied, so a shown (or already answered) prompt counts as ok. */
export async function requestAccess(): Promise<AccessResult> {
  if (!hk()) return { ok: false, reason: 'unsupported' };
  try {
    return (await connectHealth()) ? { ok: true } : { ok: false, reason: 'denied' };
  } catch (e) {
    note('Asking for access', null)(e);
    return { ok: false, reason: 'error' };
  }
}

/** Opens the Health app (access is changed there: Sharing, Apps, Super Health). */
export function openHealthSettings() {
  Linking.openURL('x-apple-health://').catch(() => {});
}

const OXYGEN = 'HKQuantityTypeIdentifierOxygenSaturation';
const RANGE: Partial<Record<HealthType, { id: string; unit: string }>> = {
  steps: { id: Q.steps, unit: 'count' },
  heartRate: { id: Q.hr, unit: 'count/min' },
  restingHeartRate: { id: Q.rhr, unit: 'count/min' },
  weight: { id: Q.weight, unit: 'lb' },
  glucose: { id: Q.glucose, unit: 'mg/dL' },
  oxygen: { id: OXYGEN, unit: '%' },
};
const UNIT: Record<HealthType, string> = { steps: 'count', heartRate: 'bpm', restingHeartRate: 'bpm', bloodPressure: 'mmHg', weight: 'lb', glucose: 'mg/dL', oxygen: '%', sleep: 'h' };

/** Raw samples of one type between two dates, newest first (at most 500). Empty when not allowed. */
export async function readRange(type: HealthType, from: Date, to: Date): Promise<HealthSample[]> {
  const m = hk();
  if (!m) return [];
  const filter = { date: { startDate: from, endDate: to } };
  const q = (id: string, unit: string) => m.queryQuantitySamples(id, { limit: 500, ascending: false, unit, filter }).catch(note(id, [])) as Promise<any[]>;
  if (type === 'bloodPressure') {
    const [sys, dia] = await Promise.all([q(Q.sys, 'mmHg'), q(Q.dia, 'mmHg')]);
    const byTime = new Map(dia.map((d) => [new Date(d.endDate).getTime(), d]));
    return sys.flatMap((s) => {
      const d = byTime.get(new Date(s.endDate).getTime());
      return d
        ? [{ id: `${s.uuid}+${d.uuid}`, type, start: new Date(s.startDate), end: new Date(s.endDate), value: Math.round(s.quantity), value2: Math.round(d.quantity), unit: UNIT.bloodPressure }]
        : [];
    });
  }
  if (type === 'sleep') {
    const xs: any[] = await m.queryCategorySamples(SLEEP, { limit: 500, ascending: false, filter }).catch(note(SLEEP, []));
    return xs
      .filter((s) => ASLEEP.has(s.value))
      .map((s) => {
        const start = new Date(s.startDate);
        const end = new Date(s.endDate);
        return { id: s.uuid, type, start, end, value: Math.round(((end.getTime() - start.getTime()) / 3_600_000) * 100) / 100, unit: UNIT.sleep };
      });
  }
  const r = RANGE[type];
  if (!r) return [];
  const xs = await q(r.id, r.unit);
  return xs.map((s) => ({
    id: s.uuid,
    type,
    start: new Date(s.startDate),
    end: new Date(s.endDate),
    // HealthKit gives oxygen as a fraction (0.97) in '%'.
    value: type === 'oxygen' && s.quantity <= 1 ? Math.round(s.quantity * 1000) / 10 : s.quantity,
    unit: UNIT[type],
  }));
}

/** Steps for each of the last `days` days (oldest first, today last), from Apple Health's totals, which skip double counts. */
export async function stepsPerDay(days: number): Promise<{ start: Date; steps: number }[]> {
  const m = hk();
  if (!m) return [];
  const now = new Date();
  const out: { start: Date; steps: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const end = i === 0 ? now : new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1);
    const s = await m.queryStatisticsForQuantity(Q.steps, ['cumulativeSum'], { filter: { date: { startDate: start, endDate: end } }, unit: 'count' }).catch(note(Q.steps, null));
    out.push({ start, steps: Math.round(s?.sumQuantity?.quantity ?? 0) });
  }
  return out;
}

/** Each day's average, lowest and highest heart rate, worked out by Apple Health. */
export async function readDailyHeart(from: Date, to: Date): Promise<{ day: string; avg: number; min: number; max: number; end: Date }[]> {
  const m = hk();
  if (!m) return [];
  const out: { day: string; avg: number; min: number; max: number; end: Date }[] = [];
  for (let start = new Date(from.getFullYear(), from.getMonth(), from.getDate()); start < to; start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)) {
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    const end = next < to ? next : to;
    const s = await m
      .queryStatisticsForQuantity(Q.hr, ['discreteAverage', 'discreteMin', 'discreteMax'], { filter: { date: { startDate: start, endDate: end } }, unit: 'count/min' })
      .catch(note(Q.hr, null));
    const avg = s?.averageQuantity?.quantity;
    if (avg) out.push({ day: start.toLocaleDateString('en-CA'), avg, min: s?.minimumQuantity?.quantity ?? avg, max: s?.maximumQuantity?.quantity ?? avg, end: new Date(Math.min(end.getTime(), next.getTime() - 1000)) });
  }
  return out;
}

// ---------------------------------------------------------------- extra kinds (health-import importHealthExtras)

/** Hearing test results: HealthKit's audiogram query isn't in the library, so a small module reads them (nativemods/HealthAudiogram.swift). */
type AudiogramNative = { read(sinceMs: number): Promise<{ id: string; end: number; source?: string; points: { hz: number; left?: number; right?: number }[] }[]> };
const Audiogram = isIOS ? requireOptionalNativeModule<AudiogramNative>('HealthAudiogram') : null;

const srcName = (s: any): string | undefined => s?.sourceRevision?.source?.name || s?.device?.name || undefined;

/** Samples of an extra kind between two dates, newest first. Empty when not allowed, not on this iPhone, or no watch. */
export async function readExtra(type: ExtraType, from: Date, to: Date): Promise<ExtraSample[]> {
  const m = hk();
  if (!m) return [];
  const filter = { date: { startDate: from, endDate: to } };
  const base = (s: any) => ({ id: String(s.uuid), type, start: new Date(s.startDate), end: new Date(s.endDate), source: srcName(s) });
  const quantities = (id: string, unit: string) => m.queryQuantitySamples(id, { limit: 500, ascending: false, unit, filter }).catch(note(id, [])) as Promise<any[]>;
  const events = (id: string) => m.queryCategorySamples(id, { limit: 200, ascending: false, filter }).catch(note(id, [])) as Promise<any[]>;
  switch (type) {
    case 'flights': {
      // One total per local day (HealthKit's sum skips double counting between iPhone and Watch).
      const out: ExtraSample[] = [];
      const day = 86_400_000;
      const first = new Date(from.getFullYear(), from.getMonth(), from.getDate());
      for (let d = first.getTime(); d < to.getTime(); d += day) {
        const start = new Date(d);
        const end = new Date(Math.min(d + day, to.getTime()));
        const r = await m.queryStatisticsForQuantity(X.flights, ['cumulativeSum'], { filter: { date: { startDate: start, endDate: end } }, unit: 'count' }).catch(note(X.flights, null));
        const n = Math.round(r?.sumQuantity?.quantity ?? 0);
        if (n > 0) out.push({ id: `flights:${start.toLocaleDateString('en-CA')}`, type, start, end, value: n, unit: 'count' });
      }
      return out.reverse();
    }
    case 'daylight': {
      const xs = await quantities(X.daylight, 'min');
      return xs.map((s) => ({ ...base(s), value: s.quantity, unit: 'min' }));
    }
    case 'wristTemp': {
      const xs = await quantities(X.wristTemp, 'degC');
      return xs.map((s) => ({ ...base(s), value: s.quantity, unit: '°C', delta: false }));
    }
    case 'breathing': {
      const xs = await quantities(X.breathing, 'count');
      return xs.map((s) => ({ ...base(s), value: s.quantity, unit: 'count' }));
    }
    case 'apneaEvent':
    case 'bpEvent': {
      const xs = await events(type === 'apneaEvent' ? X.apneaEvent : X.bpEvent);
      return xs.map((s) => ({ ...base(s), value: 1, unit: 'event' }));
    }
    case 'ecg': {
      const xs: any[] = await (m.queryElectrocardiogramSamples?.({ limit: 100, ascending: false, filter, includeVoltages: false }) ?? Promise.resolve([])).catch(note('ECG', []));
      return xs.map((s) => ({ ...base(s), value: Math.round(s.averageHeartRateBpm ?? 0), unit: 'bpm', label: String(s.classification ?? 'notSet') }));
    }
    case 'audiogram': {
      if (!Audiogram) return [];
      const xs = await Audiogram.read(from.getTime()).catch(note('Hearing tests', []));
      return xs
        .filter((a) => a.end <= to.getTime())
        .map((a) => ({ id: a.id, type, start: new Date(a.end), end: new Date(a.end), value: 0, unit: 'dB HL', source: a.source, points: a.points }));
    }
    case 'headphoneHr': {
      const xs = await quantities(Q.hr, 'count/min');
      return xs
        .filter((s) => isHeadphoneSource(s?.sourceRevision?.source?.name, s?.device?.name, s?.device?.model, s?.sourceRevision?.productType))
        .map((s) => ({ ...base(s), value: Math.round(s.quantity), unit: 'bpm', source: s?.device?.name || srcName(s) }));
    }
  }
  return [];
}
