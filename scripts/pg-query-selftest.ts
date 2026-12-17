/**
 * The pocket-graph query layer (src/lib/pocket-graph/query, graph-db-v3.md §2, WP5) on the made-up test person
 * (scripts/kb-testset) copied into pg_* tables (scripts/pg-query/fixture.ts). SYNTHETIC DATA ONLY.
 * Checks:
 *  1. Each GraphQuery call: node, nodes, findByName, neighbors (direction, rel, asOf, ended: 'last'),
 *     path/paths (hops, avoid, rels), match (≤ 4 hops, indexed `where` only, asOf), series (trend math),
 *     proofOf, passage, why; and the plan executor (thing → neighbors → nearest → passages, series pins).
 *  2. Ask: another person's scope sees nothing; a cloud reader never gets a private node, edge or passage.
 *  3. Every query uses an index (EXPLAIN QUERY PLAN: no full scan of a pg_ table, no index walked by the scope
 *     alone, which reads every row of the person).
 *  4. Speed floors at 10x (§2 budget times 1.5, Mac).
 * Run: bun scripts/pg-query-selftest.ts
 */
import type { Ask, Plan } from '@/lib/pocket-graph/core';
import type { Bind, Sql } from '@/lib/pocket-graph/core/sql';
import { MAX_PATTERN_HOPS } from '@/lib/pocket-graph/core';
import { createGraphQuery, SqlGraphQuery } from '@/lib/pocket-graph/query';
import { executePlan, runPlan } from '@/lib/pocket-graph/plan';
import { KB } from './kb-testset/generate';
import { scaleKb } from './kb-scale/generate';
import { fixtureDb, FIXTURE_INDEXED_PROPS } from './pg-query/fixture';
import { BUDGET, timeCalls } from './pg-query/timing';

declare const process: { exit(code: number): never };
const T0 = performance.now();
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];

const ROSA: Ask = { scope: 'rosa', audience: 'device' };
const CLOUD: Ask = { scope: 'rosa', audience: 'cloud' };
const LEO: Ask = { scope: 'leo', audience: 'device' };

/** A Sql that remembers every SELECT it ran (for EXPLAIN QUERY PLAN). */
function spy(sql: Sql) {
  const seen = new Map<string, Bind[]>();
  const s: Sql = {
    all: (q, ...p) => (seen.set(q, p), sql.all(q, ...p)),
    run: (q, ...p) => sql.run(q, ...p),
    exec: (q) => sql.exec(q),
    tx: (f) => sql.tx(f),
  };
  return { sql: s, seen };
}

const db = await fixtureDb(KB, ['rosa', 'leo']);
const S = spy(db);
const q = createGraphQuery(S.sql, { indexedProps: FIXTURE_INDEXED_PROPS });
const one = async (name: string, kind?: string) => {
  const r = await q.findByName(name, { layer: 'thing', ...(kind ? { kind } : {}) }, ROSA);
  if (!r.length) throw new Error(`fixture: no thing named ${name}`);
  return r[0];
};

// ---- 1. Each call.
const glargine = await one('lantus', 'medicine');
ok(glargine.name === 'Insulin Glargine', `findByName: a brand name finds the thing by its other name (${glargine.name})`);
ok((await q.findByName('LISINOPRIL', { layer: 'thing' }, ROSA)).some((n) => n.name === 'Lisinopril'), 'findByName: folded (case)');
ok(!(await q.findByName('lantus', { layer: 'thing' }, LEO)).length, 'findByName: another person sees nothing');
ok((await q.node(glargine.id, ROSA))?.id === glargine.id, 'node by id');
ok((await q.node(glargine.id, LEO)) === null, "node: another person's node is not found");
const lisinopril = await one('lisinopril', 'medicine');
const losartan = await one('losartan', 'medicine');

const meds = await q.nodes({ layer: 'thing', kind: 'medicine', state: ['current'] }, ROSA);
ok(meds.some((n) => n.id === glargine.id) && !meds.some((n) => n.id === lisinopril.id), `nodes: current medicines include Glargine, not Lisinopril (${meds.length})`);
const asOf2020 = await q.nodes({ layer: 'thing', kind: 'medicine', when: { asOf: '2020-06-01' } }, ROSA);
ok(asOf2020.some((n) => n.id === lisinopril.id) && !asOf2020.some((n) => n.id === losartan.id), 'nodes asOf 2020: Lisinopril was taken, Losartan not yet');
const highs = await q.nodes({ layer: 'record', kind: 'lab_result', where: { flag: 'H' } }, ROSA);
ok(highs.length > 10 && highs.every((n) => n.props.flag === 'H'), `nodes where flag = H (indexed): ${highs.length}`);
let threw = false;
try {
  await q.nodes({ layer: 'record', where: { value: 7 } }, ROSA);
} catch {
  threw = true;
}
ok(threw, 'nodes: `where` on a prop that is not indexed is refused');
const page = await q.nodes({ layer: 'record', kind: 'lab_result', limit: 5, offset: 5 }, ROSA);
ok(page.length === 5, 'nodes: limit and offset');

const who = await q.neighbors(lisinopril.id, { rel: 'prescribed by' }, ROSA);
ok(who.length === 1 && /Ruiz/.test(who[0].node.name) && who[0].edge.valid_until === '2023-04-18', `neighbors: Lisinopril prescribed by Dr. Ruiz until his last visit, Apr 2023 (he retired) (${who.map((s) => s.node.name)})`);
const whoNow = await q.neighbors(glargine.id, { rel: 'prescribed by', when: { asOf: '2026-12-15' } }, ROSA);
ok(whoNow.length === 1 && /Okafor/.test(whoNow[0].node.name), 'neighbors asOf today: Glargine prescribed by Dr. Okafor');
ok(!(await q.neighbors(glargine.id, { rel: 'prescribed by', when: { asOf: '2024-01-01' } }, ROSA)).length, 'neighbors asOf 2024: no prescriber yet');
const last = await q.neighbors(lisinopril.id, { rel: 'filled at', ended: 'last' }, ROSA);
ok(last.length === 1 && /Sunbelt/.test(last[0].node.name), 'neighbors ended last: the last pharmacy of a stopped medicine');
const pres = await q.neighbors(who[0].node.id, { rel: 'prescribed by', dir: 'in' }, ROSA);
ok(pres.some((s) => s.node.id === lisinopril.id), 'neighbors dir in: what Dr. Ruiz prescribed');
const both = await q.neighbors(glargine.id, { dir: 'both', layer: 'thing' }, ROSA);
ok(both.length >= 4 && new Set(both.map((s) => s.edge.id)).size === both.length, `neighbors both: no duplicate steps (${both.length})`);
const rows = await q.neighbors(glargine.id, { rel: 'is', dir: 'in', layer: 'record' }, ROSA);
ok(rows.length >= 1 && rows.every((s) => s.node.layer === 'record'), `neighbors: Glargine's own records (${rows.length})`);

const p1 = await q.path(lisinopril.id, losartan.id, { maxHops: 3 }, ROSA);
ok(!!p1 && p1.edges.length >= 1 && p1.edges.length <= 3 && p1.nodes[0].id === lisinopril.id && p1.nodes[p1.nodes.length - 1].id === losartan.id, `path Lisinopril → Losartan in ≤ 3 hops (${p1?.edges.map((e) => e.rel).join(' > ')})`);
const p2 = await q.path(lisinopril.id, losartan.id, { maxHops: 3, rels: ['for'] }, ROSA);
ok(!!p2 && p2.edges.every((e) => e.rel === 'for') && p2.edges.length === 2, 'path through "for" only: both are for high blood pressure');
const ps = await q.paths(lisinopril.id, losartan.id, { maxHops: 3, k: 5 }, ROSA);
ok(ps.length >= 2 && ps.every((p) => p.edges.length <= 3) && new Set(ps.map((p) => p.edges.map((e) => e.id).join())).size === ps.length, `paths: several, distinct, ≤ 3 hops (${ps.length})`);
const mid = p2?.nodes[1];
ok(!mid || !(await q.path(lisinopril.id, losartan.id, { maxHops: 2, rels: ['for'], avoid: [mid.id] }, ROSA)), 'path avoid: no way round the condition with "for" only');
ok(!(await q.path(lisinopril.id, losartan.id, { maxHops: 3 }, LEO)), "path: another person can't walk Rosa's graph");

const m2 = await q.match(
  {
    start: { layer: 'thing', kind: 'medicine' },
    hops: [
      { dir: 'out', rel: 'prescribed by', to: { kind: 'doctor' } },
      { dir: 'in', rel: 'prescribed by', to: { kind: 'medicine' } },
    ],
  },
  ROSA,
);
ok(m2.length > 0 && m2.every((b) => b.nodes.length === 3 && b.nodes[1].kind === 'doctor'), `match 2 hops: medicines sharing a prescriber (${m2.length})`);
const mAs = await q.match({ start: { layer: 'thing', kind: 'medicine' }, hops: [{ dir: 'out', rel: 'filled at', to: { kind: 'pharmacy' } }], when: { asOf: '2020-01-01' } }, ROSA);
ok(mAs.length > 0 && mAs.every((b) => /Sunbelt/.test(b.nodes[1].name)), `match asOf 2020: every fill was at Sunbelt (${mAs.map((b) => b.nodes[1].name).join(', ')})`);
const mW = await q.match({ start: { layer: 'thing', kind: 'lab_test' }, hops: [{ dir: 'in', rel: 'is', to: { layer: 'record', where: { flag: 'H' } } }] }, ROSA);
ok(mW.length > 0 && mW.every((b) => b.nodes[1].props.flag === 'H'), `match with an indexed where: high results (${mW.length})`);
threw = false;
try {
  await q.match({ start: {}, hops: Array(MAX_PATTERN_HOPS + 1).fill({ dir: 'out', rel: 'for', to: {} }) }, ROSA);
} catch {
  threw = true;
}
ok(threw, `match: more than ${MAX_PATTERN_HOPS} hops is refused`);

const a1c = await one('a1c', 'lab_test');
const s = await q.series(a1c.id, {}, ROSA);
ok(s.n >= 20 && s.unit === '%' && !!s.first && !!s.last && s.first.day < s.last.day && Math.abs((s.change ?? NaN) - (s.last.value - s.first.value)) < 1e-9, `series A1c: ${s.n} points, ${s.first?.value} → ${s.last?.value}, change ${s.change}`);
ok(s.points.length <= 24 && s.points[0].day === s.first!.day && s.points[s.points.length - 1].day === s.last!.day, `series: at most 24 chart points, both ends kept (${s.points.length})`);
ok(s.max!.value >= s.min!.value && s.perYear! < 0, `series A1c: max ${s.max?.value}, min ${s.min?.value}, falling ${s.perYear?.toFixed(2)}/year`);
const s23 = await q.series(a1c.id, { from: '2023-01-01', to: '2023-12-31' }, ROSA);
ok(s23.n > 0 && s23.points.every((p) => p.day.startsWith('2023')), `series from/to: 2023 only (${s23.n})`);

const pr = await q.proofOf(who[0].edge.id, ROSA);
ok(pr.length >= 1 && pr.every((x) => x.passage.text.includes(x.quote)), `proofOf: the passage that says who prescribed it (${pr.length})`);
const pa = await q.passage(pr[0]?.passage.id ?? 'x', ROSA);
ok(!!pa && pa.id === pr[0].passage.id, 'passage by id');
ok((await q.passage(pr[0]?.passage.id ?? 'x', LEO)) === null, "passage: another person can't read it");
const w = await q.why(who[0].edge.id, ROSA);
ok(w.steps.some((x) => x.type === 'origin') && w.steps.some((x) => x.type === 'proof'), `why: origin and proof (${w.steps.map((x) => x.type)})`);
const wn = await q.why(glargine.id, ROSA);
ok(wn.steps.some((x) => x.type === 'run' || x.type === 'record'), `why a thing: its records or run (${wn.steps.map((x) => x.type)})`);

// recordRows: a thing's records in a few columns, newest and oldest by day from the index.
const sqx = q as SqlGraphQuery;
const allA1c = await sqx.recordRows([a1c.id], { rel: 'is', field: 'value' }, ROSA);
const capped = await sqx.recordRows([a1c.id], { rel: 'is', newest: 3, oldest: 2, field: 'value' }, ROSA);
const days = allA1c.map((r) => r.day!).filter(Boolean).sort();
ok(allA1c.length >= 20 && allA1c.every((r) => r.passage && r.value != null), `recordRows: every A1c record with its passage and value (${allA1c.length})`);
ok(capped.length === 5 && capped.some((r) => r.day === days[days.length - 1]) && capped.some((r) => r.day === days[0]), `recordRows newest 3 + oldest 2: both ends (${capped.map((r) => r.day).join(', ')})`);
const visits = await sqx.recordRows([(await one('Dr. Grace Okafor', 'doctor')).id], { rel: 'about', kinds: ['visit_summary'], newest: 2, to: '2025-12' }, ROSA);
ok(visits.length > 0 && visits.every((r) => r.kind === 'visit_summary' && (r.day ?? '') <= '2025-12~'), `recordRows kinds and to: visits up to 2025-12 (${visits.map((r) => r.day)})`);

// The plan executor: Glargine → its first own record → the visit note nearest that day that names it → pins.
const plan: Plan = {
  steps: [
    { op: 'thing', name: 'insulin glargine', kind: ['medicine'] },
    { op: 'neighbors', of: 0, rel: ['is'], dir: 'in', pick: 'first' },
    { op: 'nearest', of: 0, kind: ['visit_summary'], day: 1, which: 'first_on' },
    { op: 'neighbors', of: 0, rel: ['prescribed by'], pick: 'current' },
    { op: 'thing', name: 'a1c', kind: ['lab_test'] },
    { op: 'series', of: 4 },
  ],
  pins: [2, 3, 5],
};
const run = await runPlan(q, plan, ROSA);
ok(run.nodes[2][0]?.key === 'visit_summaries:vs-endo-2025-05-06', `plan nearest: the visit that started insulin (${run.nodes[2][0]?.key})`);
ok(/Okafor/.test(run.nodes[3][0]?.name ?? ''), 'plan neighbors pick current: Dr. Okafor');
const pins = await executePlan(q, plan, ROSA);
ok(pins.length >= 5 && pins[0][0] === 's:visit_summaries:vs-endo-2025-05-06#0', `executePlan: visit first, then prescriber, then series last/first/max/min (${pins.length} groups)`);
ok((await executePlan(q, plan, LEO)).length === 0, 'executePlan: another person gets no pins');

// ---- 2. A cloud reader never gets a private node, edge or passage.
const privNodes = new Set((db.db.query('SELECT id FROM pg_nodes WHERE sensitive = 1').all() as { id: string }[]).map((r) => r.id));
const privPass = new Set((db.db.query('SELECT id FROM pg_passages WHERE sensitive = 1').all() as { id: string }[]).map((r) => r.id));
ok(privNodes.size > 0 && privPass.size > 0, `the test set has private rows (${privNodes.size} nodes, ${privPass.size} passages)`);
const hiv = (db.db.query("SELECT id FROM pg_nodes WHERE layer = 'thing' AND sensitive = 1 AND scope = 'rosa' AND name LIKE 'HIV%'").all()[0] as { id: string }).id;
const leaks: string[] = [];
const noPriv = (what: string, ids: string[]) => ids.filter((i) => privNodes.has(i) || privPass.has(i)).forEach((i) => leaks.push(`${what}: ${i}`));
ok((await q.node(hiv, ROSA)) && !(await q.node(hiv, CLOUD)), 'cloud: a private node is not found (device finds it)');
noPriv('nodes', (await q.nodes({ layer: 'thing' }, CLOUD)).map((n) => n.id));
noPriv('nodes records', (await q.nodes({ layer: 'record', kind: 'lab_result' }, CLOUD)).map((n) => n.id));
noPriv('findByName', (await q.findByName('hiv', {}, CLOUD)).map((n) => n.id));
const labs = (await q.nodes({ layer: 'thing', kind: ['lab', 'clinic'] }, ROSA)).map((n) => n.id);
noPriv('neighbors', (await q.neighbors(labs, { dir: 'in' }, CLOUD)).flatMap((x) => [x.node.id, x.edge.a, x.edge.b]));
ok((await q.neighbors(labs, { dir: 'in' }, ROSA)).some((x) => x.node.id === hiv), 'device: the private test is linked to where it was done');
noPriv('match', (await q.match({ start: { layer: 'thing', kind: 'lab_test' }, hops: [{ dir: 'out', rel: 'tested at', to: {} }] }, CLOUD)).flatMap((b) => b.nodes.map((n) => n.id)));
ok((await q.series(hiv, {}, CLOUD)).n === 0, 'cloud: no series of a private test');
noPriv('path', (await q.paths(hiv, labs[0], { maxHops: 3, k: 3 }, CLOUD)).flatMap((p) => p.nodes.map((n) => n.id)));
const privEdge = (db.db.query("SELECT id FROM pg_edges WHERE a = ? AND rel = 'tested at'").all(hiv as never)[0] as { id: string }).id;
ok((await q.proofOf(privEdge, CLOUD)).length === 0, "cloud: no proof of a private test's link");
ok((await q.passage([...privPass][0], CLOUD)) === null && !!(await q.passage([...privPass][0], ROSA)), 'cloud: a private passage is not read (device reads it)');
const sq = q as SqlGraphQuery;
noPriv('passagesOf', (await sq.passagesOf([hiv, ...labs], { mentions: true, docOnly: false }, CLOUD)).map((x) => x.passage.id));
noPriv('textSearch', await sq.textSearch('"hiv" OR "hepatitis" OR "chlamydia"', CLOUD, 200));
noPriv('recordRows', (await sqx.recordRows([hiv, ...labs], { rel: 'is' }, CLOUD)).flatMap((r) => [r.record, r.passage]));
ok((await sqx.recordRows([hiv], { rel: 'is' }, ROSA)).length > 0, 'device: recordRows reads the private test');
noPriv('namedIn', (await sq.namedIn([...privPass], {}, CLOUD)).map((x) => x.node.id));
noPriv('plan', (await executePlan(q, { steps: [{ op: 'thing', name: 'hiv' }, { op: 'passages', of: 0, max: 20 }], pins: [0, 1] }, CLOUD)).flat());
ok(!leaks.length, `cloud: nothing private returned (${leaks.slice(0, 5).join('; ')})`);

// ---- 3. Every query uses an index.
const scans: string[] = [];
for (const [sql, params] of S.seen) {
  const plan = (db.db.query(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as { detail: string }[]).map((r) => r.detail);
  // A full scan, or an index searched by the scope alone (every row of the person: the same cost as a scan).
  for (const d of plan)
    if ((/^SCAN (pg_\w+)/.test(d) && !/VIRTUAL TABLE/.test(d)) || /^SEARCH \w+ USING (COVERING )?INDEX \w+ \(scope=\?\)$/.test(d)) scans.push(`${d} in: ${sql.replace(/\s+/g, ' ').slice(0, 110)}`);
}
ok(S.seen.size >= 25, `queries seen (${S.seen.size})`);
ok(!scans.length, `no full scans of pg_ tables, and no index walked by scope alone:\n    ${[...new Set(scans)].join('\n    ')}`);

// ---- 4. Speed at 10x (§2 budget, Mac p95, times 1.5).
const big = await fixtureDb(scaleKb(10), ['rosa']);
const B = createGraphQuery(big, { indexedProps: FIXTURE_INDEXED_PROPS });
const times = await timeCalls(B, ROSA, 40);
// One retry for a call over its floor (the Mac is shared with other work; a real regression fails twice).
for (const [k, b] of Object.entries(BUDGET)) if (pct(times[k], 0.95) > b * 1.5) times[k] = (await timeCalls(B, ROSA, 40))[k];
console.log(`\n10x (${(big.db.query('SELECT count(*) c FROM pg_nodes').all()[0] as { c: number }).c} nodes, built in ${big.buildMs.toFixed(0)} ms): p95 ms`);
for (const [k, b] of Object.entries(BUDGET)) {
  const p = pct(times[k], 0.95);
  console.log(`  ${k.padEnd(11)} ${p.toFixed(2).padStart(6)}  (budget ${b})`);
  ok(p <= b * 1.5, `10x ${k} p95 ${p.toFixed(2)} ms > ${b * 1.5} ms (1.5x the §2 budget)`);
}

console.log(`\n${pass} passed, ${fails.length} failed (${((performance.now() - T0) / 1000).toFixed(1)} s)`);
if (fails.length) {
  console.log(`✗ ${fails.join('\n✗ ')}`);
  process.exit(1);
}
console.log('✓ the query layer answers each call, keeps private rows on the phone, uses indexes, and is fast');
