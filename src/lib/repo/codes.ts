/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Standard codes on records (record_codes, schema v3; the codes themselves come from lib/codes.ts).
 *
 * - Write time: every add/update of a coded table recomputes that row's codes (repo/base.ts calls codeRow).
 * - Backfill: one pass over the existing rows, once (kv 'codes-backfill' = the dictionary stamp), in idle time.
 *   A new dictionary stamp runs it again, so rows typed before a list grew get their codes. Later idle passes
 *   only look at rows changed since the last pass (writes that skipped the repos).
 * - Codes of a row that changed are replaced; codes of rows that are gone are removed with the purge.
 */
import { CODED_TABLES, codesFor } from '@/lib/codes';
import { stableHash } from '@/lib/repo/schema';
import { CONDITION_CODES, CVX_CODES, FAMILY_HISTORY_ICD10, RXNORM_IN, VITAL_LOINC } from '@/data/codes';

type Conn = import('expo-sqlite').SQLiteDatabase;
type Row = Record<string, any>;

/** Changes when any bundled list changes, so the backfill runs again for the new names. */
export const CODES_STAMP = stableHash(JSON.stringify([RXNORM_IN, CONDITION_CODES, FAMILY_HISTORY_ICD10, CVX_CODES, VITAL_LOINC, 3]));
export const CODES_KEY = 'codes-backfill';
export const CODES_AT_KEY = 'codes-backfill-at';

const hasTable = (d: Conn, t: string) => !!d.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", t);

/** Replace one row's codes (sync; inside the caller's transaction when there is one). */
export function setCodes(d: Conn, table: string, r: Row) {
  d.runSync('DELETE FROM record_codes WHERE entity_table = ? AND entity_id = ?', table, String(r.id));
  if (r.deleted_at) return;
  const t = Date.now();
  for (const c of codesFor(table, r))
    d.runSync(
      'INSERT OR IGNORE INTO record_codes (person_id, entity_table, entity_id, system, code, display, how, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      String(r.person_id),
      table,
      String(r.id),
      c.system,
      c.code,
      c.display ? String(c.display).slice(0, 120) : null,
      c.how,
      t,
    );
}

/** Code every row of the coded tables (one transaction per table). Returns rows looked at and rows coded. */
export function backfillCodes(d: Conn, o: { force?: boolean; at?: number } = {}): { rows: number; coded: number; ran: boolean; full: boolean } {
  if (!hasTable(d, 'record_codes')) return { rows: 0, coded: 0, ran: false, full: false };
  const at = o.at ?? Date.now();
  // Same lists as last time: only rows changed since then (writes that skipped the repos: decisions, merges).
  const full = o.force || d.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', CODES_KEY)?.value !== CODES_STAMP;
  const since = full ? 0 : Number(d.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', CODES_AT_KEY)?.value ?? 0);
  let rows = 0;
  for (const t of CODED_TABLES) {
    if (!hasTable(d, t)) continue;
    const list = d.getAllSync<Row>(`SELECT * FROM ${t} WHERE ${full ? 'deleted_at IS NULL' : 'updated_at >= ?'}`, ...(full ? [] : [since]));
    rows += list.length;
    d.withTransactionSync(() => {
      for (const r of list) setCodes(d, t, r);
    });
  }
  const coded = d.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM (SELECT DISTINCT entity_table, entity_id FROM record_codes)')?.n ?? 0;
  d.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', CODES_KEY, CODES_STAMP);
  d.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', CODES_AT_KEY, String(at));
  return { rows, coded, ran: true, full: !!full };
}

/** Remove codes whose row no longer exists (after the purge). */
export function pruneCodes(d: Conn) {
  if (!hasTable(d, 'record_codes')) return;
  for (const t of CODED_TABLES)
    if (hasTable(d, t)) d.runSync(`DELETE FROM record_codes WHERE entity_table = ? AND entity_id NOT IN (SELECT id FROM ${t} WHERE deleted_at IS NULL)`, t);
}

/**
 * Write-time hook for repo/base.ts: recompute the codes of one row after it was added or changed. Async, on the
 * app's write queue; never throws (a code must never block a save).
 */
export async function codeRow(table: string, id: string): Promise<void> {
  if (!(CODED_TABLES as readonly string[]).includes(table)) return;
  try {
    const { db, write } = require('@/lib/repo/base') as typeof import('@/lib/repo/base');
    const r = await db().getFirstAsync<Row>(`SELECT * FROM ${table} WHERE id = ?`, id);
    // Gone ("Forget this"): its codes go too.
    if (!r) await write(async () => db().runSync('DELETE FROM record_codes WHERE entity_table = ? AND entity_id = ?', table, id));
    else await write(async () => setCodes(db(), table, r));
  } catch (e) {
    console.warn('codes', e);
  }
}

export type CodeRow = { entity_table: string; entity_id: string; system: string; code: string; display: string | null; how: string };
/** One person's codes, for the graph snapshot and the model (graph/store.ts attaches them to rows as `_codes`). */
export async function codesOf(personId: string): Promise<CodeRow[]> {
  const { query } = require('@/lib/db') as typeof import('@/lib/db');
  return query<CodeRow>('SELECT entity_table, entity_id, system, code, display, how FROM record_codes WHERE person_id = ?', personId).catch(() => []);
}
