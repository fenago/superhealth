import { pureToneAverage, signed, wristDeviation } from '@/lib/ambient-math';
import { knownVitals, upsertVital, type Known } from '@/lib/daily-vitals';
import { daysToRead, keepPerDay, sleepNights } from '@/lib/health-days';
import AsyncStorage from '@/lib/store';
import * as repo from '@/lib/repo';
import { externalSource, isAvailable, readRange, markSynced, type ExtraSample, type HealthSample, type HealthType } from '@/lib/health-source';
// A namespace import, so test benches that stand in for health-source with only the main calls still load this file.
import * as healthSource from '@/lib/health-source';
const readDailyHeart = (from: Date, to: Date) => (healthSource.readDailyHeart ? healthSource.readDailyHeart(from, to) : Promise.resolve([]));
const readExtra = (...a: Parameters<typeof healthSource.readExtra>) => healthSource.readExtra(...a);

/**
 * Copy readings from the phone's health store (Apple Health or Health Connect) into the person's
 * vitals, so they show on the You tab, in the doctor report and to the AI.
 *
 * - Blood pressure, weight, blood sugar, resting heart rate and oxygen: every reading, up to 8 a day; a sensor
 *   that reads all day keeps its latest and the day's average. Hours of sleep per night and the day's average
 *   heart rate too. The last year the first time, then what is new.
 * - Each row keeps where it came from and the store's own id in `source_ref`
 *   ("healthkit:<uuid>" or "health_connect:<record id>"). A reading already saved, or one the person
 *   deleted or said no to, is never saved again.
 * - The store and its id are also in `external_source` / `external_id` (unique per person, so a
 *   re-sync can't save a sample twice), and `measured_at` keeps the time.
 * - `source` is 'healthkit' (iPhone) or 'health_connect' (Android). The repo stores the Android one
 *   as source 'other' + source_detail 'health_connect' (the v1 CHECK on `source`; repo/base.ts).
 */
const KINDS: { type: HealthType; name: string; text: (s: HealthSample) => string; unit: string }[] = [
  { type: 'bloodPressure', name: 'Blood pressure', text: (s) => `${s.value}/${s.value2}`, unit: 'mmHg' },
  { type: 'weight', name: 'Weight', text: (s) => String(Math.round(s.value * 10) / 10), unit: 'lb' },
  { type: 'glucose', name: 'Blood sugar', text: (s) => String(Math.round(s.value)), unit: 'mg/dL' },
  { type: 'restingHeartRate', name: 'Resting heart rate', text: (s) => String(Math.round(s.value)), unit: 'bpm' },
  { type: 'oxygen', name: 'Oxygen level', text: (s) => String(Math.round(s.value)), unit: '%' },
];

const ymd = (d: Date) => d.toLocaleDateString('en-CA');
export const refFor = (id: string) => `${externalSource}:${id}`;

/** How many of each kind the last import found in the store (counts only). */
let counts: Record<string, number> = {};

/** Everything of one kind between two dates, newest first. A store gives at most 500 at a time, so a full answer is read again day by day. */
async function readAll(type: HealthType, from: Date, to: Date): Promise<HealthSample[]> {
  const out: HealthSample[] = [];
  const STEP = 30 * 86_400_000;
  for (let end = to.getTime(); end > from.getTime(); end -= STEP) {
    const start = Math.max(from.getTime(), end - STEP);
    const xs = await readRange(type, new Date(start), new Date(end));
    if (xs.length < 500) out.push(...xs);
    else for (let e = end; e > start; e -= 86_400_000) out.push(...(await readRange(type, new Date(Math.max(start, e - 86_400_000)), new Date(e))));
  }
  const seen = new Set<string>();
  return out.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
}

// A new name on purpose: the old one was also set when nothing could be read, so a year of numbers was never asked
// for again. Everyone reads the year once more; what is already saved is skipped.
const IMPORTED_KEY = 'hsl-health-read-at';
const TRIED_KEY = 'hsl-health-tried-at';
const lastImport = async (): Promise<number | null> => Number(await AsyncStorage.getItem(IMPORTED_KEY).catch(() => null)) || null;

/**
 * Returns how many new readings were saved. Safe to call often: duplicates are skipped. The first time it reads
 * the last year; after that, what is new since the last time.
 */
export async function importHealthReadings(personId: string, days?: number): Promise<number> {
  if (!isAvailable()) return 0;
  const to = new Date();
  const back = days ?? daysToRead(await lastImport(), to.getTime());
  const from = new Date(to.getTime() - back * 86_400_000);
  // Every row, including deleted and rejected ones, so nothing comes back after the person removed it.
  const have = await repo.vitals.list(personId, { status: ['suggested', 'confirmed', 'rejected'], includeDeleted: true }).catch(() => []);
  const known = new Set([
    ...have.map((r) => r.source_ref).filter(Boolean),
    ...have.filter((r) => r.external_id).map((r) => `${r.external_source ?? externalSource}:${r.external_id}`),
  ]);
  const rows: Known = new Map(have.filter((r) => r.external_id).map((r) => [`${r.external_source ?? ''}:${r.external_id}`, r]));
  let added = 0;
  counts = {};
  // One value for a whole day or night, kept up to date as the day goes on.
  const putDay = async (id: string, name: string, value: number, unit: string, end: Date, day: string, context: string) => {
    const external_id = `${id}:${day}`;
    const r = await upsertVital(personId, { name, value_text: String(value), unit, measured_on: day, measured_at: end.getTime(), external_source: externalSource, external_id, source: externalSource, source_ref: refFor(external_id), context }, rows);
    if (r === 'added') added++;
  };
  for (const k of KINDS) {
    const found = (await readAll(k.type, from, to)).filter((s) => k.type !== 'bloodPressure' || s.value2 != null);
    counts[k.name] = found.length;
    const { keep, days: many } = keepPerDay(found);
    for (const s of keep) {
      const ref = refFor(s.id);
      if (known.has(ref)) continue;
      await repo.vitals.add(personId, {
        name: k.name,
        value_text: k.text(s),
        unit: k.unit,
        measured_on: ymd(s.end),
        measured_at: s.end.getTime(),
        status: 'confirmed',
        source: externalSource,
        source_ref: ref,
        external_source: externalSource,
        external_id: s.id,
      });
      known.add(ref);
      added++;
    }
    // A sensor that reads all day: the day's average, so nothing it saw is lost.
    if (k.type !== 'bloodPressure') for (const d of many) await putDay(`avg-${k.type}`, `${k.name} (day average)`, Math.round(d.avg * 10) / 10, k.unit, d.end, d.day, `average of ${d.n} readings; lowest ${Math.round(d.min)}, highest ${Math.round(d.max)}`);
  }
  const nights = sleepNights(await readAll('sleep', new Date(from.getTime() - 86_400_000), to));
  counts.Sleep = nights.length;
  for (const n of nights) if (n.hours > 0) await putDay('sleep', 'Sleep', n.hours, 'hours', n.end, n.day, 'hours asleep that night');
  const hearts = await readDailyHeart(from, to);
  counts['Heart rate'] = hearts.length;
  for (const d of hearts) await putDay('avg-heart', 'Heart rate (day average)', Math.round(d.avg), 'bpm', d.end, d.day, `all day; lowest ${Math.round(d.min)}, highest ${Math.round(d.max)}`);
  markSynced();
  await AsyncStorage.setItem(TRIED_KEY, String(to.getTime())).catch(() => {});
  // Only when something came in: an empty read may mean the switches were off, and then the whole year is still to come.
  if (Object.values(counts).some((n) => n > 0)) await AsyncStorage.setItem(IMPORTED_KEY, String(to.getTime())).catch(() => {});
  return added;
}

/** What one import did: how many of each kind were found, how many were new, and everything that went wrong. */
export type ImportReport = { at: number; days: number; seconds: number; found: Record<string, number>; added: number; extras: ExtrasResult | null; problems: string[]; log: string | null };

let running: Promise<ImportReport> | null = null;
/**
 * Bring in what is new from the phone's health app, and say what happened. One at a time: a second call while one
 * runs gets the same answer. Never asks for permission and never throws. `full` reads the whole year again (right after
 * someone changed what they share); what is already saved is skipped.
 */
export function importHealth(full = false): Promise<ImportReport> {
  running ??= (async () => {
    const at = Date.now();
    const days = daysToRead(full ? null : await lastImport(), at);
    healthSource.takeHealthProblems?.();
    counts = {};
    const problems: string[] = [];
    const note = (what: string) => (e: unknown) => {
      console.warn(what, e);
      problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
      return null;
    };
    const added = (await importHealthReadings('me', days).catch(note('saving readings'))) ?? 0;
    const extras = await importHealthExtras('me', days).catch(note('saving extra readings'));
    // Steps have their own log (lib/progress.ts), read here too so one Refresh brings everything.
    const steps = await import('@/lib/progress').then((m) => m.refreshSteps(true)).catch(note('saving steps'));
    counts['Days of steps'] = Object.keys(steps ?? {}).length;
    problems.unshift(...(healthSource.takeHealthProblems?.() ?? []));
    const report = { at, days, seconds: Math.round((Date.now() - at) / 100) / 10, found: { ...counts }, added, extras, problems };
    // Counts and error words only: no readings go in this log.
    const log = await import('@/lib/check-log').then((m) => m.saveCheckLog('health-data', { result: report })).catch(() => null);
    return { ...report, log };
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * When the app opens or comes back to the screen: bring in what is new, if the person linked the health app, at most
 * every hour. It used to run only when the app started from closed, which phones rarely do, so nothing came in for days.
 */
export async function healthAtStartup(): Promise<void> {
  if (running || !isAvailable() || (await AsyncStorage.getItem('hsl-health-connected').catch(() => null)) !== '1') return;
  const tried = Number(await AsyncStorage.getItem(TRIED_KEY).catch(() => null));
  if (tried && Date.now() - tried < 3_600_000) return;
  await importHealth();
}
/** Keeps it coming in while the app is used. Returns a stop function. */
export function watchHealth(): () => void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- only here, so test benches can load this file without React Native
  const { AppState } = require('react-native') as typeof import('react-native');
  const go = () => void healthAtStartup().catch((e) => console.warn('health import', e));
  go();
  const sub = AppState.addEventListener('change', (s) => s === 'active' && go());
  return () => sub.remove();
}

// ---------------------------------------------------------------- extra kinds

/** Apple's own ECG classification words. Never more than Apple's label: Super Health doesn't read ECGs. */
export const ECG_LABEL: Record<string, string> = {
  sinusRhythm: 'Sinus rhythm',
  atrialFibrillation: 'Atrial fibrillation',
  inconclusiveLowHeartRate: 'Inconclusive: low heart rate',
  inconclusiveHighHeartRate: 'Inconclusive: high heart rate',
  inconclusivePoorReading: 'Inconclusive: poor recording',
  inconclusiveOther: 'Inconclusive',
  notSet: 'Not classified',
};
/** Said with every ECG Apple flagged as atrial fibrillation (the label is Apple's; this is not a reading of the ECG). */
export const ECG_AFIB_NOTE = 'Your watch flagged an irregular rhythm — share it with your doctor; chest pain or fainting → 911.';
export const APNEA_NOTE = 'Your watch noticed signs of possible sleep apnea over 30 nights. Share it with your doctor; only a sleep test can say.';
export const BP_EVENT_NOTE = 'Your watch noticed signs of possible high blood pressure over 30 days. Check with a blood pressure cuff for a week and share it with your doctor.';

export type ExtrasResult = { added: number; updated: number; ecgFlagged: boolean; apnea: boolean; bpEvent: boolean };

/** Sums a list of samples per local day (HealthKit gives daylight in short pieces). */
function perDay(xs: ExtraSample[]): { day: string; value: number; end: Date }[] {
  const m = new Map<string, { day: string; value: number; end: Date }>();
  for (const s of xs) {
    const d = ymdOf(s.end);
    const cur = m.get(d) ?? { day: d, value: 0, end: s.end };
    cur.value += s.value;
    if (s.end > cur.end) cur.end = s.end;
    m.set(d, cur);
  }
  return [...m.values()];
}
const ymdOf = (d: Date) => d.toLocaleDateString('en-CA');
const newestPerDay = (xs: ExtraSample[]) => {
  const seen = new Set<string>();
  return xs.filter((s) => (seen.has(ymdOf(s.end)) ? false : (seen.add(ymdOf(s.end)), true)));
};

/**
 * Copies the extra kinds into the person's vitals (src/lib/health-types.ts ExtraType): flights
 * climbed and time in daylight (one row per day, updated as the day goes on), sleeping wrist
 * temperature change, breathing disturbances, sleep apnea and hypertension notifications, ECGs
 * (Apple's label and average heart rate), hearing tests (each ear) and heart rate from headphones
 * (with the headphones' name). Each row keeps the store and its id, so nothing is saved twice and a
 * row the person removed never comes back. Safe to call often.
 */
export async function importHealthExtras(personId: string, days = 30): Promise<ExtrasResult> {
  const out: ExtrasResult = { added: 0, updated: 0, ecgFlagged: false, apnea: false, bpEvent: false };
  if (!isAvailable()) return out;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const known = await knownVitals(personId);
  const src = externalSource;
  const base = (external_id: string, end: Date) => ({
    measured_on: ymdOf(end),
    measured_at: end.getTime(),
    external_source: src,
    external_id,
    source: src,
    source_ref: refFor(external_id),
  });
  const put = async (v: Parameters<typeof upsertVital>[1]) => {
    const r = await upsertVital(personId, v, known).catch(() => 'kept' as const);
    if (r === 'added') out.added++;
    if (r === 'updated') out.updated++;
  };

  // Flights climbed: one total per day.
  for (const d of await readExtra('flights', from, to)) await put({ ...base(d.id, d.end), name: 'Flights climbed', value_text: String(Math.round(d.value)), unit: 'flights' });

  // Time in daylight (Apple Watch): minutes per day.
  for (const d of perDay(await readExtra('daylight', from, to)))
    await put({ ...base(`daylight:${d.day}`, d.end), name: 'Time in daylight', value_text: String(Math.round(d.value)), unit: 'min' });

  // Sleeping wrist temperature: change from the person's usual, in °F (Health Connect gives the change itself).
  const longFrom = new Date(to.getTime() - Math.max(days, 60) * 86_400_000);
  const temps = await readExtra('wristTemp', longFrom, to); // newest first
  const nights = newestPerDay(temps);
  for (let i = 0; i < nights.length; i++) {
    const s = nights[i];
    if (s.end < from) break;
    const changeC = s.delta ? s.value : wristDeviation(s.value, nights.slice(i + 1, i + 31).map((x) => x.value));
    if (changeC == null) continue;
    await put({ ...base(s.id, s.end), name: 'Wrist temperature change', value_text: signed(changeC * 1.8), value_num: Math.round(changeC * 1.8 * 10) / 10, unit: '°F', context: 'While asleep, compared with your usual' });
  }

  // Breathing disturbances during sleep (Apple Watch), one per night.
  for (const s of newestPerDay(await readExtra('breathing', from, to)))
    await put({ ...base(s.id, s.end), name: 'Breathing disturbances', value_text: String(Math.round(s.value * 10) / 10), unit: 'count', context: 'During sleep' });

  // Sleep apnea and hypertension notifications: a dated note, never a diagnosis.
  for (const s of await readExtra('apneaEvent', from, to)) {
    out.apnea = true;
    await put({ ...base(s.id, s.end), name: 'Sleep apnea notification', value_text: 'Notified', unit: null, context: APNEA_NOTE });
  }
  for (const s of await readExtra('bpEvent', from, to)) {
    out.bpEvent = true;
    await put({ ...base(s.id, s.end), name: 'High blood pressure notification', value_text: 'Notified', unit: null, context: BP_EVENT_NOTE });
  }

  // ECG: Apple's classification and the average heart rate during the recording.
  for (const s of await readExtra('ecg', from, to)) {
    const label = ECG_LABEL[s.label ?? 'notSet'] ?? 'Not classified';
    const afib = s.label === 'atrialFibrillation';
    if (afib) out.ecgFlagged = true;
    const hr = s.value > 0 ? `Average heart rate ${s.value} bpm. ` : '';
    await put({ ...base(s.id, s.end), name: 'ECG', value_text: label, value_num: s.value > 0 ? s.value : null, unit: null, context: `${hr}Apple’s ECG app label.${afib ? ` ${ECG_AFIB_NOTE}` : ''}`, device: s.source ?? null });
  }

  // Hearing tests: the average hearing level (500 to 4,000 Hz) for each ear.
  for (const s of await readExtra('audiogram', from, to)) {
    const pta = pureToneAverage(s.points ?? []);
    const ctx = `Average of 500 to 4,000 Hz from a hearing test${s.source ? ` (${s.source})` : ''}. Lower is better hearing.`;
    if (pta.left != null) await put({ ...base(`${s.id}:L`, s.end), name: 'Hearing (left ear)', value_text: String(pta.left), unit: 'dB HL', context: ctx, device: s.source ?? null });
    if (pta.right != null) await put({ ...base(`${s.id}:R`, s.end), name: 'Hearing (right ear)', value_text: String(pta.right), unit: 'dB HL', context: ctx, device: s.source ?? null });
  }

  // Heart rate from headphones (AirPods Pro, Powerbeats…): the newest each day, with the headphones' name.
  for (const s of newestPerDay(await readExtra('headphoneHr', from, to)))
    await put({ ...base(s.id, s.end), name: 'Heart rate', value_text: String(Math.round(s.value)), unit: 'bpm', context: `From headphones${s.source ? ` (${s.source})` : ''}`, device: s.source ?? null });

  return out;
}
