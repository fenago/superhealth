/**
 * Graph database v3, lane WP4: runs, the change log, "why is this here?", undo of a whole run, retention
 * (docs/architecture/graph-db-v3.md §5). Run: bun scripts/pg-history-selftest.ts
 *
 * On the app's real schema (bun:sqlite) with lane A's graph store:
 * 1. why(): a record node → its row, the file, page, words, reader and the run that saved it; a thing → its
 *    records; an AI edge → its origin, proof and run; a person's decision shows up; 'cloud' gets nothing of a
 *    sensitive edge and no proof from a sensitive passage. whyLines turns steps into plain lines.
 * 2. undoRun of an AI run: its edge and thing get reject decisions and stay gone after a full rebuild; its
 *    pending suggestions too.
 * 3. undoRun of a reader run: rows it saved are soft-deleted, a row the person edited is kept (and listed), a
 *    row another source also saved is kept.
 * 4. purge: plain rebuild rows go after 30 days, reader/AI/decision rows after 365, the per-scope cap removes
 *    rebuild rows first, decisions are never purged.
 * Synthetic data only.
 */
import { edgeId, nodeId, RETENTION, type DerivedGraph, type GEdge, type GNode, type Origin } from '@/lib/pocket-graph/core';
import { applyDecisions, contentHash, createDecisions } from '@/lib/pocket-graph/decisions';
import { createHistory, keepsBodies, whyOf } from '@/lib/pocket-graph/history';
import { graphStore } from '@/lib/pocket-graph/store';
import { healthEvidence, healthRunRecords, whyLines } from '@/lib/health-graph/history';
import { healthDecisionHooks } from '@/lib/health-graph/decisions';
import { appDb } from './pg-lane-c/app-db';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: boolean, name: string, detail?: unknown) => {
  if (c) pass++;
  else {
    fail++;
    console.log('✗', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 500));
  }
};

const P = 'pz';
const DAY = 86_400_000;
const T0 = 1_760_000_000_000;
let clock = T0;
const now = () => clock;
const { sql } = appDb(P);
const store = graphStore(sql);
await store.ensure();

// ---------- app rows: a scanned file read by a reader run ----------
const run = (q: string, ...p: (string | number | null)[]) => sql.run(q, ...p);
await run("INSERT INTO documents (id, person_id, kind, file_path, created_at, updated_at) VALUES ('doc1', ?, 'other', 'x.pdf', ?, ?)", P, T0, T0);
await run("INSERT INTO documents (id, person_id, kind, file_path, created_at, updated_at) VALUES ('doc2', ?, 'other', 'y.pdf', ?, ?)", P, T0, T0);
const med = (id: string, text: string) => run("INSERT INTO medications (id, person_id, raw_text, status, source, created_at, updated_at) VALUES (?, ?, ?, 'confirmed', 'photo', ?, ?)", id, P, text, T0, T0);
await med('m1', 'Testamol 5 mg');
await med('m2', 'Examplin 10 mg');
await med('m3', 'Samplorin 20 mg');
const prov = (id: string, ent: string, runId: string | null, doc: string, quote: string, ref: string | null) =>
  run(
    "INSERT INTO provenance (id, person_id, entity_table, entity_id, document_id, ref, quote, extractor, decision, created_at, run_id) VALUES (?, ?, 'medications', ?, ?, ?, ?, 'parser', 'confirmed', ?, ?)",
    id,
    P,
    ent,
    doc,
    ref,
    quote,
    T0,
    runId,
  );

const hist = createHistory({ sql, now, removeRunRecords: healthRunRecords(sql, { now }) });
const reader = await hist.startRun({ scope: P, kind: 'reader', name: 'label-reader', version: '3', model: null });
await prov('pv1', 'm1', reader.id, 'doc1', 'Testamol 5 mg take one daily', 'doc1#p2');
await prov('pv2', 'm2', reader.id, 'doc1', 'Examplin 10 mg', 'doc1#p2');
await prov('pv3', 'm3', reader.id, 'doc1', 'Samplorin 20 mg', null);
await prov('pv4', 'm3', null, 'doc2', 'Samplorin 20 mg (second file)', null); // also saved from another file
await hist.finishRun(reader.id, { added: 3 });
ok((await hist.run(reader.id))?.finished_at === T0 && (await hist.runs(P, { kind: 'reader' })).length === 1, 'runs: start, finish, list');

// ---------- the derivation for this test: rows → graph, + AI items of a run, + decisions ----------
let aiRun: string | null = null;
const thing = (key: string, kind: string, name: string, origin: Origin = 'rule:things', run_id: string | null = null): GNode => ({
  id: nodeId(P, 'thing', key),
  scope: P,
  layer: 'thing',
  kind,
  key,
  name,
  code_system: null,
  code: null,
  state: 'current',
  first_on: null,
  last_on: null,
  ended: null,
  sensitive: false,
  suggested: origin.startsWith('ai:'),
  props: {},
  origin,
  run_id,
  h: '',
  updated_at: 1,
});
const edge = (a: string, rel: string, b: string, origin: Origin, extra: Partial<GEdge> = {}): GEdge => ({
  id: edgeId(a, rel, b),
  scope: P,
  a,
  rel,
  b,
  confidence: 1,
  weight: 1,
  suggested: false,
  valid_from: null,
  valid_until: null,
  last_seen: null,
  sensitive: false,
  origin,
  run_id: null,
  h: '',
  updated_at: 1,
  ...extra,
});
async function derive(): Promise<DerivedGraph> {
  const rows = await sql.all<{ id: string; raw_text: string }>("SELECT id, raw_text FROM medications WHERE person_id = ? AND deleted_at IS NULL AND status != 'rejected' ORDER BY id", P);
  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  for (const r of rows) {
    const rec: GNode = { ...thing(`medications:${r.id}`, 'medicine', r.raw_text, `record:medications:${r.id}`), id: nodeId(P, 'record', `medications:${r.id}`), layer: 'record', suggested: false };
    const t = thing(`med:${r.raw_text.split(' ')[0].toLowerCase()}`, 'medicine', r.raw_text.split(' ')[0]);
    nodes.push(rec, t);
    edges.push(edge(rec.id, 'is', t.id, `record:medications:${r.id}`));
  }
  const cond = thing('cond:sugar', 'condition', 'High sugar');
  const src: GNode = { ...thing('documents:doc1', 'document', 'Scan'), id: nodeId(P, 'source', 'documents:doc1'), layer: 'source', sensitive: true };
  nodes.push(cond, src);
  const passages = [{ id: 's:documents:doc1#0', source_id: src.id, scope: P, n: 0, page: 2, start: 0, end: 40, on_date: null, text: 'Testamol for high sugar, said the note.', heading: null, sensitive: true, h: 'p1' }];
  const proofs = [];
  if (aiRun) {
    const tm = nodeId(P, 'thing', 'med:testamol');
    if (nodes.some((n) => n.id === tm)) {
      const e = edge(tm, 'for', cond.id, `ai:gemma4-e4b@r1` as Origin, { suggested: true, confidence: 0.6, run_id: aiRun, sensitive: true });
      edges.push(e);
      proofs.push({ edge_id: e.id, passage_id: passages[0].id, quote: 'Testamol for high sugar' });
    }
    nodes.push(thing('name:sugar clinic', 'clinic', 'Sugar clinic', 'ai:gemma4-e4b@r1' as Origin, aiRun));
    const open = edge(tm, 'for', nodeId(P, 'thing', 'name:sugar clinic'), 'ai:gemma4-e4b@r1' as Origin, { suggested: true, confidence: 0.5, run_id: aiRun });
    edges.push(open);
  }
  for (const n of nodes) n.h = contentHash(n);
  for (const e of edges) e.h = contentHash(e);
  return { scope: P, nodes, edges, names: nodes.filter((n) => n.layer === 'thing').map((n) => ({ node_id: n.id, scope: P, name: n.name.toLowerCase() })), passages, proofs, mentions: [], quarantine: [] };
}
let decisions: ReturnType<typeof createDecisions>;
async function rebuild(scope: string, cause: `run:${string}` | `decision:${string}` = 'run:build') {
  const { graph } = applyDecisions(await derive(), await decisions.active(scope));
  return store.save(graph, { meta: { scope, sig: 'x', decisions_seq: await decisions.lastSeq(scope), schema_rev: 't', name_sig: null }, cause, full: false, withValues: await keepsBodies(sql, cause) });
}
decisions = createDecisions({ sql, ...healthDecisionHooks({ sql, now }), rebuild: (s, cause) => rebuild(s, cause), now });
const hist2 = createHistory({ sql, now, decisions, removeRunRecords: healthRunRecords(sql, { now }), rebuild: (s) => rebuild(s) });

const build = await hist2.startRun({ scope: P, kind: 'build', name: 'build', version: '1', model: null });
await rebuild(P, `run:${build.id}`);
await hist2.finishRun(build.id);
ok(!(await keepsBodies(sql, `run:${build.id}`)) && (await keepsBodies(sql, `run:${reader.id}`)), 'keepsBodies: not for a plain rebuild, yes for a reader run');
const ai = await hist2.startRun({ scope: P, kind: 'ai_extract', name: 'relation-extract', version: '1', model: 'gemma4-e4b' });
aiRun = ai.id;
await run('INSERT INTO pg_suggestions (id, scope, a_key, rel, b_key, passage_id, quote, origin, run_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', 'sg1', P, 'med:examplin', 'for', 'cond:sugar', 's:documents:doc1#0', 'Examplin', 'ai:gemma4-e4b@r1', ai.id, T0);
await rebuild(P, `run:${ai.id}`);
await hist2.finishRun(ai.id, { suggested: 2 });
const aiChanges = await hist2.changes(P, { cause: `run:${ai.id}` });
ok(aiChanges.length >= 3 && aiChanges.every((c) => c.after !== null || c.op === 'remove'), 'an AI run logs its changes with bodies', aiChanges.length);
const buildChanges = await hist2.changes(P, { cause: `run:${build.id}` });
ok(buildChanges.length > 0 && buildChanges.every((c) => c.before === null && c.after === null), 'a plain rebuild logs ids only');

// ============ 1. why() ============
const dev = { scope: P, audience: 'device' as const };
const cloud = { scope: P, audience: 'cloud' as const };
const why = (id: string, a: { scope: string; audience: 'device' | 'cloud' } = dev) => whyOf(sql, id, a, { evidence: healthEvidence(sql) });
{
  const w = await why(nodeId(P, 'record', 'medications:m1'));
  const ev = w.steps.find((s) => s.type === 'evidence');
  ok(w.steps[0].type === 'origin' && w.steps.some((s) => s.type === 'record' && s.ref === 'medications:m1'), 'why(record): origin and its row', w.steps);
  ok(ev?.type === 'evidence' && ev.source_id === 'doc1' && ev.page === 2 && ev.quote === 'Testamol 5 mg take one daily' && ev.reader === 'parser' && ev.at === T0, 'why(record): file, page, exact words, reader, when', ev);
  ok(w.steps.some((s) => s.type === 'run' && s.run.id === reader.id && s.run.kind === 'reader'), 'why(record): the reader run that saved it');
  const lines = whyLines(w);
  ok(lines.some((l) => /From your file, page 2/.test(l) && /Testamol 5 mg take one daily/.test(l)), 'whyLines: plain words', lines);
}
{
  const w = await why(nodeId(P, 'thing', 'med:samplorin'));
  const evs = w.steps.filter((s) => s.type === 'evidence');
  ok(w.steps.some((s) => s.type === 'record' && s.ref === 'medications:m3') && evs.length === 2, 'why(thing): its records and both files that said so', w.steps);
}
{
  const id = edgeId(nodeId(P, 'thing', 'med:testamol'), 'for', nodeId(P, 'thing', 'cond:sugar'));
  const w = await why(id);
  ok(w.steps[0].type === 'origin' && w.steps[0].origin.startsWith('ai:'), 'why(AI edge): its AI origin');
  ok(w.steps.some((s) => s.type === 'proof' && s.quote === 'Testamol for high sugar') && w.steps.some((s) => s.type === 'run' && s.run.id === ai.id && s.run.model === 'gemma4-e4b'), 'why(AI edge): proof and the AI run', w.steps);
  ok(whyLines(w).some((l) => /Suggested by the AI on your phone/.test(l)), 'whyLines: says the AI suggested it and it is not confirmed');
  ok((await why(id, cloud)).steps.length === 0, 'why for a cloud AI: nothing about a sensitive edge');
  const open = edgeId(nodeId(P, 'thing', 'med:testamol'), 'for', nodeId(P, 'thing', 'name:sugar clinic'));
  const wc = await why(open, cloud);
  ok(wc.steps.length > 0 && !wc.steps.some((s) => s.type === 'proof'), 'why for a cloud AI: no words from a sensitive passage');
}
{
  await decisions.decide(P, { kind: 'rename', thing: 'med:examplin', name: 'Examplin XR' });
  const w = await why(nodeId(P, 'thing', 'med:examplin'));
  const d = w.steps.find((s) => s.type === 'decision');
  ok(d?.type === 'decision' && d.kind === 'rename' && d.undoable, "why: the person's own decision, undoable", w.steps);
  ok((await hist2.changes(P, { id: nodeId(P, 'thing', 'med:examplin') })).some((c) => c.cause.startsWith('decision:') && (c.after as GNode | null)?.name === 'Examplin XR' && (c.before as GNode | null)?.name === 'Examplin'), 'changes(): before and after of a decision');
}

// ============ 2. undoRun of an AI run ============
{
  const forEdge = edgeId(nodeId(P, 'thing', 'med:testamol'), 'for', nodeId(P, 'thing', 'cond:sugar'));
  const clinic = nodeId(P, 'thing', 'name:sugar clinic');
  const has = async (table: string, id: string) => (await sql.all<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE id = ?`, id))[0].n > 0;
  ok((await has('pg_edges', forEdge)) && (await has('pg_nodes', clinic)), 'before undo: the AI edge and thing are there');
  const r = await hist2.undoRun(ai.id);
  ok(r.undone >= 3 && r.keptBecauseChanged.length === 0, 'undoRun(AI): its edges, thing and pending suggestion undone', r);
  ok(!(await has('pg_edges', forEdge)) && !(await has('pg_nodes', clinic)), 'after undo: gone from the graph');
  await rebuild(P); // a full rebuild: the AI output would come back without the decisions
  ok(!(await has('pg_edges', forEdge)) && !(await has('pg_nodes', clinic)), 'still gone after a full rebuild');
  const rej = await decisions.list(P, { about: 'cond:sugar' });
  ok(rej.some((d) => d.kind === 'reject' && 'edge' in d.target && d.target.edge.a === 'med:examplin'), "the run's pending suggestion is rejected too", rej);
  const again = await hist2.undoRun(ai.id);
  ok(again.keptBecauseChanged.length === 0, 'undoRun twice is harmless');
}

// ============ 3. undoRun of a reader run ============
{
  // The person fixed m2's text after the reader saved it.
  await run("UPDATE medications SET raw_text = 'Examplin 15 mg' WHERE id = 'm2'");
  await run("INSERT INTO field_history (id, person_id, entity_table, entity_id, field, old_value, new_value, changed_by, changed_at) VALUES ('fh1', ?, 'medications', 'm2', 'raw_text', 'Examplin 10 mg', 'Examplin 15 mg', 'user', ?)", P, T0 + 5000);
  const r = await hist2.undoRun(reader.id);
  const live = (await sql.all<{ id: string }>('SELECT id FROM medications WHERE deleted_at IS NULL ORDER BY id')).map((x) => x.id);
  ok(JSON.stringify(live) === '["m2","m3"]', 'undoRun(reader): the untouched row is removed, the edited and the shared ones stay', live);
  ok(JSON.stringify(r.keptBecauseChanged) === '["medications:m2"]', 'undoRun(reader): lists what it kept because the person changed it', r);
  ok(!(await sql.all('SELECT 1 FROM pg_nodes WHERE id = ?', nodeId(P, 'record', 'medications:m1'))).length, 'undoRun(reader): the graph is rebuilt without it');
}

// ============ 4. purge ============
{
  await run('DELETE FROM pg_changes');
  const old = await hist2.startRun({ scope: P, kind: 'build', name: 'build', version: '1', model: null });
  await hist2.finishRun(old.id);
  const add = (cause: string, at: number, n: number, bodies: boolean) =>
    run(
      `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?) INSERT INTO pg_changes (scope, at, op, target, id, cause, before, after) SELECT ?, ?, 'add', 'node', 'n' || i, ?, NULL, ${bodies ? "'{}'" : 'NULL'} FROM c`,
      n,
      P,
      at,
      cause,
    );
  clock = T0 + 400 * DAY;
  await add(`run:${old.id}`, clock - 40 * DAY, 10, false); // rebuild, 40 days: goes
  await add(`run:${old.id}`, clock - 10 * DAY, 10, false); // rebuild, 10 days: stays
  await add(`run:${reader.id}`, clock - 40 * DAY, 10, true); // reader, 40 days: stays
  await add(`run:${reader.id}`, clock - 370 * DAY, 10, true); // reader, 370 days: goes
  await add('decision:dx', clock - 370 * DAY, 5, true); // decision rows, 370 days: go
  const decBefore = (await sql.all<{ n: number }>('SELECT count(*) AS n FROM pg_decisions'))[0].n;
  const gone = await hist2.purge(clock);
  const left = await sql.all<{ cause: string; n: number }>('SELECT cause, count(*) AS n FROM pg_changes GROUP BY cause ORDER BY cause');
  ok(gone === 25, 'purge: 30 days for rebuild rows, 365 for the rest', { gone, left });
  ok((await sql.all<{ n: number }>('SELECT count(*) AS n FROM pg_decisions'))[0].n === decBefore && decBefore > 0, 'purge never touches decisions');
  // The cap: over 50,000 rows in a scope, rebuild rows go first.
  await add(`run:${old.id}`, clock - DAY, RETENTION.maxRowsPerScope, false);
  const t = Date.now();
  const capped = await hist2.purge(clock);
  const after = await sql.all<{ cause: string; n: number }>('SELECT cause, count(*) AS n FROM pg_changes GROUP BY cause');
  const total = after.reduce((s, r) => s + r.n, 0);
  ok(total === RETENTION.maxRowsPerScope && capped === 20 && after.find((r) => r.cause === `run:${reader.id}`)?.n === 10, 'purge: the per-scope cap removes rebuild rows first', { capped, after });
  console.log(`· purge of ${RETENTION.maxRowsPerScope + 20} rows: ${Date.now() - t} ms`);
}

console.log(`${fail ? '✗' : '✓'} pg-history: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
