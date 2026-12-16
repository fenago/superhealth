/**
 * Graph v3 on the phone (WP6a), on the app's real schema with synthetic rows:
 * - old person-made graph_links move into edge_add decisions once, with a count check, and the build applies them;
 * - the old kb_* tables are dropped only after a good pg build (kb_vectors is kept: it was renamed);
 * - a plain rebuild logs ids only, a decision's rebuild keeps before/after (keepsBodies in syncGraph);
 * - the shared library graph saves under scope null, once per content;
 * - the weekly purge runs at most once a week.
 *
 *   bun scripts/graph-v3-migrate-selftest.ts
 */
import { createDecisions } from '@/lib/pocket-graph/decisions';
import { createHistory } from '@/lib/pocket-graph/history';
import { healthDecisionHooks } from '@/lib/health-graph/decisions';
import { healthRunRecords } from '@/lib/health-graph/history';
import { approvedGraph } from '@/lib/health-graph/approved';
import { dropOldKb, isGraphV3, moveOldLinks, oldPersonLinks, purgeWeekly } from '@/lib/health-graph/migrate';
import { healthStore } from '@/lib/kb/store';
import { syncKb } from '@/lib/kb/write';
import { appDb } from './pg-lane-c/app-db';
import type { ChangeCause } from '@/lib/pocket-graph/core/history';
import type { Snapshot } from '@/lib/graph/points';
import type { Sql } from '@/lib/pocket-graph/core/sql';

/** The rows the graph reads, for one person (as graph/store.ts loadSnapshot does on the phone). */
async function loadSnapshotFrom(sql: Sql, person: string): Promise<Snapshot> {
  const snap: Snapshot = { people: await sql.all('SELECT * FROM people WHERE id = ?', person) };
  for (const t of ['medications', 'conditions', 'graph_links', 'provenance', 'documents']) snap[t] = await sql.all(`SELECT * FROM ${t} WHERE person_id = ?`, person);
  return snap;
}

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: boolean, name: string) => {
  if (c) pass++;
  else {
    fail++;
    console.log('✗', name);
  }
};
const t0 = performance.now();
const P = 'pz';
const { sql } = appDb(P);
const T = 1_760_000_000_000;
const run = (q: string, ...p: (string | number | null)[]) => sql.run(q, ...p);
await run("INSERT INTO medications (id, person_id, raw_text, display, status, source, created_at, updated_at) VALUES ('m1', ?, 'Metformin 500 mg', 'Metformin 500 mg', 'confirmed', 'photo', ?, ?)", P, T, T);
await run("INSERT INTO conditions (id, person_id, label, category, created_at, updated_at) VALUES ('c1', ?, 'Type 2 diabetes', 'condition', ?, ?)", P, T, T);
await run("INSERT INTO conditions (id, person_id, label, category, created_at, updated_at) VALUES ('c2', ?, 'High blood pressure', 'condition', ?, ?)", P, T, T);
const link = (id: string, a: string, rel: string, b: string, by: string, deleted: number | null = null) =>
  run('INSERT INTO graph_links (id, person_id, a_ref, rel, b_ref, made_by, status, source, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, P, a, rel, b, by, 'confirmed', 'test', T, T, deleted);
await link('l1', 'medications:m1', 'for', 'conditions:c1', 'person');
await link('l2', 'medications:m1', 'for', 'conditions:c2', 'person');
await link('l3', 'medications:m1', 'for', 'conditions:c1', 'person'); // the same link twice: one decision
await link('l4', 'medications:m1', 'for', 'conditions:c2', 'builder'); // not the person's
await link('l5', 'medications:m1', 'about', 'conditions:c1', 'person', T); // deleted
// Old knowledge-base tables, as an older build left them.
await sql.exec('CREATE TABLE IF NOT EXISTS kb_sources (id TEXT); CREATE TABLE IF NOT EXISTS kb_meta (person_id TEXT); CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(text);');

const store = healthStore(sql);
await store.ensure();
let decisions: ReturnType<typeof createDecisions>;
const causes: ChangeCause[] = [];
const rebuild = async (scope: string, cause?: ChangeCause) => {
  causes.push(cause ?? 'run:none');
  const snap = await loadSnapshotFrom(sql, scope);
  await syncKb(sql, snap, scope, { decisions: await decisions.active(scope), cause });
  return true;
};
decisions = createDecisions({ sql, ...healthDecisionHooks({ sql }), rebuild: (s, c) => rebuild(s, c) });
const history = createHistory({ sql, decisions, removeRunRecords: healthRunRecords(sql), rebuild: (s) => rebuild(s) });

// A first plain build, as a 'build' run: change rows keep ids only.
const b1 = await history.startRun({ scope: P, kind: 'build', name: 'build', version: null, model: null });
await rebuild(P, `run:${b1.id}`);
await history.finishRun(b1.id);
const plainRows = await sql.all<{ n: number; bodies: number }>('SELECT count(*) AS n, sum(after IS NOT NULL) AS bodies FROM pg_changes WHERE cause = ?', `run:${b1.id}`);
ok(plainRows[0].n > 0 && !plainRows[0].bodies, `a plain rebuild logs ids only (${plainRows[0].n} rows, ${plainRows[0].bodies} with bodies)`);

// The move.
const want = await oldPersonLinks(sql, P);
ok(want.length === 2, `two person-made links to move (one duplicate, one builder-made and one deleted left out): ${want.length}`);
ok(!(await isGraphV3(sql, P)), 'not v3 before the move');
const m = await moveOldLinks(sql, decisions, P);
ok(m.moved === 2 && (await isGraphV3(sql, P)), `moved 2 and flagged (${m.moved})`);
const mig = (await decisions.list(P)).filter((d) => d.made_by === 'migrated');
ok(mig.length === 2 && mig.every((d) => d.kind === 'edge_add'), 'two migrated edge_add decisions');
ok(causes.some((c) => c.startsWith('decision:')), 'decideMany rebuilt the person with a decision cause');
const decRows = await sql.all<{ n: number }>("SELECT count(*) AS n FROM pg_changes WHERE cause LIKE 'decision:%' AND (after IS NOT NULL OR before IS NOT NULL)");
ok(decRows[0].n > 0, `a decision's rebuild keeps before/after (${decRows[0].n})`);
const things = await sql.all<{ a: string; b: string }>(
  "SELECT na.key AS a, nb.key AS b FROM pg_edges e JOIN pg_nodes na ON na.id = e.a JOIN pg_nodes nb ON nb.id = e.b WHERE e.scope = ? AND e.rel = 'for' AND e.origin LIKE 'decision:%'",
  P,
);
ok(things.length >= 2, `the build applies the moved links (${things.map((t) => `${t.a}→${t.b}`).join(', ')})`);
const again = await moveOldLinks(sql, decisions, P);
ok(again.skipped === 'done' && (await decisions.list(P)).filter((d) => d.made_by === 'migrated').length === 2, 'a second move does nothing');

// A failed count check marks nothing.
{
  const { sql: s2 } = appDb('q');
  await s2.run('INSERT INTO graph_links (id, person_id, a_ref, rel, b_ref, made_by, status, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', 'x1', 'q', 'medications:z', 'for', 'conditions:y', 'person', 'confirmed', 't', T, T);
  await healthStore(s2).ensure();
  const liar = { list: async () => [], decideMany: async () => ({ ids: [], rebuilt: false }) };
  let threw = false;
  try {
    await moveOldLinks(s2, liar, 'q');
  } catch {
    threw = true;
  }
  ok(threw && !(await isGraphV3(s2, 'q')), 'a count mismatch throws and leaves the person not moved');
}

// kb_* dropped only after a good build; kb_vectors would be kept.
ok((await dropOldKb(sql, false)) === 0, 'no drop before a good build');
const before = await sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'kb%'");
const n = await dropOldKb(sql, true);
const after = await sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'kb\\_%' ESCAPE '\\'");
ok(before.length >= 3 && n >= 3 && after.length === 0, `old kb tables dropped (${before.length} → ${after.map((r) => r.name)})`);
ok((await dropOldKb(sql, true)) === 0, 'dropped once');

// The shared library graph, scope null.
const g = approvedGraph();
ok(await store.saveShared(g, 'sig1'), 'shared graph saved');
const shared = await sql.all<{ n: number }>('SELECT count(*) AS n FROM pg_nodes WHERE scope IS NULL');
ok(shared[0].n === g.nodes.length && g.nodes.length > 0, `all ${g.nodes.length} library nodes under scope null (${shared[0].n})`);
ok(!(await store.saveShared(g, 'sig1')), 'not saved again when the same');
ok((await sql.all<{ n: number }>('SELECT count(*) AS n FROM pg_nodes WHERE scope = ?', P))[0].n > 0, "the person's graph is untouched");

// Weekly purge.
let purged = 0;
const h = { purge: async () => ++purged };
await purgeWeekly(sql, h, T);
await purgeWeekly(sql, h, T + 86_400_000);
await purgeWeekly(sql, h, T + 8 * 86_400_000);
ok(purged === 2, `purge ran twice in 8 days (${purged})`);

console.log(`graph-v3-migrate-selftest: ${pass} passed, ${fail} failed (${(performance.now() - t0).toFixed(0)} ms)`);
if (fail) process.exit(1);
