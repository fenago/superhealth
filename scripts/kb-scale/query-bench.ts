/**
 * Speed of the pocket-graph query layer and the planner at 1x, 10x and 30x the made-up test person
 * (graph-db-v3.md §2). SYNTHETIC DATA ONLY. Prints a p95 table (Mac, bun) against the §2 budget and fails when
 * a call is over 1.5x its budget at 30x. "planPins" is the health planner (src/lib/kb/plan.ts) on every multi-step
 * and trend question of the test set, with the inputs search gives it; "step5" is the step 5 it replaced (its body
 * on pg_*, scripts/pg-query/search-step5.ts.txt; Date.now() ms), on the same database.
 * Run: bun scripts/kb-scale/query-bench.ts   (KB_BENCH_ROUNDS=n, default 40)
 */
import { createGraphQuery } from '@/lib/pocket-graph/query';
import { graphOf, planPins } from '@/lib/kb/plan';
import type { Ask } from '@/lib/pocket-graph/core';
import { KB, KB_TODAY } from '../kb-testset/generate';
import { KB_HELDOUT, KB_QUESTIONS } from '../kb-testset/questions';
import { scaleKb } from './generate';
import { fixtureDb, FIXTURE_INDEXED_PROPS } from '../pg-query/fixture';
import { BUDGET, timeCalls } from '../pg-query/timing';
import { loadProbe, probeState } from '../pg-query/search-probe';

declare const process: { env: Record<string, string | undefined>; exit(code: number): never };
declare const Bun: { gc(force: boolean): void };
const ROUNDS = Number(process.env.KB_BENCH_ROUNDS ?? 40);
const ROSA: Ask = { scope: 'rosa', audience: 'device' };
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
const ref = await loadProbe('step5');
const questions = [...KB_QUESTIONS.filter((q) => /multihop|trend/.test(q.cat)), ...KB_HELDOUT.filter((q) => /multihop|trend/.test(q.cat))];

const table: Record<string, Record<string, number>> = {};
const sizes: Record<string, string> = {};
for (const times of [1, 10, 30]) {
  const db = await fixtureDb(times === 1 ? KB : scaleKb(times), ['rosa']);
  const n = (db.db.query('SELECT (SELECT count(*) FROM pg_nodes) n, (SELECT count(*) FROM pg_edges) e, (SELECT count(*) FROM pg_passages) p').all()[0] as { n: number; e: number; p: number });
  sizes[`${times}x`] = `${n.n} nodes, ${n.e} edges, ${n.p} passages; built in ${db.buildMs.toFixed(0)} ms`;
  Bun.gc(true);
  const t = await timeCalls(createGraphQuery(db, { indexedProps: FIXTURE_INDEXED_PROPS }), ROSA, ROUNDS);
  // The planner: the inputs search.ts gives it (from a search run on this database), then planPins timed alone.
  // Step 5 of today's search (kb_* tables) on the same questions: the planner replaces it, so it is the baseline.
  const plan: number[] = [];
  const step5: number[] = [];
  for (const q of questions) {
    probeState.__planMode = 'step5';
    await ref.search(db, { person: 'rosa', question: q.q, today: KB_TODAY });
    const input = probeState.__last.input;
    const r = await ref.search(db, { person: 'rosa', question: q.q, today: KB_TODAY });
    step5.push(r.timing.graph - Math.max(r.timing.words ?? 0, r.timing.meaning ?? 0));
    for (let i = 0; i < 3; i++) {
      const s = performance.now();
      await planPins(graphOf(db), input, ROSA);
      if (i) plan.push(performance.now() - s);
    }
  }
  table[`${times}x`] = { ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, pct(v, 0.95)])), planPins: pct(plan, 0.95), step5: pct(step5, 0.95) };
  (db.db as unknown as { close(): void }).close();
}
ref.cleanup();

const budget: Record<string, number> = { ...BUDGET, planPins: BUDGET.plan, step5: BUDGET.plan };
console.log('\np95 ms (Mac, bun)    1x      10x     30x     budget');
for (const k of Object.keys(budget)) console.log(`${k.padEnd(14)} ${['1x', '10x', '30x'].map((s) => table[s][k].toFixed(2).padStart(7)).join(' ')}   ${String(budget[k]).padStart(5)}`);
for (const [s, d] of Object.entries(sizes)) console.log(`  ${s}: ${d}`);
// The query calls, a pocket-graph plan and the health planner are held to §2 (plan + execute ≤ 10 ms) at 30x.
const over = [...Object.keys(BUDGET), 'planPins'].filter((k) => table['30x'][k] > budget[k] * 1.5);
if (over.length) {
  console.log(`✗ too slow: ${over.map((k) => (table['30x'][k] != null ? `${k} ${table['30x'][k].toFixed(1)} ms at 30x` : k)).join(', ')}`);
  process.exit(1);
}
console.log('✓ every query call, plan and the planner within 1.5x the §2 budget at 30x');
