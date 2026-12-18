/**
 * The knowledge base's tables are now the pocket-graph's pg_* tables (docs/architecture/graph-db-v3.md §1a,
 * pocket-graph/store/ddl.ts). They live in the same encrypted SQLite database as the records and are built
 * from them. This file keeps the older names for one release.
 *
 * `Sql` is the small database interface the graph uses, so the same code runs on the phone (expo-sqlite,
 * SQLCipher) and in the Mac tests (bun:sqlite).
 */
import { graphStore, vectorGen } from '@/lib/pocket-graph/store';
import { healthIndexedProps } from '@/lib/health-graph/indexed';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { dropSelfLearn } from '@/lib/health-graph/self-learn';

export type { Bind, Sql } from '@/lib/pocket-graph/core/sql';

/** The store with the health schema's indexed props (every health caller uses this one, so ensure makes them). */
export const healthStore = (sql: Sql) => graphStore(sql, { indexedProps: healthIndexedProps() });

/** Bumped whenever pg_vectors is written or emptied, so search's in-memory copy of the vectors is redone. */
export const kbVectorGen = vectorGen;

/** Create the tables (and move the older kb_vectors into pg_vectors, once). */
export async function ensureKb(sql: Sql) {
  await healthStore(sql).ensure();
}

/** Forget one person's graph, vectors, decisions and history (when their records are erased). */
export async function dropPerson(sql: Sql, person: string) {
  await healthStore(sql).dropScope(person);
  // What the self-learning loops learned about them (health-graph/self-learn.ts) goes with it.
  await dropSelfLearn(sql, person);
}
