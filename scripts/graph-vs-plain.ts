/**
 * Is the graph worth it? The same questions about the test person Rosa answered by the same Gemma 4 model two ways:
 *   graph: what the app does (pocket-graph search, links, facts worked out in code)
 *   plain: plain retrieval, the usual "RAG": the 12 best-matching passages of her records, nothing else
 *          (words by default; --meaning ranks them by EmbeddingGemma vectors when GRAPH_EMBED_MODULES is set)
 * Both get the same system instructions and the same question. Answers are graded against her true records.
 *
 *   1. python scripts/chat-real-answers.py <gemma-4-E2B-it.litertlm> <cache folder>
 *   2. bun scripts/graph-vs-plain.ts [--meaning] [--only N]
 */
import { chat, harness, sql } from './chat-harness';
import { KB_TODAY, ROSA } from './kb-testset/generate';

declare const Bun: { argv: string[] };
declare const process: { env: Record<string, string | undefined>; exit(n: number): never };
declare const require: (m: string) => unknown;
const args = Bun.argv.slice(2);

/** Question, what a right answer must say, what it must never say. Graded on the answer text, any wording. */
type Q = { q: string; ok: RegExp[]; bad?: RegExp[] };
const QS: Q[] = [
  { q: 'Am I still taking metformin 500?', ok: [/\b(no|not|stopped|no longer)\b/i, /1,?000/], bad: [/\byes, you(?:'re| are) (still )?taking (the )?(metformin )?500/i] },
  { q: 'Am I on lisinopril?', ok: [/\b(no|not|stopped|no longer)\b/i], bad: [/\byes,? you(?:'re| are) (taking|on)/i] },
  { q: 'Why did I stop lisinopril?', ok: [/cough/i] },
  { q: 'How much insulin do I take?', ok: [/\b12 units\b/i], bad: [/\btake 14 units\b/i] },
  { q: 'Why was my insulin dose lowered?', ok: [/(low (blood )?sugar|hypoglyc|sugar (dropped|went|was) (too )?low)/i] },
  { q: 'When did I start Lantus?', ok: [/(May 6,? 2025|2025-05-06|05\/06\/2025)/i] },
  { q: 'Who prescribed my Januvia?', ok: [/Okafor/i] },
  { q: 'What pharmacy fills my metformin?', ok: [/MedPost/i], bad: [/\bfilled at Sunbelt\b(?![^.]*(before|used to|previous|past|until))/i] },
  { q: 'What is the losartan for?', ok: [/blood pressure|hypertension/i] },
  { q: 'What are my allergies?', ok: [/sulfa/i, /lisinopril/i], bad: [/peanut/i] },
  { q: 'Can I take Bactrim?', ok: [/sulfa/i] },
  // Graded on the first (bold) sentence: the latest number, said first.
  { q: 'What is my latest A1c?', ok: [/^\W*[^\n]*6\.8/] },
  { q: 'Is my A1c getting better?', ok: [/(better|improv|down|lower|dropp|decreas)/i, /6\.8/] },
  { q: 'Did I reach my A1c goal?', ok: [/\b(yes|reached|met|meets|under 7)\b/i, /6\.8/], bad: [/\b(not yet|haven't reached|close to)\b/i] },
  { q: 'What was my A1c about a year before my latest one?', ok: [/7\.2/] },
  { q: 'Who ordered my last A1c?', ok: [/Patel/i] },
  { q: 'Where was my last A1c tested?', ok: [/Quest/i], bad: [/Gulf Palms/i] },
  { q: "What is Dr. Patel's phone number?", ok: [/555-0188/] },
  { q: "What's my eye doctor's phone number?", ok: [/555-0123/] },
  // The very next booking is a lab draw on Jan 12, 2027 (the doctor visit is June 16).
  { q: 'When is my next appointment?', ok: [/^\W*[^\n]*(January 12,? 2027|Jan 12,? 2027|2027-01-12|01\/12\/2027)/i] },
  { q: 'Why did I go to the ER?', ok: [/(low (blood )?sugar|hypoglyc|48)/i] },
  { q: 'Is Dr. Ruiz still my doctor?', ok: [/\b(no|not|retired|no longer)\b/i] },
  { q: 'How long have I had diabetes?', ok: [/(2021|5 years|five years)/i] },
  { q: 'Do I have eye problems from diabetes?', ok: [/retinopathy/i] },
  { q: 'Does anyone in my family have heart disease?', ok: [/\b(yes|mother|mom)\b/i], bad: [/\bno(ne)?\b[^.]*\b(family|record)/i] },
  { q: 'Have I finished the shingles shots?', ok: [/(yes|both|2 doses|two doses|complete)/i] },
  { q: 'When was my last flu shot?', ok: [/(Nov(ember)? 10,? 2026|2026-11-10|11\/10\/2026)/i] },
  { q: 'When was my last colon cancer screening test?', ok: [/(2025|June 30|Jun 30)/i] },
  { q: 'What insurance do I have now?', ok: [/Harborview/i], bad: [/Seabright[^.]*\b(current|now|have)\b/i, /\bno insurance\b/i] },
  { q: 'Do I owe any money on my bills?', ok: [/(\$0\b|nothing|no balance|don't owe|do not owe|paid)/i] },
  { q: 'What inhaler does my son take?', ok: [/(albuterol|fluticasone)/i] },
  { q: 'Is my son allergic to anything?', ok: [/peanut/i], bad: [/sulfa/i] },
  { q: 'What did my endocrinologist say at my last visit?', ok: [/(Dec(ember)? 8,? 2026|2026-12-08|12\/08\/2026)/i] },
  { q: 'What medicines do I take for diabetes?', ok: [/metformin/i, /(januvia|sitagliptin)/i, /(lantus|glargine|insulin)/i], bad: [/metformin 500/i] },
];

// ---------- the two contexts ----------
let captured = { system: '', prompt: '' };
harness.model = async (system, prompt) => {
  captured = { system, prompt };
  return 'OK';
};

/** Plain retrieval: the best-matching passages of Rosa's records, numbered, nothing else. */
const STOP = new Set('a an the i my me is am are was were do does did what when where who why how which of to for in on at and or it its about any have has had with this that be been from now still last latest anything'.split(' '));
let embed: ((t: string[]) => Promise<number[][]>) | null = null;
let saveVecs: (() => void) | null = null;
let vecs: { ref: string; v: number[] }[] | null = null;
async function plainPassages(q: string): Promise<string[]> {
  const scope = /\bmy son\b|\bLeo\b/i.test(q) ? 'leo' : ROSA;
  if (embed) {
    if (!vecs) {
      const rows = await sql.all<{ id: string; text: string; scope: string }>('SELECT id, text, scope FROM pg_passages');
      // In batches: all 1,400 at once ran the process out of memory without a word.
      const vs: number[][] = [];
      for (let i = 0; i < rows.length; i += 32) {
        vs.push(...(await embed(rows.slice(i, i + 32).map((r) => r.text.slice(0, 1500)))));
        if (i % 320 === 0) console.error(`embedded ${i + 32}/${rows.length}`);
      }
      saveVecs?.();
      vecs = rows.map((r, i) => ({ ref: `${r.scope}|${r.id}`, v: vs[i] }));
    }
    const [qv] = await embed([`task: search result | query: ${q}`]);
    const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
    const top = vecs.filter((x) => x.ref.startsWith(`${scope}|`)).map((x) => ({ id: x.ref.split('|')[1], s: dot(x.v, qv) })).sort((a, b) => b.s - a.s).slice(0, 12);
    const out: string[] = [];
    for (const t of top) out.push((await sql.all<{ text: string }>('SELECT text FROM pg_passages WHERE id = ?', t.id))[0]?.text ?? '');
    return out;
  }
  const words = q.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).map((w) => w.replace(/'s$/, '')).filter((w) => w.length > 1 && !STOP.has(w));
  if (!words.length) return [];
  const rows = await sql.all<{ text: string }>(
    'SELECT p.text FROM pg_fts f JOIN pg_passages p ON p.id = f.ref WHERE pg_fts MATCH ? AND f.scope = ? ORDER BY bm25(pg_fts) LIMIT 12',
    words.map((w) => `"${w}"`).join(' OR '),
    scope,
  );
  return rows.map((r) => r.text);
}
const plainPrompt = (q: string, ps: string[]) =>
  `Today is ${KB_TODAY}.\n\nPassages from their own records. Answer only from these; cite the number like [2]. If they do not answer the question, say you could not find it.\n${ps.map((p, i) => `[${i + 1}] ${p.replace(/\s+/g, ' ').slice(0, 1200)}`).join('\n')}\n\n${q}\n\nAnswer this now, and only this: "${q}"`;

async function gemma(system: string, prompt: string): Promise<{ text: string; s: number }> {
  const r = await fetch('http://127.0.0.1:8765', { method: 'POST', body: JSON.stringify({ system, prompt }) });
  const x = (await r.json()) as { text?: string; error?: string; s: number };
  if (x.error) throw new Error(x.error);
  return { text: x.text ?? '', s: x.s };
}
const grade = (a: string, x: Q) => x.ok.every((r) => r.test(a)) && !(x.bad ?? []).some((r) => r.test(a));

// ---------- re-grade a saved run: bun scripts/graph-vs-plain.ts --regrade out.txt ----------
if (args.includes('--regrade')) {
  const t: string = (require('fs') as { readFileSync: (p: string, e: string) => string }).readFileSync(args[args.indexOf('--regrade') + 1], 'utf8');
  const s = { graph: 0, plain: 0, n: 0 };
  const lines: string[] = [];
  for (const x of QS) {
    const at = t.indexOf(`\n### ${x.q}   [`);
    if (at < 0) continue;
    const end = t.indexOf('\n### ', t.indexOf('--- plain', at));
    const nextQ = QS.map((y) => t.indexOf(`\n### ${y.q}   [`, at + 5)).filter((i) => i > at).sort((a, b) => a - b)[0] ?? t.indexOf('\n==========', at);
    const block = t.slice(at, nextQ > 0 ? nextQ : end);
    const g = block.slice(block.indexOf('--- graph'), block.indexOf('--- plain')).split('\n').slice(1).join('\n').trim();
    const p = block.slice(block.indexOf('--- plain')).split('\n').slice(1).join('\n').trim();
    const gOk = grade(g, x);
    const pOk = grade(p, x);
    s.graph += +gOk;
    s.plain += +pOk;
    s.n++;
    lines.push(`${(gOk === pOk ? (gOk ? 'both right' : 'both wrong') : gOk ? 'GRAPH only' : 'PLAIN only').padEnd(11)} ${x.q}`);
  }
  console.log(`${lines.join('\n')}\n\ngraph: ${s.graph}/${s.n} right    plain: ${s.plain}/${s.n} right`);
  process.exit(0);
}

// ---------- run ----------
if (args.includes('--meaning')) {
  const { hfEmbedder } = await import('./graph-testset/hf-embedder');
  const e = await hfEmbedder();
  if (!e) throw new Error('Set GRAPH_EMBED_MODULES to a node_modules folder with @huggingface/transformers');
  embed = async (t) => (await e.embed(t)).map((v) => Array.from(v));
  saveVecs = () => (e as unknown as { save(): void }).save();
}
const only = args.includes('--only') ? Number(args[args.indexOf('--only') + 1]) : QS.length;
const score = { graph: 0, plain: 0, graphChars: 0, plainChars: 0 };
const rows: string[] = [];
for (const x of QS.slice(0, only)) {
  chat.newChat();
  captured = { system: '', prompt: '' };
  await chat.sendChat(x.q, { lang: 'en' });
  const st = chat.chatState();
  const last = st.msgs[st.msgs.length - 1];
  // Answered by the app from the records without the model (the medicine list): that is the graph's answer.
  const g = captured.prompt ? await gemma(captured.system, captured.prompt) : { text: `${last.text}\n${last.lists ?? ''}`, s: 0 };
  const system = captured.system || (await (async () => {
    chat.newChat();
    await chat.sendChat('what is my health situation', { lang: 'en' });
    return captured.system;
  })());
  const ps = await plainPassages(x.q);
  const pp = plainPrompt(x.q, ps);
  const p = await gemma(system, pp);
  const gOk = grade(g.text, x);
  const pOk = grade(p.text, x);
  score.graph += +gOk;
  score.plain += +pOk;
  score.graphChars += captured.prompt.length;
  score.plainChars += pp.length;
  const tag = gOk === pOk ? (gOk ? 'both right' : 'both wrong') : gOk ? 'GRAPH only' : 'PLAIN only';
  console.log(`\n### ${x.q}   [${tag}]\n--- graph${captured.prompt ? '' : ' (app answer, no model)'}:\n${g.text.trim()}\n--- plain (${ps.length} passages):\n${p.text.trim()}`);
  rows.push(`${tag.padEnd(11)} ${x.q}`);
}
const n = Math.min(only, QS.length);
console.log(`\n========== ${embed ? 'graph vs plain (EmbeddingGemma)' : 'graph vs plain (words)'} ==========\n${rows.join('\n')}`);
console.log(`\ngraph: ${score.graph}/${n} right    plain: ${score.plain}/${n} right    prompt size: graph ${Math.round(score.graphChars / n)} chars, plain ${Math.round(score.plainChars / n)} chars (average)`);
