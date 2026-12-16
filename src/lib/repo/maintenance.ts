import { getDB, serialWrite } from '@/lib/db';
import { BACKFILL_STEPS, runBackfillStep } from '@/lib/repo/backfill';
import { deleteHealthFiles } from '@/lib/repo/files';
import { purgeSoftDeleted } from '@/lib/repo/schema';

/**
 * Database housekeeping that must never slow down startup (a tester's first-run freeze): purge of
 * old soft-deleted rows (and their files), then the build-29 backfills, one step per tick, each
 * through the app's one write queue. Started a few seconds after first paint (root layout).
 * Phones only; never throws.
 */
const tick = () => new Promise<void>((r) => setTimeout(r, 50));
let started = false;

export async function runMaintenance(): Promise<void> {
  if (started) return;
  started = true;
  let d: ReturnType<typeof getDB>;
  try {
    d = getDB();
  } catch {
    started = false;
    return;
  }
  if (!d) return;
  const db = d;
  try {
    const files = await serialWrite(async () => {
      let out: string[] = [];
      db.withTransactionSync(() => {
        out = purgeSoftDeleted(db);
      });
      return out;
    });
    deleteHealthFiles(files);
  } catch (e) {
    console.warn('purge', e);
  }
  for (const step of BACKFILL_STEPS) {
    await tick();
    try {
      // Each step uses its own transactions (one per table).
      await serialWrite(async () => runBackfillStep(db, step));
    } catch (e) {
      // Not flagged as done, so it runs again next start.
      console.warn(`backfill ${step}`, e);
    }
  }
  // One-time moves of personal data out of kv lists into the graph's records (graph-coverage.md G2, G18, T3).
  // Outside serialWrite: they write through the repos, which queue their own writes. Each has its own flag.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const moves: [string, () => Promise<void>][] = [
    ['refills', () => (require('@/lib/refills') as typeof import('@/lib/refills')).copyRefillsOnce()],
    ['pharmacy', () => (require('@/lib/pharmacy') as typeof import('@/lib/pharmacy')).movePharmacyOnce()],
    ['snaps', () => (require('@/lib/snap-store') as typeof import('@/lib/snap-store')).copySnapsOnce()],
    // G17: every camera pulse check is already a vitals row; the screen's phone-wide copy is dropped.
    ['pulse', () => (require('@/lib/store') as typeof import('@/lib/store')).default.removeItem('hsl-pulse')],
  ];
  /* eslint-enable @typescript-eslint/no-require-imports */
  for (const [name, move] of moves) {
    await tick();
    await move().catch((e) => console.warn(`graph move ${name}`, e));
  }
  // Standard codes, optimize, incremental vacuum, the weekly integrity check (repo/db-care.ts).
  await tick();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const care = require('@/lib/repo/db-care') as typeof import('@/lib/repo/db-care');
  /* eslint-enable @typescript-eslint/no-require-imports */
  care.watchBackground();
  await care.runDbCare().catch((e) => console.warn('db care', e));
}
