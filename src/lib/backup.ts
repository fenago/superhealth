/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Back up my record: the whole health database (records, graph, decisions, change history) and the person's photos and
 * documents in one file, locked with a password they choose (SQLCipher, AES-256). Made on the phone and handed to the
 * phone's own share sheet; Super Health never receives it. Restore reads the file back, checks it, and only then
 * swaps it in (repo/db-swap.ts).
 *
 * Why the password: the live database's key stays in this phone's Keychain and never moves to another phone, so a plain
 * copy of the file could not be opened anywhere else.
 */
import { Platform } from 'react-native';

import { BACKUP_DIRS, backupName, BACKUP_FORMAT, safeName, THIS_PHONE_KEYS } from '@/lib/backup-rules';
import { closeDBForErase, dbKey, ENC_DB, getDB, serialWrite, type DB } from '@/lib/db';
import { dbFolder, finishSwap, NEW_DB, remove, RESTORE_DIR } from '@/lib/repo/db-swap';
import { V3_VERSION } from '@/lib/repo/tuning';
import Store from '@/lib/store';

export type BackupStep = 'record' | 'files' | 'check' | 'swap';
export type Progress = (step: BackupStep, done?: number, total?: number) => void;
export type BackupInfo = { at: number; records: number; files: number };
export type BackupCode = 'space' | 'password' | 'newer' | 'damaged' | 'unavailable' | 'failed';
export class BackupError extends Error {
  constructor(
    readonly code: BackupCode,
    readonly detail = '',
  ) {
    super(`${code}${detail ? `: ${detail}` : ''}`);
  }
}

const fs = () => require('expo-file-system') as typeof import('expo-file-system');
const pathOf = (uri: string) => decodeURI(uri.replace(/^file:\/\//, ''));
const one = async <T>(d: DB, sql: string, ...p: (string | number)[]) => (await d.getFirstAsync<T>(sql, ...p)) as T;

/** The database file plus the person's photos and documents, in bytes. */
export function recordSize(): { record: number; files: number; count: number } {
  const F = fs();
  let record = 0;
  for (const s of ['', '-wal']) {
    const f = new F.File(dbFolder(), ENC_DB + s);
    if (f.exists) record += f.size ?? 0;
  }
  const all = personalFiles();
  return { record, files: all.reduce((n, x) => n + (x.file.size ?? 0), 0), count: all.length };
}

function personalFiles() {
  const F = fs();
  return BACKUP_DIRS.flatMap((dir) => {
    const d = new F.Directory(F.Paths.document, dir);
    return d.exists ? d.list().flatMap((f) => (f instanceof F.File && safeName(f.name) ? [{ dir, file: f }] : [])) : [];
  });
}

async function detach(d: DB, name: string) {
  await d.execAsync(`DETACH DATABASE ${name}`).catch(() => {});
}

/** Make the locked file in the app's cache, checked by reading it back. The caller shares it, then calls `clearBackupFiles`. */
export async function makeBackup(password: string, day: string, progress: Progress = () => {}): Promise<{ uri: string; size: number; info: BackupInfo }> {
  const d = getDB();
  const F = fs();
  if (!d || !(await one<{ cipher_version: string } | null>(d, 'PRAGMA cipher_version'))) throw new BackupError('unavailable');
  clearBackupFiles();
  const size = recordSize();
  if (F.Paths.availableDiskSpace < (size.record + size.files) * 1.5 + 50e6) throw new BackupError('space');
  const dir = new F.Directory(F.Paths.cache, 'backup');
  dir.create({ idempotent: true, intermediates: true });
  const out = new F.File(dir, backupName(day));
  const files = personalFiles();
  const info: BackupInfo = { at: Date.now(), records: 0, files: files.length };
  try {
    progress('record');
    // Inside the one write queue, so no save lands halfway through the copy.
    await serialWrite(async () => {
      await d.runAsync('ATTACH DATABASE ? AS bk KEY ?', pathOf(out.uri), password);
      try {
        await d.getFirstAsync("SELECT sqlcipher_export('bk')");
        // Which next-step cards were tapped stays on this phone (lib/next-steps/log.ts).
        await d.execAsync('DELETE FROM bk.step_log').catch(() => {});
        const v = (await one<{ user_version: number }>(d, 'PRAGMA main.user_version')).user_version;
        await d.execAsync(`PRAGMA bk.user_version = ${Number(v) | 0}`);
        await d.execAsync('CREATE TABLE bk.backup_files (dir TEXT NOT NULL, name TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (dir, name)); CREATE TABLE bk.backup_info (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
        for (let i = 0; i < files.length; i++) {
          progress('files', i, files.length);
          await d.runAsync('INSERT INTO bk.backup_files (dir, name, data) VALUES (?, ?, ?)', files[i].dir, files[i].file.name, await files[i].file.bytes());
        }
        info.records = (await one<{ n: number }>(d, "SELECT count(*) AS n FROM bk.pg_nodes WHERE layer = 'record'").catch(() => null))?.n ?? 0;
        for (const [k, val] of Object.entries({ format: BACKUP_FORMAT, ...info })) await d.runAsync('INSERT INTO bk.backup_info (key, value) VALUES (?, ?)', k, String(val));
        progress('check');
        const bad = await one<{ quick_check: string }>(d, 'PRAGMA bk.quick_check(1)');
        if (bad?.quick_check !== 'ok') throw new BackupError('failed', String(bad?.quick_check));
      } finally {
        await detach(d, 'bk');
      }
    });
    // A file that opens without its password would be a leak: refuse to hand one out.
    const head = out.open();
    const first = await head.readBytes(16);
    head.close();
    if (String.fromCharCode(...first).startsWith('SQLite format 3')) throw new BackupError('failed', 'not locked');
    return { uri: out.uri, size: out.size ?? 0, info };
  } catch (e) {
    clearBackupFiles();
    throw e instanceof BackupError ? e : new BackupError('failed', e instanceof Error ? e.message : String(e));
  }
}

/** Hand the file to the person: the share sheet on iPhone (Save to Files, AirDrop), a folder picker on Android. False = not saved. */
export async function saveBackup(uri: string): Promise<boolean> {
  if (Platform.OS === 'android') {
    const F = fs();
    let to: InstanceType<typeof F.Directory>;
    try {
      to = await F.Directory.pickDirectoryAsync();
    } catch {
      return false; // closed the picker
    }
    const src = new F.File(uri);
    const dest = to.createFile(src.name, 'application/octet-stream');
    dest.write(await src.bytes());
    return true;
  }
  const Sharing = require('expo-sharing') as typeof import('expo-sharing');
  if (!(await Sharing.isAvailableAsync())) throw new BackupError('unavailable');
  await Sharing.shareAsync(uri, { mimeType: 'application/octet-stream', UTI: 'public.data' });
  return true;
}

/** Remove the copies made for sharing (also by "Erase everything"). */
export function clearBackupFiles() {
  try {
    const F = fs();
    const d = new F.Directory(F.Paths.cache, 'backup');
    if (d.exists) d.delete();
  } catch (e) {
    console.warn('backup cleanup', e);
  }
}

/** Open a backup with its password and read what is inside. Leaves it attached as `bk` for `f`. */
async function withBackup<T>(uri: string, password: string, f: (d: DB, info: BackupInfo) => Promise<T>): Promise<T> {
  const d = getDB();
  if (!d || !(await one<{ cipher_version: string } | null>(d, 'PRAGMA cipher_version'))) throw new BackupError('unavailable');
  return serialWrite(async () => {
    try {
      await d.runAsync('ATTACH DATABASE ? AS bk KEY ?', pathOf(uri), password);
      await d.getFirstAsync('SELECT count(*) AS n FROM bk.sqlite_master');
    } catch {
      // SQLCipher can't tell a wrong password from a file that is not a backup.
      await detach(d, 'bk');
      throw new BackupError('password');
    }
    try {
      const rows = await d.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM bk.backup_info').catch(() => []);
      const get = (k: string) => Number(rows.find((r) => r.key === k)?.value ?? 0);
      if (!get('format')) throw new BackupError('damaged', 'no backup_info');
      const v = (await one<{ user_version: number }>(d, 'PRAGMA bk.user_version')).user_version;
      if (get('format') > BACKUP_FORMAT || v > V3_VERSION) throw new BackupError('newer');
      return await f(d, { at: get('at'), records: get('records'), files: get('files') });
    } finally {
      await detach(d, 'bk');
    }
  });
}

/** Check the password and say what the file holds, before anything is replaced. */
export const readBackup = (uri: string, password: string) => withBackup(uri, password, async (_, info) => info);

/**
 * Replace this phone's record with the one in the file. Everything is written beside the live record and checked first;
 * if any step fails, the live record is untouched. On success the app must restart (privacy.ts restartApp).
 */
export async function restoreBackup(uri: string, password: string, progress: Progress = () => {}): Promise<BackupInfo> {
  const F = fs();
  const size = new F.File(uri).size ?? 0;
  if (F.Paths.availableDiskSpace < size * 2.5 + 50e6) throw new BackupError('space');
  const stage = new F.Directory(F.Paths.document, RESTORE_DIR);
  const clean = () => {
    remove(NEW_DB);
    if (stage.exists) stage.delete();
  };
  try {
    clean();
    const info = await withBackup(uri, password, async (d, about) => {
      progress('check');
      const bad = await one<{ quick_check: string }>(d, 'PRAGMA bk.quick_check(1)');
      if (bad?.quick_check !== 'ok') throw new BackupError('damaged', String(bad?.quick_check));
      progress('record');
      await d.runAsync('ATTACH DATABASE ? AS nw KEY ?', pathOf(new F.File(dbFolder(), NEW_DB).uri), `x'${dbKey()}'`);
      try {
        await d.execAsync('PRAGMA nw.auto_vacuum = INCREMENTAL');
        await d.getFirstAsync("SELECT sqlcipher_export('nw', 'bk')");
        const v = (await one<{ user_version: number }>(d, 'PRAGMA bk.user_version')).user_version;
        await d.execAsync(`PRAGMA nw.user_version = ${Number(v) | 0}; DROP TABLE nw.backup_files; DROP TABLE nw.backup_info;`);
        // This phone keeps its own phone-only settings; the person's come from the file.
        for (const k of THIS_PHONE_KEYS) {
          await d.runAsync('DELETE FROM nw.kv WHERE key GLOB ?', k);
          await d.runAsync('INSERT INTO nw.kv SELECT * FROM main.kv WHERE key GLOB ?', k);
        }
        await d.runAsync("INSERT OR REPLACE INTO nw.kv (key, value) VALUES ('hsl-restored-at', ?)", String(Date.now()));
        // Files: one at a time, so a large album never sits in memory.
        const names = await d.getAllAsync<{ dir: string; name: string }>('SELECT dir, name FROM bk.backup_files');
        for (const dir of BACKUP_DIRS) new F.Directory(stage, dir).create({ idempotent: true, intermediates: true });
        for (let i = 0; i < names.length; i++) {
          progress('files', i, names.length);
          const { dir, name } = names[i];
          if (!(BACKUP_DIRS as readonly string[]).includes(dir) || !safeName(name)) continue;
          const row = await one<{ data: Uint8Array }>(d, 'SELECT data FROM bk.backup_files WHERE dir = ? AND name = ?', dir, name);
          const f = new F.File(stage, dir, name);
          f.create({ overwrite: true });
          f.write(row.data);
        }
        const ok = await one<{ quick_check: string }>(d, 'PRAGMA nw.quick_check(1)');
        if (ok?.quick_check !== 'ok') throw new BackupError('failed', String(ok?.quick_check));
      } finally {
        await detach(d, 'nw');
      }
      return about;
    });
    progress('swap');
    closeDBForErase();
    finishSwap(ENC_DB);
    return info;
  } catch (e) {
    // Once the swap has begun, the next start finishes it or brings the old record back (settleSwap).
    if (!new F.File(dbFolder(), 'superhealth2.old.db').exists) clean();
    throw e instanceof BackupError ? e : new BackupError('failed', e instanceof Error ? e.message : String(e));
  }
}

const LAST = 'hsl-last-backup';
export const lastBackup = async () => Number((await Store.getItem(LAST).catch(() => null)) ?? 0) || null;
export const noteBackup = () => Store.setItem(LAST, String(Date.now()));

/** Once after a restore: set this phone's alarms for the reminders that came with the record. Root layout, after start. */
export async function afterRestore(): Promise<void> {
  if (!(await Store.getItem('hsl-restored-at').catch(() => null))) return;
  const { rescheduleReminders } = require('@/lib/reminders') as typeof import('@/lib/reminders');
  if (await rescheduleReminders()) await Store.removeItem('hsl-restored-at');
}
