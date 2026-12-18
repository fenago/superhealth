/**
 * The one place the app gets the person's health graph (graph-db-v3.md §2, WP6).
 *
 * - `liveGraph(person)`: the graph runtime (health-graph/runtime.ts: query, decisions, history, sql) with
 *   that person's graph brought up to date first (kb/phone.ts ensurePersonKb builds pg_* from the records;
 *   waits at most `waitMs`, then reads what is there). Null on web (no database).
 * - `graphQuery()`: a GraphQuery (plus the passage reads the screens use) whose every call goes through
 *   `liveGraph(ask.scope)`. On web every call returns nothing.
 * - `useGraph()`: that query and who is asking: the active person, read on this phone only ('device').
 *
 * Everything under src/components/graph-ui, src/lib/graph-ui and src/lib/graph-tools reads the graph here,
 * never the tables.
 */
import { useMemo } from 'react';

import { graphRuntime, graphSql, type GraphRuntime } from '@/lib/health-graph/runtime';
import { ensurePersonKb } from '@/lib/kb/phone';
import type { Ask, GraphQuery } from '@/lib/pocket-graph/core/query';
import type { Why } from '@/lib/pocket-graph/core/history';
import type { PassageQuery } from '@/lib/pocket-graph/query';
import { onDataChanged } from '@/lib/repo/base';
import { usePeople } from '@/lib/people';

/** The query the screens use: the GraphQuery contract and the passage reads (pg_mentions, own text). */
export type LiveQuery = GraphQuery & PassageQuery;

const ready = new Map<string, Promise<void>>();
// A saved record changes the graph: the next read brings it up to date again.
onDataChanged(() => ready.clear());

/** Forget that a person's graph was up to date (after a decision or an import, so the next read rebuilds). */
export function forgetGraphReady(person?: string) {
  if (person) ready.delete(person);
  else ready.clear();
}

/** The graph runtime with this person's graph up to date (at most `waitMs` waited). Null on web. */
export async function liveGraph(person: string | null | undefined, waitMs = 4000): Promise<GraphRuntime | null> {
  if (!person || !graphSql()) return null;
  let r = ready.get(person);
  if (!r) {
    r = Promise.race([ensurePersonKb(person).then(() => undefined), new Promise<void>((res) => setTimeout(res, waitMs))]).catch(() => {
      ready.delete(person);
    });
    ready.set(person, r);
  }
  await r;
  return graphRuntime(person).catch(() => null);
}

const via = async <T>(a: Ask, empty: T, f: (q: GraphRuntime['query']) => Promise<T>): Promise<T> => {
  const rt = await liveGraph(a.scope);
  return rt ? f(rt.query) : empty;
};

const NO_WHY = (id: string): Why => ({ id, steps: [] });

const live: LiveQuery = {
  node: (id, a) => via(a, null, (q) => q.node(id, a)),
  nodes: (f, a) => via(a, [], (q) => q.nodes(f, a)),
  findByName: (text, f, a) => via(a, [], (q) => q.findByName(text, f, a)),
  neighbors: (ids, f, a) => via(a, [], (q) => q.neighbors(ids, f, a)),
  path: (x, y, o, a) => via(a, null, (q) => q.path(x, y, o, a)),
  paths: (x, y, o, a) => via(a, [], (q) => q.paths(x, y, o, a)),
  match: (p, a) => via(a, [], (q) => q.match(p, a)),
  series: (thing, o, a) =>
    via(a, { thing, field: o.field ?? 'value', unit: null, n: 0, first: null, last: null, min: null, max: null, change: null, perYear: null, outOfRange: 0, points: [], others: [] }, (q) => q.series(thing, o, a)),
  proofOf: (edgeId, a) => via(a, [], (q) => q.proofOf(edgeId, a)),
  passage: (id, a) => via(a, null, (q) => q.passage(id, a)),
  why: (id, a) => via(a, NO_WHY(id), (q) => q.why(id, a)),
  passagesOf: (ids, o, a) => via(a, [], (q) => q.passagesOf(ids, o, a)),
  namedIn: (ids, f, a) => via(a, [], (q) => q.namedIn(ids, f, a)),
  textSearch: (match, a, limit) => via(a, [], (q) => q.textSearch(match, a, limit)),
  recordRows: (things, o, a) => via(a, [], (q) => q.recordRows(things, o, a)),
};

/** The query layer the screens use. */
export function graphQuery(): LiveQuery {
  return live;
}

/** The query layer and who is asking: the active person, read on this phone only ('device'). */
export function useGraph(): { q: LiveQuery; ask: Ask } {
  const { active } = usePeople();
  return useMemo(() => ({ q: graphQuery(), ask: { scope: active, audience: 'device' } }), [active]);
}
