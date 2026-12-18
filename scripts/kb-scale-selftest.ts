/**
 * The knowledge base at scale (src/lib/kb, graph-core.md §14 "At scale"). Synthetic data only: the made-up
 * test person (scripts/kb-testset) times 10 (scripts/kb-scale/generate.ts). Checks, in under 30 s:
 *  - Saving only what changed gives exactly the rows of a save from nothing: after adding 10 documents
 *    (cache in memory), and after changing one, deleting one and adding a medicine (a new name: every
 *    passage read again; cache read back from the database). Every pg_* row, and the same search hits.
 *  - A save cut short is redone in full; progress is reported; the build gives the thread back.
 *  - Speed floors (Mac, bun; set from measurement with margin): build, save, an incremental add, search.
 *  - The vector scan returns exactly what sorting every score would, and is fast.
 *  - Every search query uses an index (EXPLAIN QUERY PLAN: no full scan of a pg_ table).
 * Run: bun scripts/kb-scale-selftest.ts
 */
import { nodeId } from '@/lib/pocket-graph/core/model';
import { syncKb } from '@/lib/kb/write';
import { searchKb, nearest, vectorsOf } from '@/lib/kb/search';
import { kbVectorGen, type Sql } from '@/lib/kb/store';
import type { Row, Snapshot } from '@/lib/graph/points';
import { KB_TODAY } from './kb-testset/generate';
import { KB_QUESTIONS } from './kb-testset/questions';
import { bunSql } from './kb/bun-sql';
import { addDocs, scaleKb } from './kb-scale/generate';
import { buildPoints } from '@/lib/graph/points';
import { approvedPoints, buildEdges } from '@/lib/graph/links';

declare const process: { exit(code: number): never };
const T0 = performance.now();
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];

// Floors: about 2.5x what a Mac measures (2026-12-15: build 460 ms, save 450 ms, +10 documents 350 ms,
// search median 6 ms / p95 15 ms, 256-number vector scan over 14,000 passages 6 ms; every link of the
// whole 10x snapshot (graph/links.ts buildEdges) 19 ms, was 115 ms before it was made linear).
const FLOOR = { buildMs: 1500, saveMs: 1500, addMs: 1000, searchMedian: 25, searchP95: 60, vectorMs: 40, edgesMs: 50 };

/** Every stored row of every pg_ table, as sorted strings (not when it was written, not full-text rowids). */
function dump(sql: Sql & { db: any }) {
  const q = (s: string) => (sql.db.query(s).all() as Row[]).map((r) => JSON.stringify(r)).sort();
  return {
    sources: q("SELECT id, scope, layer, kind, key, name, code_system, code, state, first_on, last_on, ended, sensitive, suggested, props, origin, h FROM pg_nodes WHERE layer IN ('record', 'source')"),
    passages: q('SELECT id, source_node, scope, n, page, pos_start, pos_end, on_date, text, heading, sensitive, src_hash, h, mh FROM pg_passages'),
    things: q("SELECT id, scope, layer, kind, key, name, code_system, code, state, first_on, last_on, ended, sensitive, suggested, props, origin, h FROM pg_nodes WHERE layer NOT IN ('record', 'source')"),
    names: q('SELECT * FROM pg_names'),
    mentions: q('SELECT * FROM pg_mentions'),
    links: q('SELECT id, scope, a, rel, b, confidence, weight, suggested, valid_from, valid_until, last_seen, sensitive, origin, h FROM pg_edges'),
    proof: q('SELECT * FROM pg_proof'),
    fts: q('SELECT text, ref, scope, day FROM pg_fts'),
    ftsIds: q('SELECT p.id FROM pg_passages p JOIN pg_fts f ON f.rowid = p.fts'),
    meta: q('SELECT scope, name_sig, state FROM pg_meta'),
  };
}
function same(a: ReturnType<typeof dump>, b: ReturnType<typeof dump>, what: string) {
  for (const k of Object.keys(a) as (keyof typeof a)[]) {
    const x = a[k], y = b[k];
    const bad = x.length !== y.length || x.some((r, i) => r !== y[i]);
    ok(!bad, `${what}: ${k} differ (${x.length} vs ${y.length} rows)${bad ? `, e.g. ${x.find((r) => !y.includes(r))?.slice(0, 160) ?? y.find((r) => !x.includes(r))?.slice(0, 160)}` : ''}`);
  }
}
const QS = KB_QUESTIONS.filter((q) => (q.person ?? 'rosa') === 'rosa');
async function hits(sql: Sql) {
  const out: string[] = [];
  for (const q of QS.slice(0, 80)) out.push((await searchKb(sql, { person: 'rosa', question: q.q, today: KB_TODAY })).hits.map((h) => h.id).join(' '));
  return out;
}

// ---- 1. Full build of 10x, then 10 new documents (cache kept in memory, as the phone does).
const snap = scaleKb(10);
const A = bunSql();
const steps: string[] = [];
let ticks = 0;
const first = await syncKb(A, snap, 'rosa', { sig: 's1', tick: async () => void ticks++, sliceMs: 0, onProgress: (p) => steps.push(`${p.phase}:${p.done}/${p.total}`) });
await syncKb(A, snap, 'leo', { sig: 's1' });
ok(first.full, 'the first save is a full one');
ok(first.passages > 13000, `10x has 13,000+ passages (${first.passages})`);
ok(first.buildMs < FLOOR.buildMs, `full build ${first.buildMs} ms < ${FLOOR.buildMs}`);
ok(first.writeMs < FLOOR.saveMs, `full save ${first.writeMs} ms < ${FLOOR.saveMs}`);
ok(ticks > 10, `the build gave the thread back (${ticks} times)`);
const building = steps.filter((s) => s.startsWith('building')).map((s) => s.split(':')[1].split('/').map(Number));
ok(building.length > 10 && building.every(([d, t], i) => d <= t && (i === 0 || d >= building[i - 1][0])), 'building progress counts up to its total');
ok(steps.some((s) => s.startsWith('saving')) && steps[steps.length - 1].startsWith('done'), 'saving progress, then done');

const snap2 = addDocs(snap, 10, 'a');
const t1 = performance.now();
const inc = await syncKb(A, snap2, 'rosa', { sig: 's2', cache: first.cache });
const incMs = performance.now() - t1;
ok(!inc.full, 'adding documents saves only what changed');
ok(inc.write.passages === 10, `only the 10 new documents' passages are saved (${inc.write.passages})`);
ok(inc.reused === first.passages, `the other passages' names are reused (${inc.reused})`);
ok(incMs < FLOOR.addMs, `adding 10 documents to 10x: ${incMs.toFixed(0)} ms < ${FLOOR.addMs}`);
const B = bunSql();
await syncKb(B, snap2, 'rosa', { sig: 's2' });
await syncKb(B, snap, 'leo', { sig: 's1' });
same(dump(A), dump(B), 'after adding 10 documents, incremental vs full');
const [ha, hb] = [await hits(A), await hits(B)];
ok(ha.every((h, i) => h === hb[i]), `same search hits incremental vs full (${ha.filter((h, i) => h !== hb[i]).length} differ)`);

// ---- 2. A changed document, a deleted one and a new medicine (a new name: every passage read again),
// after the app was closed (no cache in memory: it is read back from the database).
const docs = snap2.documents.filter((d) => d.person_id === 'rosa');
const changed = docs[5];
const snap3: Snapshot = {
  ...snap2,
  documents: snap2.documents.filter((d) => d !== docs[7]).map((d) => (d === changed ? { ...d, extracted_text: `${d.extracted_text}\nAddendum: also takes Ozempic weekly.`, updated_at: Number(d.updated_at) + 1 } : d)),
  medications: [...snap2.medications, { id: 'med-scale-new', person_id: 'rosa', display: 'Rosuvastatin 10 mg', status: 'confirmed', source: 'typed', started_on: '2026-12-10', created_at: Date.UTC(2026, 11, 10), updated_at: Date.UTC(2026, 11, 10) }],
  // A name already written in documents ("obesity"): those passages name a new thing, their words unchanged.
  conditions: [...snap2.conditions, { id: 'cond-scale-new', person_id: 'rosa', label: 'Obesity', category: 'condition', status: 'confirmed', source: 'typed', created_at: Date.UTC(2026, 11, 10), updated_at: Date.UTC(2026, 11, 10) }],
};
const inc2 = await syncKb(A, snap3, 'rosa', { sig: 's3' });
ok(!inc2.full, 'a change after a restart still saves only what changed');
ok(inc2.reused === 0, `a new name means every passage is read again (reused ${inc2.reused})`);
const C = bunSql();
await syncKb(C, snap3, 'rosa', { sig: 's3' });
await syncKb(C, snap, 'leo', { sig: 's1' });
same(dump(A), dump(C), 'after a change, a delete and a new medicine, incremental vs full');
const obesity = A.db.query(`SELECT count(*) AS n FROM pg_mentions WHERE node_id = '${nodeId('rosa', 'thing', 'condition:obesity')}'`).all() as { n: number }[];
ok(obesity[0].n >= 10, `passages whose words did not change now name the new condition (${obesity[0].n})`);
// The condition removed again: its thing, names and mentions go.
const snap4: Snapshot = { ...addDocs(snap3, 3, 'b'), conditions: snap2.conditions };
await syncKb(A, snap4, 'rosa', { sig: 's4' });
const D = bunSql();
await syncKb(D, snap4, 'rosa', { sig: 's4' });
await syncKb(D, snap, 'leo', { sig: 's1' });
same(dump(A), dump(D), 'after removing a condition, incremental vs full');
// More documents, no new name: the names found are read back from the database and reused.
const snap5 = addDocs(snap4, 3, 'c');
const inc3 = await syncKb(A, snap5, 'rosa', { sig: 's5' });
ok(inc3.reused === D.db.query("SELECT count(*) AS n FROM pg_passages WHERE scope = 'rosa'").all().map((r: any) => r.n)[0], `after a restart, names found are read back from the database (${inc3.reused} reused)`);
const E = bunSql();
await syncKb(E, snap5, 'rosa', { sig: 's5' });
await syncKb(E, snap, 'leo', { sig: 's1' });
same(dump(A), dump(E), 'after a restart, incremental vs full');

// ---- 3. A save cut short (the app closed mid-way) is redone in full.
A.db.exec("UPDATE pg_meta SET state = 'writing' WHERE scope = 'rosa'");
const redo = await syncKb(A, snap5, 'rosa', { sig: 's5' });
ok(redo.full, 'a save cut short is redone in full');
same(dump(A), dump(E), 'after redoing a cut-short save');

// ---- 4. Search speed at 10x (words, things, links).
const times: number[] = [];
for (const q of QS) {
  const t = performance.now();
  await searchKb(A, { person: 'rosa', question: q.q, today: KB_TODAY });
  times.push(performance.now() - t);
}
ok(pct(times, 0.5) < FLOOR.searchMedian, `search median ${pct(times, 0.5).toFixed(1)} ms < ${FLOOR.searchMedian}`);
ok(pct(times, 0.95) < FLOOR.searchP95, `search p95 ${pct(times, 0.95).toFixed(1)} ms < ${FLOOR.searchP95}`);

// ---- 5. Every query a search makes uses an index.
const seen = new Map<string, number>();
const spy: Sql = { ...A, all: async (q, ...p) => (seen.set(q, p.length), A.all(q, ...p)) };
for (const q of QS.filter((_, i) => i % 3 === 0)) await searchKb(spy, { person: 'rosa', question: q.q, today: KB_TODAY });
const scans: string[] = [];
for (const [q, n] of seen) {
  const plan = (A.db.query(`EXPLAIN QUERY PLAN ${q}`).all(...(Array(n).fill('x') as never[])) as { detail: string }[]).map((r) => r.detail);
  for (const d of plan) if (/^SCAN (pg_\w+)/.test(d) && !/VIRTUAL TABLE/.test(d)) scans.push(`${d} in: ${q.replace(/\s+/g, ' ').slice(0, 90)}`);
}
ok(seen.size >= 8, `search queries seen (${seen.size})`);
ok(!scans.length, `no full scans of pg_ tables: ${scans.join(' | ')}`);

// ---- 6. Meaning: the vector scan over every passage (256 numbers each, as on the phone).
const ids = (A.db.query("SELECT id FROM pg_passages WHERE scope = 'rosa'").all() as { id: string }[]).map((r) => r.id);
let seed = 1;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const vec = (d: number) => {
  const v = new Float32Array(d);
  let n = 0;
  for (let i = 0; i < d; i++) n += (v[i] = rnd()) ** 2;
  for (let i = 0; i < d; i++) v[i] /= Math.sqrt(n);
  return v;
};
await A.tx(async () => {
  for (const id of ids) {
    const v = vec(256);
    await A.run('INSERT OR REPLACE INTO pg_vectors (ref, scope, model, dim, text_hash, vec) VALUES (?,?,?,?,?,?)', id, 'rosa', 'fake@256', 256, 'x', new Uint8Array(v.buffer));
  }
});
kbVectorGen.n++;
const block = await vectorsOf(A, 'rosa', 'fake@256');
ok(block.refs.length === ids.length, `all ${ids.length} vectors loaded once`);
ok((await vectorsOf(A, 'rosa', 'fake@256')) === block, 'the vectors stay in memory between questions');
const rows = A.db.query("SELECT ref, vec FROM pg_vectors WHERE scope = 'rosa' AND model = 'fake@256'").all() as { ref: string; vec: Uint8Array }[];
const vt: number[] = [];
let exact = true;
for (let k = 0; k < 20; k++) {
  const qv = vec(256);
  const t = performance.now();
  const got = nearest(block, qv, 0.12, 40);
  vt.push(performance.now() - t);
  // The old way: every score, every vector, sorted.
  const all = rows.map((r) => {
    const v = new Float32Array(r.vec.buffer.slice(r.vec.byteOffset, r.vec.byteOffset + r.vec.byteLength));
    let s = 0;
    for (let i = 0; i < Math.min(v.length, qv.length); i++) s += v[i] * qv[i];
    return { ref: r.ref, s };
  });
  all.sort((a, b) => b.s - a.s);
  const want = all.filter((x) => x.s >= all[0].s - 0.12).slice(0, 40).map((x) => x.ref);
  if (want.join() !== got.join()) exact = false;
}
ok(exact, 'the vector scan returns exactly what sorting every score does');
ok(pct(vt, 0.5) < FLOOR.vectorMs, `vector scan over ${ids.length} passages: median ${pct(vt, 0.5).toFixed(1)} ms < ${FLOOR.vectorMs}`);

// ---- 7. Every link of the 10x snapshot in one synchronous piece (graph/links.ts): grows with the rows, not their square.
const edgePts = [...buildPoints(snap), ...approvedPoints()];
const et: number[] = [];
for (let i = 0; i < 5; i++) {
  const t = performance.now();
  buildEdges(snap, edgePts);
  et.push(performance.now() - t);
}
ok(pct(et, 0.5) < FLOOR.edgesMs, `links of 10x: median ${pct(et, 0.5).toFixed(1)} ms < ${FLOOR.edgesMs}`);

const ms = performance.now() - T0;
console.log(`kb scale (10x: ${first.sources} sources, ${first.passages} passages): build ${first.buildMs} ms, save ${first.writeMs} ms; +10 documents ${incMs.toFixed(0)} ms; search median ${pct(times, 0.5).toFixed(1)} ms, p95 ${pct(times, 0.95).toFixed(1)} ms; vectors ${pct(vt, 0.5).toFixed(1)} ms; links ${pct(et, 0.5).toFixed(1)} ms`);
console.log(`kb scale: ${pass} passed, ${fails.length} failed (${(ms / 1000).toFixed(1)} s)`);
for (const f of fails) console.log('✗', f);
if (fails.length) process.exit(1);
