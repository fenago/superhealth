/**
 * The older names for the phone's health store, kept so existing screens need no changes. They now
 * work on both platforms (Apple Health on iPhone, Health Connect on Android) through
 * src/lib/health-source.ts. New code: import from '@/lib/health-source'.
 */
export { connectHealth, healthTrends, isAvailable as healthAvailable, readSummary as readHealth, saveBloodPressure, saveGlucose } from '@/lib/health-source';
export type { HealthSummary, HealthTrends, Reading, Trend } from '@/lib/health-types';
