/**
 * The pg_* graph for the query-layer and planner self-tests (graph-db-v3.md §1a). SYNTHETIC DATA ONLY: the
 * made-up test person of scripts/kb-testset, optionally scaled (scripts/kb-scale/generate.ts).
 *
 * The graph is built by the real store (pocket-graph/store syncGraph with the health plug-in), then the query
 * layer's own indexes are added (QUERY_INDEXES, and an expression index per indexed prop), as the store's
 * `ensure` must do once WP6 wires them. `kb: true` also writes the older kb_* tables (search.ts reads pg_* now).
 */
import { buildKb } from '@/lib/kb/build';
import { writeKb } from '@/lib/kb/write';
import type { Snapshot } from '@/lib/graph/points';
import { graphStore, syncGraph } from '@/lib/pocket-graph/store';
import { healthPlugin } from '@/lib/health-graph/plugin';
import { QUERY_INDEXES, propIndexes } from '@/lib/pocket-graph/query';
import { bunSql } from '../kb/bun-sql';

type DB = ReturnType<typeof bunSql>;

/** Props the fixture marks indexed (the health schema's indexed props, once WP2 marks them). */
export const FIXTURE_INDEXED_PROPS = ['flag', 'status'];

/** A database with the test set (or a scaled copy) in pg_* (and kb_* when asked). `buildMs`: the pg_* build. */
export async function fixtureDb(snap: Snapshot, people: string[], o: { path?: string; kb?: boolean } = {}): Promise<DB & { buildMs: number }> {
  const db = bunSql(o.path);
  if (o.kb) for (const p of people) await writeKb(db, buildKb(snap, p));
  const t0 = performance.now();
  const store = graphStore(db);
  for (const p of people) await syncGraph(store, healthPlugin, snap, p);
  const buildMs = performance.now() - t0;
  for (const s of [...QUERY_INDEXES, ...propIndexes(FIXTURE_INDEXED_PROPS)]) await db.exec(s);
  return Object.assign(db, { buildMs });
}
