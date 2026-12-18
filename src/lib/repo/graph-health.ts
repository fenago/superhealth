/**
 * The counts behind the graph health numbers (graph/health.ts), for one person, read straight from SQLite.
 * Sync over one connection so the phone (graphHealthOf) and scripts/graph-health-selftest.ts share it.
 */
import { CODED_TABLES, isCodable } from '@/lib/codes';
import { graphHealth, type GraphHealth, type GraphHealthCounts } from '@/lib/graph/health';
import { SOFT_DELETE_TABLES } from '@/lib/repo/schema';

type Conn = import('expo-sqlite').SQLiteDatabase;

const hasTable = (d: Conn, t: string) => !!d.getFirstSync("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?", t);
const colsOf = (d: Conn, t: string) => new Set(d.getAllSync<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name));
const one = (d: Conn, sql: string, ...p: (string | number)[]) => Number(d.getFirstSync<{ n: number }>(sql, ...p)?.n ?? 0);
/** Sources that are the person (or their own health app) saying it: a source in themselves. */
const SELF = "('typed', 'interview', 'healthkit')";

export function graphHealthCounts(d: Conn, person: string): GraphHealthCounts {
  let records = 0;
  let sourced = 0;
  const prov = hasTable(d, 'provenance');
  for (const t of SOFT_DELETE_TABLES) {
    if (t === 'graph_links' || !hasTable(d, t)) continue;
    const cols = colsOf(d, t);
    const live = `person_id = ? AND deleted_at IS NULL${cols.has('status') ? " AND status != 'rejected'" : ''}${cols.has('merged_into') ? ' AND merged_into IS NULL' : ''}`;
    records += one(d, `SELECT count(*) AS n FROM ${t} WHERE ${live}`, person);
    const src = [`source IN ${SELF}`, 'source_ref IS NOT NULL'];
    if (cols.has('source_detail')) src.push("source_detail IN ('health_connect', 'said', 'edited')");
    if (prov) src.push(`EXISTS (SELECT 1 FROM provenance pv WHERE pv.entity_table = '${t}' AND pv.entity_id = ${t}.id)`);
    sourced += one(d, `SELECT count(*) AS n FROM ${t} WHERE ${live} AND (${src.join(' OR ')})`, person);
  }
  let codable = 0;
  let coded = 0;
  const codes = hasTable(d, 'record_codes');
  for (const t of CODED_TABLES) {
    if (!hasTable(d, t)) continue;
    const cols = colsOf(d, t);
    const rows = d.getAllSync<Record<string, unknown>>(
      `SELECT id, ${cols.has('category') ? 'category' : 'NULL AS category'}, ${cols.has('kind') ? 'kind' : 'NULL AS kind'}${codes ? `, EXISTS (SELECT 1 FROM record_codes rc WHERE rc.entity_table = '${t}' AND rc.entity_id = ${t}.id) AS has_code` : ', 0 AS has_code'}
         FROM ${t} WHERE person_id = ? AND deleted_at IS NULL${cols.has('status') ? " AND status != 'rejected'" : ''}${cols.has('merged_into') ? ' AND merged_into IS NULL' : ''}`,
      person,
    );
    for (const r of rows) {
      if (!isCodable(t, r)) continue;
      codable++;
      if (Number(r.has_code)) coded++;
    }
  }
  const pg = hasTable(d, 'pg_nodes') && hasTable(d, 'pg_edges');
  const graphRecords = pg ? one(d, "SELECT count(*) AS n FROM pg_nodes WHERE scope = ? AND layer = 'record'", person) : 0;
  const unlinked = pg
    ? one(
        d,
        `SELECT count(*) AS n FROM pg_nodes n WHERE n.scope = ? AND n.layer = 'record'
           AND NOT EXISTS (SELECT 1 FROM pg_edges e WHERE e.scope = n.scope AND e.a = n.id)
           AND NOT EXISTS (SELECT 1 FROM pg_edges e WHERE e.scope = n.scope AND e.b = n.id)`,
        person,
      )
    : 0;
  // Waiting = a suggested "same as" link the person hasn't answered (graph-tools backend, check 'duplicates').
  const duplicates = pg ? one(d, "SELECT count(*) AS n FROM pg_edges WHERE scope = ? AND rel = 'same as' AND suggested = 1", person) : 0;
  const negatives = hasTable(d, 'negative_facts') ? one(d, 'SELECT count(*) AS n FROM negative_facts WHERE person_id = ?', person) : 0;
  return { records, sourced, codable, coded, graphRecords, unlinked, duplicates, negatives };
}

/** The numbers for "Check my graph" (on the phone). Null on web or before the database opens. */
export async function graphHealthOf(person: string): Promise<GraphHealth | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getDB } = require('@/lib/db') as typeof import('@/lib/db');
  let d: Conn | null = null;
  try {
    d = getDB();
  } catch {
    return null;
  }
  if (!d) return null;
  const db = d;
  // Runs after the app's queued writes, so the numbers include what was just saved.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { serialWrite } = require('@/lib/db') as typeof import('@/lib/db');
  return serialWrite(async () => graphHealth(graphHealthCounts(db, person)));
}
