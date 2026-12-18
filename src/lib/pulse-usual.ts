import { timeOf, trusted, type ReadingRow } from '@/lib/number-meaning';
import { vitalNumbers } from '@/lib/vital-numbers';

/**
 * A camera can catch the wrong rhythm. A resting number far from the person's own recent ones is checked again before
 * it goes into the record: two checks that agree are believed, one odd one is not (scripts/pulse-usual-selftest.ts).
 */
const DAYS = 45;
const FAR = 20;
const FAR_SHARE = 0.25;
const AGREE = 8;

/** Only resting checks made in the app: a watch's overnight low or a workout says nothing about right now. */
const CHECKS = new Set(['camera', 'face_camera', 'chest_motion']);

/** Their usual from recent checks, when this number is far from it. Null: nothing odd, or nothing to compare with. */
export function farFromUsual(bpm: number, rows: readonly ReadingRow[], now: number): number | null {
  const seen = rows
    .filter((r) => r.name === 'Heart rate' && CHECKS.has((r as { source_detail?: string | null }).source_detail ?? '') && trusted(r) && now - timeOf(r) < DAYS * 86_400_000)
    .sort((a, b) => timeOf(b) - timeOf(a))
    .slice(0, 7)
    .map((r) => vitalNumbers(r.value_text)[0])
    .filter((v): v is number => v != null && v > 0)
    .sort((a, b) => a - b);
  if (!seen.length) return null;
  const mid = seen[seen.length >> 1];
  return Math.abs(bpm - mid) > Math.max(FAR, mid * FAR_SHARE) ? mid : null;
}

/** The same odd number twice in a row is real. */
export const sameTwice = (a: number | null, b: number) => a != null && Math.abs(a - b) <= AGREE;
