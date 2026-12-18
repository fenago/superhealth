/* eslint-disable @typescript-eslint/no-require-imports */
import { Platform } from 'react-native';

import { ensureSchema, migrateToV2, SCHEMA_VERSION, V1_DDL } from '@/lib/repo/schema';
import { dropOld, hasOld, settleSwap, undoSwap } from '@/lib/repo/db-swap';
import { ensureV3Objects, migrateToV3, OPEN_OPTIMIZE, OPEN_PRAGMAS, V3_VERSION } from '@/lib/repo/tuning';

/**
 * Super Health's on-phone database (SQLite). One file inside the app's private folder: nothing in
 * it is ever sent anywhere.
 *
 * Encryption: builds made with `useSQLCipher` (app.json, expo-sqlite plugin) store the database
 * encrypted with SQLCipher in `superhealth2.db`. The 256-bit key is random, made on this phone and
 * kept only in the Keychain (AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY), so deleting the key makes the
 * file unreadable. A build without SQLCipher (Expo Go, web preview) falls back to the old plaintext
 * `superhealth.db` and logs a warning; `dbEncryption()` reports which one is in use.
 *
 * Tables: kv (settings only), entries (logs, one row per item) and the v2 health tables
 * (see repo/schema.ts and docs/data-v2.md). Typed access lives in src/lib/repo/.
 *
 * Never use `withExclusiveTransactionAsync`: it opens a second connection without the key.
 */
export type DB = import('expo-sqlite').SQLiteDatabase;
export const dbAvailable = Platform.OS !== 'web';

export const PLAIN_DB = 'superhealth.db';
export const ENC_DB = 'superhealth2.db';
export const KEY_ITEM = 'superhealth.db.key';
export const KEY_OPTIONS = { keychainService: 'superhealth.db' } as const;
const ENC_MARKER = 'enc-imported-at';

let db: DB | null = null;
let mode: 'sqlcipher' | 'plain' | 'unavailable' = 'unavailable';
let cipher: string | null = null;
let suspended = false;

/** Which storage is in use: 'sqlcipher' (encrypted), 'plain' (no SQLCipher in this build) or 'unavailable' (web). */
export const dbEncryption = () => ({ mode, cipherVersion: cipher });

/**
 * The open database, or null on web. On a phone this never returns null: if the database can't be
 * opened (for example the Keychain is locked before the first unlock) it throws, so callers never
 * fall back to unencrypted storage.
 */
export function getDB(): DB | null {
  if (!dbAvailable) return null;
  if (db) return db;
  if (suspended) throw new Error('The database is being erased.');
  const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
  const d = open(SQLite);
  // secure_delete: a deleted record is overwritten, not left in free pages (anyone holding the key could read those).
  // synchronous NORMAL is the safe pairing with WAL (no loss on an app crash; faster writes). temp_store keeps sort and
  // index scratch in memory instead of temp files.
  d.execSync('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;');
  // 8 MB page cache, WAL cut back to 4 MB after checkpoints (repo/tuning.ts). wal_autocheckpoint stays at its default.
  d.execSync(OPEN_PRAGMAS);
  const v = d.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
  if (v < 1) d.execSync(V1_DDL + 'PRAGMA user_version = 1;');
  if (v < 2) migrateToV2(d);
  // Future schema changes go below as `if (v < 4) { ... }`, each in one transaction. v3 runs after ensureSchema.
  if (v > V3_VERSION) console.warn(`Database is v${v}, newer than this app (v${V3_VERSION}; v2 tables: ${SCHEMA_VERSION}).`);
  // Every additive table, column and index (repo/schema.ts registry). Runs once per build: a kv
  // stamp makes later opens skip it. Purge and backfills run after first paint (repo/maintenance.ts).
  let schemaRan = false;
  try {
    schemaRan = ensureSchema(d).ran;
  } catch (e) {
    console.warn('Schema update failed', e);
  }
  try { (require('@/lib/weekly-table') as typeof import('@/lib/weekly-table')).ensureWeeklyTable(d); } catch (e) { console.warn('Weekly table failed', e); }
  try { (require('@/lib/snap-store') as typeof import('@/lib/snap-store')).ensureSnapTables(d); } catch (e) { console.warn('Snap tables failed', e); }
  try { (require('@/lib/sensor-store') as typeof import('@/lib/sensor-store')).ensureSensorTables(d); } catch (e) { console.warn('Sensor tables failed', e); }
  // v3 (repo/tuning.ts): record_codes and the negative_facts view, after every table they read exists.
  try {
    if (v < V3_VERSION) migrateToV3(d);
    else if (schemaRan) ensureV3Objects(d); // a new build: refresh the view (it lists the tables this build has)
  } catch (e) {
    console.warn('Schema v3 failed', e);
  }
  // SQLite's once-per-open optimize (cheap: only stale statistics, with a limit).
  try { d.execSync(OPEN_OPTIMIZE); } catch {}
  db = d;
  return d;
}

function open(SQLite: typeof import('expo-sqlite')): DB {
  const opts = { enableChangeListener: true };
  // `PRAGMA cipher_version` returns a row only when this binary has SQLCipher (expo-sqlite SDK 58 docs).
  const probe = SQLite.openDatabaseSync(':memory:');
  try {
    cipher = probe.getFirstSync<{ cipher_version: string }>('PRAGMA cipher_version')?.cipher_version ?? null;
  } catch {
    cipher = null;
  } finally {
    probe.closeSync();
  }
  if (!cipher) {
    console.warn('SQLCipher is not in this build, so the database is not encrypted. Set useSQLCipher in app.json and rebuild.');
    mode = 'plain';
    const plain = SQLite.openDatabaseSync(PLAIN_DB, opts);
    try {
      plain.execSync('PRAGMA auto_vacuum = INCREMENTAL');
    } catch {}
    return plain;
  }

  const key = readOrCreateKey();
  // A restore that was cut off: finish it or clear it away (repo/db-swap.ts).
  settleSwap(ENC_DB);
  const openKeyed = () => {
    const d = SQLite.openDatabaseSync(ENC_DB, opts);
    // A 64-hex-digit raw key (validated in readOrCreateKey), so interpolation is safe. No PBKDF2 at startup.
    d.execSync(`PRAGMA key = "x'${key}'"`);
    // A brand-new file starts in incremental auto-vacuum; an existing one is switched in idle time (repo/db-care.ts).
    // Never fatal: with a lost key this throws, and the check below handles that case.
    try {
      d.execSync('PRAGMA auto_vacuum = INCREMENTAL');
    } catch {}
    return d;
  };
  const check = (x: DB) => x.getFirstSync('SELECT count(*) AS n FROM sqlite_master');
  let d = openKeyed();
  try {
    check(d);
  } catch (e) {
    d.closeSync();
    if (hasOld()) {
      // A restored record that can't be read: back to the one that was here before.
      console.warn('The restored database could not be opened; going back to the previous one.', e);
      undoSwap(ENC_DB);
      d = openKeyed();
      check(d);
    } else {
      // Only "not a database" means a wrong or lost key (a new phone set up from an old phone's backup): nobody can read
      // that file, so start a new empty one rather than lock the person out. Anything else (disk or memory trouble) may
      // pass: keep the record and throw, and the next call tries again.
      if (!/not a database|code 26|encrypted/i.test(String(e))) throw e;
      console.warn('Encrypted database could not be opened with the saved key; starting fresh.', e);
      SQLite.deleteDatabaseSync(ENC_DB);
      d = openKeyed();
    }
  }
  if (hasOld()) dropOld();

  const imported = (() => {
    try {
      return !!d.getFirstSync('SELECT value FROM kv WHERE key = ?', ENC_MARKER);
    } catch {
      return false; // no kv table yet
    }
  })();
  if (!imported) {
    // A half-finished copy from a crash: throw it away and copy again (the plaintext file is still there).
    const n = d.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM sqlite_master')?.n ?? 0;
    if (n > 0) {
      d.closeSync();
      SQLite.deleteDatabaseSync(ENC_DB);
      d = openKeyed();
    }
    importPlaintext(d);
  }
  // Only once the encrypted copy is marked complete: remove the plaintext file (and its -wal/-shm).
  try {
    SQLite.deleteDatabaseSync(PLAIN_DB);
  } catch {
    // Not there: nothing to delete.
  }
  mode = 'sqlcipher';
  return d;
}

/** Copy the old plaintext database (any version) into the empty encrypted one, then mark it done. */
function importPlaintext(d: DB) {
  const oldPath = d.databasePath.replace(/[^/\\]+$/, PLAIN_DB).replace(/'/g, "''");
  d.execSync(`ATTACH DATABASE '${oldPath}' AS old KEY ''`);
  try {
    const n = d.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM old.sqlite_master')?.n ?? 0;
    if (n > 0) {
      d.getFirstSync("SELECT sqlcipher_export('main', 'old')");
      const v = d.getFirstSync<{ user_version: number }>('PRAGMA old.user_version')?.user_version ?? 0;
      d.execSync(`PRAGMA main.user_version = ${Number(v) | 0}`);
    }
  } finally {
    d.execSync('DETACH DATABASE old');
  }
  d.execSync(V1_DDL);
  d.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', ENC_MARKER, String(Date.now()));
}

/** This phone's database key, for the restored copy (backup.ts). Never shown, logged or stored anywhere else. */
export const dbKey = () => readOrCreateKey();

function readOrCreateKey(): string {
  const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
  const options = { ...KEY_OPTIONS, keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  // Throws while the Keychain is locked (before first unlock); getDB() then throws and is retried later.
  const saved = SecureStore.getItem(KEY_ITEM, options);
  if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved;
  const Crypto = require('expo-crypto') as typeof import('expo-crypto');
  const key = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
  SecureStore.setItem(KEY_ITEM, key, options);
  return key;
}

/**
 * Close the database and keep it closed until the app restarts (used by forgetEverything()).
 * Returns the module so callers can delete the files.
 */
export function closeDBForErase(): typeof import('expo-sqlite') | null {
  suspended = true;
  if (!dbAvailable) return null;
  try {
    db?.closeSync();
  } catch {}
  db = null;
  return require('expo-sqlite') as typeof import('expo-sqlite');
}

/**
 * Writes run one at a time, so two saves never interleave inside a transaction
 * (withTransactionAsync is not exclusive: other queries can run inside it).
 */
let chain: Promise<unknown> = Promise.resolve();
export function serialWrite<T>(f: () => Promise<T>): Promise<T> {
  const next = chain.then(f, f);
  chain = next.catch(() => {});
  return next;
}

export { LOG_CAP, logInfo, rowFor } from '@/lib/log-lists';

/** Run a read-only query, for History, trends and reports. Returns [] on web. */
export async function query<T>(sql: string, ...params: (string | number | null)[]): Promise<T[]> {
  const d = getDB();
  return d ? d.getAllAsync<T>(sql, ...params) : [];
}
