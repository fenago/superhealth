/**
 * Timing of each query call on the test person (or a scaled copy), for pg-query-selftest (floors at 10x) and
 * kb-scale/query-bench.ts (1x / 10x / 30x table). SYNTHETIC DATA ONLY.
 */
import type { Ask, GNode, Plan } from '@/lib/pocket-graph/core';
import { executePlan } from '@/lib/pocket-graph/plan';
import type { SqlGraphQuery } from '@/lib/pocket-graph/query';

/** graph-db-v3.md §2: Mac p95 in ms (plan = plan + execute). A check fails above 1.5x. */
export const BUDGET: Record<string, number> = { node: 1, findByName: 1, neighbors: 3, match2: 8, path3: 15, series: 5, plan: 10 };

/** Insulin's first record → the visit nearest it → its prescriber now → the A1c series: a typical multi-step plan. */
export const BENCH_PLAN: Plan = {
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

/** p95 of each call over `n` rounds (after one warm round), on the scaled test person. Shared with query-bench. */
export async function timeCalls(Q: SqlGraphQuery, a: Ask, n: number) {
  const pick = async (name: string, kind: string) => (await Q.findByName(name, { layer: 'thing', kind }, a))[0] as GNode;
  const [gl, li, lo, ac] = [await pick('lantus', 'medicine'), await pick('lisinopril', 'medicine'), await pick('losartan', 'medicine'), await pick('a1c', 'lab_test')];
  const t: Record<string, number[]> = { node: [], findByName: [], neighbors: [], match2: [], path3: [], series: [], plan: [] };
  const time = async (k: string, f: () => Promise<unknown>) => {
    const s = performance.now();
    await f();
    t[k].push(performance.now() - s);
  };
  for (let i = 0; i <= n; i++) {
    await time('node', () => Q.node(gl.id, a));
    await time('findByName', () => Q.findByName(i % 2 ? 'lantus' : 'atorvastatin', { layer: 'thing' }, a));
    await time('neighbors', () => Q.neighbors(i % 2 ? gl.id : li.id, { dir: 'both', layer: 'thing' }, a));
    await time('match2', () => Q.match({ start: { layer: 'thing', kind: 'medicine' }, hops: [{ dir: 'out', rel: 'prescribed by', to: {} }, { dir: 'in', rel: 'prescribed by', to: {} }] }, a));
    await time('path3', () => Q.path(li.id, lo.id, { maxHops: 3 }, a));
    await time('series', () => Q.series(ac.id, {}, a));
    await time('plan', () => executePlan(Q, BENCH_PLAN, a));
    if (i === 0) for (const k of Object.keys(t)) t[k] = [];
  }
  return t;
}

