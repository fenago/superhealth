// The super brain's walk, scored on the graph test set (docs/architecture/graph-core.md §12).
//   bun scripts/graph-walk-selftest.ts                      names, kinds and links only
//   GRAPH_EMBED_MODULES=/path/to/node_modules bun scripts/graph-walk-selftest.ts   plus EmbeddingGemma 2
// Targets (§12): 90% of needed refs packed, 80% of multi-step questions complete, 100% not-covered,
// 0 sensitive packed for cloud, 0 other-person refs.
import { buildPoints } from '../src/lib/graph/points';
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { DIM, VectorIndex, fit, indexPoints, queryText } from '../src/lib/graph/vectors';
import { walk } from '../src/lib/graph/walk';
import { FIXTURE, TODAY } from './graph-testset/fixture';
import { HELD_OUT, QUESTIONS as TUNED } from './graph-testset/questions';
const QUESTIONS = process.argv.includes('--held-out') ? HELD_OUT : TUNED;
import { hfEmbedder } from './graph-testset/hf-embedder';

declare const process: { exit(code: number): never; argv: string[] };
const verbose = process.argv.includes('-v');

const points = buildPoints(FIXTURE);
const approved = approvedPoints();
const edges = buildEdges(FIXTURE, [...points, ...approved]);
const owner = new Map([...points, ...approved].map((p) => [p.ref, p.person]));

const emb = await hfEmbedder();
let index: VectorIndex | null = null;
let qvecs: Float32Array[] = [];
if (emb) {
  const full = new VectorIndex(emb.model);
  await indexPoints(full, [...points, ...approved], { ...emb, dim: DIM });
  index = full;
  qvecs = (await emb.embed(QUESTIONS.map((q) => queryText(q.q)))).map((v) => fit(v, DIM));
  (emb as any).save?.();
}

let top8 = 0, nfacts = 0, scored = 0;
let need = 0, got = 0, multi = 0, multiOk = 0, nc = 0, ncOk = 0, answerable = 0, answered = 0, leaks = 0, sens = 0, wrongPerson = 0;
const rows: string[] = [];
QUESTIONS.forEach((q, i) => {
  const person = q.person ?? 'rosa';
  const r = walk({ question: q.q, person, points, approved, edges, qvec: qvecs[i] ?? null, index, screen: q.screen ? [q.screen] : [], cloud: !!q.cloud, notesAllowed: true, today: TODAY });
  const packed = new Set(r.refs);
  const miss = q.needs.filter((x) => !packed.has(x));
  if (r.covered && q.needs.length) {
    const firstPersonal = r.facts.slice(0, 8).map((f) => f.ref);
    const want = q.needs.filter((x) => !/^(lab|topic|supp|drug):/.test(x));
    top8 += want.filter((x) => firstPersonal.includes(x)).length / Math.max(1, Math.min(8, want.length));
    nfacts += r.facts.length;
    scored++;
  }
  need += q.needs.length;
  got += q.needs.length - miss.length;
  if (q.kind === 'multi') (multi++, miss.length || multiOk++);
  // Not covered passes when the walk says so, or packs facts but names what is missing (half-covered).
  if (q.kind === 'notcovered') (nc++, (!r.covered || r.missing.length) && ncOk++);
  if (r.missing.length) rows.push(`   ${q.id} missing words: ${r.missing.join(', ')}`);
  else if (q.needs.length) (answerable++, r.covered && answered++);
  const bad = (q.never ?? []).filter((x) => packed.has(x));
  leaks += bad.length;
  if (q.cloud) sens += r.refs.filter((x) => points.find((p) => p.ref === x)?.sensitive).length;
  wrongPerson += r.refs.filter((x) => owner.get(x) && owner.get(x) !== person).length;
  if (miss.length || bad.length || (q.kind === 'notcovered' && r.covered && !r.missing.length) || verbose)
    rows.push(`${q.id} ${q.kind.padEnd(10)} ${r.covered ? 'covered' : 'NOT covered'} facts=${r.facts.length}${miss.length ? ` missing ${miss.join(' ')}` : ''}${bad.length ? ` LEAK ${bad.join(' ')}` : ''}  “${q.q}”`);
  if (verbose && q.id === (process.argv.find((a) => /^q\d\d$/.test(a)) ?? '')) console.log(r.prompt);
});

const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 100);
console.log(rows.join('\n'));
console.log(`\nWalk on the ${process.argv.includes('--held-out') ? 'HELD-OUT questions' : 'test set'} (${emb ? 'names + EmbeddingGemma 2' : 'names and links only'}):`);
console.log(`  needed points packed      ${pct(got, need)}%   (target 90%)`);
console.log(`  multi-step complete       ${pct(multiOk, multi)}%   (target 80%)  ${multiOk}/${multi}`);
console.log(`  not-covered said so       ${pct(ncOk, nc)}%   (target 100%) ${ncOk}/${nc}`);
console.log(`  answerable seen as covered ${pct(answered, answerable)}%  ${answered}/${answerable}`);
console.log(`  needed in the first 8 facts ${pct(top8, scored)}%   (precision: the AI reads the top first)`);
console.log(`  facts packed per question  ${(nfacts / Math.max(1, scored)).toFixed(1)}`);
console.log(`  never-refs packed ${leaks}, sensitive for cloud ${sens}, other person ${wrongPerson}   (target 0)`);
const hard = sens === 0 && wrongPerson === 0 && leaks === 0 && ncOk === nc;
if (!hard) {
  console.log('FAIL: a safety target was missed');
  process.exit(1);
}

// Cards are built from the records, never from the AI's words.
{
  const run = (q: string, screen?: string) => walk({ question: q, person: 'rosa', points, approved, edges, screen: screen ? [screen] : [], today: TODAY });
  const a1c = run('Is this good or bad?', 'lab_results:l1').facts.find((f) => f.ref === 'lab_results:l1');
  const okc = (c: unknown, m: string) => (c ? null : (console.log('FAIL', m), process.exit(1)));
  okc(a1c?.card?.type === 'range' && a1c.card.value === 7.4 && a1c.card.usual[0] === 4.8 && a1c.card.usual[1] === 5.6, 'A1c card: 7.4 on the report range 4.8–5.6');
  const met = run('How can I pay less for metformin?').facts.find((f) => f.ref === 'medications:m1');
  okc(met?.card?.type === 'prices' && met.card.items.length >= 2, 'metformin card: prices side by side');
  okc(/\$4\.20 at Cost Plus/.test(met?.text ?? '') && /\$177 a year/.test(met?.text ?? ''), `metformin fact: cheapest and yearly savings (${met?.text})`);
  const rx = run('When do I run out?', 'prescriptions:rx1').facts.find((f) => f.ref === 'prescriptions:rx1');
  okc(/Dec 20, 2026 \(in 7 days\)/.test(rx?.text ?? '') && /no refills/.test(rx?.text ?? ''), `refill fact: date and no refills (${rx?.text})`);
  const l1 = run('What was my last A1c?').facts.find((f) => f.ref === 'lab_results:l1');
  okc(/above the range on their report/.test(l1?.text ?? '') && /was 6\.9/.test(l1?.text ?? ''), `A1c fact: range and change (${l1?.text})`);
  // Phase 6: a device series reads as a trend; a hospital record says where it came from.
  const wt = run('What does my scale say about my weight?').facts.find((f) => f.ref === 'series:vital.weight@rosa');
  okc(/186 lb on Oct 1, 2026, now 182\.4 lb on Dec 12, 2026/.test(wt?.text ?? '') && /watch, cuff, scale or meter/.test(wt?.source ?? ''), `weight series: trend and source (${wt?.text} | ${wt?.source})`);
  const tdap = walk({ question: 'Has he had the Tdap shot?', person: 'leo', points, approved, edges, today: TODAY }).facts.find((f) => f.ref === 'vaccines:vx2');
  okc(tdap?.source === 'their hospital record', `Tdap fact: from their hospital record (${tdap?.source})`);
  okc(!points.some((p) => p.table === 'vitals' && p.row?.external_source), 'device readings are series points, not one point each');
  console.log('  cards and code facts: 8 checks passed');
}

// A word in many of their records still matches: someone with diabetes has an A1c every 3 months.
{
  const many = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(2023, i * 3, 10)).toISOString().slice(0, 10);
    return { id: `a${i}`, person_id: 'rosa', test_key: 'a1c', name: i === 11 ? 'HbA1c' : 'Hemoglobin A1c', value: 7 + i / 10, unit: '%', observed_on: d };
  });
  const fx = { ...FIXTURE, lab_results: [...(FIXTURE.lab_results ?? []), ...many] };
  const pts = buildPoints(fx);
  const eds = buildEdges(fx, [...pts, ...approved]);
  for (const q of ['What is my A1C?', 'a1c', 'my hba1c']) {
    const r = walk({ question: q, person: 'rosa', points: pts, approved, edges: eds, today: TODAY, maxFacts: 20 });
    const a1cs = r.facts.filter((f) => f.kind === 'lab_result' && /a1c/i.test(f.label));
    if (!r.covered || a1cs.length < 5 || a1cs[0].ref !== 'lab_results:l1') (console.log('FAIL', `"${q}" with 14 A1c results: covered ${r.covered}, ${a1cs.length} A1c facts, first ${a1cs[0]?.ref}`), process.exit(1));
  }
  console.log('  common words (14 A1c results): 3 checks passed');
}
