import type { DB } from '@/lib/db';

/**
 * The weekly_reviews table ("Your week in health" history). Kept out of repo/schema.ts on purpose:
 * created additively on every open with CREATE TABLE IF NOT EXISTS (no CHECK constraints), so it
 * never needs a schema version bump. One row per review; `data` is the review as JSON
 * (weekly-review.ts WeeklyReview). Erased with the rest of the database by "Forget everything".
 */
export function ensureWeeklyTable(d: DB) {
  d.execSync(`
    CREATE TABLE IF NOT EXISTS weekly_reviews (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      period_start TEXT,
      period_end TEXT,
      data TEXT NOT NULL,
      narration TEXT,
      seen_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS weekly_person ON weekly_reviews (person_id, created_at);
  `);
}
