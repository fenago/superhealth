/**
 * Shared types for the phone's health store (Apple Health on iPhone, Health Connect on Android).
 * No imports, so adapters, screens and bun selftests can all use them.
 */
/** source: the app or device that wrote it ("Apple Watch", "Withings"), when the store says. */
export type Reading = { value: number; unit: string; date: Date; source?: string };
export type HealthSummary = {
  stepsToday?: number;
  heartRate?: Reading;
  restingHeartRate?: Reading;
  bloodPressure?: { sys: number; dia: number; date: Date; source?: string };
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

/**
 * Extra kinds read for the person's record (health-import.ts importHealthExtras), apart from the main
 * types so the per-type tables above stay as they are. Not every kind exists on both platforms:
 * - flights:     iPhone flightsClimbed / Health Connect FloorsClimbed (count per day)
 * - daylight:    iPhone timeInDaylight (Apple Watch), minutes per day. Health Connect has none.
 * - wristTemp:   iPhone sleeping wrist temperature (°C, absolute) / Health Connect SkinTemperature (°C change)
 * - breathing:   iPhone sleeping breathing disturbances (count per night). Health Connect has none.
 * - apneaEvent:  iPhone sleep apnea notification. Health Connect has none.
 * - bpEvent:     iPhone hypertension notification (iOS 26+). Health Connect has none.
 * - ecg:         iPhone ECG (Apple's classification + average heart rate). Health Connect has no ECG.
 * - audiogram:   iPhone hearing test results (AirPods or typed in), per ear. Health Connect has none.
 * - headphoneHr: heart rate whose source is headphones (AirPods, Beats…), with the source name.
 */
export type ExtraType = 'flights' | 'daylight' | 'wristTemp' | 'breathing' | 'apneaEvent' | 'bpEvent' | 'ecg' | 'audiogram' | 'headphoneHr';
export const EXTRA_TYPES: readonly ExtraType[] = ['flights', 'daylight', 'wristTemp', 'breathing', 'apneaEvent', 'bpEvent', 'ecg', 'audiogram', 'headphoneHr'];
/**
 * One extra sample. `value` per kind: flights count, daylight minutes, wristTemp °C (absolute when
 * `delta` is false, a change from the person's usual when true), breathing count, events 1, ecg
 * average bpm (0 if none), audiogram 0 with the measured `points` (dB HL per ear), headphoneHr bpm.
 * `label` is the store's own words (ECG classification); `source` the app or device that made it.
 */
export type ExtraSample = { id: string; type: ExtraType; start: Date; end: Date; value: number; value2?: number | null; unit: string; label?: string; source?: string; delta?: boolean; points?: { hz: number; left?: number | null; right?: number | null }[] };

/** Where an imported reading came from. */
export type ExternalSource = 'healthkit' | 'health_connect';

/** Can this phone use the health store right now? */
export type HealthStatus = 'available' | 'not_installed' | 'update_required' | 'unsupported';

export type AccessResult = { ok: true } | { ok: false; reason: 'unsupported' | 'not_installed' | 'update_required' | 'denied' | 'error' };
