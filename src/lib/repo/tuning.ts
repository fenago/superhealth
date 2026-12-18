/**
 * Database tuning and care (owner-approved 2026-12-15): the open-time PRAGMAs, schema v3, and the idle-time
 * care jobs (optimize, incremental vacuum, the one-time switch to incremental auto-vacuum, the weekly
 * quick_check). Encryption, the key, the KDF and secure_delete are never touched here.
 *
 * Schema v3 (user_version 3), made after ensureSchema so every table it reads exists:
 * - record_codes (STRICT): standard codes per record, several per record (lib/codes.ts, repo/codes.ts).
 * - negative_facts (a VIEW): every "no" the person gave, read live from where it is already stored, so undo is
 *   respected and nothing is copied: "none" answers (record_none, answered_none), the graph decisions
 *   not_mine / reject / edge_remove / split (pg_decisions, not undone), and rows the person rejected
 *   (status 'rejected', not merged duplicates, not already covered by a not_mine decision).
 *
 * Sync over one connection (expo-sqlite's sync API, or bun:sqlite in scripts/db-tuning-selftest.ts).
 * No imports from the rest of the app besides the decisions DDL and repo/schema.ts (no cycles with db.ts).
 */
import { DECISIONS_DDL } from '@/lib/pocket-graph/decisions/ddl';
import { RECORD_CODES_DDL } from '@/lib/repo/schema';

export { RECORD_CODES_DDL };

type Conn = import('expo-sqlite').SQLiteDatabase;

/** Run on every open, after the key (db.ts). 8 MB page cache; the WAL file is cut back to 4 MB after a checkpoint. */
export const OPEN_PRAGMAS = 'PRAGMA cache_size = -8000; PRAGMA journal_size_limit = 4194304;';
/**
 * Once per open, after the schema work: SQLite's recommended long-lived-connection call (sqlite.org/pragma.html
 * #pragma_optimize: "PRAGMA optimize=0x10002" when the connection opens). Fast: it only analyzes tables whose
 * statistics are missing or stale, with an analysis limit.
 */
export const OPEN_OPTIMIZE = 'PRAGMA optimize = 0x10002;';

export const V3_VERSION = 3;

/** Tables with a status the person can set to 'rejected' (their own "no"). */
const REJECTABLE = [
  'conditions', 'allergies', 'care_contacts', 'medications', 'lab_results', 'facts', 'loose_facts', 'procedures', 'vaccines', 'vitals',
  'coverages', 'prescriptions', 'care_orders', 'bills', 'graph_links',
] as const;

const tableExists = (d: Conn, t: string) => !!d.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", t);
const columnsOf = (d: Conn, t: string) => new Set(d.getAllSync<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name));


/** The negative_facts view, built from the tables this phone has (a table it lacks is left out). */
export function negativeFactsSql(d: Conn): string {
  const parts: string[] = [];
  if (tableExists(d, 'record_none'))
    parts.push(`SELECT 'none:' || what AS id, person_id, 'none' AS kind, what AS subject, NULL AS ref, created_at AS at, 'record_none' AS src FROM record_none`);
  if (tableExists(d, 'answered_none'))
    parts.push(`SELECT 'answered:' || what, person_id, 'none', what, NULL, answered_at, 'answered_none' FROM answered_none`);
  if (tableExists(d, 'pg_decisions'))
    parts.push(`SELECT 'decision:' || id, scope,
        CASE WHEN kind = 'not_mine' THEN 'not_mine'
             WHEN kind = 'split' OR (kind = 'reject' AND json_extract(target, '$.target.edge.rel') = 'same as') THEN 'different'
             ELSE 'rejected' END,
        kind,
        COALESCE(json_extract(target, '$.target.record'), json_extract(target, '$.target.thing'), json_extract(target, '$.thing'), json_extract(target, '$.target.edge'), json_extract(target, '$.edge')),
        made_at, 'pg_decisions'
      FROM pg_decisions WHERE undone_at IS NULL AND kind IN ('not_mine', 'reject', 'edge_remove', 'split')`);
  for (const t of REJECTABLE) {
    if (!tableExists(d, t)) continue;
    const cols = columnsOf(d, t);
    if (!cols.has('status') || !cols.has('deleted_at')) continue;
    const merged = cols.has('merged_into') ? ' AND merged_into IS NULL' : '';
    const decided = tableExists(d, 'pg_decisions')
      ? ` AND NOT EXISTS (SELECT 1 FROM pg_decisions x WHERE x.scope = ${t}.person_id AND x.kind = 'not_mine' AND x.undone_at IS NULL AND json_extract(x.target, '$.target.record') = '${t}:' || ${t}.id)`
      : '';
    parts.push(`SELECT 'row:${t}:' || id, person_id, 'rejected', '${t}', '${t}:' || id, updated_at, '${t}' FROM ${t} WHERE status = 'rejected' AND deleted_at IS NULL${merged}${decided}`);
  }
  return `CREATE VIEW negative_facts (id, person_id, kind, subject, ref, at, src) AS\n  ${parts.join('\n  UNION ALL ')}`;
}

/** Create or refresh the v3 objects. Idempotent; the view is rebuilt only when its SQL changed. */
export function ensureV3Objects(d: Conn) {
  d.execSync(RECORD_CODES_DDL);
  d.execSync(DECISIONS_DDL);
  const sql = negativeFactsSql(d);
  const have = d.getFirstSync<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'negative_facts'")?.sql;
  if (have !== sql) {
    d.execSync('DROP VIEW IF EXISTS negative_facts');
    d.execSync(sql);
  }
}

/** v2 → v3, in one transaction with the user_version bump (a crash leaves v2 and it runs again). */
export function migrateToV3(d: Conn) {
  d.withTransactionSync(() => {
    ensureV3Objects(d);
    d.execSync(`PRAGMA user_version = ${V3_VERSION}`);
  });
}

/* ----------------------------------------------------------------------------- idle-time care */

export type DbCare = {
  /** When the one-time switch to incremental auto-vacuum finished (ms), or why it is waiting. */
  vacuumedAt?: number;
  vacuumSkipped?: string;
  vacuumMs?: number;
  /** The last weekly integrity check. */
  checkedAt?: number;
  checkOk?: boolean;
  /** When the check failed: what SQLite said (first lines) and the name of the kept copy. */
  problem?: string;
  backup?: string | null;
  /** The person was told (once per problem). */
  told?: boolean;
};
export const CARE_KEY = 'db-care';
export const readCare = (d: Conn): DbCare => {
  try {
    return JSON.parse(d.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', CARE_KEY)?.value ?? '{}') as DbCare;
  } catch {
    return {};
  }
};
export const writeCare = (d: Conn, c: DbCare) => d.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', CARE_KEY, JSON.stringify(c));

const num = (d: Conn, pragma: string) => Number(Object.values(d.getFirstSync<Record<string, number>>(`PRAGMA ${pragma}`) ?? {})[0] ?? 0);
/** Size of the database in bytes (pages × page size; the WAL is not counted). */
export const dbBytes = (d: Conn) => num(d, 'page_count') * num(d, 'page_size');
/** 0 none, 1 full, 2 incremental. */
export const autoVacuumMode = (d: Conn) => num(d, 'auto_vacuum');
export const freePages = (d: Conn) => num(d, 'freelist_count');

/** Largest database switched in idle time (VACUUM rewrites the whole file; measured ~0.1 s/MB on a laptop). */
export const VACUUM_MAX_BYTES = 64 * 1024 * 1024;

/**
 * The one-time switch to incremental auto-vacuum. An existing file only changes mode with a VACUUM, which
 * rewrites it (still encrypted with the same key; secure_delete stays on). Only in idle time, only when the
 * file is small enough to finish quickly and the phone has room for the copy. Not inside a transaction.
 * Returns what happened, for the caller to log and keep in kv.
 */
export function switchToIncrementalVacuum(d: Conn, o: { freeBytes?: number | null } = {}): { done: boolean; ms?: number; why?: string } {
  if (autoVacuumMode(d) === 2) return { done: true, why: 'already' };
  const size = dbBytes(d);
  if (size > VACUUM_MAX_BYTES) return { done: false, why: `too big (${Math.round(size / 1048576)} MB)` };
  if (o.freeBytes != null && o.freeBytes < size * 2.5) return { done: false, why: 'not enough free space' };
  const t0 = Date.now();
  d.execSync('PRAGMA auto_vacuum = INCREMENTAL');
  d.execSync('VACUUM');
  return { done: autoVacuumMode(d) === 2, ms: Date.now() - t0 };
}

/** Give back free pages in small steps (incremental mode only). Returns the pages freed. */
export function incrementalVacuum(d: Conn, maxPages = 2000, minFree = 256): number {
  if (autoVacuumMode(d) !== 2) return 0;
  const before = freePages(d);
  if (before < minFree) return 0;
  d.execSync(`PRAGMA incremental_vacuum(${Math.max(1, maxPages | 0)})`);
  return before - freePages(d);
}

/** SQLite's quick_check: 'ok', or the problems it found (first few lines). */
export function quickCheck(d: Conn): { ok: boolean; lines: string[] } {
  const rows = d.getAllSync<Record<string, string>>('PRAGMA quick_check(20)');
  const lines = rows.map((r) => String(Object.values(r)[0] ?? ''));
  return { ok: lines.length === 1 && lines[0] === 'ok', lines };
}

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const checkDue = (c: DbCare, at = Date.now()) => !c.checkedAt || at - c.checkedAt >= WEEK_MS;

/** One "no" the person gave, from the negative_facts view (an undone decision is never in it). */
export type NegativeFact = {
  id: string;
  kind: 'none' | 'not_mine' | 'different' | 'rejected';
  /** What the "no" is about ("allergies" for a none answer, the record's table for a rejected row). */
  subject: string | null;
  ref: string | null;
  at: number | null;
  src: string;
};

/** Every "no" of one person, for the graph and the model on the phone. */
export const negativeFacts = (d: Conn, person: string): NegativeFact[] =>
  d.getAllSync<NegativeFact>('SELECT id, kind, subject, ref, at, src FROM negative_facts WHERE person_id = ? ORDER BY id', person);
