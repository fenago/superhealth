import { dbAvailable, getDB, serialWrite, type DB } from '@/lib/db';
import { steadyVital } from '@/lib/profile-graph-rows';
import AsyncStorage from '@/lib/store';
import type { DayLog, DayWeather, Symptom } from '@/lib/triggers';
import type { Mode, SteadyCheck } from '@/lib/tremor';

/**
 * Storage for the sensor tools: steadiness checks, daily symptom check-ins and daily weather.
 * Kept out of repo/schema.ts on purpose (like weekly-table.ts): created additively on every open
 * with CREATE TABLE IF NOT EXISTS, so it never needs a schema version bump. Lives in the encrypted
 * database, so it is erased with everything else by "Forget everything". Web uses AsyncStorage.
 */
export function ensureSensorTables(d: DB) {
  d.execSync(`
    CREATE TABLE IF NOT EXISTS steady_checks (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      mode TEXT NOT NULL,
      rms_mg REAL NOT NULL,
      freq_hz REAL,
      rate_hz REAL,
      gyro_dps REAL
    );
    CREATE INDEX IF NOT EXISTS steady_person ON steady_checks (person_id, created_at);
    CREATE TABLE IF NOT EXISTS symptom_days (
      person_id TEXT NOT NULL,
      day TEXT NOT NULL,
      symptoms TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (person_id, day)
    );
    CREATE TABLE IF NOT EXISTS weather_days (
      day TEXT PRIMARY KEY NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

const id = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const webGet = async <T>(k: string, fallback: T): Promise<T> => {
  try {
    const s = await AsyncStorage.getItem(k);
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};
const webSet = (k: string, v: unknown) => AsyncStorage.setItem(k, JSON.stringify(v)).catch(() => {});

/* ---------------- steadiness ---------------- */

type SteadyRow = { created_at: number; mode: Mode; rms_mg: number; freq_hz: number | null };
const STEADY_WEB = (p: string) => `hsl-steady-${p}`;

export async function addSteadyCheck(personId: string, c: SteadyCheck & { rateHz: number; gyroDps: number | null }) {
  if (!dbAvailable) {
    const xs = await webGet<SteadyCheck[]>(STEADY_WEB(personId), []);
    return webSet(STEADY_WEB(personId), [...xs, { at: c.at, mode: c.mode, rmsMg: c.rmsMg, freqHz: c.freqHz }].slice(-500));
  }
  const rowId = id();
  await serialWrite(() =>
    getDB()!.runAsync(
      'INSERT INTO steady_checks (id, person_id, created_at, mode, rms_mg, freq_hz, rate_hz, gyro_dps) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      rowId,
      personId,
      c.at,
      c.mode,
      c.rmsMg,
      c.freqHz,
      c.rateHz,
      c.gyroDps,
    ),
  );
  // Also a Steadiness vital, so the tremor trend is in the graph (the table keeps the sensor detail).
  await steadyToVitals(personId, [{ id: rowId, at: c.at, mode: c.mode, rmsMg: c.rmsMg, freqHz: c.freqHz }]).catch((e) => console.warn('steady → vitals', e));
}

/** Write checks as Steadiness vitals (once each: the external id is the check's id). Not inside serialWrite: the repo queues its own writes. */
async function steadyToVitals(personId: string, checks: { id: string; at: number; mode: string; rmsMg: number; freqHz: number | null }[]) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const repo = require('@/lib/repo') as typeof import('@/lib/repo');
  for (const c of checks) await repo.vitals.add(personId, { ...steadyVital(c), status: 'confirmed', source: 'other', source_detail: 'steady-check' });
}

const STEADY_MOVED = 'hsl-steady-graph';
/** Once: checks saved before they went into the graph are copied as Steadiness vitals, for everyone on the phone. */
async function steadyMoveOnce() {
  if (await AsyncStorage.getItem(STEADY_MOVED)) return;
  const rows = await getDB()!.getAllAsync<SteadyRow & { id: string; person_id: string }>('SELECT id, person_id, created_at, mode, rms_mg, freq_hz FROM steady_checks ORDER BY created_at');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { people } = require('@/lib/repo') as typeof import('@/lib/repo');
  const live = new Set((await people.list()).map((p) => p.id));
  const by = new Map<string, { id: string; at: number; mode: string; rmsMg: number; freqHz: number | null }[]>();
  for (const r of rows) if (live.has(r.person_id)) by.set(r.person_id, [...(by.get(r.person_id) ?? []), { id: r.id, at: r.created_at, mode: r.mode, rmsMg: r.rms_mg, freqHz: r.freq_hz }]);
  for (const [pid, checks] of by) await steadyToVitals(pid, checks);
  await AsyncStorage.setItem(STEADY_MOVED, '1');
}

export async function listSteadyChecks(personId: string, sinceMs = 0): Promise<SteadyCheck[]> {
  if (!dbAvailable) return (await webGet<SteadyCheck[]>(STEADY_WEB(personId), [])).filter((c) => c.at >= sinceMs);
  await steadyMoveOnce().catch((e) => console.warn('steady → vitals (copy)', e));
  const rows = await getDB()!.getAllAsync<SteadyRow>(
    'SELECT created_at, mode, rms_mg, freq_hz FROM steady_checks WHERE person_id = ? AND created_at >= ? ORDER BY created_at',
    personId,
    sinceMs,
  );
  return rows.map((r) => ({ at: r.created_at, mode: r.mode, rmsMg: r.rms_mg, freqHz: r.freq_hz }));
}

/* ---------------- symptom check-ins ---------------- */

const SYM_WEB = (p: string) => `hsl-symptom-days-${p}`;
type SymMap = Record<string, Symptom[]>;

/** Save today's check-in. An empty list means "none of these today" (still a logged day). */
export async function setSymptomDay(personId: string, day: string, symptoms: Symptom[]) {
  if (!dbAvailable) {
    const m = await webGet<SymMap>(SYM_WEB(personId), {});
    return webSet(SYM_WEB(personId), { ...m, [day]: symptoms });
  }
  await serialWrite(() =>
    getDB()!.runAsync('INSERT OR REPLACE INTO symptom_days (person_id, day, symptoms, updated_at) VALUES (?, ?, ?, ?)', personId, day, JSON.stringify(symptoms), Date.now()),
  );
}

export async function clearSymptomDay(personId: string, day: string) {
  if (!dbAvailable) {
    const m = await webGet<SymMap>(SYM_WEB(personId), {});
    delete m[day];
    return webSet(SYM_WEB(personId), m);
  }
  await serialWrite(() => getDB()!.runAsync('DELETE FROM symptom_days WHERE person_id = ? AND day = ?', personId, day));
}

export async function listSymptomDays(personId: string): Promise<SymMap> {
  if (!dbAvailable) return webGet<SymMap>(SYM_WEB(personId), {});
  const rows = await getDB()!.getAllAsync<{ day: string; symptoms: string }>('SELECT day, symptoms FROM symptom_days WHERE person_id = ?', personId);
  const out: SymMap = {};
  for (const r of rows) {
    try {
      out[r.day] = JSON.parse(r.symptoms) as Symptom[];
    } catch {
      out[r.day] = [];
    }
  }
  return out;
}

/* ---------------- weather per day (shared by everyone on this phone: it's about the place) ---------------- */

const WX_WEB = 'hsl-weather-days';
type WxMap = Record<string, DayWeather>;

/** Merge daily weather into what's saved (newer values win, missing ones keep the old value). */
export async function saveWeatherDays(days: WxMap) {
  if (!dbAvailable) {
    const m = await webGet<WxMap>(WX_WEB, {});
    for (const [d, w] of Object.entries(days)) m[d] = { ...m[d], ...strip(w) };
    return webSet(WX_WEB, m);
  }
  const old = await listWeatherDays();
  await serialWrite(async () => {
    for (const [d, w] of Object.entries(days))
      await getDB()!.runAsync('INSERT OR REPLACE INTO weather_days (day, data, updated_at) VALUES (?, ?, ?)', d, JSON.stringify({ ...old[d], ...strip(w) }), Date.now());
  });
}

const strip = (w: DayWeather) => Object.fromEntries(Object.entries(w).filter(([, v]) => v != null)) as DayWeather;

export async function listWeatherDays(): Promise<WxMap> {
  if (!dbAvailable) return webGet<WxMap>(WX_WEB, {});
  const rows = await getDB()!.getAllAsync<{ day: string; data: string }>('SELECT day, data FROM weather_days');
  const out: WxMap = {};
  for (const r of rows) {
    try {
      out[r.day] = JSON.parse(r.data) as DayWeather;
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Symptom check-ins joined with the weather, one entry per logged day, oldest first. */
export async function loadDayLogs(personId: string): Promise<DayLog[]> {
  const [sym, wx] = await Promise.all([listSymptomDays(personId), listWeatherDays()]);
  return Object.keys(sym)
    .sort()
    .map((date) => ({ date, logged: true, symptoms: sym[date], ...(wx[date] ?? {}) }));
}
