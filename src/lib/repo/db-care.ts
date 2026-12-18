/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Database care in idle time (owner-approved 2026-12-15; the jobs themselves are in repo/tuning.ts):
 *
 * - Codes: the one-time standard-code backfill, then each start only rows changed since (repo/codes.ts).
 * - `PRAGMA optimize` after the backfills and bulk imports, and when the app goes to the background.
 * - The one-time switch to incremental auto-vacuum (a VACUUM; small files only, enough free space), then
 *   `incremental_vacuum` in small steps.
 * - Weekly `PRAGMA quick_check`. On a problem: keep a copy of the (still encrypted) file in the app's own
 *   folder, and tell the person plainly, once (Always say what's happening). "Check my graph" shows it too.
 *
 * Every job goes through the app's one write queue, never at startup, and never throws.
 */
import { AppState, Alert } from 'react-native';

import { getDB, serialWrite, type DB } from '@/lib/db';
import { backfillCodes, pruneCodes } from '@/lib/repo/codes';
import { checkDue, incrementalVacuum, quickCheck, readCare, switchToIncrementalVacuum, writeCare, type DbCare } from '@/lib/repo/tuning';

const BACKUP_DIR = 'db-backup';
const log = (m: string, e?: unknown) => console.warn(`[db-care] ${m}`, e ?? '');

function dbOrNull(): DB | null {
  try {
    return getDB();
  } catch {
    return null;
  }
}

/** SQLite's own optimize (analyzes only what needs it). Call after a big import or backfill. Never throws. */
export async function optimizeNow(): Promise<void> {
  const d = dbOrNull();
  if (!d) return;
  await serialWrite(async () => d.execAsync('PRAGMA optimize')).catch((e) => log('optimize', e));
}

/** Copy the database file (encrypted, same key) to Paths.document/db-backup/, keeping only the newest copy. */
async function keepCopy(d: DB): Promise<string | null> {
  try {
    const F = require('expo-file-system') as typeof import('expo-file-system');
    await d.execAsync('PRAGMA wal_checkpoint(TRUNCATE)');
    const dir = new F.Directory(F.Paths.document, BACKUP_DIR);
    dir.create({ idempotent: true, intermediates: true });
    for (const f of dir.list()) if (f instanceof F.File) f.delete();
    const name = `health-${new Date().toISOString().slice(0, 10)}.db`;
    const path = d.databasePath.startsWith('file:') ? d.databasePath : `file://${d.databasePath}`;
    await new F.File(path).copy(new F.File(dir, name));
    return name;
  } catch (e) {
    log('backup', e);
    return null;
  }
}

/** Tell the person once, in their language, what happened and what was done. */
async function tell(c: DbCare) {
  try {
    const { savedLang } = require('@/lib/i18n') as typeof import('@/lib/i18n');
    const { translate } = require('@/i18n') as typeof import('@/i18n');
    const lang = await savedLang();
    Alert.alert(translate('graphtools.dbProblemTitle', lang), translate(c.backup ? 'graphtools.dbProblemKept' : 'graphtools.dbProblemNoCopy', lang));
  } catch (e) {
    log('tell', e);
  }
}

/** The idle-time jobs, after purge and backfills (repo/maintenance.ts). */
export async function runDbCare(): Promise<DbCare | null> {
  const d = dbOrNull();
  if (!d) return null;
  // 1. Standard codes (first start: every row; later: rows changed since).
  try {
    await serialWrite(async () => {
      pruneCodes(d);
      const r = backfillCodes(d);
      if (r.ran && r.full) log(`codes: ${r.coded} of ${r.rows} rows coded`);
    });
  } catch (e) {
    log('codes', e);
  }
  // 1b. Open orders their records already show as done (a later matching result or visit): closed, per person.
  try {
    const { careOrders } = require('@/lib/repo/records') as typeof import('@/lib/repo/records');
    const people = d.getAllSync<{ person_id: string }>("SELECT DISTINCT person_id FROM care_orders WHERE deleted_at IS NULL AND state IN ('open','scheduled')");
    let closed = 0;
    for (const p of people) closed += await careOrders.closeCovered(p.person_id).catch(() => 0);
    if (closed) log(`orders: ${closed} already done, closed`);
  } catch (e) {
    log('orders', e);
  }
  await optimizeNow();
  let care = readCare(d);
  // 2. Incremental auto-vacuum: switch once (small files), then give back free pages a little at a time.
  if (!care.vacuumedAt) {
    try {
      const F = require('expo-file-system') as typeof import('expo-file-system');
      const free = (() => {
        try {
          return F.Paths.availableDiskSpace;
        } catch {
          return null;
        }
      })();
      const r = await serialWrite(async () => switchToIncrementalVacuum(d, { freeBytes: free }));
      care = { ...care, ...(r.done ? { vacuumedAt: Date.now(), vacuumMs: r.ms, vacuumSkipped: undefined } : { vacuumSkipped: r.why }) };
      if (r.done) log(`switched to incremental auto-vacuum in ${r.ms ?? 0} ms`);
      await serialWrite(async () => writeCare(d, care));
    } catch (e) {
      log('vacuum', e);
    }
  } else {
    await serialWrite(async () => incrementalVacuum(d)).catch((e) => log('incremental vacuum', e));
  }
  // 3. Weekly integrity check.
  if (checkDue(care)) {
    try {
      const r = await serialWrite(async () => quickCheck(d));
      const was = care.problem;
      care = { ...care, checkedAt: Date.now(), checkOk: r.ok };
      if (r.ok) care = { ...care, problem: undefined, told: undefined };
      else {
        care.problem = r.lines.slice(0, 3).join(' | ').slice(0, 300);
        if (!was) care = { ...care, backup: await serialWrite(() => keepCopy(d)), told: false };
        log(`quick_check found a problem: ${care.problem}`);
      }
      await serialWrite(async () => writeCare(d, care));
      if (care.checkOk === false && care.problem && !care.told) {
        await tell(care);
        care = { ...care, told: true };
        await serialWrite(async () => writeCare(d, care));
      }
    } catch (e) {
      log('check', e);
    }
  }
  return care;
}

/** The kept state, for "Check my graph". */
export async function dbCareStatus(): Promise<DbCare> {
  const d = dbOrNull();
  return d ? readCare(d) : {};
}

let listening = false;
/** Optimize (and give back a few free pages) when the app goes to the background. Once per app run. */
export function watchBackground() {
  if (listening) return;
  listening = true;
  AppState.addEventListener('change', (st) => {
    if (st !== 'background') return;
    const d = dbOrNull();
    if (!d) return;
    void serialWrite(async () => {
      await d.execAsync('PRAGMA optimize');
      incrementalVacuum(d, 500);
    }).catch((e) => log('background', e));
  });
}
