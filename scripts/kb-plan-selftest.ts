/**
 * The planner (src/lib/kb/plan.ts, graph-db-v3.md §6a, WP7a) against search.ts step 5, on the made-up test
 * person (scripts/kb-testset). SYNTHETIC DATA ONLY.
 *
 * Step 5 is gone from search.ts (the hook gives every pin). Its body is kept, ported to pg_* by Lane A, in
 * scripts/pg-query/search-step5.ts.txt; a copy of that search with the hook switched (search-probe.ts) runs step 5
 * and the planner on the same database with the same inputs. Checks:
 *  1. The shipped search equals its probe copy with the planner on.
 *  2. Every multi-step, trend and held-out question that step 5 passes passes with the planner; no category
 *     passes fewer; and the planner never makes a question fail that passes without pins.
 *  3. The plan's pins equal step 5's (group by group, first passage) on most multi-step and trend questions;
 *     every difference is listed with KB_VERBOSE=1.
 *  4. Cloud: a cloud reader's pins never hold a private passage.
 *  5. The plans are pocket-graph plans run by the executor (thing → neighbors → nearest), and fast.
 * Run: bun scripts/kb-plan-selftest.ts
 */
import { KB, KB_TODAY } from './kb-testset/generate';
import { KB_HELDOUT, KB_QUESTIONS, type KbQ } from './kb-testset/questions';
import { fixtureDb } from './pg-query/fixture';
import { grade } from './pg-query/grade';
import { HOOK, loadProbe, probeState as G } from './pg-query/search-probe';
import { graphOf, planPins, type PlanTrace } from '@/lib/kb/plan';
import { executePlan } from '@/lib/pocket-graph/plan/execute';
import { searchKb } from '@/lib/kb/search';

declare const process: { env: Record<string, string | undefined>; exit(n: number): never };
const verbose = !!process.env.KB_VERBOSE;
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));

const shipped = await loadProbe('shipped');
const ref = await loadProbe('step5');
const db = await fixtureDb(KB, ['rosa', 'leo']);

const all: KbQ[] = [...KB_QUESTIONS, ...KB_HELDOUT.map((q) => ({ ...q, id: `held-${q.id}` }))];
const catOf = (q: KbQ) => (q.id.startsWith('held-') ? `held-${q.cat}` : q.cat);
const planned = (q: KbQ) => /multihop|trend/.test(q.cat);
const ask = (q: KbQ, cloud = false) => ({ person: q.person ?? 'rosa', question: q.q, today: KB_TODAY, k: 12, ...(cloud ? { cloud } : {}) });

const res = { step5: new Map<string, boolean>(), plan: new Map<string, boolean>(), off: new Map<string, boolean>(), shipped: new Map<string, boolean>() };
const pinCmp: { id: string; same: boolean; step5: string[][]; planned: string[][] }[] = [];
const planMs: number[] = [];
let copySame = 0;
for (const q of all) {
  G.__planMode = 'plan';
  const real = await searchKb(db, ask(q));
  res.shipped.set(q.id, grade(q, real.hits, real));
  const copy = await shipped.search(db, ask(q));
  if (copy.hits.map((h) => h.id).join() === real.hits.map((h) => h.id).join()) copySame++;
  G.__planMode = 'compare';
  const r5 = await ref.search(db, ask(q));
  res.step5.set(q.id, grade(q, r5.hits, r5));
  const { step5, planned: pl } = G.__last;
  if (step5.length || pl.length) {
    const firsts = (gs: string[][]) => gs.filter((g) => g.length).map((g) => g[0]).join(' | ');
    pinCmp.push({ id: q.id, same: firsts(step5) === firsts(pl), step5, planned: pl });
  }
  G.__planMode = 'plan';
  const rp = await ref.search(db, ask(q));
  res.plan.set(q.id, grade(q, rp.hits, rp));
  planMs.push(G.__planMs);
  G.__planMode = 'off';
  const ro = await ref.search(db, ask(q));
  res.off.set(q.id, grade(q, ro.hits, ro));
}

// ---- 1. The shipped search is its probe copy.
ok(copySame === all.length, `the probe copy of search.ts gives the shipped search's hits (${copySame}/${all.length})`);

// ---- 2. Grades (step 5, the planner, no pins: the reference search; shipped: src/lib/kb/search.ts).
const cats = [...new Set(all.map(catOf))].sort();
console.log('\ncategory        step 5  planner  no pins  shipped');
const n = (qs: KbQ[], m: Map<string, boolean>) => qs.filter((q) => m.get(q.id)).length;
for (const c of [...cats, 'ALL']) {
  const qs = c === 'ALL' ? all : all.filter((q) => catOf(q) === c);
  const [b, now, off, sh] = [n(qs, res.step5), n(qs, res.plan), n(qs, res.off), n(qs, res.shipped)];
  console.log(`${c.padEnd(15)} ${String(b).padStart(3)}/${qs.length}  ${String(now).padStart(4)}/${qs.length}   ${String(off).padStart(3)}/${qs.length}   ${String(sh).padStart(3)}/${qs.length}`);
  if (c !== 'ALL') ok(now >= b, `${c}: ${now} pass with the planner, ${b} with step 5`);
}
const lost = all.filter((q) => planned(q) && res.step5.get(q.id) && !res.plan.get(q.id)).map((q) => `${q.id} "${q.q}"`);
ok(!lost.length, `multi-step/trend/held-out questions step 5 passes that fail with the planner: ${lost.join('; ')}`);
const hurt = all.filter((q) => res.off.get(q.id) && !res.plan.get(q.id)).map((q) => `${q.id} "${q.q}"`);
ok(!hurt.length, `questions the planner makes fail: ${hurt.join('; ')}`);
const won = all.filter((q) => !res.step5.get(q.id) && res.plan.get(q.id)).map((q) => q.id);
if (won.length) console.log(`  passing with the planner, failing with step 5: ${won.join(', ')}`);

// ---- 3. Pins equal to step 5's.
const mt = pinCmp.filter((x) => /^(mh|tr|held-)/.test(x.id));
const same = mt.filter((x) => x.same).length;
console.log(`\npins equal to step 5 (first passage of each group): ${same}/${mt.length} multi-step and trend questions; ${pinCmp.filter((x) => x.same).length}/${pinCmp.length} of all with pins`);
ok(same / Math.max(1, mt.length) >= 0.8, `pins equal to step 5 on at least 80% of multi-step and trend questions (${same}/${mt.length})`);
if (verbose) for (const x of pinCmp.filter((x) => !x.same)) console.log(`  ${x.id}\n    step 5: ${x.step5.map((g) => g[0]).join(' | ')}\n    plan:   ${x.planned.map((g) => g[0]).join(' | ')}`);

// ---- 4. Cloud: no private passage in a cloud reader's pins.
const priv = new Set((db.db.query('SELECT id FROM pg_passages WHERE sensitive = 1').all() as { id: string }[]).map((r) => r.id));
ok(priv.size > 0, `the test set has private passages (${priv.size})`);
let leaks = 0;
G.__planMode = 'plan';
for (const q of all) {
  await ref.search(db, ask(q, true));
  for (const g of G.__last.planned) for (const id of g) if (priv.has(id)) leaks++;
}
const privThings = db.db.query("SELECT DISTINCT n.name, n.kind FROM pg_nodes n WHERE n.sensitive = 1 AND n.layer = 'thing'").all() as { name: string; kind: string }[];
for (const t of privThings) {
  const ps = await planPins(
    graphOf(db),
    { question: `who prescribed ${t.name} and how has it changed`, today: KB_TODAY, raw: ['who', 'prescribed', 'changed'], content: ['prescribed', 'changed'], extraWords: [], things: [{ id: 'x', kind: t.kind, name: t.name, first_on: null }], period: null, wantKind: null },
    { scope: 'rosa', audience: 'cloud' },
  );
  for (const g of ps) for (const id of g) if (priv.has(id)) leaks++;
}
ok(leaks === 0, `cloud: no private passage in planned pins (${leaks} leaked over ${all.length} questions and ${privThings.length} private things)`);

// ---- 5. Plans are pocket-graph plans, run by the executor.
const trace: PlanTrace = { plan: [], multi: false, trend: false, ms: 0 };
await ref.search(db, { person: 'rosa', question: 'Which doctor started my insulin, and why?', today: KB_TODAY });
await planPins(graphOf(db), G.__last.input, { scope: 'rosa', audience: 'device' }, trace);
const visitPlan = trace.plan.find((p) => p.steps.some((s) => s.op === 'nearest'));
ok(trace.multi && !!visitPlan, `"which doctor started my insulin": multi-step, with a thing → neighbors → nearest plan (${JSON.stringify(trace.plan.map((p) => p.steps.map((s) => s.op)))})`);
if (visitPlan) {
  const pins = await executePlan(graphOf(db), { ...visitPlan, pins: [2] }, { scope: 'rosa', audience: 'device' });
  ok(pins.length === 1 && pins[0][0] === 's:visit_summaries:vs-endo-2025-05-06#0', `the plan's nearest step finds the visit that started insulin (${pins[0]?.[0]})`);
}
planMs.sort((a, b) => a - b);
const p95 = planMs[Math.floor(planMs.length * 0.95)];
console.log(`\nplanPins at 1x: median ${planMs[planMs.length >> 1].toFixed(1)} ms, p95 ${p95.toFixed(1)} ms over ${planMs.length} questions (30x: scripts/kb-scale/query-bench.ts)`);
ok(p95 < 10, `planPins p95 at 1x ${p95.toFixed(1)} ms < 10`);

shipped.cleanup();
ref.cleanup();
if (verbose) console.log(`\nhook in search.ts (after step 5's comment):\n  ${HOOK}`);
console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) {
  console.log(`✗ ${fails.join('\n✗ ')}`);
  process.exit(1);
}
console.log('✓ the planner gives search the same pins as step 5, or better');
