/**
 * Which found visits to save (pure, no imports): pasted notes (you.ts saveFound) and the one-time
 * backfill (visit-backfill.ts) use the same rules. Checked by scripts/reader-check-selftest.ts.
 */

/** A found visit's day: YYYY-MM-DD as is, YYYY-MM → the 15th; a year alone or no date → null (never today). */
export function visitDayOf(date: string | undefined | null): string | null {
  const d = String(date ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  if (/^\d{4}-\d{2}$/.test(d)) return `${d}-15`;
  return null;
}

/**
 * The days to save a visit on: one per day, past days only, never a day that already has a visit.
 * `saved` holds the visited_on of visits already in the record (and grows as visits are added).
 */
export function newVisitDay(date: string | undefined | null, saved: Set<string>, today: string): string | null {
  const day = visitDayOf(date);
  if (!day || day > today || saved.has(day)) return null;
  saved.add(day);
  return day;
}

export const savedVisitDays = (visits: { values: { visited_on?: string } }[]) => new Set(visits.map((r) => (r.values.visited_on ?? '').slice(0, 10)).filter(Boolean));
