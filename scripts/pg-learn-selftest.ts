/* eslint-disable @typescript-eslint/no-require-imports */
// Self-test for the on-phone graph model runtime (src/lib/pocket-graph/learn) and its health side
// (src/lib/health-graph/learn.ts): gnn-build-50.md §4, §6, §7b, §9 L1. Synthetic data only.
// Run: bun scripts/pg-learn-selftest.ts
import { graphStore } from '../src/lib/pocket-graph/store';
import { createDecisions } from '../src/lib/pocket-graph/decisions/api';
import type { Sql } from '../src/lib/pocket-graph/core/sql';
import { baseline } from '../src/lib/pocket-graph/learn/baseline';
import { buildInput, dayNum, editSim, fold, type LearnGraph, type LNode as LNodeT } from '../src/lib/pocket-graph/learn/features';
import { encode } from '../src/lib/pocket-graph/learn/gnn';
import { headThreshold, linkLogits, readHead, runHead, poolOf } from '../src/lib/pocket-graph/learn/heads';
import type { HeadSpec } from '../src/lib/pocket-graph/learn/types';
import { GraphLearner } from '../src/lib/pocket-graph/learn/infer';
import { applyLayer, fitLayer, labelsOf, loadLayers } from '../src/lib/pocket-graph/learn/personal';
import { runMlp, sigmoid } from '../src/lib/pocket-graph/learn/tensor';
import { loadPgw, toHalf, writePgw } from '../src/lib/pocket-graph/learn/weights';
import * as HL from '../src/lib/health-graph/learn';
import { bunSql } from './kb/bun-sql';
import { allHeads, FEAT_NAMES, header, KINDS, makeGraph, makeModel, RELS } from './pg-learn/fixture';
import { findAllParity, parity } from './pg-learn/parity';
import { factsCheck } from './pg-learn/facts-check';

const w14 = (p: string) => loadPgw((require('node:fs') as { readFileSync(p: string): Uint8Array }).readFileSync(p)).heads.length;

const FEAT_COUNT = FEAT_NAMES.length;
declare const process: { exit(code: number): never; env: Record<string, string | undefined> };

let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};
const near = (a: number, b: number, tol = 1e-5) => Math.abs(a - b) <= tol;
const sqlOf = () => bunSql() as unknown as Sql;

/** The profile row the app has for a person (the model's rules need an age). */
const putPerson = async (sql: Sql, id: string, birth: number | null, sex: string | null) => {
  await sql.exec('CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, birth_year INTEGER, sex TEXT, insurance TEXT)');
  await sql.run('INSERT OR REPLACE INTO people (id, birth_year, sex, insurance) VALUES (?,?,?,NULL)', id, birth, sex);
};

/** Put a LearnGraph into the store's tables for one scope (only the columns the runtime reads, plus required ones). */
async function putGraph(sql: Sql, scope: string, g: LearnGraph) {
  await graphStore(sql).ensure();
  for (const n of g.nodes)
    await sql.run('INSERT OR REPLACE INTO pg_nodes (id, scope, layer, kind, key, name, code_system, code, first_on, last_on, ended, sensitive, suggested, props, origin, h, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', n.id, scope, n.layer, n.kind, n.key, n.name, n.code_system, n.code, n.first_on, n.last_on, n.ended, n.sensitive ? 1 : 0, n.suggested ? 1 : 0, n.props ? JSON.stringify(n.props) : null, 'record:x', n.h ?? 'h', 0);
  for (const e of g.edges) await sql.run('INSERT OR REPLACE INTO pg_edges (id, scope, a, rel, b, sensitive, origin, h, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', e.id, scope, e.a, e.rel, e.b, e.sensitive ? 1 : 0, e.origin, e.h ?? 'h', 0);
  for (const p of g.passages) await sql.run('INSERT OR REPLACE INTO pg_passages (id, source_node, scope, n, pos_start, pos_end, on_date, text, sensitive) VALUES (?,?,?,?,?,?,?,?,?)', p.id, p.source_id, scope, 0, 0, (p.text ?? '').length, p.on_date ?? null, p.text ?? '', p.sensitive ? 1 : 0);
  for (const m of g.mentions) await sql.run('INSERT OR REPLACE INTO pg_mentions (node_id, passage_id, scope, quote) VALUES (?,?,?,?)', m.node_id, m.passage_id, scope, m.quote ?? '');
}

// ---------------------------------------------------------------- 1. the .pgw file
{
  for (const v of [0, 1, -1, 0.5, 2, 65504, 1e-8, -3.14159, 0.1]) {
    const back = loadPgw(writePgw({ ...header(), cfg: { d: 1, bases: 1, layers: 0 } }, [{ name: 'x', shape: [1], data: [v] }])).t.get('x')!.data[0];
    ok(Math.abs(back - v) <= Math.max(Math.abs(v) * 1e-3, 6e-8), `float16 round trip of ${v} (got ${back})`);
  }
  ok(toHalf(1) === 0x3c00 && toHalf(-2) === 0xc000 && toHalf(65504) === 0x7bff, 'float16 bit patterns');
  const bytes = makeModel({ seed: 3, heads: allHeads(8).specs });
  const w = loadPgw(bytes);
  ok(w.id === 'fixture-gnn@t3', 'learner id from the header');
  ok(w.graphHeads.link && w.graphHeads.same && w.graphHeads.odd && !w.graphHeads.rerank, 'graph heads found by tensor names; rerank off when untrained');
  ok(w.heads.length === 14, `14 declared heads read from the header (got ${w.heads.length})`);
  ok(new Uint8Array(bytes.buffer, 0, 4).every((b, i) => b === 'PGW1'.charCodeAt(i)), 'magic PGW1');
  ok(((8 + new DataView(bytes.buffer).getUint32(4, true)) % 8) === 0, 'payload starts on 8 bytes');
  const bad = bytes.slice();
  bad[bad.length - 1] ^= 0xff;
  let threw = '';
  try {
    loadPgw(bad);
  } catch (e) {
    threw = String(e);
  }
  ok(/checksum/.test(threw), 'a changed payload is refused');
  // a 4-head file (no header.heads) loads, with no declared heads
  const four = loadPgw(makeModel({ seed: 4 }));
  ok(four.heads.length === 0 && four.graphHeads.link, 'a 4-head file loads (generic: whatever the header declares)');
}

// ---------------------------------------------------------------- 2. features mirror data.py
{
  ok(dayNum('2024-06-15')! - dayNum('2024-06-14')! === 1 && dayNum('2024-06') === dayNum('2024-06-15') && dayNum('2024') === dayNum('2024-07-01'), 'partial days as the trainer reads them');
  ok(dayNum('2024-02-30') === null && dayNum('abcd') === null && dayNum('') === null, 'bad days are null');
  ok(fold('Dr. Ánita  PATEL, MD') === 'dr anita patel md', 'fold');
  ok(near(editSim('kitten', 'sitting'), 1 - 3 / 7) && editSim('', '') === 1, 'edit similarity (rapidfuzz normalized)');
}

// ---------------------------------------------------------------- 3. forward pass, hand-checked
{
  // d = 2, one basis, one layer; kind embedding of size 1: medicine -> 1, condition -> 2.
  // inp: h0 = [k, -k]. coef 1, basis = I, self_w = 0, norm 1/0. One edge medicine -with-> condition.
  //   condition: agg = h0(med) = [1,-1] -> relu [1,0]; pre = [2,-2] + [1,0] = [3,-2] -> layer norm = [+1,-1]*2.5/sqrt(6.25+eps)
  //   medicine:  agg = h0(cond) = [2,-2] -> relu [2,0]; pre = [1,-1] + [2,0] = [3,-1] -> layer norm = [+1,-1]*2/sqrt(4+eps)
  const nRel2 = 2 * (RELS.length + 1);
  const H0 = { ...header(), cfg: { d: 2, bases: 1, layers: 1 } };
  const emb = new Float32Array(KINDS.length + 1);
  emb[KINDS.indexOf('medicine') + 1] = 1;
  emb[KINDS.indexOf('condition') + 1] = 2;
  const inW = new Float32Array(2 * 25);
  inW[0] = 1;
  inW[25] = -1;
  const w = loadPgw(
    writePgw(H0, [
      { name: 'kind.weight', shape: [KINDS.length + 1, 1], data: emb },
      { name: 'inp.weight', shape: [2, 25], data: inW },
      { name: 'inp.bias', shape: [2], data: [0, 0] },
      { name: 'layers.0.coef', shape: [nRel2, 1], data: new Float32Array(nRel2).fill(1) },
      { name: 'layers.0.basis', shape: [1, 2, 2], data: [1, 0, 0, 1] },
      { name: 'layers.0.self_w.weight', shape: [2, 2], data: [0, 0, 0, 0] },
      { name: 'layers.0.self_w.bias', shape: [2], data: [0, 0] },
      { name: 'layers.0.norm.weight', shape: [2], data: [1, 1] },
      { name: 'layers.0.norm.bias', shape: [2], data: [0, 0] },
      { name: 'link_diag', shape: [3, 2], data: [1, 1, 0, 0, 0, 0] },
      { name: 'link_mlp.0.weight', shape: [32, 9], data: new Float32Array(32 * 9) },
      { name: 'link_mlp.0.bias', shape: [32], data: new Float32Array(32) },
      { name: 'link_mlp.2.weight', shape: [1, 32], data: new Float32Array(32) },
      { name: 'link_mlp.2.bias', shape: [1], data: [0.5] },
      { name: 'link_bias', shape: [3], data: [0.25, 0, 0] },
    ]),
  );
  const g: LearnGraph = {
    nodes: [
      { id: 'm', layer: 'record', kind: 'medicine', key: 'medications:1', name: 'Lisinopril', code_system: null, code: null, first_on: null, last_on: null, ended: null, sensitive: false, suggested: false, props: null },
      { id: 'c', layer: 'record', kind: 'condition', key: 'conditions:1', name: 'High blood pressure', code_system: null, code: null, first_on: null, last_on: null, ended: null, sensitive: false, suggested: false, props: null },
    ],
    edges: [{ id: 'e1', a: 'm', rel: 'with', b: 'c', origin: 'record:x', sensitive: false }],
    passages: [],
    mentions: [],
  };
  const x = buildInput(g, w.header);
  const H = await encode(x, w);
  const s1 = 2.5 / Math.sqrt(6.25 + 1e-5);
  const s2 = 2 / Math.sqrt(4 + 1e-5);
  ok(near(H[2], s1) && near(H[3], -s1), `hand-checked condition vector (got ${H[2]}, ${H[3]})`);
  ok(near(H[0], s2) && near(H[1], -s2), `hand-checked medicine vector (got ${H[0]}, ${H[1]})`);
  // link('for') = sum(h_a * [1,1] * h_b) + 0.5 + 0.25
  const l = linkLogits(w, H, [{ a: 0, b: 1, r: 0, facts: [0, 0, 1, 0, 0, 0] }])[0];
  ok(near(l, s1 * s2 * 2 + 0.75), `hand-checked link logit (got ${l})`);
  // a sensitive node is not in the input at all
  const g2 = { ...g, nodes: [...g.nodes, { ...g.nodes[1], id: 's', name: 'HIV test', sensitive: true }], edges: [...g.edges, { id: 'e2', a: 'm', rel: 'with', b: 's', origin: 'record:x', sensitive: true }] };
  const x2 = buildInput(g2, w.header);
  ok(x2.n === 2 && !x2.idx.has('s') && x2.src.length === 1, 'sensitive nodes and edges are removed from the model input');
  const x3 = buildInput({ ...g2, nodes: g2.nodes.map((n) => (n.id === 's' ? { ...n, sensitive: false } : n)) }, w.header, { hide: HL.hiddenFromModel });
  ok(!x3.idx.has('s'), 'the health plug-in hides sensitive names even when the row is not flagged');
}

// ---------------------------------------------------------------- 4. the fast forward pass equals a plain reference
{
  const w = loadPgw(makeModel({ seed: 11, d: 8, bases: 3, layers: 2 }));
  const g = makeGraph({ nodes: 80, seed: 5 });
  const x = buildInput(g, w.header);
  const H = await encode(x, w);
  // plain reference: straight from the recipe, dense loops
  const T = (n: string) => w.t.get(n)!.data;
  const d = 8;
  const B = 3;
  const nRel = w.header.vocab.n_rel;
  const E = x.src.length;
  const src = [...x.src, ...x.dst];
  const dst = [...x.dst, ...x.src];
  const rel = [...x.rel, ...[...x.rel].map((r) => r + nRel)];
  const cnt = new Map<string, number>();
  for (let e = 0; e < 2 * E; e++) cnt.set(`${dst[e]}|${rel[e]}`, (cnt.get(`${dst[e]}|${rel[e]}`) ?? 0) + 1);
  const inW = w.t.get('inp.weight')!.shape[1];
  let h: number[][] = [];
  for (let i = 0; i < x.n; i++) {
    const v = [...T('kind.weight').slice(x.kind[i] * 16, x.kind[i] * 16 + 16), ...x.feat.slice(i * x.nFeat, (i + 1) * x.nFeat), ...new Array(64).fill(0)];
    h.push(Array.from({ length: d }, (_, o) => T('inp.bias')[o] + v.reduce((s, xv, k) => s + xv * T('inp.weight')[o * inW + k], 0)));
  }
  for (let l = 0; l < 2; l++) {
    const coef = T(`layers.${l}.coef`);
    const basis = T(`layers.${l}.basis`);
    const next: number[][] = [];
    for (let n = 0; n < x.n; n++) {
      const M = Array.from({ length: B }, () => new Array(d).fill(0));
      for (let e = 0; e < 2 * E; e++)
        if (dst[e] === n) for (let b = 0; b < B; b++) for (let k = 0; k < d; k++) M[b][k] += (coef[rel[e] * B + b] / cnt.get(`${n}|${rel[e]}`)!) * h[src[e]][k];
      const out = h[n].map((hv, j) => {
        let agg = 0;
        for (let b = 0; b < B; b++) for (let k = 0; k < d; k++) agg += M[b][k] * basis[b * d * d + k * d + j];
        let self = T(`layers.${l}.self_w.bias`)[j];
        for (let k = 0; k < d; k++) self += h[n][k] * T(`layers.${l}.self_w.weight`)[j * d + k];
        return hv + Math.max(0, self + agg);
      });
      const m = out.reduce((a, b) => a + b, 0) / d;
      const va = out.reduce((a, b) => a + (b - m) ** 2, 0) / d;
      next.push(out.map((v, j) => ((v - m) / Math.sqrt(va + 1e-5)) * T(`layers.${l}.norm.weight`)[j] + T(`layers.${l}.norm.bias`)[j]));
    }
    h = next;
  }
  let worst = 0;
  h.forEach((row, i) => row.forEach((v, k) => (worst = Math.max(worst, Math.abs(v - H[i * d + k])))));
  ok(worst < 1e-4, `forward pass equals the plain reference on an 80-node graph (max diff ${worst.toExponential(2)})`);
}

// ---------------------------------------------------------------- 5. head types, thresholds, item rows, re-rank inputs
{
  const spec = allHeads(8).specs;
  const w = loadPgw(makeModel({ seed: 21, heads: spec }));
  const g = makeGraph({ nodes: 60, seed: 9 });
  const x = buildInput(g, w.header);
  const H = await encode(x, w);
  const person = x.nodes.findIndex((n) => n.kind === 'person');
  const ctx = { x, H, person, pool: poolOf(H, x.n, 8) };
  const S = (n: string) => w.heads.find((h) => h.name === n)!;
  const f = (n: string) => new Array(S(n).facts!.length).fill(0.1);
  // binary with calibration: p = sigmoid(a*logit + b)
  const er = runHead(w, S('er_visit_12m'), ctx, [{ a: person, facts: f('er_visit_12m') }]);
  ok(near(readHead(S('er_visit_12m'), er)[0].values.p, sigmoid(er[0].raw[0] + 50)), 'binary: calibrated probability');
  // item-major (no item input): one output per item
  const early = readHead(S('early_risk_3y'), runHead(w, S('early_risk_3y'), ctx, [{ a: person, facts: f('early_risk_3y') }]));
  ok(early.length === 3 && early.map((r) => r.item).join() === 'diabetes,kidney_disease,high_blood_pressure', 'item-major head: one output per item, in order');
  // item embedding: a row without an item runs for every item; a row with one keeps it (per-item facts)
  const trajSpec = S('lab_trajectory');
  const all = runHead(w, trajSpec, ctx, [{ a: person, facts: f('lab_trajectory') }]);
  const one = runHead(w, trajSpec, ctx, [{ a: person, item: 1, facts: f('lab_trajectory') }]);
  ok(all.length === 6 && one.length === 1 && one[0].item === 1, `item rows: no item -> every item (${all.length}), own item -> just it (${one.length})`);
  ok(one[0].raw.every((v, k) => near(v, all[1].raw[k])), 'a row with its item gives the same numbers as that item in the full run');
  const mixed = runHead(w, trajSpec, ctx, [{ a: person, item: 0, facts: f('lab_trajectory') }, { a: person, item: 4, facts: f('lab_trajectory') }]);
  ok(mixed.map((m) => m.item).join() === '0,4', 'several rows with their own items stay one output each');
  // regression with a gaussian interval, per-item scale
  const a1c = readHead(trajSpec, one.length ? runHead(w, trajSpec, ctx, [{ a: person, item: 0, facts: f('lab_trajectory') }]) : [])[0].values;
  const r0 = runHead(w, trajSpec, ctx, [{ a: person, item: 0, facts: f('lab_trajectory') }])[0].raw;
  const sd = Math.exp(r0[1]) * 1.2;
  ok(near(a1c.next_z, r0[0] * 1.2 + 6) && near(a1c.lo, a1c.next_z - 1.2816 * sd) && near(a1c.hi, a1c.next_z + 1.2816 * sd), 'regression: de-normalized next value and an 80% interval from log_std');
  // pairwise over (medicine, symptom) with facts
  const med = x.nodes.findIndex((n) => n.layer === 'record' && n.kind === 'medicine');
  const sym = x.nodes.findIndex((n) => n.kind === 'symptom');
  const sf = [0.3, 1, 0, 0];
  const pw = runHead(w, S('side_effect'), ctx, [{ a: med, b: sym, facts: sf }]);
  const inp = new Float32Array(28);
  for (let k = 0; k < 8; k++) {
    inp[k] = H[med * 8 + k];
    inp[8 + k] = H[sym * 8 + k];
    inp[16 + k] = H[med * 8 + k] * H[sym * 8 + k];
  }
  inp.set(sf, 24);
  const { mlpOf } = require('../src/lib/pocket-graph/learn/tensor') as typeof import('../src/lib/pocket-graph/learn/tensor');
  ok(near(runMlp(mlpOf(w, 'heads.side_effect'), inp, 1)[0], pw[0].raw[0]), 'pairwise: input [h_a, h_b, h_a*h_b, facts]');
  const rg = readHead(S('refill_gap'), runHead(w, S('refill_gap'), ctx, [{ a: med, facts: f('refill_gap') }]))[0].values;
  ok(typeof rg.gap_90d === 'number' && typeof rg.days_to_gap === 'number', 'binary + regression outputs in one head');

  // thresholds: null means never show
  const T = (t: HeadSpec['thresholds']) => ({ ...S('er_visit_12m'), thresholds: t });
  ok(headThreshold(T(undefined), null, 0.5) === 0.5, 'threshold: none in the file -> the caller default');
  ok(headThreshold(T(null), null, 0.5) === Infinity, 'threshold: null for the head -> never show (not the 0.5 default)');
  ok(headThreshold(T(0.7), 'x', 0.5) === 0.7, 'threshold: one number for every item');
  ok(headThreshold(T({ a: 0.6, b: null }), 'a', 0.5) === 0.6 && headThreshold(T({ a: 0.6, b: null }), 'b', 0.5) === Infinity, 'threshold: a null item -> never show that item');
  ok(headThreshold(T({ a: 0.6 }), 'zzz', 0.5) === Infinity && headThreshold(T({ a: 0.6, '*': 0.8 }), 'zzz', 0.5) === 0.8, 'threshold: an item missing from the map -> never (or the "*" entry)');

  // same-thing: one threshold per kind; a null or missing kind is never asked about
  {
    const at = (same: unknown) => {
      const l = new GraphLearner(loadPgw(makeModel({ seed: 22, thresholds: { link: {}, same, odd: 0 } as never })));
      return (kind?: string) => (l as unknown as { threshold(k: 'same', r?: string): number }).threshold('same', kind);
    };
    const per = at({ doctor: 0.7, clinic: 0.2, vaccine: null });
    ok(per('doctor') === 0.7 && per('clinic') === 0.2 && per() === 0.2, 'same thing: each kind has its own threshold');
    ok(per('vaccine') === Infinity && per('condition') === Infinity, 'same thing: a null or missing kind is never shown');
    ok(at(0.4)('doctor') === 0.4 && at(null)('doctor') === Infinity, 'same thing: one number for all, or null for never, still work');
  }

  // the model that ships in the app
  {
    const hd = loadPgw(new Uint8Array((require('node:fs') as { readFileSync(p: string): Uint8Array }).readFileSync('assets/models/health-gnn-50.pgw'))).header as unknown as { heads: HeadSpec[]; thresholds: { same: Record<string, number | null> } };
    const t = (h: string, i: string | null) => headThreshold(hd.heads.find((x) => x.name === h)!, i, Infinity);
    ok(hd.heads.length === 15, 'shipped model: all 15 prediction heads (build 51 added still_current)');
    ok(['er', 'hospital_stay', 'telehealth'].every((i) => t('cost_of_care', i) === Infinity) && t('cost_of_care', 'primary_care') === 0, 'shipped model: costs it guesses worse than the typical price are off');
    ok(['ldl', 'egfr', 'creatinine'].every((i) => t('lab_trajectory', i) === Infinity) && t('lab_trajectory', 'a1c') === 0, 'shipped model: forecasts too wide to help are off');
    ok(t('helped_reach_goal', 'new_test') === Infinity && t('helped_reach_goal', 'new_medicine') === Infinity, 'shipped model: goal hints without enough proof are off');
    ok(hd.thresholds.same.medicine === null, 'shipped model: medicines are never matched by the model');
    ok((hd.thresholds.same.clinic ?? 0) > 0, 'shipped model: clinic duplicates are offered');
    ok((hd.thresholds.same.doctor ?? 0) > 0, 'shipped model: doctor duplicates are offered (refit per kind: 95.0% test, 95.6% held-out)');
    ok(['condition', 'symptom', 'allergy', 'lab_test'].every((k) => hd.thresholds.same[k] === null), 'shipped model: kinds with no true duplicates in training are never matched');
    ok((hd.heads.find((x) => x.name === 'refill_gap') as { values_off?: string[] } | undefined)?.values_off?.includes('days_to_gap') === true, 'shipped model: the refill day count it gets wrong is off');
  }

  // re-rank inputs from the recipe
  const L = new GraphLearner(loadPgw(makeModel({ seed: 22, rerank: true })));
  await L.refresh('rr', { graph: g });
  const { x: rx } = await L.vectorsOf('rr');
  const me = rx.nodes.findIndex((n) => n.kind === 'person');
  const near1 = [...rx.adj[me]][0];
  const ex = L.rerankInputs(rx, 'lisinopril', [near1, me, -1]);
  ok(near(ex[0][0], 1) && near(ex[1][0], 2 / 3) && near(ex[2][0], 1 / 3), 're-rank fusion = 1 - rank / n');
  ok(near(ex[1][3], 0) && near(ex[0][3], 1 / 3) && ex[2][3] === 1, 're-rank hops from the person node (/3; unknown = 1)');
  ok(ex.every((e) => e[2] === 0), 're-rank vector input stays 0, as trained');
  const lis = rx.nodes.findIndex((n) => n.name === 'Lisinopril' && n.layer === 'record');
  if (lis >= 0) ok(near(L.rerankInputs(rx, 'lisinopril', [lis])[0][1], 1), 're-rank words = token Jaccard of question and name');
  const dated = rx.nodes.findIndex((n) => n.last_on);
  const today = dayNum('2026-12-15')!;
  ok(near(L.rerankInputs(rx, '', [dated])[0][4], Math.log1p(Math.max(0, today - dayNum(rx.nodes[dated].last_on)!)) / 10), 're-rank recency = log1p(days since last_on) / 10');
  const ids = rx.ids.slice(0, 12);
  const order = await L.rerank('rr', { vector: null, words: 'pain' }, ids);
  ok(order.length === ids.length && new Set(order).size === ids.length, 're-rank returns the same candidates, reordered');
  const off = new GraphLearner(loadPgw(makeModel({ seed: 22 })));
  await off.refresh('rr', { graph: g });
  ok((await off.rerank('rr', { vector: null, words: 'pain' }, ids)).join() === ids.join(), 'an untrained re-rank head leaves the order unchanged');
}

// ---------------------------------------------------------------- 6. incremental equals full
{
  const bytes = makeModel({ seed: 31 });
  const g1 = makeGraph({ nodes: 120, seed: 13 });
  // change one record and add one edge
  const g2: LearnGraph = { ...g1, nodes: g1.nodes.map((n, i) => (i === 40 ? { ...n, name: `${n.name} 10 mg`, h: 'changed', first_on: '2025-01-01' } : n)), edges: [...g1.edges, { id: 'new', a: g1.nodes[50].id, rel: 'mentions', b: g1.nodes[60].id, origin: 'rule:x', sensitive: false }] };
  const inc = new GraphLearner(loadPgw(bytes));
  await inc.refresh('s', { graph: g1 });
  const r2 = await inc.refresh('s', { graph: g2 });
  const full = new GraphLearner(loadPgw(bytes));
  const r3 = await full.refresh('s', { graph: g2 });
  const A = await inc.vectorsOf('s');
  const B = await full.vectorsOf('s');
  let worst = 0;
  A.x.ids.forEach((id, i) => {
    const j = B.x.idx.get(id)!;
    for (let k = 0; k < 8; k++) worst = Math.max(worst, Math.abs(A.H[i * 8 + k] - B.H[j * 8 + k]));
  });
  ok(worst < 1e-6, `incremental refresh equals a full one (max diff ${worst.toExponential(2)})`);
  ok(r2.computed > 0 && r2.computed < r3.computed, `incremental recomputes only the 2-hop ball (${r2.computed} of ${r3.computed})`);
  ok((await inc.refresh('s', { graph: g2 })).computed === 0, 'no change, no work');
  // the vector cache in pg_learn_vec survives a new learner (cold start)
  const sql = sqlOf();
  await graphStore(sql).ensure();
  const a = new GraphLearner(loadPgw(bytes), { sql });
  await a.refresh('s', { graph: g1 });
  const b = new GraphLearner(loadPgw(bytes), { sql });
  ok((await b.refresh('s', { graph: g1 })).computed === 0, 'cold start reads node vectors from pg_learn_vec');
}

// ---------------------------------------------------------------- 7. suggestions and gates
{
  const sql = sqlOf();
  const g = makeGraph({ nodes: 90, seed: 17 });
  await putGraph(sql, 'p1', g);
  const w = loadPgw(makeModel({ seed: 41 }));
  const L = new GraphLearner(w, { sql, rels: HL.ALLOWED_RELS, hide: HL.hiddenFromModel, sharedKinds: HL.SHARED_KINDS });
  await L.refresh('p1');
  const all = await L.suggest('p1');
  ok(all.length > 0, `suggestions on a synthetic graph (${all.length})`);
  ok(all.every((s) => s.reasons.length > 0), 'every suggestion carries a reason from the graph');
  ok(all.filter((s) => s.what === 'same').every((s) => !/^medicine|^supplement/.test(s.a_key)), 'no medicine merges from the same-thing head (gated off in the header)');
  const none = new GraphLearner(w, { sql });
  ok((await none.suggest('p1', { heads: ['link'] })).length === 0, 'no allowed rels, no link suggestions');
  const g8 = new GraphLearner(w, { sql, rels: HL.ALLOWED_RELS, allow: () => false });
  ok((await g8.suggest('p1')).length === 0, 'the app gate has the last word');

  // the §7b gates, one case each
  const N = (kind: string, name = kind, extra: Partial<HL.GateNode> = {}): HL.GateNode => ({ kind, layer: 'record', name, suggested: false, sensitive: false, ...extra });
  const P = [{ t: 'passage' as const, passage_id: 'p', quote: 'start lisinopril for BP' }];
  const T = [{ t: 'time' as const, a_on: '2024-01-01', b_on: '2024-01-02' }];
  const edge = (rel: string, reasons: typeof P | typeof T = P) => ({ what: 'edge' as const, rel, reasons });
  ok(HL.gateProblem(edge('for'), N('medicine', 'Lisinopril'), N('condition', 'High blood pressure')) === null, 'gate: a "for" with a passage naming both passes');
  ok(HL.gateProblem(edge('for', T), N('medicine'), N('condition')) !== null, 'gate 4: proof-required rel without a passage is dropped');
  ok(HL.gateProblem(edge('for'), N('medicine'), N('condition', 'Diabetes', { suggested: true })) !== null, 'gate 1/2/9: the condition must already be on the list');
  ok(HL.gateProblem(edge('interacts with'), N('medicine'), N('medicine')) !== null, 'gate 3: never interacts with');
  ok(HL.gateProblem(edge('side effect of'), N('symptom'), N('medicine')) !== null, 'gate 3: never side effect of as a link');
  ok(HL.gateProblem(edge('stopped because'), N('medicine'), N('symptom')) !== null, 'gate 3: never stopped because');
  ok(HL.gateProblem(edge('for'), N('medicine'), N('condition', 'HIV infection')) !== null, 'gate 5: nothing touches a sensitive thing');
  ok(HL.gateProblem(edge('test for'), N('lab_result', 'BRCA genetic test'), N('condition')) !== null, 'gate 5: genetic tests are sensitive');
  ok(HL.gateProblem({ what: 'same', rel: null, reasons: [{ t: 'name', a: 'hydroxyzine', b: 'hydralazine' }] }, N('medicine', 'hydroxyzine'), N('medicine', 'hydralazine')) !== null, 'gate 6: no fuzzy medicine merges (look-alikes)');
  ok(HL.gateProblem({ what: 'same', rel: null, reasons: [{ t: 'name', a: 'a', b: 'b' }] }, N('family_history'), N('family_history')) !== null, 'gate 7: family history is never "same as"');
  ok(HL.gateProblem(edge('for'), N('medicine'), N('family_history')) !== null, 'gate 7: family history is never the person\'s condition');
  ok(HL.gateProblem(edge('ordered', T), N('seller', 'Cost Plus Drugs'), N('lab_test')) !== null, 'gate 8: a seller never orders');
  ok(HL.gateProblem(edge('for', []), N('medicine'), N('condition')) !== null, 'promise 2: no reason, not shown');
  ok(HL.gateProblem({ what: 'same', rel: null, reasons: [{ t: 'name', a: 'Dr. A. Patel', b: 'Anita Patel MD' }] }, N('doctor', 'Dr. A. Patel'), N('doctor', 'Anita Patel MD')) === null, 'gate: two doctors may be asked about');
}

// ---------------------------------------------------------------- 8. personal learning, with Accept all weighting
{
  const rows = (n: number, via: 'single' | 'bulk', kind = 'confirm') =>
    Array.from({ length: n }, (_, i) => ({ id: `d${via}${i}`, seq: i + 1, kind, target: JSON.stringify({ target: { edge: { a: `medications:${i}`, rel: 'for', b: 'conditions:1' } } }), payload: via === 'bulk' ? '{"via":"bulk"}' : null, undone_at: null }));
  const single = labelsOf(rows(3, 'single'), { linkRels: ['for'] });
  const bulk = labelsOf(rows(3, 'bulk'), { linkRels: ['for'] });
  ok(single.filter((l) => l.head === 'link').every((l) => l.w === 1 && l.y === 1), 'a single Yes is a link positive with weight 1.0');
  ok(bulk.filter((l) => l.head === 'link').every((l) => l.w === 0.3 && l.y === 1), 'an Accept all Yes is a link positive with weight 0.3');
  ok(labelsOf([{ ...rows(1, 'single')[0], undone_at: 5 }], { linkRels: ['for'] }).length === 0, 'undo removes the label');
  ok(labelsOf(rows(1, 'single', 'reject'), { linkRels: ['for'] })[0].y === 0, 'reject is a link negative');
  ok(labelsOf([{ id: 'm', seq: 1, kind: 'merge', target: JSON.stringify({ into: 't:a', from: 't:b' }), payload: null, undone_at: null }], { linkRels: [] })[0].head === 'same', 'merge is a same-thing positive');
  ok(labelsOf([{ id: 'x', seq: 1, kind: 'edge_remove', target: JSON.stringify({ edge: { a: 'a', rel: 'for', b: 'b' } }), payload: null, undone_at: null }], { linkRels: ['for'] }).some((l) => l.head === 'odd' && l.y === 1), 'edge_remove is an oddity positive');
  ok(labelsOf([{ id: 'n', seq: 1, kind: 'not_mine', target: JSON.stringify({ target: { record: 'medications:9' } }), payload: null, undone_at: null }], { linkRels: ['for'], suggestedBy: [{ a_key: 'medications:9', rel: 'for', b_key: 'conditions:1' }] })[0]?.y === 0, 'not_mine is a negative for model suggestions touching it');

  // fit: starts only after 8 weighted answers
  const z = (s: number) => Float32Array.from({ length: 4 }, (_, k) => Math.sin(s + k));
  const ex = (n: number, w: number, y: 0 | 1) => Array.from({ length: n }, (_, i) => ({ z: z(i), l0: 0, y, w }));
  ok(fitLayer('link', 'for', ex(8, 1, 1)).active, '8 single answers switch the personal layer on');
  ok(!fitLayer('link', 'for', ex(8, 0.3, 1)).active, '8 Accept all answers do not (2.4 weighted)');
  ok(fitLayer('link', 'for', ex(27, 0.3, 1)).active, '27 Accept all answers do (8.1 weighted)');
  const up = fitLayer('link', 'for', ex(20, 1, 1));
  const down = fitLayer('link', 'for', ex(20, 1, 0));
  const pUp = applyLayer(up, 0.5, z(1));
  const pDown = applyLayer(down, 0.5, z(1));
  ok(pUp > 0.5 && pUp <= 0.6 + 1e-9, `Yes answers raise a score by at most the cap (0.5 -> ${pUp.toFixed(3)})`);
  ok(pDown < 0.5, `No answers lower it freely (0.5 -> ${pDown.toFixed(3)})`);
  ok(Math.abs(applyLayer(fitLayer('link', 'for', ex(20, 0.3, 1)), 0.5, z(1)) - 0.5) < Math.abs(pUp - 0.5), 'bulk answers move the score less than single ones');
  ok(applyLayer(down, 0.5, z(1)) > 0.05, 'pulled toward the shipped model: a few answers nudge, never overturn');

  // the decisions API records "Accept all" as via: bulk
  const sql = sqlOf();
  const g = makeGraph({ nodes: 70, seed: 23 });
  await putGraph(sql, 'p2', g);
  const dec = createDecisions({ sql });
  const meds = g.nodes.filter((n) => n.layer === 'record' && n.kind === 'medicine');
  const cond = g.nodes.find((n) => n.layer === 'record' && n.kind === 'condition')!;
  const ids: string[] = [];
  for (let i = 0; i < meds.length; i++) ids.push((await dec.decide('p2', { kind: 'confirm', target: { edge: { a: meds[i].key, rel: 'for', b: cond.key } } }, 'person', i % 2 ? { via: 'bulk' } : undefined)).id);
  const listed = await dec.list('p2');
  ok(listed.filter((d) => d.via === 'bulk').length === Math.floor(meds.length / 2), 'decide(…, { via: "bulk" }) is kept and listed as via: bulk');
  const [row] = await sql.all<{ payload: string }>('SELECT payload FROM pg_decisions WHERE id = ?', ids[1]);
  ok(row?.payload === '{"via":"bulk"}', 'stored in pg_decisions.payload');
  const L = new GraphLearner(loadPgw(makeModel({ seed: 43 })), { sql, rels: HL.ALLOWED_RELS });
  const st = await L.adapt('p2');
  ok(st.answers === meds.length * 2 && st.byHead.link?.pos === meds.length, `adapt reads the decisions (${st.answers} labels)`);
  const saved = await loadLayers(sql, 'p2', L.id);
  ok(saved.layers.has('link|for'), 'the personal layer is saved in pg_learn');
  const wsum = saved.layers.get('link|for')!.wsum;
  const expect = Math.ceil(meds.length / 2) * 1 + Math.floor(meds.length / 2) * 0.3;
  ok(near(wsum, expect, 1e-4), `weights add up: single 1.0 + bulk 0.3 (${wsum.toFixed(2)} = ${expect.toFixed(2)})`);
  const again = await L.adapt('p2');
  const saved2 = await loadLayers(sql, 'p2', L.id);
  ok(again.answers === st.answers && saved2.layers.get('link|for')!.alpha === saved.layers.get('link|for')!.alpha, 'refitting from the same decisions is a no-op');
  await dec.undo(ids[0]);
  ok((await L.adapt('p2')).answers === st.answers - 2, 'an undo removes its labels at the next refit');
  await L.resetPersonal('p2');
  ok((await sql.all('SELECT 1 FROM pg_learn WHERE scope = ?', 'p2')).length === 0, 'reset forgets pg_learn (decisions stay)');
  ok((await dec.list('p2')).length === meds.length - 1, 'decisions stay after reset');
  await graphStore(sql).dropScope('p2');
  ok((await sql.all('SELECT 1 FROM pg_learn_vec WHERE scope = ?', 'p2')).length === 0, 'dropScope empties pg_learn_vec');
}

// ---------------------------------------------------------------- 9. the health functions and their words
{
  const sql = sqlOf();
  // no model file: every function says null, the app runs as before
  HL.setLearnSource({ sql, model: null });
  ok((await HL.missingLabs('p3')) === null && (await HL.visitRiskNudge('p3')) === null && (await HL.checkTheseItems('p3')) === null && (await HL.whereToGo('p3', null)) === null, 'no model file: every function returns null');
  ok((await HL.labForecast('p3', 'a1c')) === null && (await HL.costOfCare('p3', 'a1c')) === null && (await HL.medicineSavings('p3')) === null, 'no model file: forecasts and money return null');
  const em = await HL.whereToGo('p3', { place: '911', emergency: true });
  ok(em?.from === 'rules' && em.places[0] === '911', 'emergencies always win, with or without a model');

  const g = makeGraph({ nodes: 80, seed: 29 });
  const symRec = g.nodes.find((n) => n.kind === 'symptom' && n.layer === 'thing')!;
  g.nodes.push({ ...symRec, id: 'r:symptom:x', layer: 'record', key: 'conditions:sym', h: 'hs' });
  await putGraph(sql, 'p3', g);
  await putPerson(sql, 'p3', 1966, 'F');
  HL.setLearnSource({ sql, model: makeModel({ seed: 51, heads: allHeads(8).specs }) });
  const home = await HL.missingLabs('p3', { surface: 'home', max: 9 });
  const screen = await HL.missingLabs('p3', { surface: 'screen', max: 9 });
  ok(!!home && home.every((r) => !/hiv/i.test(r.item)), 'sensitive tests never surface on Home');
  ok(!!screen && screen.some((r) => /hiv/i.test(r.item)), 'they may show on the person\'s own screen');
  ok(!!screen && !screen.some((r) => r.item === 'lipid_panel'), 'an item whose threshold is null is never shown, even on screen');
  ok(!!screen && screen.every((r) => /^You may be due for a .+ test\. Worth asking your doctor about it\.$/.test(r.say.en)), 'missing labs: "you may be due for …", never a result');
  const vr = await HL.visitRiskNudge('p3');
  ok(!!vr && vr.say.en === 'A primary care visit could help you stay ahead of things.' && !/\d/.test(vr.say.en), 'ER-visit head: a primary-care nudge, never a number');
  const er = await HL.earlyRiskNudges('p3');
  ok(!!er && er.length >= 1 && er.every((r) => r.say.en.startsWith('Worth asking your doctor about') && !/\d|%|risk/i.test(r.say.en.replace('A1c', ''))), 'early-risk head: "worth asking your doctor about …", no numbers, no disease-risk words');
  ok(!!er && !er.some((r) => r.item === 'diabetes' || r.item === 'high_blood_pressure'), 'early risk only for conditions the person does not already have');
  const se = await HL.possibleSideEffects('p3');
  ok(!!se && se.every((r) => /^Ask your doctor or pharmacist if .+ could be related to .+\.$/.test(r.say.en)), 'side-effect head: "ask your doctor or pharmacist if it could be related"');
  const sav = await HL.medicineSavings('p3');
  ok(!!sav && sav.every((r) => !HL.FORBIDDEN_WORDS.test(r.say.en) && !/stop|switch/i.test(r.say.en)), 'medicine outputs never say stop or switch');
  const lf = await HL.labForecast('p3', 'a1c', { unit: '%' });
  ok(lf === null || (lf.lo <= lf.mean && lf.mean <= lf.hi), 'lab forecast: this untrained model\'s wild guess is held back, or an interval in order (shipped-model-selftest checks the real one)');
  const oop = await HL.oopYear('p3');
  ok(oop === null || oop.lo <= oop.mean && oop.mean <= oop.hi && (oop.deductibleMonth === null || /^[A-Z][a-z]+$/.test(oop.deductibleMonth)), `out-of-pocket year in dollars with an interval (${oop?.lo} to ${oop?.hi})`);
  const rts = await HL.repeatTooSoon('p3');
  ok(!!rts && rts.every((r) => /^Ask if you need the .+ again so soon\.$/.test(r.say.en)), 'repeat too soon: "ask if you need it again"');
  const hg = await HL.helpedReachGoal('p3');
  ok(!!hg && hg.every((r) => r.say.en.startsWith('People with your pattern often found')), 'helped reach goal: "people with your pattern often …", never advice');
  const wg = await HL.whereToGo('p3', { place: 'urgent_care', emergency: false });
  ok(!!wg && wg.places[0] === 'urgent_care', 'where to go: the triage rules\' answer stays first');
  const wg911 = await HL.whereToGo('p3', { place: 'er', emergency: false });
  ok(wg911?.from === 'rules', 'where to go: the ER from the rules is never overridden');
  const cc = await HL.costOfCare('p3', 'primary_care');
  ok(cc === null || cc.lo <= cc.mean && cc.mean <= cc.hi && cc.say.en.includes('a primary care visit'), `cost of care in dollars for one visit type (${cc?.lo} to ${cc?.hi})`);
  const nq = await HL.nextQuestion('p3');
  ok(nq === null || nq.say.en.startsWith('One question that would help:'), 'next question: one plain question or nothing');
  ok((await HL.nextCareSteps('p3')) !== null && (await HL.refillGapRisk('p3')) !== null && (await HL.helpedReachGoal('p3'))!.length > 0, 'every declared head has a function (and the above-goal readings reach helped_reach_goal)');

  // the file marks a head null: never shown
  const nulled = allHeads(8).specs.map((h) => (['er_visit_12m', 'lab_trajectory', 'where_to_go', 'oop_year'].includes(h.name) ? { ...h, thresholds: null } : h));
  HL.setLearnSource({ sql, model: makeModel({ seed: 51, heads: nulled }) });
  ok((await HL.visitRiskNudge('p3')) === null, 'null threshold: the ER-visit nudge says nothing (it used to fall back to 0.5)');
  ok((await HL.labForecast('p3', 'a1c')) === null && (await HL.oopYear('p3')) === null, 'null threshold: forecasts the file marks null say nothing');
  const wgn = await HL.whereToGo('p3', { place: 'urgent_care', emergency: false });
  ok(wgn?.from === 'rules' && wgn.places.join() === 'urgent_care', 'null threshold: where-to-go keeps only the rules\' answer');
  HL.setLearnSource({ sql, model: makeModel({ seed: 51, heads: allHeads(8).specs }) });
  const items = await HL.checkTheseItems('p3');
  ok(!!items && items.length <= 5 && items.every((i) => i.yes && i.no && (i.question.key === 'qLink' || i.question.key === 'qSame')), `Check these rows use the existing words, at most 5 (${items?.length})`);
  ok(items!.filter((i) => i.type === 'ai_suggestion').every((i) => i.yes?.kind === 'edge_add' && i.no?.kind === 'reject'), 'a model link: Yes adds it, No keeps it out');
  // all templates are safe words
  const fillAll = Object.keys(HL.LEARN_WORDS_EN).map((k) => HL.say(k, { test: 'A1c', mean: 6, lo: 5, hi: 7, unit: '%', step: 'eye exam', check: 'x', medicine: 'Metformin', amount: 10, days: 9, symptom: 'cough', what: 'a visit', question: 'q', month: 'May', action: 'a walk', places: 'urgent care', vital: 'walking speed', direction: 'lower', span: '2 weeks' }).en);
  ok(fillAll.every((t) => !HL.FORBIDDEN_WORDS.test(t)), 'no template diagnoses, says stop/switch, "safe", or gives a risk number');
  HL.setLearnSource(null);
}

// ---------------------------------------------------------------- 10. personal baselines for the phone checks
{
  const r = (seed: number) => {
    let a = seed;
    return () => ((a = (a * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  };
  const noise = r(7);
  const steady = Array.from({ length: 60 }, (_, i) => ({ day: 1000 + i * 2, value: 1.2 + 0.03 * noise() }));
  ok(baseline(steady.slice(0, 5)).state === 'learning', 'fewer than 8 readings: still learning, no claim');
  ok(baseline(steady).state === 'steady', 'noisy but steady readings: no change');
  const oneBad = [...steady, { day: 1121, value: 0.8 }];
  ok(baseline(oneBad).state === 'steady', 'one bad day is not a change');
  const drop = [...steady.slice(0, 50), ...Array.from({ length: 10 }, (_, i) => ({ day: 1100 + i * 2, value: 1.02 + 0.03 * noise() }))];
  const b = baseline(drop);
  ok(b.state === 'lower' && b.days >= 14, `a 2-week drop is a change (${b.state}, ${b.state !== 'learning' ? b.days : 0} days)`);
  const short = [...steady.slice(0, 50), ...Array.from({ length: 4 }, (_, i) => ({ day: 1100 + i * 2, value: 1.0 }))];
  ok(baseline(short).state === 'steady', 'a drop of under 2 weeks is not yet a change');
  const today = 1120;
  const ch = HL.baselineChanges({ 'Walking speed': drop, 'Reaction time': drop, 'Heart rate variability': steady, 'Blood oxygen (camera estimate)': drop, 'Breathing rate': drop }, { today });
  ok(ch.some((c) => c.name === 'Walking speed' && c.say.en === 'Your walking speed has been lower than your usual for 2 weeks.'), 'walking speed lower: said in plain words');
  ok(!ch.some((c) => c.name === 'Reaction time'), 'direction-aware: a lower (faster) reaction time is not flagged');
  ok(!ch.some((c) => /camera estimate/.test(c.name)), 'camera estimates are excluded');
  ok(ch.some((c) => c.name === 'Breathing rate'), 'breathing rate flags either way');
  ok(ch.every((c) => !HL.FORBIDDEN_WORDS.test(c.say.en)), 'baseline words never diagnose');
  // from the vitals table (no model needed)
  const sql = sqlOf();
  await sql.exec("CREATE TABLE vitals (id TEXT, person_id TEXT, name TEXT, value_text TEXT, unit TEXT, measured_on TEXT, measured_at INTEGER, status TEXT DEFAULT 'confirmed', deleted_at INTEGER)");
  const now = Math.floor(Date.now() / 86_400_000);
  for (const [i, x] of drop.entries()) await sql.run('INSERT INTO vitals (id, person_id, name, value_text, measured_at) VALUES (?,?,?,?,?)', `v${i}`, 'p4', 'Walking speed', x.value.toFixed(2), (now - (1120 - x.day)) * 86_400_000 + 3600_000);
  HL.setLearnSource({ sql, model: null });
  const fromDb = await HL.personalBaselineChanges('p4');
  ok(!!fromDb && fromDb.length === 1 && fromDb[0].direction === 'lower', 'personalBaselineChanges reads the vitals table (no model file needed)');
  HL.setLearnSource(null);
}

// ---------------------------------------------------------------- 12. because, model versions, the scoreboard
{
  const { explainRow } = require('../src/lib/pocket-graph/learn/explain') as typeof import('../src/lib/pocket-graph/learn/explain');
  const { compareVersions, pickModel } = require('../src/lib/pocket-graph/learn/select') as typeof import('../src/lib/pocket-graph/learn/select');
  const { scoreboard, answerOf } = require('../src/lib/pocket-graph/learn/score') as typeof import('../src/lib/pocket-graph/learn/score');

  // explain: finite-difference gradient x input, only upward credit, never the row's own nodes
  const w = loadPgw(makeModel({ seed: 61, heads: allHeads(8).specs }));
  const g = makeGraph({ nodes: 120, seed: 5 });
  const L = new GraphLearner(w, { rels: ['for', 'visit for', 'test for'], sharedKinds: ['doctor', 'visit'] });
  await L.refresh('e', { graph: g });
  const { x, H } = await L.vectorsOf('e');
  const person = x.nodes.findIndex((n) => n.kind === 'person');
  const spec = w.heads.find((h) => h.name === 'missing_labs')!;
  const facts = spec.facts!.map((_, i) => (i === 0 ? 0.45 : i === 1 ? 0 : 0.3));
  const c = explainRow(w, spec, { x, H, person, pool: poolOf(H, x.n, w.header.cfg.d) }, { node: person, facts }, 0);
  ok(c.facts.every((f) => f.w > 0) && c.nodes.every((n) => n.w > 0), 'because: only credit that pushed the score up');
  ok(!c.facts.some((f) => f.index === 1), 'because: a fact at 0 gets no credit');
  ok(!c.nodes.some((n) => n.i === person), 'because: the person is never their own reason');
  ok(c.nodes.length > 0 && c.nodes.length <= 5, `because: linked things ranked (${c.nodes.length})`);
  // the finite-difference gradient matches a direct nudge of one fact
  const one = (f: number[]) => readHead(spec, runHead(w, spec, { x, H, person, pool: poolOf(H, x.n, w.header.cfg.d) }, [{ node: person, facts: f, item: 0 }]))[0].values.p_logit ?? 0;
  const k = c.facts[0]?.index ?? 0;
  const f2 = [...facts];
  f2[k] += 1e-2;
  const slope = (one(f2) - one(facts)) / 1e-2;
  ok(!c.facts.length || near(c.facts[0].w, slope * facts[k], 2e-2 * Math.max(1, Math.abs(slope * facts[k]))), `because: fact credit = gradient x input (${c.facts[0]?.w.toFixed(4)} vs ${(slope * facts[k]).toFixed(4)})`);

  // versions and the model choice
  ok(compareVersions('50.10', '50.9') > 0 && compareVersions('50.0', '50.0-dev') > 0 && compareVersions('50.0-dev', '50.0-dev') === 0 && compareVersions('51', '50.9.9') > 0, 'model versions compare by number, a release beats a pre-release');
  const m1 = makeModel({ seed: 51, heads: allHeads(8).specs });
  const m2 = makeModel({ seed: 52, heads: allHeads(8).specs });
  const bad = m2.slice();
  bad[bad.length - 3] ^= 0xff;
  ok(pickModel([{ from: 'app', bytes: m1 }, { from: 'update', bytes: m2 }]).pick?.from === 'update', 'the newest valid model wins');
  const pb = pickModel([{ from: 'app', bytes: bad }, { from: 'last good', bytes: m1 }]);
  ok(pb.pick?.from === 'last good' && pb.rejected.some((r) => /checksum/.test(r.why)), 'a model whose checksum fails falls back to the last good one');
  ok(pickModel([{ from: 'app', bytes: m2 }, { from: 'last good', bytes: m1 }], { disabled: new Set([loadPgw(m2).id]) }).pick?.from === 'last good', 'a switched-off version is skipped');
  {
    const loose = makeModel({ seed: 51, heads: allHeads(8).specs });
    const strict = makeModel({ seed: 51, heads: allHeads(8).specs.map((h) => ({ ...h, thresholds: null })) });
    const a = pickModel([{ from: 'app', bytes: strict }, { from: 'last good', bytes: loose }]).pick!;
    const b = pickModel([{ from: 'last good', bytes: loose }]).pick!;
    ok(a.from === 'app' && a.sha !== b.sha, 'same weights, new thresholds: a different file, so the saved copy is replaced');
  }
  ok(pickModel([{ from: 'app', bytes: m1 }], { model: 'health-gnn' }).pick === null, 'only the expected model name runs');
  const nan = makeModel({ seed: 53, heads: allHeads(8).specs }, { link_bias: [NaN, 0, 0] });
  ok(pickModel([{ from: 'app', bytes: nan }]).pick === null, 'a model with a number that is not finite never runs');

  // the health side: load newest, keep it as last good, roll back, disable, and back to the app's own
  const sql = sqlOf();
  await putGraph(sql, 'p5', makeGraph({ nodes: 80, seed: 29 }));
  await putPerson(sql, 'p5', 1966, 'F');
  HL.setLearnSource({ sql, model: null, models: [{ from: 'app', bytes: m1 }, { from: 'download', bytes: m2 }] });
  let st = await HL.modelStatus();
  ok(st.from === 'download' && st.id === loadPgw(m2).id, `the phone runs the newest valid model (${st.id})`);
  const rb = await HL.rollbackModel();
  st = await HL.modelStatus();
  ok(rb === loadPgw(m1).id && st.disabled.includes(loadPgw(m2).id), 'rollback switches the running version off and goes back to the one before');
  await HL.enableModelVersion(loadPgw(m2).id);
  ok((await HL.modelStatus()).id === loadPgw(m2).id, 'a version can be switched back on');
  ok((await HL.revertToBundledModel()) === loadPgw(m1).id, 'back to the model inside the app');
  await HL.enableModelVersion(loadPgw(m2).id);
  HL.setLearnSource({ sql, model: null, models: [{ from: 'app', bytes: bad }] });
  ok((await HL.healthModel()) === null, 'only a broken file and no last good one: no model, never a crash');

  // every suggestion carries its model version, its source and a short "because"; shown is logged
  HL.setLearnSource({ sql, model: m1 });
  const id1 = loadPgw(m1).id;
  const labs = (await HL.missingLabs('p5', { surface: 'screen', max: 9 }))!;
  const steps = (await HL.nextCareSteps('p5', { surface: 'home' }))!;
  const all = [...labs, ...steps, ...((await HL.refillGapRisk('p5')) ?? []), ...((await HL.medicineSavings('p5')) ?? [])];
  ok(all.length > 0 && all.every((r) => r.model === id1 && r.source.model === id1 && r.source.head.length > 0), `every suggestion carries the model version (${all.length})`);
  ok(all.some((r) => r.because.length > 0) && all.every((r) => r.because.length <= 2 && r.because.every((b) => /^Because /.test(b.en) && !HL.FORBIDDEN_WORDS.test(b.en))), 'suggestions carry a short, safe "because"');
  ok(steps.every((r) => r.because.every((b) => !/hiv|mental|pregnan/i.test(b.en))), 'a because on Home never names a sensitive thing');
  const becauseWords = Object.keys(HL.LEARN_WORDS_EN).filter((k) => k.startsWith('learn.because')).map((k) => HL.say(k, { name: 'Metformin', what: 'your age' }).en);
  ok(becauseWords.length >= 6 && becauseWords.every((t) => !HL.FORBIDDEN_WORDS.test(t)) && HL.say('learn.becauseTake', { name: 'metformin' }).en === 'Because you take metformin.', 'because words: "Because you take metformin."');
  const shown = await sql.all<{ head: string; model: string }>("SELECT head, model FROM pg_learn_log WHERE scope = 'p5' AND kind = 'shown'");
  ok(shown.length >= labs.length && shown.every((r) => r.model === id1), `shown suggestions are logged on the phone (${shown.length})`);

  // answers: a nudge Yes / No / Undo, and graph decisions that name their source
  await HL.answerSuggestion('p5', labs[0].source, 'yes');
  if (labs[1]) await HL.answerSuggestion('p5', labs[1].source, 'no');
  if (labs[2]) {
    await HL.answerSuggestion('p5', labs[2].source, 'yes');
    await HL.answerSuggestion('p5', labs[2].source, 'undo');
  }
  const dec = createDecisions({ sql });
  const items = (await HL.checkTheseItems('p5')) ?? [];
  ok(items.every((i) => i.origin?.model === id1 && (i.origin.head === 'link' || i.origin.head === 'same')), 'Check these rows carry their model version and head');
  ok(items.filter((i) => i.type === 'ai_suggestion').every((i) => ['whyQuote', 'whyShared', 'whyTime', 'whyNamed'].includes(i.why.key)), 'a model link says why from the person\'s own records');
  const link = items.find((i) => i.type === 'ai_suggestion');
  if (link) {
    const { id } = await dec.decide('p5', link.yes!, 'person', { ...link.origin });
    const row = (await dec.list('p5')).find((d) => d.id === id)!;
    ok(row.source?.model === id1 && row.source.head === 'link', 'the answer keeps the suggestion\'s model version (decisions payload)');
    await dec.decide('p5', { kind: 'reject', target: { edge: { a: 'x', rel: 'for', b: 'y' } } }, 'person', { model: id1, head: 'link', item: 'for' });
  }
  const sb = (await HL.modelScoreboard('p5'))!;
  const ml = sb.find((h) => h.head === labs[0].source.head)!;
  ok(ml.shown >= labs.length && ml.accepted === 1 && ml.rejected === (labs[1] ? 1 : 0) && ml.undone === (labs[2] ? 1 : 0), `scoreboard per head from Yes / No / Undo (${ml.shown} shown, ${ml.accepted} yes, ${ml.rejected} no, ${ml.undone} undone)`);
  ok(ml.accuracy === (labs[1] ? 0.5 : 1) && ml.items.some((i) => i.item === labs[0].item && i.accepted === 1), 'accuracy = Yes / (Yes + No), and per item');
  if (link) {
    const lk = sb.find((h) => h.head === 'link')!;
    ok(lk.accepted === 1 && lk.rejected === 1 && lk.accuracy === 0.5, 'graph decisions count in the scoreboard through their payload');
  }
  // self-learning (self-learn.ts loop 3): an item said no to three times stops being shown to this person; undo brings it back
  {
    const target = labs[labs.length - 1];
    for (const k of [1, 2, 3]) await HL.answerSuggestion('p5', { ...target.source, key: `${target.source.key}#no${k}` }, 'no');
    const after = (await HL.missingLabs('p5', { surface: 'screen', max: 9 }))!;
    ok(!after.some((r) => r.item === target.item) && after.length >= labs.length - 1, `said no 3 times: "${target.item}" is no longer shown to them`);
    const st = (await HL.selfLearnStatus('p5'))!;
    const ev = st.events.find((e) => e.kind === 'muted' && e.detail.endsWith(`|${target.item}`));
    ok(!!ev, 'the switch-off is listed on the screen');
    await HL.undoSelfLearn('p5', ev!);
    ok((await HL.missingLabs('p5', { surface: 'screen', max: 9 }))!.some((r) => r.item === target.item), 'undo on the screen: shown again');
  }
  // pure: odd counts Remove as Yes; undone decisions are not answers; the window is 90 days
  const now = Date.UTC(2026, 11, 1);
  const pay = (head: string) => JSON.stringify({ model: 'm@1', head, item: 'for' });
  const pure = scoreboard(
    [{ model: 'm@1', head: 'odd', item: 'for', key: 'k1', kind: 'shown', at: now - 1000 }, { model: 'm@1', head: 'odd', item: 'for', key: 'k0', kind: 'shown', at: now - 200 * 86_400_000 }],
    [{ kind: 'edge_remove', payload: pay('odd'), made_at: now - 1000, undone_at: null }, { kind: 'confirm', payload: pay('odd'), made_at: now - 1000, undone_at: null }, { kind: 'edge_remove', payload: pay('odd'), made_at: now - 1000, undone_at: now }, { kind: 'edge_add', payload: null, made_at: now, undone_at: null }],
    { now },
  );
  ok(pure.length === 1 && pure[0].shown === 1 && pure[0].accepted === 1 && pure[0].rejected === 1 && pure[0].undone === 1, 'scoreboard (pure): odd Remove = Yes, Keep = No, undone not an answer, 90-day window');
  ok(answerOf('link', 'edge_add') === 'yes' && answerOf('same', 'merge') === 'yes' && answerOf('link', 'reject') === 'no' && answerOf('odd', 'confirm') === 'no', 'answers map to Yes / No by head');
  HL.setLearnSource(null);
}

// ---------------------------------------------------------------- 13. v2 inputs (codes, time on links, answers, none)
{
  const F = require('../src/lib/pocket-graph/learn/features') as typeof import('../src/lib/pocket-graph/learn/features');
  const { readGraph } = require('../src/lib/pocket-graph/learn/read') as typeof import('../src/lib/pocket-graph/learn/read');
  const { NEG, NONE_FEATS, CODE_SYSTEMS } = require('./pg-learn/fixture') as typeof import('./pg-learn/fixture');
  // the trainer's data.py values (h32, hash_bucket, edge_time), computed there
  const H32: [string, number, number][] = [['a', 3826002220, 2771], ['loinc:4548-4', 3398474004, 745], ['rxnorm:860975', 629745944, 465], ['npi:1234567890', 213363957, 2173], ['loinc:é中', 3474491928, 3184]];
  ok(F.fnv1a32('') === 2166136261 && H32.every(([k, h, b]) => F.fnv1a32(k) === h && F.hashBucket(k) === b), 'code hash: FNV-1a over UTF-16 code units and its bucket match the trainer');
  const nd = (p: Partial<LNodeT>): LNodeT => ({ id: 'x', layer: 'record', kind: 'medicine', key: 'k', name: 'n', code_system: null, code: null, first_on: null, last_on: null, ended: null, sensitive: false, suggested: false, props: null, ...p });
  ok(F.hashKey(nd({ code_system: ' x ', code: '1' }), nd({ code_system: ' RxNorm ', code: ' 860975 ' }), CODE_SYSTEMS) === 'rxnorm:860975' && F.hashKey(nd({ code_system: 'name', code: 'Metformin' }), null, CODE_SYSTEMS) === null, 'code hash key: own standard code, else the thing\'s; "name" gives none');
  const today = F.dayNum('2026-12-15')!;
  const n1 = nd({ first_on: '2024-03-05' });
  const n2 = nd({ id: 'y', first_on: '2023', last_on: '2024-01' });
  const n3 = nd({ id: 'z' });
  const e = (valid_from: string | null) => ({ id: 'e', a: 'x', rel: 'for', b: 'y', origin: 'record:x', sensitive: false, valid_from });
  const TT: [number[], number[]][] = [
    [F.edgeTime(n1, n2, e('2024-02-01'), today), [1, 0.39318256327243256, -1, 1, 0.6955592608396297]],
    [F.edgeTime(n1, n2, e(null), today), [1, 0.39318256327243256, -1, 0, 0.6923628628138427]],
    [F.edgeTime(n1, n3, e(null), today), [0, 0, 0, 0, 0.6923628628138427]],
    [F.edgeTime(n3, n3, e(null), today), [0, 0, 0, 0, 0]],
  ];
  ok(TT.every(([a, b]) => a.every((v, i) => near(v, b[i], 1e-6))), 'time on links: the 5 numbers match the trainer\'s edge_time');

  // a v2 file: stamp, none facts, answers, and (when on) codes and time
  const base = makeModel({ seed: 71, v2: {} });
  const wA = loadPgw(base);
  ok(wA.id === 'fixture-gnn@t71' && typeof wA.header.model === 'object', 'v2 model stamp: the learner id reads model.name');
  const g = makeGraph({ nodes: 90, seed: 13 });
  const person = g.nodes.find((n) => n.kind === 'person')!;
  person.props = { none: ['allergies'] };
  const lt = g.nodes.find((n) => n.kind === 'lab_test')!;
  const recs = g.nodes.filter((n) => n.layer === 'record' && n.kind === 'condition');
  const gNeg = { ...g, edges: [...g.edges, { id: 'neg:1', a: recs[0].id, rel: 'rejected_same', b: recs[1].id, origin: 'decision:person', sensitive: false }] };
  const xA = buildInput(g, wA.header);
  const xN = buildInput(gNeg, wA.header);
  const pi = xA.idx.get(person.id)!;
  const fi = (name: string) => wA.header.features.node.indexOf(name);
  ok(xA.nFeat === FEAT_COUNT + 3 && xA.feat[pi * xA.nFeat + fi('none:allergies')] === 1 && xA.feat[pi * xA.nFeat + fi('none:medicines')] === 0, 'none facts: the person said no allergies');
  ok([...Array(xA.n).keys()].every((i) => i === pi || NONE_FEATS.every((f) => xA.feat[i * xA.nFeat + fi(f)] === 0)), 'none facts: 0 on every other node');
  ok(xN.src.length === xA.src.length + 1 && [...xA.feat].every((v, i) => v === xN.feat[i]), 'an answer is a message edge, not counted in the degree features');
  ok([...xN.adj[xN.idx.get(recs[0].id)!]].length === [...xA.adj[xA.idx.get(recs[0].id)!]].length, 'an answer adds no adjacency (no candidate or pair-fact change)');
  const hA = await encode(xA, wA);
  const hN = await encode(xN, wA);
  ok(hA.some((v, i) => Math.abs(v - hN[i]) > 1e-6), 'an answer edge changes the vectors (the model hears the No)');
  const wOld = loadPgw(makeModel({ seed: 71 }));
  ok(buildInput(gNeg, wOld.header).src.length === buildInput(g, wOld.header).src.length, 'an older model never sees answer edges');

  // codes and time: with their tensors at zero the result is the same as without them
  const tens = (w: typeof wA) => [...w.t].map(([name, t]) => ({ name, shape: t.shape, data: t.data }));
  const d = wA.header.cfg.d;
  const withV2 = (o: { code?: 'zero' | 'rand'; time?: 'zero' | 'rand' }) => {
    const r = (n: number, seed: number) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 12.9898 + seed) * 0.3);
    const hdr = header({ seed: 71, v2: { code_hash: !!o.code, edge_time: !!o.time } });
    const out = tens(wA).map((t) => {
      if (t.name !== 'inp.weight' || !o.code) return t;
      const [rows, cols] = t.shape;
      const data = new Float32Array(rows * (cols + 16));
      for (let j = 0; j < rows; j++) {
        data.set(t.data.subarray(j * cols, j * cols + 16), j * (cols + 16));
        data.set(r(16, j), j * (cols + 16) + 16);
        data.set(t.data.subarray(j * cols + 16, (j + 1) * cols), j * (cols + 16) + 32);
      }
      return { name: t.name, shape: [rows, cols + 16], data };
    });
    if (o.code) out.push({ name: 'code.weight', shape: [4096, 16], data: o.code === 'zero' ? new Float32Array(4096 * 16) : r(4096 * 16, 5) });
    if (o.time)
      for (let l = 0; l < wA.header.cfg.layers; l++) {
        out.push({ name: `layers.${l}.time.weight`, shape: [d, 5], data: o.time === 'zero' ? new Float32Array(d * 5) : r(d * 5, l + 1) });
        out.push({ name: `layers.${l}.time.bias`, shape: [d], data: o.time === 'zero' ? new Float32Array(d) : r(d, l + 9) });
      }
    return loadPgw(writePgw(hdr, out));
  };
  const gc = { ...gNeg, nodes: gNeg.nodes.map((n) => (n.id === lt.id ? { ...n, code_system: 'loinc', code: '4548-4' } : n)) };
  const w0 = withV2({ code: 'zero', time: 'zero' });
  const x0 = buildInput(gc, w0.header);
  ok(!!x0.hk && !!x0.tf && x0.tf.length === x0.src.length * 5 && x0.hk[x0.idx.get(lt.id)!] === 745, 'v2 input: a code bucket per node and 5 time numbers per edge');
  const ref = await encode(buildInput(gc, wA.header), wA);
  const h0 = await encode(x0, w0);
  ok(ref.every((v, i) => near(v, h0[i], 1e-5)), 'codes and time at zero weight: the same vectors as a model without them');
  const wt = withV2({ time: 'rand' });
  const xt = buildInput(gc, wt.header);
  const ht = await encode(xt, wt);
  ok(ht.some((v, i) => Math.abs(v - ref[i]) > 1e-4), 'time on links changes the vectors');
  // after a change only what it reaches is computed, and the numbers are a full pass's (40 edits in a row, so a
  // small difference would pile up and show)
  const { encodeAll, updateEncode, lastLayer } = require('../src/lib/pocket-graph/learn/gnn') as typeof import('../src/lib/pocket-graph/learn/gnn');
  const { rng } = require('../src/lib/health-graph/learn-synth') as typeof import('../src/lib/health-graph/learn-synth');
  const trained = findAllParity(process.env).map((f) => loadPgw((require('node:fs') as { readFileSync(p: string): Uint8Array }).readFileSync(f.pgw)));
  for (const [label, w, start, vecs] of [
    ['codes and time', withV2({ code: 'rand', time: 'rand' }), gc, false],
    ['no v2', wOld, g, false],
    ['name vectors, odd size', loadPgw(makeModel({ seed: 5, d: 21 })), g, true],
    ...trained.map((t) => ['trained export', t, makeGraph({ nodes: 400, seed: 21 }), false] as const),
  ] as [string, typeof wA, typeof g, boolean][]) {
    const r = rng(99);
    const any = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
    let cur = start;
    const VD = w.header.vocab.vec_dim ?? 256;
    const vectors = vecs ? new Map(cur.nodes.map((n, i) => [n.id, Float32Array.from({ length: VD }, (_, k) => Math.sin(i * 3.1 + k))])) : null;
    let st = await encodeAll(buildInput(cur, w.header, { vectors }), w);
    let worst = 0;
    let fewer = true;
    for (let step = 0; step < 40; step++) {
      const nodes = [...cur.nodes];
      let edges = [...cur.edges];
      const me1 = nodes.find((n) => n.kind === 'person')!;
      const kind = step % 8;
      const k = Math.floor(r() * nodes.length);
      if (kind === 0) nodes[k] = { ...nodes[k], first_on: '2019-03-04', last_on: '2025-01-02' };
      else if (kind === 1) {
        const add = { ...any(nodes.filter((n) => n.layer === 'record')), id: `add${step}`, key: `add:${step}` };
        nodes.splice(Math.floor(r() * nodes.length), 0, add); // in the middle: every row number after it moves
        edges.push({ id: `ae${step}`, a: me1.id, rel: 'mentions', b: add.id, origin: 'rule:x', sensitive: false }, { id: `af${step}`, a: add.id, rel: 'is', b: any(nodes.filter((n) => n.layer === 'thing')).id, origin: 'rule:is', sensitive: false });
        vectors?.set(add.id, Float32Array.from({ length: VD }, (_, q) => Math.cos(step + q)));
      } else if (kind === 2) {
        const gone = any(nodes.filter((n) => n.layer === 'record')).id;
        nodes.splice(nodes.findIndex((n) => n.id === gone), 1);
        edges = edges.filter((e1) => e1.a !== gone && e1.b !== gone);
      } else if (kind === 3) edges.splice(Math.floor(r() * edges.length), 1);
      else if (kind === 4) edges.push({ id: `x${step}`, a: any(nodes).id, rel: any(RELS), b: any(nodes).id, origin: 'record:x', sensitive: false, valid_from: '2022-01-01' });
      else if (kind === 5) edges.reverse();
      else if (kind === 6) nodes[k] = { ...nodes[k], code_system: 'loinc', code: `${step}-1`, ended: '2024-02-02' };
      else edges = edges.map((e1, q) => (q % 9 === 0 ? { ...e1, valid_from: '2021-05-06' } : e1));
      cur = { ...cur, nodes, edges };
      const x1 = buildInput(cur, w.header, { vectors });
      const before = lastLayer(st).slice();
      const u = await updateEncode(st, x1, w, { tick: async () => {}, sliceMs: 0 });
      if (lastLayer(st).some((v, q) => v !== before[q])) fewer = false; // the old vectors must stay as they were
      st = u.state;
      const all = await encode(x1, w);
      lastLayer(st).forEach((v, q) => (worst = Math.max(worst, Math.abs(v - all[q]))));
    }
    ok(worst < 1e-5, `40 changes in a row equal a full pass (${label}): worst ${worst.toExponential(1)} < 1e-5`);
    ok(fewer, `an update leaves the old vectors alone (${label})`);
    ok((await updateEncode(st, st.x, w)).rows.length === 0, `no change, nothing computed (${label})`);
  }
  const wc = withV2({ code: 'rand' });
  const hc = await encode(buildInput(gc, wc.header), wc);
  const li = x0.idx.get(lt.id)!;
  ok(Math.max(...[...Array(d).keys()].map((k) => Math.abs(hc[li * d + k] - ref[li * d + k]))) > 1e-4, 'a standard code changes its node\'s vector');
  // learners, suggestions and heads run on a v2 file
  const Lv = new GraphLearner(withV2({ code: 'rand', time: 'rand' }), { rels: ['for', 'visit for', 'test for'], sharedKinds: ['doctor', 'visit'] });
  await Lv.refresh('v2', { graph: gc });
  ok(Array.isArray(await Lv.suggest('v2', { limit: 5 })), 'a v2 model suggests');

  // on the phone: a No / Different answer becomes a typed edge when the graph is read
  const sql = sqlOf();
  await putGraph(sql, 'p6', g);
  const dec = createDecisions({ sql });
  const [ra, rb] = g.nodes.filter((n) => n.layer === 'record' && n.kind === 'medicine');
  const [ca] = g.nodes.filter((n) => n.layer === 'record' && n.kind === 'condition');
  await dec.decide('p6', { kind: 'reject', target: { edge: { a: ra.key, rel: 'same as', b: rb.key } } });
  const { id: undoMe } = await dec.decide('p6', { kind: 'reject', target: { edge: { a: ra.key, rel: 'for', b: ca.key } } });
  let rg = await readGraph(sql, 'p6');
  ok(rg.edges.some((x) => x.rel === 'rejected_same' && x.a === ra.id && x.b === rb.id) && rg.edges.some((x) => x.rel === 'rejected_link' && x.b === ca.id), 'reading the graph turns rejects into rejected_same / rejected_link edges');
  await dec.undo(undoMe);
  rg = await readGraph(sql, 'p6');
  ok(!rg.edges.some((x) => x.rel === 'rejected_link'), 'an undone answer is not an edge');
  ok(NEG.every((r) => wA.header.vocab.neg_rels!.includes(r)), 'the v2 header lists the answer rels');
}

// ---------------------------------------------------------------- 14. passes in the background, never behind a wait
{
  const sql = sqlOf();
  const g = makeGraph({ nodes: 90, seed: 13 });
  await putGraph(sql, 'bg', g);
  const H = require('../src/lib/health-graph/learn') as typeof import('../src/lib/health-graph/learn');
  H.setLearnSource({ sql, model: makeModel({ seed: 71, heads: allHeads(8).specs }) });
  H.reloadModel();
  let heard = 0;
  const off = H.onModelReady(() => heard++);
  const t0 = H.checkTheseNow('bg');
  ok(Array.isArray(t0) && t0.length === 0, 'Check these answers at once, before any pass');
  ok((await H.modelReady('bg')) === false, 'not ready yet: the caller goes on without the model');
  for (let k = 0; k < 200 && !heard; k++) await new Promise((r) => setTimeout(r, 10));
  ok(heard === 1 && (await H.modelReady('bg')), 'the pass ran behind it, once for both asks, and said so');
  const l = (await H.healthLearner())!;
  const before = await l.vectorsOf('bg');
  const rec = g.nodes.find((n) => n.layer === 'record')!;
  await sql.run('UPDATE pg_nodes SET first_on = ?, h = ? WHERE scope = ? AND id = ?', '2019-01-01', 'moved', 'bg', rec.id);
  for (let k = 0; k < 5; k++) H.modelPassSoon('bg', { delayMs: 5 });
  ok((await l.vectorsOf('bg')).H === before.H, 'until a pass ends, readers get the last finished vectors');
  for (let k = 0; k < 200 && heard < 2; k++) await new Promise((r) => setTimeout(r, 10));
  const after = await l.vectorsOf('bg');
  const i = after.x.idx.get(rec.id)!;
  ok(heard === 2 && after.H.slice(i * 8, i * 8 + 8).some((v, k) => v !== before.H[i * 8 + k]), 'a graph change reaches the model; five asks close together are one pass');
  off();
  // the remembered name check hides exactly what the check itself hides, and a point's own flag always wins
  const names = ['HIV test', 'Biktarvy', 'Metformin', 'Pregnancy test', 'Blood pressure', ''];
  const node = (name: string, sensitive = false) => ({ ...rec, name, sensitive });
  ok([1, 2].every(() => names.every((n) => H.hiddenFromModel(node(n)) === H.isSensitiveThing(n))) && H.hiddenFromModel(node('HIV test')), 'remembering the private-name check changes nothing it hides');
  ok(!H.hiddenFromModel(node('Metformin')) && H.hiddenFromModel(node('Metformin', true)), 'a point marked private is hidden even when its name was seen before');
  // slices: the thread is given back during every pass, and slicing changes nothing
  let ticks = 0;
  const sliced = new GraphLearner(loadPgw(makeModel({ seed: 71 })), { tick: async () => void ticks++, sliceMs: 0 });
  const whole = new GraphLearner(loadPgw(makeModel({ seed: 71 })));
  await sliced.refresh('s', { graph: g });
  await whole.refresh('s', { graph: g });
  const a = (await sliced.vectorsOf('s')).H;
  const b = (await whole.vectorsOf('s')).H;
  ok(ticks > 20 && a.every((v, k) => v === b[k]), `a sliced pass gives the same numbers (${ticks} pauses)`);
  // vectors saved later never bring back a removed person
  const held: (() => Promise<void>)[] = [];
  const late = new GraphLearner(loadPgw(makeModel({ seed: 71 })), { sql, saveLater: (f) => void held.push(f) });
  const rows = async () => (await sql.all('SELECT 1 FROM pg_learn_vec WHERE scope = ? AND learner = ?', 'late', late.id)).length;
  await putGraph(sql, 'late', g);
  await late.refresh('late');
  ok((await rows()) === 0, 'a pass does not wait for the save');
  await held[0]();
  ok((await rows()) > 0, 'the save runs later');
  await sql.run('DELETE FROM pg_learn_vec WHERE scope = ?', 'late');
  await sql.run('DELETE FROM pg_nodes WHERE scope = ?', 'late');
  await held[0]();
  ok((await rows()) === 0, 'a removed person is not saved again');
  H.setLearnSource(null);
  H.reloadModel();
}

// ---------------------------------------------------------------- 15. side effects over very many pairs never hold the thread
{
  const { syntheticGraph } = require('../src/lib/health-graph/learn-synth') as typeof import('../src/lib/health-graph/learn-synth');
  const { HeadFacts } = require('../src/lib/health-graph/learn-facts') as typeof import('../src/lib/health-graph/learn-facts');
  const g = syntheticGraph({ nodes: 2000, seed: 3 });
  const w = loadPgw(makeModel({ seed: 81, heads: allHeads(8).specs }));
  let last = 0;
  let hold = 0;
  const seen = () => void (hold = Math.max(hold, performance.now() - last));
  const L = new GraphLearner(w, {
    tick: async () => {
      seen();
      await new Promise<void>((r) => setImmediate(() => r()));
      last = performance.now();
    },
  });
  await L.refresh('many', { graph: g });
  const today = Math.floor(Date.UTC(2026, 0, 1) / 86_400_000);
  const { x } = await L.vectorsOf('many');
  const person = x.nodes.findIndex((n) => n.kind === 'person');
  const sizes = [...new HeadFacts(x, person, {}, today).sideEffectRows()].map((b) => b.length);
  const pairs = sizes.reduce((a, b) => a + b, 0);
  ok(pairs > 100_000 && Math.max(...sizes) <= 64, `pairs are made at most 64 at a time (${pairs} pairs)`);
  // the best of three runs, so a busy machine does not decide the test; one block over all pairs would fail every time
  let best = Infinity;
  let top: Awaited<ReturnType<typeof L.evalHead>> = [];
  for (let k = 0; k < 3; k++) {
    hold = 0;
    last = performance.now();
    top = await L.evalHead('many', 'side_effect', (x1, p1) => new HeadFacts(x1, p1, {}, today).sideEffectRows(), { keep: (p) => p >= 0.1, top: 2 });
    seen();
    best = Math.min(best, hold);
  }
  ok(best <= 16, `side-effect scoring never holds the thread over 16 ms (longest ${best.toFixed(1)} ms)`);
  const P = (r: (typeof top)[number]) => r.personal ?? r.values.p;
  const all = (await L.evalHead('many', 'side_effect', new HeadFacts(x, person, {}, today).rows(L.head('side_effect')!)!)).filter((r) => P(r) >= 0.1).sort((a, b) => P(b) - P(a));
  const sig = (rs: typeof top) => JSON.stringify(rs.map((r) => [r.node_id, r.b_id, P(r)]));
  ok(top.length === 2 && sig(top) === sig(all.slice(0, 2)), 'keeping only the top rows shows exactly what scoring and sorting all of them shows');
}

// ---------------------------------------------------------------- 16. side effects: each pair once, never a symptom from before the medicine
{
  const { healthRecords } = require('../src/lib/health-graph/records') as typeof import('../src/lib/health-graph/records');
  const { HeadFacts } = require('../src/lib/health-graph/learn-facts') as typeof import('../src/lib/health-graph/learn-facts');
  const { saysStarted, clearlyBefore } = require('../src/lib/health-graph/med-start') as typeof import('../src/lib/health-graph/med-start');
  const H = require('../src/lib/health-graph/learn') as typeof import('../src/lib/health-graph/learn');

  // the words
  const yes: [string, string][] = [
    ['Lisinopril 10 mg, started 3/5/2024', '2024-03-05'], ['Start date: 03/05/2024', '2024-03-05'], ['taking metformin since March 2024', '2024-03'], ['since 2019', '2019'],
    ['Dose increased to 20 mg on 2024-06-01', '2024-06-01'], ['restarted June 1, 2024', '2024-06-01'], ['Empezó el 5 de marzo de 2024', '2024-03-05'], ['depi 2019', '2019'],
  ];
  const no: [string, string][] = [
    ['Lisinopril 10 mg, filled 3/5/2024', '2024-03-05'], ['Lisinopril 10 mg 2024-03-05', '2024-03-05'], ['Start taking daily. Filled 3/5/2024', '2024-03-05'], ['Added 2024-03-05', '2024-03-05'],
    ['Written 3/5/2024', '2024-03-05'], ['started 1/1/2020, refilled 3/5/2024', '2024-03-05'], ['Lisinopril', '2024-03-05'],
  ];
  for (const [t, d] of yes) ok(saysStarted(t, d), `a stated start: "${t}"`);
  for (const [t, d] of no) ok(!saysStarted(t, d), `not a stated start: "${t}" for ${d}`);
  ok(saysStarted('I started it last July', '2026-07', new Date(2026, 11, 13)), 'a start said in words is read against the day it was said');
  ok(clearlyBefore('2024-02', '2024-03-10') && clearlyBefore('2023', '2024-03') && !clearlyBefore('2024-03', '2024-03-10') && !clearlyBefore('2024', '2024-03-10'), 'partial dates: earlier only when earlier at that precision');

  // blood pressure as the app saves it: one cuff reading gives both numbers; a camera estimate gives none
  {
    const node = (id: string, name: string) => ({ id, layer: 'record', kind: 'vital', key: id, name, code_system: null, code: null, first_on: '2026-12-01', last_on: '2026-12-01', ended: null, sensitive: false, suggested: false, props: {}, h: id });
    const x = buildInput({ nodes: [node('a', 'Blood pressure: 128/82 mmHg, 2026-12-01'), node('b', 'Blood pressure (camera estimate): 150/95 mmHg, 2026-12-01'), node('c', 'Systolic blood pressure: 131 mm[Hg]')], edges: [], passages: [], mentions: [] } as unknown as LearnGraph, loadPgw(makeModel({ seed: 5 })).header);
    const v = new HeadFacts(x, 0, {}, Math.floor(Date.UTC(2026, 11, 16) / 86_400_000)).values;
    ok(v.systolic_bp.map((r) => r[1]).join() === '128,131' && v.diastolic_bp.map((r) => r[1]).join() === '82', 'blood pressure: cuff readings count, camera estimates never do');
  }

  // rows as the app saves them → the graph's records → the pairs the model may ask about
  type Med = { on: string | null; said?: string; doc?: string };
  const pairsOf = (meds: Med[], symptoms: string[], other: { on: string }[] = []) => {
    const row = (id: string, o: object) => ({ id, person_id: 'p', status: 'confirmed', created_at: Date.UTC(2025, 0, 1), updated_at: 1, ...o });
    const snap = {
      people: [{ id: 'p', name: 'Test' }],
      medications: meds.map((m, i) => row(`m${i}`, { raw_text: 'Lisinopril 10 mg', started_on: m.on })),
      conditions: [...symptoms.map((s, i) => row(`s${i}`, { label: 'Dry cough', category: 'symptom', since: s })), ...other.map((o, i) => row(`o${i}`, { label: 'Dizziness', category: 'symptom', since: o.on }))],
      documents: meds.flatMap((m, i) => (m.doc ? [row(`d${i}`, { title: 'List', extracted_text: m.doc })] : [])),
      provenance: meds.map((m, i) => row(`v${i}`, { entity_table: 'medications', entity_id: `m${i}`, quote: m.said ?? 'Lisinopril 10 mg', decision: 'confirmed', document_id: m.doc ? `d${i}` : null })),
    };
    const base = { layer: 'thing', code_system: null, code: null, first_on: null, last_on: null, ended: null, sensitive: false, suggested: false, props: null };
    const things = [['person', 'Me'], ['medicine', 'Lisinopril'], ['symptom', 'Dry cough'], ['symptom', 'Dizziness']].map(([kind, name], i) => ({ ...base, id: `t${i}`, kind, key: `t${i}`, name, h: `t${i}` }));
    const recs = healthRecords(snap as never, 'p').filter((r) => r.kind === 'medicine' || r.kind === 'symptom');
    const g = {
      nodes: [...things, ...recs.map((r) => ({ ...base, id: r.ref, layer: 'record', kind: r.kind, key: r.ref, name: r.name, first_on: r.date, last_on: r.date, props: r.props, h: r.ref }))],
      edges: recs.map((r, i) => ({ id: `e${i}`, a: r.ref, rel: 'is', b: r.kind === 'medicine' ? 't1' : r.ref.startsWith('conditions:o') ? 't3' : 't2', origin: 'rule:is', sensitive: false, h: `e${i}` })),
      passages: [],
      mentions: [],
    } as LearnGraph;
    const x = buildInput(g, loadPgw(makeModel({ seed: 5 })).header);
    const f = new HeadFacts(x, 0, {}, Math.floor(Date.UTC(2026, 0, 1) / 86_400_000));
    return { g, pairs: [...f.sideEffectRows()].flat().map((r) => `${x.ids[r.a!]}>${x.ids[r.b!]}`.replace(/medications:|conditions:/g, '')) };
  };
  const START = 'Lisinopril 10 mg, started 2024-03-10';
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  ok(same(pairsOf([{ on: '2024-03-10', said: START }], ['2024-02-01']).pairs, []), 'before: a symptom from before the stated start is not asked about');
  ok(same(pairsOf([{ on: '2024-03-10', said: START }], ['2024-04-01']).pairs, ['m0>s0']), 'after: a symptom from after the start is');
  ok(same(pairsOf([{ on: '2024-03-10', said: START }], ['2024-03-10']).pairs, ['m0>s0']), 'the same day is kept');
  ok(same(pairsOf([{ on: '2024-03-10' }], ['2024-02-01']).pairs, ['m0>s0']), 'a date nobody called a start (added or first seen) rules nothing out');
  ok(same(pairsOf([{ on: '2024-03-10', said: 'Lisinopril 10 mg filled 2024-03-10' }], ['2024-02-01']).pairs, ['m0>s0']), 'a fill date rules nothing out');
  ok(same(pairsOf([{ on: '2024-03-10', doc: 'Metformin filled 2024-03-10\nLisinopril 10 mg  Start: 03/10/2024' }], ['2024-02-01']).pairs, []), "the start is also read from the document's own line");
  ok(same(pairsOf([{ on: '2024-03-10', doc: 'Metformin started 2024-03-10\nLisinopril 10 mg 03/10/2024' }], ['2024-02-01']).pairs, ['m0>s0']), "another medicine's start is not this one's");
  ok(same(pairsOf([{ on: '2024-03', said: 'Lisinopril since March 2024' }], ['2024-03-02', '2024-03', '2024-02-27', '2024']).pairs, ['m0>s0', 'm0>s1', 'm0>s3']), 'partial dates: only the symptom from an earlier month is left out');
  ok(same(pairsOf([{ on: '2024-03-10', said: START }], ['2024-02-01', '2024-04-05']).pairs, ['m0>s1']), 'recurrence: the same symptom again after the start counts, by the later record');
  const dose = pairsOf([{ on: '2022-01-05', said: 'Lisinopril started 2022-01-05' }, { on: '2024-03-10', said: 'Lisinopril dose increased to 20 mg on 2024-03-10' }], ['2024-04-01', '2024-02-01']);
  ok(same(dose.pairs, ['m1>s0']), 'dose change: its own stated date is a start (after it: asked; before it: not)');
  ok(same(pairsOf([{ on: '2024-03-10', said: START }, { on: '2024-05-01' }], ['2024-02-01']).pairs, []), 'a later fill of a medicine with a stated start does not bring the symptom back');
  ok(same(pairsOf([{ on: '2024-01-10' }, { on: '2024-03-10', said: START }], ['2024-02-01']).pairs, ['m0>s0']), 'a record from before the stated start shows it was already in use: kept');

  // what is shown: many records, two slots, two different suggestions
  const many = pairsOf([1, 2, 3, 4, 5].map((m) => ({ on: `2024-0${m}-10` })), ['2024-03-01', '2024-04-01', '2024-05-01'], [{ on: '2024-05-20' }]);
  ok(many.pairs.length > 10, 'duplicates: many record pairs');
  const heads = allHeads(8).specs.map((s) => (s.name === 'side_effect' ? { ...s, thresholds: 0 } : s));
  const sql = sqlOf();
  await putGraph(sql, 'p', many.g);
  H.setLearnSource({ sql, model: makeModel({ seed: 91, heads }) });
  H.reloadModel();
  const shown = (await H.possibleSideEffects('p'))!;
  ok(shown.length === 2 && new Set(shown.map((s) => s.symptom)).size === 2, `duplicates: the two slots hold two different suggestions (${shown.map((s) => s.symptom).join(', ')})`);
  ok(shown.every((s) => /^Ask your doctor or pharmacist if .+ could be related to .+\.$/.test(s.say.en) && !/stop|switch|%/i.test(s.say.en)), 'the wording is unchanged');
  const l = (await H.healthLearner())!;
  const all = await l.evalHead('p', 'side_effect', (x, p) => new HeadFacts(x, p, {}, 0).sideEffectRows());
  const best = Math.max(...all.map((r) => r.personal ?? r.values.p));
  ok(all.some((r) => (r.personal ?? r.values.p) === best && shown[0].source.key.includes(r.node_id!) && shown[0].source.key.includes(r.b_id!)), 'the best-scoring record pair speaks for its group');
  H.setLearnSource(null);
  H.reloadModel();
}

// ---------------------------------------------------------------- 11. parity with PyTorch
{
  const found = findAllParity(process.env);
  if (!found.length) console.log('SKIP parity: no exported .pgw + .ref.json found (set PG_LEARN_PARITY=<run dir> after training/health-gnn/train/export.py)');
  for (const f of found) {
    const r = await parity(f.pgw, f.ref);
    const worst = Math.max(...Object.values(r.worst));
    console.log(`parity: ${r.people} reference people from ${f.pgw}`, JSON.stringify(Object.fromEntries(Object.entries(r.worst).map(([k, v]) => [k, Number(v.toExponential(2))]))));
    ok(worst < r.tolerance, `parity with PyTorch: max abs diff ${worst.toExponential(2)} < ${r.tolerance}`);
    if (!r.heads.length) console.log('SKIP parity of declared heads: the reference file has no outputs.heads yet');
    else {
      ok(r.heads.length === w14(f.pgw), `parity covers every declared head (${r.heads.length})`);
      ok(Object.keys(r.worst).some((k) => k.startsWith('item-row:')), 'parity checks rows that keep their own item');
      // the phone's facts (learn-facts.ts) vs the trainer's. Not comparable: lab_trajectory's horizon (the phone uses
      // 182 days), side_effect timing (the trainer dates onsets from the full history) and same-day lab ties.
      const fc = factsCheck(f.pgw, f.ref, 1e-4, { lab_trajectory: [5] });
      for (const [h, v] of Object.entries(fc.heads)) {
        const loose = h === 'side_effect' || h === 'repeat_too_soon';
        ok(loose ? v.matched * 2 >= v.rows : v.matched === v.rows, `facts for ${h} match the trainer's (${v.matched}/${v.rows})`);
      }
    }
  }
}

console.log(`pg-learn-selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
