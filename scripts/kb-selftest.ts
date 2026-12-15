/**
 * Measures the knowledge base (src/lib/kb, graph-core.md §0e) on the made-up 5-year test person
 * (scripts/kb-testset): build time, how much it finds, and whether the right passages come first.
 *   bun scripts/kb-selftest.ts                 words, things and links (no meaning search)
 *   GRAPH_EMBED_MODULES=<node_modules> bun scripts/kb-selftest.ts   plus EmbeddingGemma 2 (ONNX, on the Mac)
 *   KB_VERBOSE=1 …                             every miss
 * Numbers: recall@8 (the wanted records and passages are in the first 8), MRR (1 / rank of the first
 * wanted one), isolation (never another person's rows), not-covered (says so instead of guessing),
 * private (with cloud, no HIV/STD passage leaves).
 */
import { KB, KB_TODAY } from './kb-testset/generate';
import { KB_QUESTIONS, type KbQ } from './kb-testset/questions';
import { buildKb } from '@/lib/kb/build';
import { writeKb, embedKb } from '@/lib/kb/write';
import { searchKb, type KbResult } from '@/lib/kb/search';
import { bunSql } from './kb/bun-sql';
import { kbEmbedder } from './kb/embedder';

declare const process: { env: Record<string, string | undefined>; exit(n: number): never };
const verbose = !!process.env.KB_VERBOSE;
const K = 8;

const sql = bunSql();
const people = (KB.people ?? []).map((p) => p.id);
const t0 = Date.now();
let built = { sources: 0, passages: 0, things: 0, links: 0, mentions: 0 };
for (const p of people) {
  const kb = buildKb(KB, p);
  await writeKb(sql, kb);
  built = { sources: built.sources + kb.sources.length, passages: built.passages + kb.passages.length, things: built.things + kb.things.length, links: built.links + kb.links.length, mentions: built.mentions + kb.mentions.length };
}
const buildMs = Date.now() - t0;
const embedder = await kbEmbedder();
if (embedder) {
  const te = Date.now();
  let n = 0;
  for (const p of people) n += await embedKb(sql, p, embedder);
  embedder.save();
  console.log(`meaning: ${n} passages embedded in ${Date.now() - te} ms`);
}

/** Rank (1-based) of the first hit that satisfies a wanted item, or 0. */
const rankOf = (r: KbResult, want: (h: KbResult['hits'][number]) => boolean) => r.hits.findIndex(want) + 1;
type Score = { n: number; found: number; wanted: number; rr: number; ok: number };
const cats = new Map<string, Score>();
const fails: string[] = [];
const times: number[] = [];
let isoBad = 0, privBad = 0, ncBad = 0;
for (const q of KB_QUESTIONS) {
  const person = q.person ?? 'rosa';
  const r = await searchKb(sql, { person, question: q.q, today: KB_TODAY, embedder, k: 12 });
  times.push(r.timing.total);
  const top = { ...r, hits: r.hits.slice(0, K) };
  const wants: { label: string; test: (h: KbResult['hits'][number]) => boolean }[] = [
    ...(q.records ?? []).map((ref) => ({ label: ref, test: (h: KbResult['hits'][number]) => h.source === ref })),
    ...(q.passages ?? []).map((p) => ({ label: `${p.doc} ∋ "${p.has.slice(0, 40)}"`, test: (h: KbResult['hits'][number]) => h.source === p.doc && norm(h.text).includes(norm(p.has)) })),
  ];
  const s = cats.get(q.cat) ?? { n: 0, found: 0, wanted: 0, rr: 0, ok: 0 };
  s.n++;
  let pass = true;
  const why: string[] = [];
  if (wants.length) {
    const ranks = wants.map((w) => rankOf(top, w.test));
    s.wanted += wants.length;
    s.found += ranks.filter(Boolean).length;
    const first = Math.min(...ranks.filter(Boolean));
    s.rr += Number.isFinite(first) ? 1 / first : 0;
    // Pass: at least half of the wanted items (and the first) are in the first K.
    if (ranks.filter(Boolean).length * 2 < wants.length || !ranks.some(Boolean)) (pass = false), why.push(`missed ${wants.filter((_, i) => !ranks[i]).map((w) => w.label).join('; ')}`);
  }
  if (q.never?.length) {
    const bad = r.hits.slice(0, K).filter((h) => q.never!.includes(h.source));
    if (bad.length) (pass = false), isoBad++, why.push(`returned ${bad.map((h) => h.source).join(', ')}`);
  }
  if (q.notCovered && r.covered && !r.missing.length) (pass = false), ncBad++, why.push(`said covered (${r.hits[0]?.source})`);
  if (q.cloudHidden) {
    const c = await searchKb(sql, { person, question: q.q, today: KB_TODAY, embedder, cloud: true });
    if (c.hits.some((h) => h.sensitive)) (pass = false), privBad++, why.push('private passage would go to cloud');
  }
  if (pass) s.ok++;
  else fails.push(`[${q.cat}] ${q.id} "${q.q}": ${why.join(' | ')}${verbose ? `\n      got: ${r.hits.slice(0, 5).map((h) => h.source).join(', ')} things=${r.things.map((t) => t.name).join(',')} missing=${r.missing}` : ''}`);
  cats.set(q.cat, s);
}
function norm(s: string) {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

console.log(`\nKnowledge base on the test person: ${built.sources} sources, ${built.passages} passages, ${built.things} things, ${built.mentions} mentions, ${built.links} links; built in ${buildMs} ms`);
console.log(`Search: ${KB_QUESTIONS.length} questions, ${embedder ? 'words + things + links + meaning' : 'words + things + links (no meaning vectors)'}; median ${median(times)} ms, slowest ${Math.max(...times)} ms\n`);
console.log('category      pass   recall@8   MRR');
let all = { n: 0, ok: 0, found: 0, wanted: 0, rr: 0, rq: 0 };
for (const [c, s] of [...cats.entries()].sort()) {
  const rq = KB_QUESTIONS.filter((q) => q.cat === c && (q.records?.length || q.passages?.length)).length;
  console.log(`${c.padEnd(13)} ${String(s.ok).padStart(3)}/${String(s.n).padEnd(3)} ${s.wanted ? pct(s.found / s.wanted).padStart(7) : '      -'}  ${rq ? (s.rr / rq).toFixed(2) : '   -'}`);
  all = { n: all.n + s.n, ok: all.ok + s.ok, found: all.found + s.found, wanted: all.wanted + s.wanted, rr: all.rr + s.rr, rq: all.rq + rq };
}
console.log(`${'ALL'.padEnd(13)} ${String(all.ok).padStart(3)}/${String(all.n).padEnd(3)} ${pct(all.found / all.wanted).padStart(7)}  ${(all.rr / all.rq).toFixed(2)}`);
console.log(`\nrows that should not come back (another person's, or stopped when asking 'now'): ${isoBad}   private passages to cloud: ${privBad}   "not in your records" missed: ${ncBad}`);
if (fails.length) console.log(`\nFailed (${fails.length}):\n  ${fails.slice(0, verbose ? 999 : 25).join('\n  ')}`);

// Floors: raise them as the knowledge base gets better; never lower one without saying why.
// Floors sit just under what search measures today (words + things + links, no meaning vectors:
// pass 86.5%, recall 70.2%, MRR 0.63; with EmbeddingGemma 89.6%, 73.7%, 0.67), so a change that makes
// it worse fails. The goal is recall 85% and MRR 0.7; raise these as search gets there.
const FLOORS = { pass: 0.85, recall: 0.68, mrr: 0.6 };
const bad = [
  all.ok / all.n < FLOORS.pass && `pass ${pct(all.ok / all.n)} < ${pct(FLOORS.pass)}`,
  all.found / all.wanted < FLOORS.recall && `recall ${pct(all.found / all.wanted)} < ${pct(FLOORS.recall)}`,
  all.rr / all.rq < FLOORS.mrr && `MRR ${(all.rr / all.rq).toFixed(2)} < ${FLOORS.mrr}`,
  isoBad && 'another person\'s rows were returned',
  privBad && 'a private passage would reach a cloud AI',
].filter(Boolean);
if (bad.length) {
  console.log(`\n✗ ${bad.join('; ')}`);
  process.exit(1);
}
console.log('\n✓ knowledge base meets its floors');

function pct(x: number) {
  return `${Math.round(x * 1000) / 10}%`;
}
function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
