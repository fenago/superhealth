// Latency of the on-phone graph model on a synthetic 2,000-point graph (gnn-build-50.md §4f, §9 L1).
// Mac numbers under bun; a phone (Hermes) is slower, roughly 3-6x. Run: bun scripts/pg-learn-bench.ts [nodes]
import { GraphLearner } from '../src/lib/pocket-graph/learn/infer';
import { loadPgw } from '../src/lib/pocket-graph/learn/weights';
import { ALLOWED_RELS, hiddenFromModel, SHARED_KINDS } from '../src/lib/health-graph/learn';
import { allHeads, makeGraph, makeModel } from './pg-learn/fixture';
import { findParity } from './pg-learn/parity';
import { withOneRecord } from '../src/lib/health-graph/learn-synth';

declare const process: { argv: string[]; env: Record<string, string | undefined> };
declare const require: (m: string) => unknown;

const N = Number(process.argv[2] ?? 2000);
const ms = (t: number) => `${(performance.now() - t).toFixed(1)} ms`;
const g = makeGraph({ nodes: N, seed: 3 });

async function run(label: string, bytes: Uint8Array) {
  let t = performance.now();
  const w = loadPgw(bytes);
  console.log(`${label}: load ${bytes.length.toLocaleString()} bytes: ${ms(t)}`);
  const L = new GraphLearner(w, { rels: ALLOWED_RELS, hide: hiddenFromModel, sharedKinds: SHARED_KINDS });
  t = performance.now();
  const r = await L.refresh('b', { graph: g });
  console.log(`${label}: full pass over ${g.nodes.length} nodes / ${g.edges.length} edges (${r.computed} computed): ${ms(t)}`);
  const g2 = withOneRecord(g);
  t = performance.now();
  const r2 = await L.refresh('b', { graph: g2 });
  console.log(`${label}: one record added (${r2.computed} computed): ${ms(t)}`);
  t = performance.now();
  const s = await L.suggest('b', { limit: 5 });
  console.log(`${label}: suggestions (link, same, odd; ${s.length} kept): ${ms(t)}`);
  const ids = g.nodes.slice(0, 20).map((n) => n.id);
  t = performance.now();
  await L.rerank('b', { vector: null, words: 'blood pressure' }, ids);
  console.log(`${label}: re-rank 20 search results: ${ms(t)}`);
  for (const h of L.w.heads.slice(0, 3)) {
    t = performance.now();
    await L.evalHead('b', h.name);
    console.log(`${label}: head ${h.name}: ${ms(t)}`);
  }
}

await run('fixture d=48', makeModel({ d: 48, bases: 4, layers: 2, seed: 1, heads: allHeads(48).specs }));
const real = findParity(process.env);
if (real) {
  const fs = require('node:fs') as { readFileSync(p: string): Uint8Array };
  await run('trained export', fs.readFileSync(real.pgw));
}
