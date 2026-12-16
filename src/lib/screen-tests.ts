import { dbAvailable } from '@/lib/db';
import { saveReading, type RecordState } from '@/lib/readings';

/**
 * Loading and saving for the touchscreen and screen checks (tapping, spiral, thinking, color vision).
 * Every result is a confirmed reading in the person's health record (`vitals`, which the graph is built
 * from); past results come back from the same rows, so the trend is always the person's own.
 * The scoring is pure, in screen-tests-math.ts.
 */

/** The reading names (the graph's series) each check writes. */
export const VITAL = {
  tapRight: 'Finger taps in 10 s (right)',
  tapLeft: 'Finger taps in 10 s (left)',
  tapRhythm: 'Tapping rhythm variation',
  spiral: 'Spiral tremor score',
  trailA: 'Trail test A',
  trailB: 'Trail test B',
  words: 'Word recall',
  color: 'Color vision',
  contrast: 'Contrast sensitivity',
} as const;

export type Point = { at: number; value: number };

/** This person's past results for each name, oldest first. Empty where there is no record (web). */
export async function pastResults(personId: string, names: string[]): Promise<Record<string, Point[]>> {
  const out: Record<string, Point[]> = Object.fromEntries(names.map((n) => [n, []]));
  if (!dbAvailable) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    const rows = await repo.vitals.list(personId);
    for (const r of rows) {
      if (!(r.name in out)) continue;
      const v = r.value_num ?? parseFloat(r.value_text);
      if (!Number.isFinite(v)) continue;
      const at = r.measured_at ?? (r.measured_on ? Date.parse(`${r.measured_on}T12:00:00`) : Date.parse(r.created_at as unknown as string));
      out[r.name].push({ at: Number.isFinite(at) ? at : 0, value: v });
    }
    for (const n of names) out[n].sort((a, b) => a.at - b.at);
  } catch {
    // No record yet: the screen shows "first result".
  }
  return out;
}

/** Save several results at once; 'failed' if any failed, 'saved' if all did, null with no record (web). */
export async function saveResults(
  personId: string,
  tool: string,
  rows: { name: string; value: string; unit: string; context: string }[],
): Promise<RecordState> {
  let state: RecordState = null;
  for (const r of rows) {
    const row = await saveReading(personId, { ...r, tool }).catch(() => undefined);
    if (row === undefined) return 'failed';
    if (row) state = 'saved';
  }
  return state;
}
