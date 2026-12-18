/**
 * Harvest the exact prompts the app builds, for synthetic people (docs/v2/finetune-teacher-plan.md, Step 2). No
 * model is called: the chat runs with the model call captured (scripts/finetune/harness.ts), as the graph bench's
 * BENCH_MODEL_FILE mode does. Each row carries the question's known answer patterns, so any answer to it (teacher,
 * Gemma, the fine-tuned file) is graded the same way.
 *
 *   FT_PEOPLE=<people.jsonl> bun scripts/finetune/harvest.ts <out.jsonl> [--splits train,dev] [--ablate 0.3] [--seed 7] [--general q.txt]
 *
 * Modes: 70% `full` (what the app does), the rest spread over the bench's ablations (no-cards, no-helpers,
 * no-record-facts), so the student learns to answer from whatever context it gets. One line per prompt:
 *   { key, fmt, person, split, qid, kind, cat, lang, q, mode, ok, bad, system, prompt }
 * `key` = the bench's promptKey (sha1 of system + prompt, 16 hex); `fmt` = sha1 of the system text + the git commit,
 * so a format change is visible row by row. Questions the app answers by itself (no model call) are skipped.
 * Synthetic data only; write OUTSIDE the repo.
 */
import { benchSwitches } from '@/lib/bench-switches';
import { chat, FT, harness, setMe } from './harness';
import { questionsFor, type FtQ } from './questions';
import { rng, type Person } from './people';

declare const Bun: { argv: string[]; CryptoHasher: new (alg: string) => { update(s: string): { digest(enc: 'hex'): string } }; spawnSync(c: string[]): { stdout: Uint8Array } };
declare const process: { exit(n: number): never };
declare const require: (m: string) => unknown;
const { appendFileSync, writeFileSync } = require('node:fs') as { appendFileSync(p: string, d: string): void; writeFileSync(p: string, d: string): void };

const args = Bun.argv.slice(2);
const arg = (k: string, d?: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const out = args[0];
if (!out || !FT.length) {
  console.error('usage: FT_PEOPLE=<people.jsonl> bun scripts/finetune/harvest.ts <out.jsonl> [--splits train,dev] [--ablate 0.3] [--seed 7]');
  process.exit(1);
}
const splits = new Set((arg('--splits', 'train,dev') ?? '').split(','));
const ablate = Number(arg('--ablate', '0.3'));
const seed = Number(arg('--seed', '7'));
const sha1 = (s: string) => new Bun.CryptoHasher('sha1').update(s).digest('hex');
export const promptKey = (system: string, prompt: string) => sha1(`${system}\n\u0000\n${prompt}`).slice(0, 16);
// --general <file>: replay rows. One plain question per line ("es|" prefix = Spanish), asked as each person; no answer
// patterns (replay keeps the base model's own answers to everyday questions so the fine-tune does not drift).
const generalFile = arg('--general');
const general = generalFile
  ? (require('node:fs') as { readFileSync(p: string, e: string): string }).readFileSync(generalFile, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
      .map((l) => (l.startsWith('es|') ? { q: l.slice(3), lang: 'es' } : { q: l, lang: 'en' }))
  : [];
const commit = new TextDecoder().decode(Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD']).stdout).trim();

const ABLATIONS = ['no-cards', 'no-helpers', 'no-record-facts'] as const;
type Mode = 'full' | (typeof ABLATIONS)[number];
let captured = { system: '', prompt: '' };
harness.model = async (system, prompt) => {
  captured = { system, prompt };
  return 'OK';
};

async function context(x: FtQ, mode: Mode) {
  setMe(x.who);
  benchSwitches.graphSearch = true;
  benchSwitches.recordFacts = mode !== 'no-record-facts';
  benchSwitches.helpers = mode !== 'no-helpers';
  benchSwitches.cards = mode !== 'no-cards';
  chat.newChat();
  captured = { system: '', prompt: '' };
  await chat.sendChat(x.q, { lang: x.lang });
  return { ...captured };
}

writeFileSync(out, '');
let n = 0;
let own = 0;

for (const p of FT as unknown as Person[]) {
  if (!splits.has(p.split)) continue;
  const r = rng(seed ^ parseInt(p.person.replace(/-/g, '').slice(0, 8), 16));
  const qs: FtQ[] = general.length
    ? general.map((g, i) => ({ id: `${p.person.slice(0, 8)}-g${i}`, who: p.person, cat: 'general', kind: 'general', q: g.q, ok: [], bad: [], lang: g.lang }) as unknown as FtQ)
    : questionsFor(p, seed + n);
  for (const x of qs) {
    const mode: Mode = r() < ablate ? ABLATIONS[Math.floor(r() * ABLATIONS.length)] : 'full';
    const { system, prompt } = await context(x, mode);
    if (!prompt) {
      own++;
      continue;
    }
    const row = {
      key: promptKey(system, prompt),
      fmt: `${sha1(system).slice(0, 12)}@${commit}`,
      person: p.person,
      split: p.split,
      qid: x.id,
      kind: x.kind,
      cat: x.cat,
      lang: x.lang,
      q: x.q,
      mode,
      ok: x.ok.map((re) => [re.source, re.flags]),
      bad: (x.bad ?? []).map((re) => [re.source, re.flags]),
      system,
      prompt,
    };
    appendFileSync(out, `${JSON.stringify(row)}\n`);
    n++;
  }
}
for (const k of Object.keys(benchSwitches) as (keyof typeof benchSwitches)[]) benchSwitches[k] = true;
console.log(`${n} prompts (${own} answered by the app without the model) from ${FT.length} people → ${out}`);
