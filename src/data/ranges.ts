/**
 * NEEDS CLINICIAN SIGN-OFF
 *
 * Usual (reference) ranges for adults, used by "Your value sits here" (tools/lab-tests.tsx),
 * the lab report reader (tools/lab-photo.tsx) and, later, the chat `range` block.
 *
 * - Ranges are conservative adult ranges as printed by large US labs (Labcorp reference intervals)
 *   or set by the named guideline. They are NOT diagnostic cutoffs, and the screens never name a
 *   disease on the person's value: only "in / below / above the usual range".
 * - Every number a person types is converted to the canonical unit in code (`toCanonical`), never by AI.
 * - `urgent` marks values that need care now (`now`) or a call to the doctor today (`today`).
 *   These cutoffs are deliberately cautious and must be reviewed by a licensed clinician before release.
 * - Ranges differ for children, pregnancy, kidney disease and between labs. Screens always say so.
 */
import AsyncStorage from '@/lib/store';

export type RangeKey = 'a1c' | 'glu' | 'ldl' | 'chol' | 'tg' | 'hdl' | 'egfr' | 'tsh' | 'vitd' | 'b12' | 'k' | 'na' | 'hgb';

export type AltUnit = { unit: string; /** canonical = typed × factor */ factor: number };

export type UrgentRule = { below?: number; above?: number; level: 'now' | 'today'; /** labs.ts message key suffix */ msg: UrgentMsg };
export type UrgentMsg = 'lowSugar' | 'highSugar' | 'potassium' | 'sodium' | 'hemoglobin' | 'kidney' | 'sugarToday';

export type LabRange = {
  key: RangeKey;
  /** Canonical unit the range and the gauge use. */
  unit: string;
  /** Other units labs print, with the factor that converts them to `unit`. */
  alt?: AltUnit[];
  usual: [number, number];
  /** Scale ends for the gauge (so a 0–99 LDL range still shows some room). */
  min?: number;
  max?: number;
  /** Plausible typed values in the canonical unit; outside this, ask the person to check the number or unit. */
  sane: [number, number];
  source: string;
  /** "Higher is usually better" (HDL, eGFR): the screen softens "above the usual range". */
  higherIsBetter?: boolean;
  /** The usual range differs a lot by sex or age: the screen adds a note. */
  varies?: 'sex' | 'age';
  urgent?: UrgentRule[];
  /** Key in the "Build my list" form (profile.ts `labs`), when My list knows this test. */
  formKey?: string;
  /** Number of decimals to show. */
  dp: number;
};

const LABCORP = 'Labcorp adult reference range';

export const RANGES: Record<RangeKey, LabRange> = {
  a1c: { key: 'a1c', unit: '%', usual: [4.0, 5.6], min: 3.5, max: 10, sane: [3, 20], source: 'American Diabetes Association (below 5.7%)', formKey: 'a1c', dp: 1 },
  glu: {
    key: 'glu',
    unit: 'mg/dL',
    alt: [{ unit: 'mmol/L', factor: 18.016 }],
    usual: [70, 99],
    min: 40,
    max: 200,
    sane: [10, 1500],
    source: 'American Diabetes Association (fasting)',
    formKey: 'glu',
    dp: 0,
    urgent: [
      { below: 54, level: 'now', msg: 'lowSugar' },
      { above: 400, level: 'now', msg: 'highSugar' },
      { above: 250, level: 'today', msg: 'sugarToday' },
    ],
  },
  ldl: { key: 'ldl', unit: 'mg/dL', alt: [{ unit: 'mmol/L', factor: 38.67 }], usual: [0, 99], max: 200, sane: [5, 600], source: `${LABCORP} (LDL 0–99 mg/dL)`, formKey: 'ldl', dp: 0 },
  chol: { key: 'chol', unit: 'mg/dL', alt: [{ unit: 'mmol/L', factor: 38.67 }], usual: [100, 199], min: 80, max: 300, sane: [40, 1000], source: LABCORP, dp: 0 },
  tg: { key: 'tg', unit: 'mg/dL', alt: [{ unit: 'mmol/L', factor: 88.57 }], usual: [0, 149], max: 400, sane: [10, 5000], source: LABCORP, formKey: 'tg', dp: 0 },
  hdl: { key: 'hdl', unit: 'mg/dL', alt: [{ unit: 'mmol/L', factor: 38.67 }], usual: [40, 100], min: 10, max: 120, sane: [5, 200], source: `${LABCORP} (above 39 mg/dL)`, higherIsBetter: true, formKey: 'hdl', dp: 0 },
  egfr: {
    key: 'egfr',
    unit: 'mL/min/1.73m²',
    usual: [60, 120],
    min: 0,
    max: 140,
    sane: [1, 200],
    source: 'National Kidney Foundation (60 or higher)',
    higherIsBetter: true,
    varies: 'age',
    formKey: 'egfr',
    dp: 0,
    urgent: [{ below: 15, level: 'today', msg: 'kidney' }],
  },
  tsh: { key: 'tsh', unit: 'mIU/L', alt: [{ unit: 'µIU/mL', factor: 1 }], usual: [0.45, 4.5], min: 0, max: 10, sane: [0.001, 200], source: LABCORP, dp: 2 },
  vitd: { key: 'vitd', unit: 'ng/mL', alt: [{ unit: 'nmol/L', factor: 1 / 2.496 }], usual: [30, 100], min: 0, max: 150, sane: [2, 300], source: `${LABCORP} (25-hydroxy vitamin D)`, formKey: 'vitd', dp: 0 },
  b12: { key: 'b12', unit: 'pg/mL', alt: [{ unit: 'pmol/L', factor: 1.355 }], usual: [232, 1245], min: 0, max: 2000, sane: [20, 5000], source: LABCORP, dp: 0 },
  k: {
    key: 'k',
    unit: 'mmol/L',
    alt: [{ unit: 'mEq/L', factor: 1 }],
    usual: [3.5, 5.2],
    min: 2,
    max: 7.5,
    sane: [1, 12],
    source: LABCORP,
    dp: 1,
    urgent: [
      { above: 6.0, level: 'now', msg: 'potassium' },
      { below: 3.0, level: 'now', msg: 'potassium' },
    ],
  },
  na: {
    key: 'na',
    unit: 'mmol/L',
    alt: [{ unit: 'mEq/L', factor: 1 }],
    usual: [134, 144],
    min: 115,
    max: 165,
    sane: [90, 200],
    source: LABCORP,
    dp: 0,
    urgent: [
      { below: 125, level: 'now', msg: 'sodium' },
      { above: 155, level: 'now', msg: 'sodium' },
    ],
  },
  hgb: {
    key: 'hgb',
    unit: 'g/dL',
    alt: [{ unit: 'g/L', factor: 0.1 }],
    usual: [12.0, 17.5],
    min: 5,
    max: 20,
    sane: [2, 25],
    source: `${LABCORP} (women about 11.1–15.9, men about 13.0–17.7)`,
    varies: 'sex',
    dp: 1,
    urgent: [{ below: 7, level: 'now', msg: 'hemoglobin' }],
  },
};

export const RANGE_KEYS = Object.keys(RANGES) as RangeKey[];

/** Units a person can pick for a test: the canonical one first. */
export const unitsFor = (k: RangeKey) => [RANGES[k].unit, ...(RANGES[k].alt ?? []).map((a) => a.unit)];

/** Convert a typed value in `unit` to the test's canonical unit. Unknown unit → null (never guess). */
export function toCanonical(k: RangeKey, value: number, unit: string): number | null {
  const r = RANGES[k];
  if (!Number.isFinite(value)) return null;
  if (!unit || unit === r.unit) return value;
  const a = r.alt?.find((x) => x.unit.toLowerCase() === unit.toLowerCase());
  return a ? value * a.factor : null;
}

export const roundTo = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

export type Position = 'below' | 'in' | 'above';
export const positionOf = (k: RangeKey, v: number): Position => (v < RANGES[k].usual[0] ? 'below' : v > RANGES[k].usual[1] ? 'above' : 'in');

/** The most serious urgent rule this value meets, if any ('now' beats 'today'). */
export function urgentFor(k: RangeKey, v: number): UrgentRule | null {
  const hits = (RANGES[k].urgent ?? []).filter((u) => (u.below !== undefined && v < u.below) || (u.above !== undefined && v > u.above));
  return hits.find((h) => h.level === 'now') ?? hits[0] ?? null;
}

/** True when a canonical value is outside what a lab could report: likely a typo or the wrong unit. */
export const looksWrong = (k: RangeKey, v: number) => v < RANGES[k].sane[0] || v > RANGES[k].sane[1];

/**
 * The lab report reader's (lab-photo) unit check. `found` is the number and the unit as printed.
 * Returns the value in the canonical unit, or a reason it can't be trusted. Never relabels a unit.
 */
export function readPrinted(k: RangeKey, value: number, printedUnit: string | undefined): { value: number } | { problem: 'unit' | 'implausible' } {
  const unit = (printedUnit ?? '').trim();
  const r = RANGES[k];
  let v: number | null;
  if (!unit) {
    // No unit printed: only accept it if it is clearly in the canonical unit's plausible span.
    v = value;
  } else {
    v = toCanonical(k, value, unit.replace(/mg\/dl/i, 'mg/dL').replace(/mmol\/l/i, 'mmol/L'));
    if (v === null) return { problem: 'unit' };
  }
  // e.g. an LDL of 3.4 with no unit is a mmol/L number: `sane` starts above it, so it's flagged, not saved.
  if (v < r.sane[0] || v > r.sane[1]) return { problem: !unit && r.alt?.some((a) => a.unit === 'mmol/L') ? 'unit' : 'implausible' };
  return { value: roundTo(v, r.dp) };
}

/* --------------------------- typed results history --------------------------- */

/** One result a person typed or saved, kept on the phone for the "since last time" trend. */
export type LabEntry = { t: number; key: RangeKey; value: number };

export const historyKey = (personId: string) => (personId === 'me' ? 'hsl-lab-history' : `hsl-lab-history-${personId}`);

/*
 * Typed results live in the health record (lab_results), which the graph is built from; the kv list
 * (historyKey) is only the web build's stand-in and the source of a one-time copy on upgrade
 * (AGENTS.md: all personal data goes into the graph; docs/architecture/graph-coverage.md G3).
 */
const ymdOf = (t: number) => new Date(t).toLocaleDateString('en-CA');
type Repo = typeof import('@/lib/repo');
function recordRepo(): Repo | null {
  try {
    // Loaded here so the pure range math (and its bun selftests) never pull in the database.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { dbAvailable } = require('@/lib/db') as typeof import('@/lib/db');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return dbAvailable ? (require('@/lib/repo') as Repo) : null;
  } catch {
    return null;
  }
}

async function loadKvHistory(personId: string): Promise<LabEntry[]> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(historyKey(personId))) ?? '[]');
    return Array.isArray(all) ? all.filter((e) => e && typeof e.value === 'number' && e.key in RANGES) : [];
  } catch {
    return [];
  }
}

/** One lab_results row for a typed result (test_key is the range key, as the lab import and the profile form use). */
async function writeLabRow(repo: Repo, personId: string, e: LabEntry) {
  await repo.labResults.add(personId, { test_key: e.key, value: e.value, value_text: String(e.value), unit: RANGES[e.key].unit, observed_on: ymdOf(e.t), source: 'typed', status: 'confirmed' } as never);
}

/** Once per person: results typed before they went into the record are copied in (skipping any already there). */
async function syncLabHistoryOnce(repo: Repo, personId: string) {
  const flag = `hsl-lab-history-graph-${personId}`;
  if (await AsyncStorage.getItem(flag)) return;
  const old = await loadKvHistory(personId);
  if (old.length) {
    const have = new Set((await repo.labResults.list(personId, { status: 'all' })).map((r) => `${r.test_key}|${r.value}|${r.observed_on ?? ''}`));
    for (const e of [...old].reverse()) if (!have.has(`${e.key}|${e.value}|${ymdOf(e.t)}`)) await writeLabRow(repo, personId, e);
  }
  await AsyncStorage.setItem(flag, '1');
}

/** This person's results for the tests the ranges know, newest first, from the health record. */
export async function loadLabHistory(personId: string): Promise<LabEntry[]> {
  const repo = recordRepo();
  if (!repo) return loadKvHistory(personId);
  try {
    await syncLabHistoryOnce(repo, personId);
    const rows = await repo.labResults.list(personId);
    return rows
      .filter((r) => r.test_key in RANGES && typeof r.value === 'number')
      .map((r) => ({ t: r.observed_on && r.observed_on !== ymdOf(r.created_at) ? Date.parse(`${r.observed_on}T12:00:00`) : r.created_at, key: r.test_key as RangeKey, value: r.value as number }))
      .sort((a, b) => b.t - a.t)
      .slice(0, 300);
  } catch {
    return loadKvHistory(personId);
  }
}

/** Add results (stamped now) to the health record, so the graph, the heart score and answers see them; returns the history. */
export async function addLabEntries(personId: string, entries: Omit<LabEntry, 't'>[]): Promise<LabEntry[]> {
  const t = Date.now();
  const repo = recordRepo();
  if (repo) {
    await syncLabHistoryOnce(repo, personId).catch(() => {});
    for (const e of entries) await writeLabRow(repo, personId, { ...e, t });
    return loadLabHistory(personId);
  }
  const all = [...entries.map((e) => ({ ...e, t })), ...(await loadKvHistory(personId))].sort((a, b) => b.t - a.t).slice(0, 300);
  try {
    await AsyncStorage.setItem(historyKey(personId), JSON.stringify(all));
  } catch {}
  return all;
}
