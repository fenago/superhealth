/* eslint-disable @typescript-eslint/no-require-imports */
import { Platform } from 'react-native';

/**
 * Super Health's on-phone database (SQLite). One file inside the app's private folder:
 * nothing here is ever sent anywhere. The phone's own encryption protects it like the rest
 * of the app's data.
 *
 * Tables
 * - kv:       settings and documents (profile, people, memory, emergency card, ...).
 * - entries:  health logs, one row per item, so History, trends and reports can query them
 *             by person, kind and time. `data` keeps the full item as JSON.
 */
export type DB = import('expo-sqlite').SQLiteDatabase;
export const dbAvailable = Platform.OS !== 'web';

const SCHEMA_VERSION = 1;
let db: DB | null = null;

export function getDB(): DB | null {
  if (!dbAvailable) return null;
  if (db) return db;
  const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
  const d = SQLite.openDatabaseSync('superhealth.db');
  d.execSync('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const v = d.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
  if (v < 1) {
    d.execSync(`
      CREATE TABLE IF NOT EXISTS kv (
        key   TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS entries (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        src_key TEXT NOT NULL,          -- the list this item belongs to (e.g. hsl-mood-me)
        seq     INTEGER NOT NULL,       -- position within that list
        person  TEXT NOT NULL,          -- 'me' or a family member id
        kind    TEXT NOT NULL,          -- dose, mood, night, hearing, vision, journal, checkin, reading, win
        at      INTEGER NOT NULL,       -- time in ms
        day     TEXT NOT NULL,          -- local YYYY-MM-DD
        value   REAL,                   -- the headline number (mood, systolic, sugar, $ saved, ...)
        data    TEXT NOT NULL           -- the full item as JSON
      );
      CREATE INDEX IF NOT EXISTS entries_src ON entries (src_key, seq);
      CREATE INDEX IF NOT EXISTS entries_person_kind_at ON entries (person, kind, at);
      CREATE INDEX IF NOT EXISTS entries_person_day ON entries (person, day);
    `);
  }
  // Future schema changes go here as `if (v < 2) { ... }`.
  d.execSync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  db = d;
  return d;
}

/** Health log lists, by storage key. Anything else is stored in kv. */
export function logInfo(key: string): { kind: string; person: string } | null {
  let m = /^hsl-doses-([a-z0-9]+)-\d{4}-\d{2}-\d{2}$/i.exec(key);
  if (m) return { kind: 'dose', person: m[1] };
  m = /^hsl-(mood|nights|hearing|vision|journal)-([a-z0-9]+)$/i.exec(key);
  if (m) return { kind: m[1] === 'nights' ? 'night' : m[1], person: m[2] };
  if (key === 'hsl-checkins') return { kind: 'checkin', person: 'me' };
  if (key === 'hsl-readings') return { kind: 'reading', person: 'me' };
  if (key === 'hsl-wins') return { kind: 'win', person: 'me' };
  return null;
}

const localDay = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function rowFor(kind: string, item: any): { at: number; day: string; value: number | null } {
  const at = Number(item?.t ?? item?.end ?? item?.start ?? (item?.day ? new Date(`${item.day}T20:00:00`).getTime() : Date.now()));
  const day = typeof item?.day === 'string' ? item.day : localDay(at);
  const num = (x: unknown) => (typeof x === 'number' && isFinite(x) ? x : null);
  const value =
    kind === 'mood' || kind === 'checkin'
      ? num(item?.mood)
      : kind === 'reading'
        ? num(item?.sys ?? item?.mgdl)
        : kind === 'win'
          ? num(item?.saved)
          : kind === 'night'
            ? num(item?.coughs)
            : kind === 'vision'
              ? num(item?.smallest)
              : null;
  return { at, day, value };
}

/** Run a read-only query, for History, trends and reports. Returns [] on web. */
export async function query<T>(sql: string, ...params: (string | number | null)[]): Promise<T[]> {
  const d = getDB();
  return d ? d.getAllAsync<T>(sql, ...params) : [];
}
