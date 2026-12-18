/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Putting a restored record in place of the one on the phone, so that a crash at any moment leaves a whole record:
 *
 *   1. backup.ts builds NEW_DB and the restore-files/ folder next to the live ones and checks them.
 *   2. finishSwap: live database → OLD_DB (from here the swap is meant to finish), folders swapped, NEW_DB → live.
 *   3. The next open (db.ts) that reads the new database calls dropOld. If it can't be read, undoSwap brings the
 *      previous record back.
 *
 * settleSwap runs before every open and finishes, or throws away, whatever a crash left. Synchronous: db.ts opens that way.
 */
import { BACKUP_DIRS } from '@/lib/backup-rules';

export const NEW_DB = 'superhealth2.new.db';
export const OLD_DB = 'superhealth2.old.db';
export const RESTORE_DIR = 'restore-files';
const SIDE = ['', '-wal', '-shm', '-journal'];

type FS = typeof import('expo-file-system');
const fs = () => require('expo-file-system') as FS;
const uri = (p: string) => (p.startsWith('file:') ? p : `file://${p}`);
export const dbFolder = () => uri((require('expo-sqlite') as typeof import('expo-sqlite')).defaultDatabaseDirectory as string);
const at = (name: string) => new (fs().File)(dbFolder(), name);
const dir = (...p: string[]) => new (fs().Directory)(fs().Paths.document, ...p);

function move(from: string, to: string) {
  remove(to);
  for (const s of SIDE) if (at(from + s).exists) at(from + s).moveSync(at(to + s));
}
export function remove(name: string) {
  for (const s of SIDE) if (at(name + s).exists) at(name + s).delete();
}
const drop = (d: InstanceType<FS['Directory']>) => {
  if (d.exists) d.delete();
};

/** Steps 2's moves, each safe to repeat after a crash. `live`: the live database's file name. Its connection must be closed. */
export function finishSwap(live: string) {
  if (!at(OLD_DB).exists) move(live, OLD_DB);
  for (const name of BACKUP_DIRS) {
    if (!dir(RESTORE_DIR, name).exists) continue;
    if (dir(name).exists) dir(name).moveSync(dir(`${name}-old`));
    dir(RESTORE_DIR, name).moveSync(dir(name));
  }
  move(NEW_DB, live);
}

/** Before opening: finish a swap that was under way, or clear away one that never started. */
export function settleSwap(live: string) {
  const fresh = at(NEW_DB).exists;
  if (at(OLD_DB).exists) {
    if (fresh) finishSwap(live);
    else if (!at(live).exists) undoSwap(live);
  } else if (fresh) {
    remove(NEW_DB);
    drop(dir(RESTORE_DIR));
  }
}

/** True when a previous record is being kept until the new one has opened. */
export const hasOld = () => at(OLD_DB).exists;

/** The restored record can't be read: bring the previous one back. */
export function undoSwap(live: string) {
  move(OLD_DB, live);
  for (const name of BACKUP_DIRS) {
    if (!dir(`${name}-old`).exists) continue;
    drop(dir(name));
    dir(`${name}-old`).moveSync(dir(name));
  }
  drop(dir(RESTORE_DIR));
}

/** The restored record opened: the previous one is no longer kept on this phone. */
export function dropOld() {
  for (const name of BACKUP_DIRS) drop(dir(`${name}-old`));
  drop(dir(RESTORE_DIR));
  remove(OLD_DB);
}

/** "Erase everything": every copy and every folder of personal files (repo/forget.ts). */
export function eraseCopies() {
  dropOld();
  remove(NEW_DB);
  for (const name of [...BACKUP_DIRS, 'db-backup', 'imports']) drop(dir(name));
  drop(new (fs().Directory)(fs().Paths.cache, 'backup'));
}
