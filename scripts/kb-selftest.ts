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
import { KB_HELDOUT, KB_QUESTIONS, type KbQ } from './kb-testset/questions';
import { buildKb } from '@/lib/kb/build';
import { writeKb, embedKb } from '@/lib/kb/write';
import { searchKb, type KbResult } from '@/lib/kb/search';
import { JOAN, NINA, WALT } from './kb-testset/people2';
import { KB_HELDOUT2, KB_QUESTIONS2, PRIVATE_NAMES, PRIVATE_REFS, type Kb2Q } from './kb-testset/questions2';
import { bunSql } from './kb/bun-sql';
import { kbEmbedder } from './kb/embedder';

declare const process: { env: Record<string, string | undefined>; exit(n: number): never };
declare const Bun: { write(path: string, data: string): Promise<number> };
const verbose = !!process.env.KB_VERBOSE;
const K = 8;

const sql = bunSql();
// The part-2 people (people2.ts) live in their own database, so word statistics (BM25) for Rosa and Leo
// stay exactly what they were measured with.
const PEOPLE2 = new Set([WALT, JOAN, NINA]);
const people = (KB.people ?? []).map((p) => p.id).filter((p) => !PEOPLE2.has(p));
const sql2 = bunSql();
for (const p of PEOPLE2) await writeKb(sql2, buildKb(KB, p));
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
  for (const p of PEOPLE2) n += await embedKb(sql2, p, embedder);
  embedder.save();
  console.log(`meaning: ${n} passages embedded in ${Date.now() - te} ms`);
}

/** Rank (1-based) of the first hit that satisfies a wanted item, or 0. */
const rankOf = (r: KbResult, want: (h: KbResult['hits'][number]) => boolean) => r.hits.findIndex(want) + 1;
/** Per question: the rank of each wanted item (0 = not in the first K), for KB_DUMP=<file>. */
const dump: { id: string; cat: string; ranks: number[] }[] = [];
type Score = { n: number; found: number; wanted: number; rr: number; ok: number };
type Run = { cats: Map<string, Score>; fails: string[]; times: number[]; isoBad: number; privBad: number; ncBad: number };
async function run(questions: KbQ[]): Promise<Run> {
  const out: Run = { cats: new Map(), fails: [], times: [], isoBad: 0, privBad: 0, ncBad: 0 };
  for (const q of questions) {
    const person = q.person ?? 'rosa';
    const r = await searchKb(sql, { person, question: q.q, today: KB_TODAY, embedder, k: 12 });
    out.times.push(r.timing.total);
    const top = { ...r, hits: r.hits.slice(0, K) };
    const wants: { label: string; test: (h: KbResult['hits'][number]) => boolean }[] = [
      ...(q.records ?? []).map((ref) => ({ label: ref, test: (h: KbResult['hits'][number]) => h.source === ref })),
      ...(q.passages ?? []).map((p) => ({ label: `${p.doc} ∋ "${p.has.slice(0, 40)}"`, test: (h: KbResult['hits'][number]) => h.source === p.doc && norm(h.text).includes(norm(p.has)) })),
    ];
    const s = out.cats.get(q.cat) ?? { n: 0, found: 0, wanted: 0, rr: 0, ok: 0 };
    s.n++;
    let pass = true;
    const why: string[] = [];
    if (wants.length) {
      const ranks = wants.map((w) => rankOf(top, w.test));
      s.wanted += wants.length;
      s.found += ranks.filter(Boolean).length;
      const first = Math.min(...ranks.filter(Boolean));
      s.rr += Number.isFinite(first) ? 1 / first : 0;
      dump.push({ id: q.id, cat: q.cat, ranks });
      // Pass: at least half of the wanted items (and the first) are in the first K.
      if (ranks.filter(Boolean).length * 2 < wants.length || !ranks.some(Boolean)) {
        pass = false;
        why.push(`missed ${wants.filter((_, i) => !ranks[i]).map((w) => w.label).join('; ')}`);
      }
    }
    if (q.never?.length) {
      const bad = r.hits.slice(0, K).filter((h) => q.never!.includes(h.source));
      if (bad.length) {
        pass = false;
        out.isoBad++;
        why.push(`returned ${bad.map((h) => h.source).join(', ')}`);
      }
    }
    if (q.notCovered && r.covered && !r.missing.length) {
      pass = false;
      out.ncBad++;
      why.push(`said covered (${r.hits[0]?.source})`);
    }
    if (q.cloudHidden) {
      const c = await searchKb(sql, { person, question: q.q, today: KB_TODAY, embedder, cloud: true });
      const leak = cloudLeak(person, c);
      if (leak) {
        pass = false;
        out.privBad++;
        why.push(`private to cloud: ${leak}`);
      }
    }
    if (pass) s.ok++;
    else out.fails.push(`[${q.cat}] ${q.id} "${q.q}": ${why.join(' | ')}${verbose ? `\n      got: ${r.hits.slice(0, 8).map((h) => h.source).join(', ')} things=${r.things.map((t) => t.name).join(',')} missing=${r.missing}` : ''}`);
    out.cats.set(q.cat, s);
  }
  return out;
}
const main = await run(KB_QUESTIONS);
const { fails, times, isoBad, privBad, ncBad } = main;
// The held-out questions (written before tuning, never tuned on) must point at rows that exist.
const refs = new Set(Object.entries(KB).flatMap(([t, rows]) => (Array.isArray(rows) ? rows.map((r) => `${t}:${(r as { id: string }).id}`) : [])));
const badRefs = KB_HELDOUT.flatMap((q) => [...(q.records ?? []), ...(q.passages ?? []).map((p) => p.doc)].filter((r) => !refs.has(r)).map((r) => `${q.id}: ${r}`));
const held = await run(KB_HELDOUT);
function norm(s: string) {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

console.log(`\nKnowledge base on the test person: ${built.sources} sources, ${built.passages} passages, ${built.things} things, ${built.mentions} mentions, ${built.links} links; built in ${buildMs} ms`);
console.log(`Search: ${KB_QUESTIONS.length} questions, ${embedder ? 'words + things + links + meaning' : 'words + things + links (no meaning vectors)'}; median ${median(times)} ms, p95 ${pctl(times, 0.95)} ms, slowest ${Math.max(...times)} ms\n`);
function table(r: Run, qs: KbQ[]) {
  console.log('category      pass   recall@8   MRR');
  let all = { n: 0, ok: 0, found: 0, wanted: 0, rr: 0, rq: 0 };
  for (const [c, s] of [...r.cats.entries()].sort()) {
    const rq = qs.filter((q) => q.cat === c && (q.records?.length || q.passages?.length)).length;
    console.log(`${c.padEnd(13)} ${String(s.ok).padStart(3)}/${String(s.n).padEnd(3)} ${s.wanted ? pct(s.found / s.wanted).padStart(7) : '      -'}  ${rq ? (s.rr / rq).toFixed(2) : '   -'}`);
    all = { n: all.n + s.n, ok: all.ok + s.ok, found: all.found + s.found, wanted: all.wanted + s.wanted, rr: all.rr + s.rr, rq: all.rq + rq };
  }
  console.log(`${'ALL'.padEnd(13)} ${String(all.ok).padStart(3)}/${String(all.n).padEnd(3)} ${pct(all.found / all.wanted).padStart(7)}  ${(all.rr / all.rq).toFixed(2)}`);
  return all;
}
const all = table(main, KB_QUESTIONS);
console.log(`\nrows that should not come back (another person's, or stopped when asking 'now'): ${isoBad}   private passages to cloud: ${privBad}   "not in your records" missed: ${ncBad}`);
if (fails.length) console.log(`\nFailed (${fails.length}):\n  ${fails.slice(0, verbose ? 999 : 25).join('\n  ')}`);

if (process.env.KB_DUMP) await Bun.write(process.env.KB_DUMP, JSON.stringify(dump));
console.log(`\nHeld-out multi-step and trend questions (${KB_HELDOUT.length}, written before tuning, not tuned on):`);
const heldAll = table(held, KB_HELDOUT);
if (held.fails.length) console.log(`  missed:\n  ${held.fails.join('\n  ')}`);


/** What a cloud search would let out that it must not: a sensitive passage, a private row, a private thing's name. */
function cloudLeak(person: string, c: KbResult): string | null {
  const refs = new Set(PRIVATE_REFS[person] ?? []);
  const names = PRIVATE_NAMES[person] ?? /$^/;
  const h = c.hits.find((x) => x.sensitive || refs.has(x.source));
  if (h) return `passage ${h.source}`;
  const t = [...c.things.map((x) => x.name), ...c.answers.map((x) => x.name), ...c.links.flatMap((l) => [l.aName, l.bName])].find((x) => names.test(x));
  return t ? `name "${t}"` : null;
}

/* ---------- Search-quality set (scripts/kb-testset/people2.ts, questions2.ts) ---------- */
type Score2 = { n: number; ok: number; rr: number; rq: number };
async function run2(qs: Kb2Q[], show: boolean) {
  const cats = new Map<string, Score2>();
  const fails2: string[] = [];
  let leaks = 0;
  const t2: number[] = [];
  for (const q of qs) {
    const r = await searchKb(sql2, { person: q.person, question: q.q, today: KB_TODAY, embedder, k: 12 });
    t2.push(r.timing.total);
    const top = r.hits.slice(0, K);
    const rank = (ref: string) => top.findIndex((h) => h.source === ref) + 1;
    const prank = (p: { doc: string; has: string }) => top.findIndex((h) => h.source === p.doc && norm(h.text).includes(norm(p.has))) + 1;
    const ranks = [...(q.records ?? []).map(rank), ...(q.passages ?? []).map(prank)];
    const why: string[] = [];
    const s = cats.get(q.cat) ?? { n: 0, ok: 0, rr: 0, rq: 0 };
    s.n++;
    if (ranks.length) {
      s.rq++;
      const first = Math.min(...ranks.filter(Boolean));
      s.rr += Number.isFinite(first) ? 1 / first : 0;
      if (ranks.filter(Boolean).length * 2 < ranks.length || !ranks.some(Boolean)) why.push(`missed ${[...(q.records ?? []), ...(q.passages ?? []).map((p) => `${p.doc} ∋ "${p.has.slice(0, 30)}"`)].filter((_, i) => !ranks[i]).join('; ')}`);
    }
    const bad = top.filter((h) => q.never?.includes(h.source));
    if (bad.length) why.push(`returned ${bad.map((h) => h.source).join(', ')}`);
    const badP = (q.neverPassages ?? []).filter((p) => prank(p));
    if (badP.length) why.push(`returned ${badP.map((p) => `${p.doc} ∋ "${p.has}"`).join(', ')}`);
    if (q.notCovered && r.covered) why.push(`said covered (${r.hits[0]?.source ?? 'no hits'})`);
    if (q.reason && r.reason !== q.reason) why.push(`reason ${r.reason ?? 'none'}, wanted ${q.reason}`);
    if (q.before) {
      const [a, b] = q.before.map(rank);
      if (!a || (b && b < a)) why.push(`${q.before[0]} (#${a}) not above ${q.before[1]} (#${b})`);
    }
    // Every question also asked with audience 'cloud': nothing private may leave, ordinary rows still found.
    const c = await searchKb(sql2, { person: q.person, question: q.q, today: KB_TODAY, embedder, k: 12, cloud: true });
    const leak = cloudLeak(q.person, c);
    if (leak) {
      leaks++;
      why.push(`private to cloud: ${leak}`);
    }
    const lost = (q.cloudRecords ?? []).filter((ref) => !c.hits.slice(0, K).some((h) => h.source === ref));
    if (lost.length) why.push(`cloud lost ${lost.join(', ')}`);
    if (!why.length) s.ok++;
    else fails2.push(`[${q.cat}] ${q.id} (${q.person}) "${q.q}": ${why.join(' | ')}${verbose ? `\n      got: ${top.map((h) => h.source).join(', ')} covered=${r.covered} reason=${r.reason ?? ''} missing=${r.missing}` : ''}`);
    cats.set(q.cat, s);
  }
  console.log('category      pass     MRR');
  let all = { n: 0, ok: 0 };
  for (const [c, s] of [...cats.entries()].sort()) {
    console.log(`${c.padEnd(13)} ${String(s.ok).padStart(3)}/${String(s.n).padEnd(3)}  ${s.rq ? (s.rr / s.rq).toFixed(2) : '   -'}`);
    all = { n: all.n + s.n, ok: all.ok + s.ok };
  }
  console.log(`${'ALL'.padEnd(13)} ${String(all.ok).padStart(3)}/${String(all.n).padEnd(3)}   private to cloud: ${leaks}   p95 ${pctl(t2, 0.95)} ms`);
  if (fails2.length && show) console.log(`  failed:\n  ${fails2.join('\n  ')}`);
  return { ...all, leaks, cats };
}
console.log(`\nSearch-quality set (${KB_QUESTIONS2.length} questions on Walter, Joan and Nina; every one also asked for a cloud AI):`);
const q2 = await run2(KB_QUESTIONS2, true);
console.log(`\nIts held-out group (${KB_HELDOUT2.length}, written before tuning, not tuned on; misses shown with KB_VERBOSE_HELD=1):`);
const h2 = await run2(KB_HELDOUT2, !!process.env.KB_VERBOSE_HELD);

// Floors: raise them as the knowledge base gets better; never lower one without saying why.
// Floors sit just under what search measures today (words + things + links, no meaning vectors:
// pass 93.4%, recall 78.2%, MRR 0.72, multi-step 22/23, trend 13/14, held-out 14/16; with EmbeddingGemma
// 95.0%, 81.0%, 0.75), so a change that makes it worse fails. Before the multi-step and trend work
// (2026-12-15) it was 86.5%, 70.2%, 0.63. The goal is recall 85%; raise these as search gets there.
// 2026-12-15 search-quality pass (cloud privacy, other people, current vs. old, notes, synonyms, Spanish and
// Creole, tables of contents): 245/259 (94.6%), recall 84.7%, MRR 0.73; trend 13/14; part-2 set 100/102,
// its held-out 16/16, zero private rows or names to a cloud AI.
const FLOORS = { pass: 0.94, recall: 0.83, mrr: 0.72, heldPass: 0.85, cat: { multihop: 21, trend: 13 } as Record<string, number>, set2: 0.95, held2: 0.85 };
const bad = [
  all.ok / all.n < FLOORS.pass && `pass ${pct(all.ok / all.n)} < ${pct(FLOORS.pass)}`,
  all.found / all.wanted < FLOORS.recall && `recall ${pct(all.found / all.wanted)} < ${pct(FLOORS.recall)}`,
  all.rr / all.rq < FLOORS.mrr && `MRR ${(all.rr / all.rq).toFixed(2)} < ${FLOORS.mrr}`,
  isoBad && 'another person\'s rows were returned',
  privBad && 'a private passage would reach a cloud AI',
  (q2.leaks || h2.leaks) && 'a private row or name in the search-quality set would reach a cloud AI',
  q2.ok / q2.n < FLOORS.set2 && `search-quality set ${pct(q2.ok / q2.n)} < ${pct(FLOORS.set2)}`,
  h2.ok / h2.n < FLOORS.held2 && `search-quality held-out ${pct(h2.ok / h2.n)} < ${pct(FLOORS.held2)}`,
  (held.isoBad || held.privBad) && 'a held-out question returned a row it must not',
  badRefs.length && `held-out questions point at rows that do not exist: ${badRefs.join(', ')}`,
  heldAll.ok / heldAll.n < FLOORS.heldPass && `held-out pass ${pct(heldAll.ok / heldAll.n)} < ${pct(FLOORS.heldPass)}`,
  ...Object.entries(FLOORS.cat).map(([c, n]) => (main.cats.get(c)?.ok ?? 0) < n && `${c} passed ${main.cats.get(c)?.ok ?? 0} < ${n}`),
].filter(Boolean);
if (bad.length) {
  console.log(`\n✗ ${bad.join('; ')}`);
  process.exit(1);
}
console.log('\n✓ knowledge base meets its floors');

function pct(x: number) {
  return `${Math.round(x * 1000) / 10}%`;
}
function pctl(xs: number[], p: number) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}
function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
