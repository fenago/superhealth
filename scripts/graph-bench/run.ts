/**
 * The graph benchmark: the questions in questions.ts, answered by the same on-phone model (Gemma 4 E2B, run on
 * this Mac) with what the app gives it, in several modes, graded against the made-up people's true records.
 *
 *   full              what the app does: graph search, record facts worked out in code, the question helpers
 *   no-graph-search   search by words and meaning only (no things or links from the graph)
 *   no-record-facts   no records written out in code: passages only (plus the helpers)
 *   no-helpers        no facts worked out for kinds of question (next booking, owed, goals, trends…)
 *   no-cards          no fact cards for the things the question names (health-graph/cards.ts)
 *   plain-words       ordinary retrieval: the 12 passages that best match the words, nothing else
 *   plain-meaning     ordinary retrieval by EmbeddingGemma vectors (needs GRAPH_EMBED_MODULES)
 *
 *   1. python scripts/chat-real-answers.py <gemma-4-E2B-it.litertlm> <cache folder>     (not needed with --find)
 *   2. bun scripts/graph-bench/run.ts [--modes full,plain-words] [--find] [--who walt] [--cat none] [--label name]
 *      bun scripts/graph-bench/run.ts --regrade docs/benchmarks/graph-bench/results/<file>.json
 *
 * --find writes no answers: it checks whether what each right answer needs reached the model at all (every `ok`
 * pattern found in the prompt). It runs in seconds; use it while changing search or facts, then run answers.
 * Results go to docs/benchmarks/graph-bench/results/ (one JSON per mode, with every answer, for regrading).
 */
import { benchSwitches } from '@/lib/bench-switches';
import { chat, harness, NOTES_ONLY, setMe, sql, TODAY } from '../chat-harness';
import { KB } from '../kb-testset/generate';
import { JOAN } from '../kb-testset/people2';
import { BENCH, LEO, NO, NOT_FOUND, type BenchQ } from './questions';

declare const Bun: { argv: string[]; write: (p: string, s: string) => Promise<number>; file: (p: string) => { text: () => Promise<string>; exists: () => Promise<boolean> }; CryptoHasher: new (alg: string) => { update(s: string): { digest(enc: 'hex'): string } } };
declare const process: { env: Record<string, string | undefined>; exit(n: number): never };
const args = Bun.argv.slice(2);
const arg = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const OUT = 'docs/benchmarks/graph-bench/results';

export const MODES = ['full', 'no-graph-search', 'no-record-facts', 'no-helpers', 'no-cards', 'plain-words', 'plain-meaning'] as const;
type Mode = (typeof MODES)[number];
type Result = { id: string; who: string; cat: string; held: boolean; q: string; mode: Mode; ok: boolean; found: boolean; answer: string; promptChars: number; s: number };

export const grade = (a: string, x: BenchQ) => x.ok.every((r) => r.test(a)) && !(x.bad ?? []).some((r) => r.test(a));

// ---------- what the app gives the model ----------
let captured = { system: '', prompt: '' };
const capture = async (system: string, prompt: string) => {
  captured = { system, prompt };
  return 'OK';
};
harness.model = capture;

/** The question set: the main 126 (default), or --set conv | health from questions2.ts. */
const SET_NAME = Bun.argv.includes('--set') ? Bun.argv[Bun.argv.indexOf('--set') + 1] : '';
const SET: BenchQ[] = SET_NAME ? ((await import('./questions2')) as { SETS: Record<string, BenchQ[]> }).SETS[SET_NAME] : BENCH;
if (!SET) throw new Error(`Unknown --set ${SET_NAME}`);
const label = (base: string) => (SET_NAME ? `${base}-${SET_NAME}` : base) + (NOTES_ONLY ? '-notes' : '');

const STOP = new Set('a an the i my me is am are was were do does did what when where who why how which of to for in on at and or it its about any have has had with this that be been from now still last latest anything'.split(' '));
let embed: ((t: string[]) => Promise<number[][]>) | null = null;
let vecs: { ref: string; v: number[] }[] | null = null;
/** Whose records plain retrieval searches: the asker's, or the family member the question names. */
const scopeOf = (x: BenchQ) => (/\b(my son|leo)\b/i.test(x.q) ? LEO : /\b(my wife|joan)\b/i.test(x.q) ? JOAN : x.who);
async function plainPassages(x: BenchQ, mode: Mode): Promise<string[]> {
  const scope = scopeOf(x);
  // Meaning search only in its own mode: once the embedder was loaded, plain-words used it too (both modes gave the
  // same 126 answers).
  if (embed && mode === 'plain-meaning') {
    if (!vecs) {
      const rows = await sql.all<{ id: string; text: string; scope: string }>('SELECT id, text, scope FROM pg_passages');
      const vs: number[][] = [];
      // In batches: all at once ran the process out of memory without a word.
      for (let i = 0; i < rows.length; i += 32) vs.push(...(await embed(rows.slice(i, i + 32).map((r) => r.text.slice(0, 1500)))));
      vecs = rows.map((r, i) => ({ ref: `${r.scope}|${r.id}`, v: vs[i] }));
    }
    const [qv] = await embed([`task: search result | query: ${x.q}`]);
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
    const top = vecs.filter((v) => v.ref.startsWith(`${scope}|`)).map((v) => ({ id: v.ref.split('|')[1], s: dot(v.v, qv) })).sort((a, b) => b.s - a.s).slice(0, 12);
    const out: string[] = [];
    for (const t of top) out.push((await sql.all<{ text: string }>('SELECT text FROM pg_passages WHERE id = ?', t.id))[0]?.text ?? '');
    return out;
  }
  const words = x.q.toLowerCase().replace(/[^a-z0-9áéíóúñ' ]/g, ' ').split(/\s+/).map((w) => w.replace(/'s$/, '')).filter((w) => w.length > 1 && !STOP.has(w));
  if (!words.length) return [];
  const rows = await sql.all<{ text: string }>(
    'SELECT p.text FROM pg_fts f JOIN pg_passages p ON p.id = f.ref WHERE pg_fts MATCH ? AND f.scope = ? ORDER BY bm25(pg_fts) LIMIT 12',
    words.map((w) => `"${w}"`).join(' OR '),
    scope,
  );
  return rows.map((r) => r.text);
}
const plainPrompt = (q: string, ps: string[]) =>
  `Today is ${TODAY}.\n\nPassages from their own records. Answer only from these; cite the number like [2]. If they do not answer the question, say you could not find it.\n${ps.map((p, i) => `[${i + 1}] ${p.replace(/\s+/g, ' ').slice(0, 1200)}`).join('\n')}\n\n${q}\n\nAnswer this now, and only this: "${q}"`;

// The ceiling test (BENCH_MODEL_FILE=answers.json): the exact same system and prompt go to another model instead of
// Gemma. Answers come from that file, keyed by a hash of system + prompt; a prompt with no answer yet is written to
// <file>.pending.json (answer those, then run again: a conversation's later turns need its earlier answers first).
const MODEL_FILE = process.env.BENCH_MODEL_FILE;
const modelAnswers: Record<string, string> = MODEL_FILE && (await Bun.file(MODEL_FILE).exists()) ? JSON.parse(await Bun.file(MODEL_FILE).text()) : {};
const pending: Record<string, { system: string; prompt: string }> = {};
export const promptKey = (system: string, prompt: string) => new Bun.CryptoHasher('sha1').update(`${system}\n\u0000\n${prompt}`).digest('hex').slice(0, 16);

async function gemma(system: string, prompt: string): Promise<{ text: string; s: number }> {
  if (MODEL_FILE) {
    const k = promptKey(system, prompt);
    if (modelAnswers[k] != null) return { text: modelAnswers[k], s: 0 };
    pending[k] = { system, prompt };
    return { text: '', s: 0 };
  }
  const r = await fetch(process.env.BENCH_MODEL_URL ?? 'http://127.0.0.1:8765', { method: 'POST', body: JSON.stringify({ system, prompt }) });
  const x = (await r.json()) as { text?: string; error?: string; s: number };
  if (x.error) throw new Error(x.error);
  return { text: x.text ?? '', s: x.s };
}

let baseSystem = '';
/** The app's context for one question in one mode: prompt and system, or the app's own answer when it needs no model. */
async function appContext(x: BenchQ, mode: Mode): Promise<{ system: string; prompt: string; own: string }> {
  setMe(x.who);
  benchSwitches.graphSearch = mode !== 'no-graph-search';
  benchSwitches.recordFacts = mode !== 'no-record-facts';
  benchSwitches.helpers = mode !== 'no-helpers';
  benchSwitches.cards = mode !== 'no-cards';
  chat.newChat();
  // A conversation ("a || b || c"): the earlier turns get real answers, so the last one is asked as in a real chat.
  const turns = x.q.split(' || ');
  const lang = (t: string) => (/^[¿¡]/.test(t) || /\b(qu[eé]|cu[aá]ndo|mis?|tengo)\b/i.test(t) ? 'es' : 'en');
  for (const t of turns.slice(0, -1)) {
    harness.model = async (sy, p) => (await gemma(sy, p)).text;
    await chat.sendChat(t, { lang: lang(t) });
  }
  harness.model = capture;
  captured = { system: '', prompt: '' };
  await chat.sendChat(turns[turns.length - 1], { lang: lang(turns[turns.length - 1]) });
  const st = chat.chatState();
  const last = st.msgs[st.msgs.length - 1];
  if (captured.system) baseSystem = captured.system;
  return { system: captured.system, prompt: captured.prompt, own: captured.prompt ? '' : `${last.text}\n${(last as { lists?: string }).lists ?? ''}` };
}

async function runOne(x: BenchQ, mode: Mode, find: boolean): Promise<Result> {
  let system = '';
  let prompt = '';
  let own = '';
  if (mode === 'plain-words' || mode === 'plain-meaning') {
    if (!baseSystem) await appContext({ ...x, q: 'what is my health situation' }, 'full');
    system = baseSystem;
    // A conversation, the usual plain way: each turn searched with the questions so far, earlier answers kept.
    const turns = x.q.split(' || ');
    let hist = '';
    for (let i = 0; i < turns.length; i++) {
      const asked = turns.slice(0, i + 1).join(' ');
      prompt = `${hist ? `Earlier in this chat:\n${hist}\n` : ''}${plainPrompt(turns[i], await plainPassages({ ...x, q: asked }, mode))}`;
      if (i < turns.length - 1) hist += `They asked: ${turns[i]}\nYou answered: ${(await gemma(system, prompt)).text.slice(0, 600)}\n`;
    }
  } else ({ system, prompt, own } = await appContext(x, mode));
  // What the prompt must hold: `find`, else `ok` without the patterns about wording only.
  const need = x.find ?? x.ok.filter((r) => r !== NO && r !== NOT_FOUND && !/^\\b\(?yes/.test(r.source));
  const found = own ? grade(own, x) : need.every((r) => r.test(prompt.replace(/^\W*/, '')) || r.source.startsWith('^'));
  if (find) return { id: x.id, who: x.who, cat: x.cat, held: !!x.held, q: x.q, mode, ok: found, found, answer: '', promptChars: prompt.length, s: 0 };
  const a = own ? { text: own, s: 0 } : await gemma(system, prompt);
  return { id: x.id, who: x.who, cat: x.cat, held: !!x.held, q: x.q, mode, ok: grade(a.text, x), found, answer: a.text.trim(), promptChars: prompt.length, s: a.s };
}

function summary(rs: Result[], what: 'ok' | 'found') {
  const modes = [...new Set(rs.map((r) => r.mode))];
  const cats = [...new Set(SET.map((q) => q.cat))];
  const pct = (xs: Result[]) => (xs.length ? `${xs.filter((r) => r[what]).length}/${xs.length}` : '-');
  const lines = [`| ${what === 'ok' ? 'right answers' : 'needed facts reached the model'} | ${modes.join(' | ')} |`, `|---|${modes.map(() => '---').join('|')}|`];
  lines.push(`| **all** | ${modes.map((m) => `**${pct(rs.filter((r) => r.mode === m))}**`).join(' | ')} |`);
  lines.push(`| held-out rewording | ${modes.map((m) => pct(rs.filter((r) => r.mode === m && r.held))).join(' | ')} |`);
  for (const w of [...new Set(SET.map((q) => q.who))]) lines.push(`| ${w} | ${modes.map((m) => pct(rs.filter((r) => r.mode === m && r.who === w))).join(' | ')} |`);
  for (const c of cats) lines.push(`| ${c} | ${modes.map((m) => pct(rs.filter((r) => r.mode === m && r.cat === c))).join(' | ')} |`);
  const chars = modes.map((m) => Math.round(rs.filter((r) => r.mode === m).reduce((s, r) => s + r.promptChars, 0) / Math.max(1, rs.filter((r) => r.mode === m).length)));
  lines.push(`| prompt size (chars, avg) | ${chars.join(' | ')} |`);
  return lines.join('\n');
}

// ---------- regrade a saved run (after fixing an expectation the records disagree with) ----------
if (arg('--regrade')) {
  const rs = JSON.parse(await Bun.file(arg('--regrade')!).text()) as Result[];
  for (const r of rs) {
    const x = SET.find((b) => b.id === r.id && b.q === r.q);
    if (x && r.answer) r.ok = grade(r.answer, x);
  }
  console.log(summary(rs, 'ok'));
  process.exit(0);
}

// ---------- run ----------
const modes = (arg('--modes') ?? 'full').split(',') as Mode[];
for (const m of modes) if (!MODES.includes(m)) throw new Error(`Unknown mode ${m}; use ${MODES.join(', ')}`);
if (modes.includes('plain-meaning')) {
  const { hfEmbedder } = await import('../graph-testset/hf-embedder');
  const e = await hfEmbedder();
  if (!e) throw new Error('plain-meaning needs GRAPH_EMBED_MODULES: a node_modules folder with @huggingface/transformers');
  embed = async (t) => (await e.embed(t)).map((v) => Array.from(v));
}
const find = args.includes('--find');
// --text-answerable: only questions whose needed facts are all written in that person's documents (the fair set
// for BENCH_NOTES_ONLY: free text has to hold the answer).
const docText = (who: string) => ((KB as unknown as { documents?: { person_id: string; extracted_text?: string; title?: string }[] }).documents ?? []).filter((d) => d.person_id === who).map((d) => `${d.title ?? ''}\n${d.extracted_text ?? ''}`).join('\n');
// Checked by hand against every document (2026-12-17): these answers are in typed records only. The pattern check
// passes them because a word matches ("Zofran", "INR"), not the fact (its stop, the three values, a paid bill).
const NOT_IN_DOCS = new Set(['nina-3', 'nina-16', 'rosa-58', 'walt-21', 'walt-26', 'rosa-50']);
const inText = (x: BenchQ) => !NOT_IN_DOCS.has(x.id) && (x.find ?? x.ok.filter((r) => r !== NO && r !== NOT_FOUND && !/^\\b\(?yes/.test(r.source))).every((r) => r.source.startsWith('^') || r.test(docText(scopeOf(x))));
const qs = SET.filter((x) => (!arg('--who') || x.who === arg('--who')) && (!arg('--cat') || x.cat === arg('--cat')) && (!arg('--id') || x.id === arg('--id')) && (!args.includes('--text-answerable') || inText(x)));
const all: Result[] = [];
for (const mode of modes) {
  const rs: Result[] = [];
  for (const x of qs) {
    // Plain retrieval needs a model either way to be worth reading; the embedder needs the vectors built once.
    const r = await runOne(x, mode, find);
    rs.push(r);
    if (!find) console.error(`${r.ok ? 'ok  ' : 'MISS'} ${mode.padEnd(16)} ${x.id.padEnd(8)} ${x.q}`);
  }
  all.push(...rs);
  if (!find) await Bun.write(`${OUT}/${label(arg('--label') ?? TODAY)}-${mode}.json`, JSON.stringify(rs, null, 1));
}
benchSwitches.graphSearch = benchSwitches.recordFacts = benchSwitches.helpers = benchSwitches.cards = true;
if (MODEL_FILE) {
  await Bun.write(`${MODEL_FILE}.pending.json`, JSON.stringify(pending, null, 1));
  console.error(`${Object.keys(pending).length} prompts still need an answer → ${MODEL_FILE}.pending.json`);
}
console.log(`\n${qs.length} questions, ${find ? 'what reached the model (no answers written)' : 'answers graded'}\n`);
console.log(summary(all, find ? 'found' : 'ok'));
if (find && args.includes('--misses')) for (const r of all.filter((r) => !r.found && r.mode === modes[0])) console.log(`  miss ${r.id} ${r.cat}: ${r.q}`);
process.exit(0);
