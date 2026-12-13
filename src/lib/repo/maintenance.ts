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
}
