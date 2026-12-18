/**
 * The health graph on the phone, wired once (graph-db-v3.md WP6): the pocket-graph store, query layer,
 * decisions and history over the app's encrypted SQLite, with the health plug-in's hooks.
 *
 *   const g = await graphRuntime(personId);
 *   await g.query.neighbors(...);          // read
 *   await g.decisions.decide(personId, …);  // the person's choice; rebuilds that person
 *   await g.history.undoRun(runId);         // "Undo this file's additions"
 *   await g.sync('run:import-…');           // bring the person's graph up to date now
 *
 * Null on web (no database). One runtime per database; `sync` is per person.
 */
import { getDB } from '@/lib/db';
import { transaction } from '@/lib/repo/base';
import { expoSql, type ExpoDb } from '@/lib/pocket-graph-adapters/expo-sqlite';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import type { CompiledSchema } from '@/lib/pocket-graph/core/schema';
import type { ChangeCause } from '@/lib/pocket-graph/core/history';
import { createGraphQuery, type SqlGraphQuery } from '@/lib/pocket-graph/query';
import { createDecisions, type Decisions } from '@/lib/pocket-graph/decisions/api';
import { createHistory, type History } from '@/lib/pocket-graph/history/api';
import { whyOf } from '@/lib/pocket-graph/history/why';
import { graphStore } from '@/lib/pocket-graph/store';
import { healthSchema } from './schema';
import { healthIndexedProps } from './indexed';
import { healthDecisionHooks } from './decisions';
import { healthEvidence, healthRunRecords } from './history';

export type GraphRuntime = {
  sql: Sql;
  query: SqlGraphQuery;
  decisions: Decisions;
  history: History;
  schema: CompiledSchema;
  /** Bring this person's graph up to date now (decisions and history pass their cause for the change log). */
  sync(cause?: ChangeCause): Promise<boolean>;
};

type Core = Omit<GraphRuntime, 'sync'>;
let core: { db: object; core: Promise<Core> } | null = null;

/** The rebuild the decisions and history use: set by kb/phone.ts (which owns building), so there is no import cycle. */
let rebuildHook: ((scope: string, cause?: ChangeCause) => Promise<boolean>) | null = null;
export function setGraphRebuild(f: (scope: string, cause?: ChangeCause) => Promise<boolean>) {
  rebuildHook = f;
}
const rebuild = (scope: string, cause?: ChangeCause): Promise<boolean> => {
  if (!rebuildHook) {
    // A screen may reach the runtime before anything loaded kb/phone.ts: loading it registers the hook.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require('@/lib/kb/phone') as typeof import('@/lib/kb/phone')).registerGraphRebuild();
    } catch {}
  }
  return rebuildHook ? rebuildHook(scope, cause) : Promise.resolve(false);
};

const sqlOf = new WeakMap<object, Sql>();
/** The phone database as pocket-graph's Sql: writes go through the records' write queue. Null on web. */
export function graphSql(): Sql | null {
  const d = getDB();
  if (!d) return null;
  let s = sqlOf.get(d);
  if (!s) sqlOf.set(d, (s = expoSql(d as unknown as ExpoDb, transaction)));
  return s;
}

async function makeCore(sql: Sql): Promise<Core> {
  await graphStore(sql, { indexedProps: healthIndexedProps() }).ensure();
  const schema = healthSchema();
  const evidence = healthEvidence(sql);
  const query = createGraphQuery(sql, { indexedProps: healthIndexedProps(), why: (id, a) => whyOf(sql, id, a, { evidence }) });
  const kindOf = async (scope: string, key: string) =>
    (await sql.all<{ kind: string }>('SELECT kind FROM pg_nodes WHERE (scope = ? OR scope IS NULL) AND key = ? LIMIT 1', scope, key))[0]?.kind;
  const decisions = createDecisions({ sql, schema, kindOf, ...healthDecisionHooks({ sql }), rebuild: (scope, cause) => rebuild(scope, cause) });
  const history = createHistory({ sql, decisions, removeRunRecords: healthRunRecords(sql), rebuild: (scope) => rebuild(scope) });
  return { sql, query, decisions, history, schema };
}

/** The graph runtime for one person (the database is shared; `sync` rebuilds this person). */
export async function graphRuntime(personId: string): Promise<GraphRuntime> {
  const sql = graphSql();
  if (!sql) throw new Error('graphRuntime: no database on this platform');
  const d = getDB()!;
  if (core?.db !== d) core = { db: d, core: makeCore(sql) };
  const c = await core.core.catch((e) => {
    core = null;
    throw e;
  });
  return { ...c, sync: (cause) => rebuild(personId, cause) };
}
