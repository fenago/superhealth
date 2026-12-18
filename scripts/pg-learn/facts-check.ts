/**
 * The phone's head facts (src/lib/health-graph/learn-facts.ts) vs the trainer's, on the parity file's time-cut views.
 * Age and sex come from the profile on the phone, so they are taken from the trainer's row; the rest is compared.
 */
import { HeadFacts } from '../../src/lib/health-graph/learn-facts';
import { buildInput, fromCompact } from '../../src/lib/pocket-graph/learn/features';
import { loadPgw } from '../../src/lib/pocket-graph/learn/weights';

declare const require: (m: string) => unknown;
const fs = require('node:fs') as { readFileSync(p: string): Uint8Array & { toString(e?: string): string } };

type Row = { a?: number; b?: number; item?: number; facts: number[] };
export type FactsResult = { heads: Record<string, { rows: number; matched: number; worst: number }> };

export function factsCheck(pgwPath: string, refPath: string, tol = 1e-4, skip: Record<string, number[]> = {}, log = false): FactsResult {
  const w = loadPgw(fs.readFileSync(pgwPath));
  const ref = JSON.parse(fs.readFileSync(refPath).toString('utf8')) as { people: { kind?: string; graph: never; inputs: { node_ids: string[]; person: number; heads?: Record<string, Row[]> } }[] };
  const out: FactsResult['heads'] = {};
  for (const v of ref.people) {
    if (v.kind !== 'view' || !v.inputs.heads) continue;
    const x = buildInput(fromCompact(v.graph), w.header);
    const pos = (r: number | undefined) => (r == null ? undefined : x.idx.get(v.inputs.node_ids[r]));
    const person = pos(v.inputs.person) ?? 0;
    const pctx = v.inputs.heads.missing_labs?.[0]?.facts ?? v.inputs.heads.er_visit_12m?.[0]?.facts ?? v.inputs.heads.early_risk_3y?.[0]?.facts;
    const age = pctx?.[0] ?? v.inputs.heads.oop_year?.[0]?.facts[5] ?? 0.4;
    const T = (w.header.features as { today?: string }).today!;
    const { dayNum } = require('../../src/lib/pocket-graph/learn/features') as typeof import('../../src/lib/pocket-graph/learn/features');
    const td = dayNum(T)!;
    const hf = new HeadFacts(x, person, { sex: pctx && pctx[1] ? 'F' : 'M', birthDay: td - age * 36525 }, td);
    for (const spec of w.heads) {
      const want = v.inputs.heads[spec.name];
      if (!want?.length) continue;
      const mine = hf.rows(spec) ?? [];
      const o = (out[spec.name] ??= { rows: 0, matched: 0, worst: 0 });
      for (const r of want) {
        o.rows++;
        const a = pos(r.a);
        const b = pos(r.b);
        const cands = mine.filter((m) => (m.a ?? m.node) === a && (r.b == null || m.b === b));
        let best = Infinity;
        for (const m of cands) best = Math.min(best, Math.max(0, ...r.facts.map((f, k) => (skip[spec.name]?.includes(k) ? 0 : Math.abs(f - (m.facts?.[k] ?? NaN))))));
        if (log && best > tol) console.log(spec.name, x.nodes[a ?? 0]?.name, r.b != null ? x.nodes[b ?? 0]?.name : '', JSON.stringify(r.facts), JSON.stringify(cands.map((m) => m.facts)));
        if (best <= tol) o.matched++;
        else o.worst = Math.max(o.worst, best);
      }
    }
  }
  return { heads: out };
}
