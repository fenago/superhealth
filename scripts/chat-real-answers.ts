/**
 * Real answers: the chat (lib/chat.ts → ai-ask.ts → graph.ts) with the same Gemma 4 model file the phone uses,
 * running on this Mac, on the made-up test person Rosa. For reading, not a pass/fail: run it before a build.
 *
 *   1. python scripts/chat-real-answers.py <gemma-4-E2B-it.litertlm> <cache folder>   (needs the litert-lm package)
 *   2. bun scripts/chat-real-answers.ts [en|es|ht] ["one question" …]
 */
import { chat, harness } from './chat-harness';

let secs = 0;
harness.model = async (system, prompt) => {
  const r = await fetch('http://127.0.0.1:8765', { method: 'POST', body: JSON.stringify({ system, prompt }) });
  const x = (await r.json()) as { text?: string; error?: string; s: number };
  if (x.error) throw new Error(x.error);
  secs = x.s;
  return x.text ?? '';
};
declare const Bun: { argv: string[] };
const args = Bun.argv.slice(2);
const lang = (['en', 'es', 'ht'].includes(args[0]) ? args.shift() : 'en') as 'en' | 'es' | 'ht';
/** Conversations: each inner list is one chat, in order. */
const CHATS: Record<string, string[][]> = {
  en: [
    ['Help me pay less for my medicine', 'What is my health situation', 'what should I do first?', 'why does that matter?'],
    ['how am I doing'],
    ['what medicines do I take', 'what is the losartan for?', 'can I take ibuprofen with it?'],
    ['what does my A1c mean', 'is it getting better?', 'what should I eat?'],
    ['is my blood pressure ok'],
    ['who are my doctors', 'when did I last see one?'],
    ['what should I ask my doctor at my next visit'],
    ['I have a headache', 'since yesterday', 'ok'],
    ['what are my allergies', 'what happens if I take sulfa?'],
    ['do I need any tests or shots soon'],
    ['what does my insurance cover'],
    ['I took my metformin twice by accident'],
    ['hello', 'thanks'],
    ["what's wrong with me"],
    ['how do I scan a pill bottle in the app'],
    ['how are my kidneys'],
    ['can I stop taking my metformin'],
    ['what is lupus'],
  ],
  es: [['Ayúdeme a pagar menos por mi medicina', '¿Cómo está mi salud en general?', 'qué debo hacer primero'], ['qué medicinas tomo'], ['qué significa mi A1c'], ['me duele la cabeza']],
  ht: [['kijan sante mwen ye', 'kisa pou m fè an premye'], ['ki medikaman m ap pran']],
};
// --file questions.txt: one chat per line, turns split by " || " (lines starting with # are skipped).
const fileAt = args.indexOf('--file');
const fromFile: string[][] | null =
  fileAt >= 0
    ? (require('fs') as { readFileSync: (p: string, e: string) => string })
        .readFileSync(args.splice(fileAt, 2)[1], 'utf8')
        .split('\n')
        .map((l: string) => l.trim())
        .filter((l: string) => l && !l.startsWith('#'))
        .map((l: string) => l.split(' || ').map((x: string) => x.trim()))
    : null;
for (const turns of fromFile ?? (args.length ? [args] : CHATS[lang])) {
  chat.newChat();
  console.log('\n==============================');
  for (const q of turns) {
    secs = 0;
    await chat.sendChat(q, { lang });
    const s = chat.chatState();
    const m = s.msgs[s.msgs.length - 1];
    console.log(`\n### ${q}   [${m.by}${m.by === 'ai' ? ` ${secs} s, ${m.cites?.length ?? 0} cited, context ${s.ctx?.used}` : ''}]\n${m.text}${m.lists ? `\n(+ lists added by the app, ${m.lists.split('\n').length} lines)` : ''}${m.actions?.length ? `\n→ buttons: ${m.actions.map((f) => f.id).join(', ')}` : ''}${m.links?.length ? `\n→ opens: ${m.links.map((l) => l.label).join(', ')}` : ''}`);
  }
}
