/* eslint-disable @typescript-eslint/no-require-imports */
import { Platform } from 'react-native';

import AsyncStorage from '@/lib/store';

/**
 * One platform-neutral way to read the phone's health store, so features (the weekly review first)
 * never call HealthKit or Health Connect directly.
 * - iOS: Apple Health, through the existing adapter (src/lib/health.ts, @kingstinct/react-native-healthkit).
 * - Android: Health Connect is not wired yet. This stub returns nothing; fill in `android` below.
 * Only reads after the person linked the health store (never triggers a permission prompt).
 */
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

const LINKED_KEY = 'hsl-health-connected';
const localDay = (t: number) => new Date(t).toLocaleDateString('en-CA');
const linked = async () => (await AsyncStorage.getItem(LINKED_KEY).catch(() => null)) === '1';

const ios: HealthSource = {
  name: 'Apple Health',
  available: () => (require('@/lib/health') as typeof import('@/lib/health')).healthAvailable(),
  async steps(days) {
    if (!(await linked())) return [];
    const { healthTrends } = require('@/lib/health') as typeof import('@/lib/health');
    // healthTrends gives the last 7 days, oldest first, ending today.
    const tr = await healthTrends().catch(() => null);
    const xs = tr?.stepsByDay ?? [];
    return xs.map((d, i) => ({ day: localDay(Date.now() - (xs.length - 1 - i) * 86_400_000), steps: d.steps })).slice(-days);
  },
  async bloodPressure() {
    // The existing adapter only exposes weekly averages, not samples: saved readings cover blood pressure for now.
    return [];
  },
};

/** Android Health Connect: not connected yet (another engineer is adding it). Returns nothing. */
const android: HealthSource = {
  name: 'Health Connect',
  available: () => false,
  steps: async () => [],
  bloodPressure: async () => [],
};

const none: HealthSource = { name: '', available: () => false, steps: async () => [], bloodPressure: async () => [] };

export const healthSource: HealthSource = Platform.OS === 'ios' ? ios : Platform.OS === 'android' ? android : none;
