/* eslint-disable @typescript-eslint/no-require-imports */
import { Platform } from 'react-native';

import type { AccessResult, ExternalSource, ExtraSample, ExtraType, HealthSample, HealthStatus, HealthSummary, HealthTrends, HealthType } from '@/lib/health-types';
import { healthName, isAndroidOS } from '@/lib/platform-words';
import AsyncStorage from '@/lib/store';

export type { AccessResult, ExternalSource, ExtraSample, ExtraType, HealthSample, HealthStatus, HealthSummary, HealthTrends, HealthType } from '@/lib/health-types';

/**
 * One platform-neutral way to read the phone's health store, so features never call HealthKit or
 * Health Connect directly.
 * - iOS: Apple Health (src/lib/health-ios.ts, @kingstinct/react-native-healthkit).
 * - Android: Health Connect (src/lib/health-android.ts, react-native-health-connect).
 * - Web and Expo Go: nothing (isAvailable() is false).
 *
 * Main API: isAvailable(), healthStatus(), requestAccess(), readRange(type, from, to), lastSync(),
 * healthName(). src/lib/health.ts re-exports the older names (healthAvailable, connectHealth,
 * readHealth, healthTrends…) on top of this, so existing screens work on both platforms.
 */

type Adapter = {
  healthAvailable: () => boolean;
  healthStatus: () => Promise<HealthStatus>;
  requestAccess: () => Promise<AccessResult>;
  connectHealth: () => Promise<boolean>;
  readHealth: () => Promise<HealthSummary>;
  healthTrends: () => Promise<HealthTrends>;
  readRange: (type: HealthType, from: Date, to: Date) => Promise<HealthSample[]>;
  readDailyHeart?: (from: Date, to: Date) => Promise<DayHeart[]>;
  readExtra?: (type: ExtraType, from: Date, to: Date) => Promise<ExtraSample[]>;
  saveBloodPressure: (sys: number, dia: number, when?: Date) => Promise<boolean>;
  saveGlucose: (mgdl: number, when?: Date) => Promise<boolean>;
  openHealthSettings: () => void;
  takeProblems?: () => string[];
};

export type DayHeart = { day: string; avg: number; min: number; max: number; end: Date };

const empty: Adapter = {
  healthAvailable: () => false,
  healthStatus: async () => 'unsupported',
  requestAccess: async () => ({ ok: false, reason: 'unsupported' }),
  connectHealth: async () => false,
  readHealth: async () => ({}),
  healthTrends: async () => ({ stepsByDay: [] }),
  readRange: async () => [],
  saveBloodPressure: async () => false,
  saveGlucose: async () => false,
  openHealthSettings: () => {},
};

/** The adapter for this platform. Required lazily so each platform only loads its own native module. */
function adapter(): Adapter {
  try {
    if (Platform.OS === 'ios') return require('@/lib/health-ios') as Adapter;
    if (Platform.OS === 'android') return require('@/lib/health-android') as Adapter;
  } catch {}
  return empty;
}

export const isAndroid = isAndroidOS;
export { healthName };
/** Saved with imported readings so the same reading is never saved twice. */
export const externalSource: ExternalSource = isAndroid ? 'health_connect' : 'healthkit';

/** Same flag the Health tool, Today and onboarding use (memory.ts HEALTH_LINKED_KEY). */
const LINKED_KEY = 'hsl-health-connected';
const SYNC_KEY = 'hsl-health-last-sync';
const linked = async () => (await AsyncStorage.getItem(LINKED_KEY).catch(() => null)) === '1';

/** True when this phone can use a health store at all (full app on iPhone or Android). */
export const isAvailable = (): boolean => adapter().healthAvailable();

/** Android: whether Health Connect is installed and up to date. iPhone: available or unsupported. */
export const healthStatus = (): Promise<HealthStatus> => adapter().healthStatus();

/**
 * Ask for read access. On Android, tells apart "Health Connect not installed", "needs an update"
 * and "denied" so the screen can show the right fix (openHealthStore / healthFixSteps).
 */
export async function requestAccess(): Promise<AccessResult> {
  const r = await adapter()
    .requestAccess()
    .catch((e): AccessResult => noteFail('asking for access', { ok: false, reason: 'error' } as const)(e));
  if (r.ok) {
    await AsyncStorage.setItem(LINKED_KEY, '1').catch(() => {});
    // Connecting brings the numbers in right away, from every screen that can connect; nobody has to wait for a restart.
    import('@/lib/health-import').then((m) => m.importHealth(true)).catch((e) => console.warn('health import', e));
  }
  return r;
}

/** Reads that failed since the last call, with the health store's own words (nothing personal in them). */
let failed: string[] = [];
const noteFail = <T,>(what: string, instead: T) => (e: unknown): T => {
  failed.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
  return instead;
};
export function takeHealthProblems(): string[] {
  const out = [...new Set([...failed, ...(adapter().takeProblems?.() ?? [])])];
  failed = [];
  return out;
}

/** Raw samples of one type between two dates, newest first. Empty when not allowed or not available. */
export const readRange = (type: HealthType, from: Date, to: Date): Promise<HealthSample[]> => adapter().readRange(type, from, to).catch(noteFail(type, []));

/** Each day's average, lowest and highest heart rate between two dates (worked out by the store itself). */
export const readDailyHeart = (from: Date, to: Date): Promise<DayHeart[]> => (adapter().readDailyHeart?.(from, to) ?? Promise.resolve([])).catch(noteFail('daily heart rate', []));

/**
 * Extra kinds (flights, daylight, wrist temperature, breathing, sleep apnea and hypertension
 * notifications, ECG, hearing tests, headphone heart rate) between two dates, newest first. Empty
 * when the platform doesn't have that kind (Health Connect has no ECG, for one), or it isn't allowed.
 */
export const readExtra = (type: ExtraType, from: Date, to: Date): Promise<ExtraSample[]> => (adapter().readExtra?.(type, from, to) ?? Promise.resolve([])).catch(noteFail(type, []));

/** Flights climbed today from the health store, or null when it has none (no permission, or none counted). */
export async function flightsToday(): Promise<number | null> {
  const now = new Date();
  const xs = await readExtra('flights', new Date(now.getFullYear(), now.getMonth(), now.getDate()), now);
  return xs.length ? xs[0].value : null;
}

/** When numbers last came in from the health store on this phone, or null if never. */
export async function lastSync(): Promise<Date | null> {
  const v = await AsyncStorage.getItem(SYNC_KEY).catch(() => null);
  return v ? new Date(Number(v)) : null;
}
export function markSynced(at = Date.now()) {
  AsyncStorage.setItem(SYNC_KEY, String(at)).catch(() => {});
}

/** The latest numbers (steps today, heart, blood pressure, weight, sugar, oxygen, sleep). */
export async function readSummary(): Promise<HealthSummary> {
  const h = await adapter().readHealth();
  if (Object.keys(h).length) markSynced();
  return h;
}

export const connectHealth = (): Promise<boolean> => adapter().connectHealth();
export const healthTrends = (): Promise<HealthTrends> => adapter().healthTrends();
export const saveBloodPressure = (sys: number, dia: number, when?: Date) => adapter().saveBloodPressure(sys, dia, when);
export const saveGlucose = (mgdl: number, when?: Date) => adapter().saveGlucose(mgdl, when);

/** Android: open Health Connect's settings. iPhone: open the Health app. */
export const openHealthSettings = () => adapter().openHealthSettings();

/** Android only: open Health Connect in the Play Store to install or update it. */
export function openHealthStore() {
  if (isAndroid) (require('@/lib/health-android') as typeof import('@/lib/health-android')).openHealthStore();
}

// ---------------------------------------------------------------- weekly review (kept API)

export type DaySteps = { day: string; steps: number }; // day = YYYY-MM-DD, local
export type BpSample = { t: number; sys: number; dia: number };

export type HealthSource = {
  /** "Apple Health" or "Health Connect": for words shown to people. */
  name: string;
  available: () => boolean;
  /** Steps per day for the last `days` days (today included). */
  steps: (days: number) => Promise<DaySteps[]>;
  /** Blood pressure samples since `sinceMs`. */
  bloodPressure: (sinceMs: number) => Promise<BpSample[]>;
};

const localDay = (t: number) => new Date(t).toLocaleDateString('en-CA');

const ios: HealthSource = {
  name: 'Apple Health',
  available: () => isAvailable(),
  async steps(days) {
    if (!(await linked())) return [];
    const { stepsPerDay } = require('@/lib/health-ios') as typeof import('@/lib/health-ios');
    const xs = await stepsPerDay(days).catch(() => []);
    return xs.map((d) => ({ day: localDay(d.start.getTime()), steps: d.steps }));
  },
  async bloodPressure() {
    // Unchanged for now: saved readings cover blood pressure on iPhone. readRange('bloodPressure', …) could fill this.
    return [];
  },
};

const android: HealthSource = {
  name: 'Health Connect',
  available: () => isAvailable(),
  async steps(days) {
    if (!(await linked())) return [];
    const { stepsPerDay } = require('@/lib/health-android') as typeof import('@/lib/health-android');
    const xs = await stepsPerDay(days).catch(() => []);
    return xs.map((d) => ({ day: localDay(d.start.getTime()), steps: d.steps }));
  },
  async bloodPressure(sinceMs) {
    if (!(await linked())) return [];
    const xs = await readRange('bloodPressure', new Date(sinceMs), new Date());
    return xs.filter((s) => s.value2 != null).map((s) => ({ t: s.end.getTime(), sys: s.value, dia: s.value2! }));
  },
};

const none: HealthSource = { name: '', available: () => false, steps: async () => [], bloodPressure: async () => [] };

export const healthSource: HealthSource = Platform.OS === 'ios' ? ios : Platform.OS === 'android' ? android : none;
