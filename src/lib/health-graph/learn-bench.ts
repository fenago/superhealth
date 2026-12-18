/**
 * The in-app speed check of the on-phone graph model (gnn-build-50.md §4f): load the model file, a full pass over a
 * made-up 2,000-point graph, one changed record, suggestions, the search re-order, three prediction heads and one
 * "because". Never touches the person's records (the graph is synthetic and lives only in memory).
 *
 * In a development build each step is also written to the console as `[pg-learn-bench] …`. The hidden graph test
 * screen (More, tap the version 7 times) runs it, on a simulator or a real phone, and offers "Copy results".
 *
 * Old phones: the simulator runs on the Mac's CPU, so its times are not an old phone's. `OLD_PHONE_FACTOR` is an
 * ESTIMATE of how much slower an iPhone 11 (A13) is than an Apple-silicon Mac running the simulator, from published
 * single-core CPU scores (about 2x to 4x; Hermes runs the same bytecode on both). Run this check on a real iPhone 11
 * to replace the estimate with a measurement.
 */
import { GraphLearner } from '@/lib/pocket-graph/learn/infer';
import { loadPgw } from '@/lib/pocket-graph/learn/weights';
import { ALLOWED_RELS, currentModelBytes, hiddenFromModel, SHARED_KINDS } from './learn';
import { syntheticGraph, withOneRecord } from './learn-synth';

/** iPhone 11 vs an Apple-silicon Mac running the iOS simulator: an estimate (low, high), not a measurement. */
export const OLD_PHONE_FACTOR: readonly [number, number] = [2, 4];

export type ModelBench = {
  model: string;
  from: string;
  nodes: number;
  edges: number;
  ms: { load: number; full: number; incremental: number; suggest: number; rerank: number; heads: number; explain: number };
  /** The iPhone 11 estimate for the full pass and for suggestions (ms, low and high). */
  oldPhone: { full: [number, number]; suggest: [number, number] };
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const log = (msg: string) => {
  if (typeof __DEV__ !== 'undefined' && __DEV__) console.log(`[pg-learn-bench] ${msg}`);
};

/** Run the speed check. Null when there is no model file on this phone. */
export async function runModelBench(o: { nodes?: number } = {}): Promise<ModelBench | null> {
  const m = await currentModelBytes();
  if (!m) return null;
  const g = syntheticGraph({ nodes: o.nodes ?? 2000, seed: 3 });
  const round = (x: number) => Math.round(x * 10) / 10;
  let t = now();
  const w = loadPgw(m.bytes);
  const load = now() - t;
  const L = new GraphLearner(w, { rels: ALLOWED_RELS, hide: hiddenFromModel, sharedKinds: SHARED_KINDS, idSystem: 'npi' });
  t = now();
  await L.refresh('bench', { graph: g });
  const full = now() - t;
  const g2 = withOneRecord(g);
  t = now();
  await L.refresh('bench', { graph: g2 });
  const incremental = now() - t;
  t = now();
  await L.suggest('bench', { limit: 5 });
  const suggest = now() - t;
  t = now();
  await L.rerank('bench', { vector: null, words: 'blood pressure' }, g.nodes.slice(0, 20).map((n) => n.id));
  const rerank = now() - t;
  t = now();
  let first: { name: string; row: Awaited<ReturnType<GraphLearner['evalHead']>>[number] } | null = null;
  for (const h of w.heads.slice(0, 3)) {
    const rows = await L.evalHead('bench', h.name);
    if (!first && rows[0]) first = { name: h.name, row: rows[0] };
  }
  const heads = now() - t;
  t = now();
  if (first) await L.explain('bench', first.name, first.row);
  const explain = now() - t;
  const est = (x: number): [number, number] => [Math.round(x * OLD_PHONE_FACTOR[0]), Math.round(x * OLD_PHONE_FACTOR[1])];
  const r: ModelBench = {
    model: m.id,
    from: m.from,
    nodes: g.nodes.length,
    edges: g.edges.length,
    ms: { load: round(load), full: round(full), incremental: round(incremental), suggest: round(suggest), rerank: round(rerank), heads: round(heads), explain: round(explain) },
    oldPhone: { full: est(full), suggest: est(suggest) },
  };
  log(`${r.model} (${r.from}) on ${r.nodes} nodes / ${r.edges} edges: load ${r.ms.load} ms, full pass ${r.ms.full} ms, one change ${r.ms.incremental} ms, suggestions ${r.ms.suggest} ms, re-rank ${r.ms.rerank} ms, 3 heads ${r.ms.heads} ms, one because ${r.ms.explain} ms`);
  log(`iPhone 11 ESTIMATE (x${OLD_PHONE_FACTOR[0]}-${OLD_PHONE_FACTOR[1]}, not measured): full pass ${r.oldPhone.full[0]}-${r.oldPhone.full[1]} ms, suggestions ${r.oldPhone.suggest[0]}-${r.oldPhone.suggest[1]} ms`);
  return r;
}
