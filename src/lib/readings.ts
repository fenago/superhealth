import { readingRows, rowsToReadings } from '@/lib/reading-rows';
import { checkTime } from '@/lib/vital-numbers';
import { dbAvailable } from '@/lib/db';
import AsyncStorage from '@/lib/store';

/**
 * Blood pressure and sugar readings, for trends and the doctor report. They live in each person's health
 * record (`vitals`, which the graph is built from), so a family member's reading stays theirs and each one
 * is saved once. The kv list (KEY) is only the web build's stand-in and the source of a one-time copy into
 * the record on upgrade (docs/architecture/graph-coverage.md G9).
 */
import type { Reading } from '@/lib/reading-rows';
export type { Reading } from '@/lib/reading-rows';
const KEY = 'hsl-readings';
const COPIED = 'hsl-readings-graph';
type Repo = typeof import('@/lib/repo');
const repoNow = (): Repo | null =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  dbAvailable ? (require('@/lib/repo') as Repo) : null;
const ymdOf = (t: number) => new Date(t).toLocaleDateString('en-CA');
const pidNow = (): string => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('@/lib/people') as typeof import('@/lib/people')).activeId();
  } catch {
    return 'me';
  }
};

async function loadKv(): Promise<Reading[]> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

export { readingRows, rowsToReadings } from '@/lib/reading-rows';

async function writeRows(repo: Repo, personId: string, r: Reading, tool: string) {
  for (const row of readingRows(r))
    await repo.vitals.add(personId, { ...row, measured_on: ymdOf(r.t), measured_at: r.t, status: 'confirmed', source: 'other', source_detail: tool } as never);
}

/**
 * Once: the old phone-wide list (always "me") is copied into my record, skipping readings already there
 * (the meter saved most of them to both). After this, readings are only read from each person's record.
 */
async function copyOnce(repo: Repo) {
  if (await AsyncStorage.getItem(COPIED)) return;
  const old = await loadKv();
  if (old.length) {
    const have = new Set(
      (await repo.vitals.list('me', { status: 'all' }))
        .filter((v) => v.name === 'Blood pressure' || v.name === 'Blood sugar')
        .flatMap((v) => [`${v.name}|${v.value_text}|${v.measured_at ?? ''}`, `${v.name}|${v.value_text}|${v.measured_on ?? ''}`]),
    );
    for (const r of old) {
      const first = readingRows(r)[0];
      if (!first || have.has(`${first.name}|${first.value_text}|${r.t}`) || have.has(`${first.name}|${first.value_text}|${ymdOf(r.t)}`)) continue;
      await writeRows(repo, 'me', r, 'migrated');
    }
    // Now in the record: drop the old list, so the graph doesn't count each reading twice (its log rows too).
    await AsyncStorage.removeItem(KEY);
  }
  await AsyncStorage.setItem(COPIED, '1');
}

/** This person's readings (default: whoever is selected), newest first. */
export async function loadReadings(personId: string = pidNow()): Promise<Reading[]> {
  const repo = repoNow();
  if (!repo) return loadKv();
  try {
    await copyOnce(repo);
    const rows = await repo.vitals.list(personId);
    return rowsToReadings(rows.filter((v) => v.name === 'Blood pressure' || v.name === 'Blood sugar' || v.name === 'Heart rate')).slice(0, 500);
  } catch {
    return [];
  }
}

/** Save a reading into the person's record (once) and return their readings. `tool` names where it came from. */
export async function addReading(r: Reading, personId: string = pidNow(), tool = 'snap') {
  const repo = repoNow();
  if (!repo) {
    const all = [r, ...(await loadKv())].slice(0, 500);
    await AsyncStorage.setItem(KEY, JSON.stringify(all));
    return all;
  }
  await copyOnce(repo).catch(() => {});
  await writeRows(repo, personId, r, tool);
  return loadReadings(personId);
}

/** Plain-language category for a blood pressure reading (American Heart Association bands). */
export function bpBand(sys: number, dia: number) {
  if (sys >= 180 || dia >= 120) return { label: 'Very high: call your doctor now. If you have chest pain, trouble breathing, weakness or trouble speaking, call 911.', level: 3 };
  if (sys >= 140 || dia >= 90) return { label: 'High (stage 2)', level: 2 };
  if (sys >= 130 || dia >= 80) return { label: 'High (stage 1)', level: 1 };
  if (sys >= 120) return { label: 'Elevated', level: 1 };
  if (sys < 90 || dia < 60) return { label: 'Low. If you feel dizzy or faint, sit down and call your doctor.', level: 1 };
  return { label: 'Normal', level: 0 };
}

export function sugarBand(mgdl: number, fasting: boolean) {
  if (mgdl < 70) return { label: 'Low. Eat or drink 15 g of fast sugar (4 oz juice) and check again in 15 minutes.', level: 3 };
  if (mgdl >= 300) return { label: 'Very high: call your doctor today.', level: 3 };
  if (fasting) return mgdl >= 126 ? { label: 'High for fasting', level: 2 } : mgdl >= 100 ? { label: 'A little high for fasting', level: 1 } : { label: 'Normal fasting', level: 0 };
  return mgdl >= 200 ? { label: 'High', level: 2 } : mgdl >= 140 ? { label: 'A little high after eating', level: 1 } : { label: 'In range', level: 0 };
}

/** "iPhone 17 Pro", kept with a reading: phones' cameras and sensors differ. Null when it isn't known. */
export function phoneName(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('expo-device') as typeof import('expo-device')).modelName ?? null;
  } catch {
    return null;
  }
}

/**
 * A reading a person took of themselves (a self-check tool) saved in their health record: a confirmed
 * row in `vitals`, which My Care shows under Readings and the AI reads. source_detail names the tool.
 * Returns the row, or null where there is no record (web). Throws if the save fails, so the screen can say so.
 */
export async function saveReading(
  personId: string,
  r: { name: string; value: string; unit?: string; context?: string; tool: string },
): Promise<{ id: string } | null> {
  if (!dbAvailable) return null;
  // Loaded here so the many screens that import this file don't pull in the database code.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const repo = require('@/lib/repo') as typeof import('@/lib/repo');
  const now = new Date(checkTime(`${personId}|${r.tool}`, Date.now()));
  const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return repo.vitals.add(personId, {
    name: r.name,
    value_text: r.value,
    unit: r.unit ?? null,
    measured_on: ymd,
    measured_at: now.getTime(),
    status: 'confirmed',
    source: 'other',
    source_detail: r.tool,
    context: r.context ?? null,
    device: phoneName(),
  } as never);
}

/** What a result screen says about the save: 'saved' (in the record), 'failed' (say so), or null (no record here, or not saved yet). */
export type RecordState = 'saved' | 'failed' | null;
