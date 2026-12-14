// Phase 1 self-test: points and links from the test family, then how well EmbeddingGemma 2 finds
// the points each question needs, at each vector size. Run:
//   GRAPH_EMBED_MODULES=/path/to/node_modules bun scripts/graph-core-selftest.ts
// Without GRAPH_EMBED_MODULES only the structure checks run.
import { buildPoints } from '../src/lib/graph/points';
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { VectorIndex, fit, indexPoints, queryText } from '../src/lib/graph/vectors';
import { FIXTURE } from './graph-testset/fixture';
import { QUESTIONS } from './graph-testset/questions';
import { hfEmbedder } from './graph-testset/hf-embedder';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

const points = buildPoints(FIXTURE);
const approved = approvedPoints();
const edges = buildEdges(FIXTURE, [...points, ...approved]);
const ref = new Set(points.map((p) => p.ref));
const has = (a: string, rel: string, b: string) => edges.some((e) => e.a === a && e.rel === rel && e.b === b);

ok(points.length > 50, `points built (${points.length})`);
ok(approved.length > 150, `approved points (${approved.length})`);
for (const r of ['people:rosa', 'medications:m4', 'series:reading@rosa', 'series:steps@rosa', 'lab_results:l6', 'care_orders:o2']) ok(ref.has(r), `point ${r}`);
ok(points.find((p) => p.ref === 'medications:m4')?.kind === 'supplement', 'biotin is a supplement point');
ok(points.find((p) => p.ref === 'lab_results:l6')?.sensitive, 'HIV result is sensitive');
ok(/Anita Patel/.test(points.find((p) => p.ref === 'medications:m1')?.text ?? ''), 'medicine text names its prescriber');
ok(/131\/82/.test(points.find((p) => p.ref === 'series:reading@rosa')?.text ?? ''), 'series text has the last reading');

const want: [string, string, string][] = [
  ['medications:m1', 'prescribed by', 'care_contacts:d1'],
  ['medications:m1', 'filled at', 'care_contacts:ph1'],
  ['med_prices:pr2', 'price of', 'medications:m1'],
  ['prescriptions:rx1', 'prescription for', 'medications:m1'],
  ['visit_summaries:v1', 'summary of', 'contact_events:e1'],
  ['visit_summaries:v1', 'with', 'care_contacts:d1'],
  ['lab_reports:r1', 'ordered by', 'care_contacts:d1'],
  ['lab_results:l1', 'in report', 'lab_reports:r1'],
  ['lab_results:l1', 'earlier result', 'lab_results:l2'],
  ['lab_results:l1', 'about', 'lab:hemoglobin-a1c'],
  ['lab_results:l4', 'about', 'lab:tsh'],
  ['medications:m1', 'for', 'conditions:c1'],
  ['medications:m2', 'for', 'conditions:c2'],
  ['medications:m3', 'for', 'conditions:c3'],
  ['medications:m7', 'for', 'conditions:c6'],
  ['medications:m4', 'about', 'supp:biotin'],
  ['medications:m7', 'about', 'drug:nsaid'],
  ['medications:m2', 'about', 'drug:ace-arb'],
  ['supp:biotin', 'can affect test', 'lab:tsh'],
  ['drug:nsaid', 'interacts with', 'drug:ace-arb'],
  ['care_orders:o1', 'sent to', 'care_contacts:d2'],
  ['care_orders:o2', 'from visit', 'visit_summaries:v1'],
  ['care_orders:o2', 'about', 'lab:hemoglobin-a1c'],
  ['medications:m1', 'came from', 'documents:doc1'],
  ['conditions:c1', 'about', 'topic:diabetes'],
  ['conditions:c4', 'about', 'topic:heart'],
  ['medications:m8', 'prescribed by', 'care_contacts:d3'],
];
for (const [a, r, b] of want) ok(has(a, r, b), `link ${a} ${r} ${b}`);
ok(!edges.some((e) => (e.a.startsWith('medications:m8') || e.b === 'medications:m8') && (e.a.includes(':d1') || e.b.includes(':d1'))), "Leo's medicine never links to Rosa's doctor");
ok(!has('medications:m1', 'for', 'conditions:c2'), 'metformin is not for blood pressure');

const emb = await hfEmbedder();
if (!emb) console.log('(no GRAPH_EMBED_MODULES: skipped the EmbeddingGemma 2 measurement)');
else {
  const full = new VectorIndex(emb.model);
  const all = [...points, ...approved];
  const t0 = Date.now();
  await indexPoints(full, all, emb);
  console.log(`indexed ${all.length} points in ${Date.now() - t0} ms`);
  const qs = QUESTIONS.filter((q) => q.needs.length);
  const qv = await emb.embed(qs.map((q) => queryText(q.q)));
  (emb as any).save?.();
  for (const dim of [768, 512, 256, 128]) {
    const ix = new VectorIndex(emb.model);
    for (const p of all) ix.set(p.ref, fit((full as any).vecs.get(p.ref), dim));
    let found = 0;
    let need = 0;
    let firstHit = 0;
    qs.forEach((q, i) => {
      const person = q.person ?? 'rosa';
      const owner = new Map(all.map((p) => [p.ref, p.person]));
      const hits = ix.search(fit(qv[i], dim), 8, 0, (r) => owner.get(r) === person || owner.get(r) === null).map((h) => h.ref);
      const personNeeds = q.needs.filter((r) => !r.includes(':') || owner.get(r) !== null);
      need += personNeeds.length;
      found += personNeeds.filter((r) => hits.includes(r)).length;
      if (personNeeds.some((r) => hits.includes(r))) firstHit++;
    });
    console.log(`dim ${dim}: vectors alone find ${((100 * found) / need).toFixed(0)}% of needed points in the top 8; a start point for ${firstHit}/${qs.length} questions`);
  }
}
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
