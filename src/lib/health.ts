/* eslint-disable @typescript-eslint/no-require-imports */
import { inExpoGo, isIOS } from '@/lib/native';

/** Apple Health (read only). Loaded lazily so Expo Go and web don't try to load the native module. */
function hk(): any | null {
  if (!isIOS || inExpoGo) return null;
  try {
    return require('@kingstinct/react-native-healthkit');
  } catch {
    return null;
  }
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

export type Reading = { value: number; unit: string; date: Date };
export type HealthSummary = {
  stepsToday?: number;
  heartRate?: Reading;
  restingHeartRate?: Reading;
  bloodPressure?: { sys: number; dia: number; date: Date };
  weight?: Reading;
  glucose?: Reading;
  sleepHours?: number;
};

export function healthAvailable(): boolean {
  const m = hk();
  try {
    return !!m && m.isHealthDataAvailable();
  } catch {
    return false;
  }
}

export async function connectHealth(): Promise<boolean> {
  const m = hk();
  if (!m) return false;
  return m.requestAuthorization({ toRead: [...Object.values(Q), SLEEP] });
}

async function latest(id: string, unit: string): Promise<Reading | undefined> {
  const m = hk();
  const [s] = await m.queryQuantitySamples(id, { limit: 1, ascending: false, unit }).catch(() => []);
  return s ? { value: s.quantity, unit, date: new Date(s.endDate) } : undefined;
}

export async function readHealth(): Promise<HealthSummary> {
  const m = hk();
  if (!m) return {};
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out: HealthSummary = {};

  const steps = await m
    .queryStatisticsForQuantity(Q.steps, ['cumulativeSum'], { filter: { date: { startDate: midnight, endDate: now } }, unit: 'count' })
    .catch(() => null);
  if (steps?.sumQuantity) out.stepsToday = Math.round(steps.sumQuantity.quantity);

  [out.heartRate, out.restingHeartRate, out.weight, out.glucose] = await Promise.all([
    latest(Q.hr, 'count/min'),
    latest(Q.rhr, 'count/min'),
    latest(Q.weight, 'lb'),
    latest(Q.glucose, 'mg/dL'),
  ]);

  const [sys, dia] = await Promise.all([latest(Q.sys, 'mmHg'), latest(Q.dia, 'mmHg')]);
  if (sys && dia) out.bloodPressure = { sys: Math.round(sys.value), dia: Math.round(dia.value), date: sys.date };

  // Sleep since 6 pm yesterday.
  const since = new Date(midnight.getTime() - 6 * 60 * 60 * 1000);
  const sleep = await m.queryCategorySamples(SLEEP, { limit: 0, filter: { date: { startDate: since, endDate: now } } }).catch(() => []);
  const ms = sleep
    .filter((s: any) => ASLEEP.has(s.value))
    .reduce((a: number, s: any) => a + (new Date(s.endDate).getTime() - new Date(s.startDate).getTime()), 0);
  if (ms > 0) out.sleepHours = Math.round((ms / 3_600_000) * 10) / 10;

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

export type Trend = { thisWeek?: number; lastWeek?: number; unit: string; samples: number };
export type HealthTrends = { stepsByDay: { day: string; steps: number }[]; restingHeartRate?: Trend; systolic?: Trend; diastolic?: Trend; weight?: Trend; glucose?: Trend };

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
    const s = await m.queryStatisticsForQuantity(Q.steps, ['cumulativeSum'], { filter: { date: { startDate: start, endDate: end } }, unit: 'count' }).catch(() => null);
    out.stepsByDay.push({ day: start.toLocaleDateString('en-US', { weekday: 'short' }), steps: Math.round(s?.sumQuantity?.quantity ?? 0) });
  }
  const trend = async (id: string, unit: string): Promise<Trend | undefined> => {
    const xs = await m
      .queryQuantitySamples(id, { limit: 200, ascending: false, unit, filter: { date: { startDate: new Date(now.getTime() - 14 * day), endDate: now } } })
      .catch(() => []);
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
