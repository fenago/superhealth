/**
 * Shared types for the phone's health store (Apple Health on iPhone, Health Connect on Android).
 * No imports, so adapters, screens and bun selftests can all use them.
 */
export type Reading = { value: number; unit: string; date: Date };
export type HealthSummary = {
  stepsToday?: number;
  heartRate?: Reading;
  restingHeartRate?: Reading;
  bloodPressure?: { sys: number; dia: number; date: Date };
  weight?: Reading;
  glucose?: Reading;
  oxygen?: Reading;
  sleepHours?: number;
};

export type Trend = { thisWeek?: number; lastWeek?: number; unit: string; samples: number };
export type HealthTrends = { stepsByDay: { day: string; steps: number }[]; restingHeartRate?: Trend; systolic?: Trend; diastolic?: Trend; weight?: Trend; glucose?: Trend };

/** The kinds of numbers Super Health reads, the same on both platforms. */
export type HealthType = 'steps' | 'heartRate' | 'restingHeartRate' | 'bloodPressure' | 'weight' | 'glucose' | 'oxygen' | 'sleep';
export const HEALTH_TYPES: readonly HealthType[] = ['steps', 'heartRate', 'restingHeartRate', 'bloodPressure', 'weight', 'glucose', 'oxygen', 'sleep'];

/**
 * One sample. `id` is the store's own id (HealthKit UUID, Health Connect record id), used to skip
 * duplicates on import. Units: steps count, bpm, mmHg (value = systolic, value2 = diastolic), lb,
 * mg/dL, % (0-100) and hours of sleep.
 */
export type HealthSample = { id: string; type: HealthType; start: Date; end: Date; value: number; value2?: number; unit: string };

/** Where an imported reading came from. */
export type ExternalSource = 'healthkit' | 'health_connect';

/** Can this phone use the health store right now? */
export type HealthStatus = 'available' | 'not_installed' | 'update_required' | 'unsupported';

export type AccessResult = { ok: true } | { ok: false; reason: 'unsupported' | 'not_installed' | 'update_required' | 'denied' | 'error' };
