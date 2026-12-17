/**
 * Real answers: the chat (lib/chat.ts → ai-ask.ts → graph.ts) with the same Gemma 4 model file the phone uses,
 * running on this Mac, on the made-up test person Rosa. For reading, not a pass/fail: run it before a build.
 *
 *   1. python scripts/chat-real-answers.py <gemma-4-E2B-it.litertlm> <cache folder>   (needs the litert-lm package)
 *   2. bun scripts/chat-real-answers.ts [en|es|ht] ["one question" …]
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { KB, KB_TODAY, LEO, ROSA } from './kb-testset/generate';
import { bunSql } from './kb/bun-sql';
import { healthIndexedProps } from '@/lib/health-graph/indexed';
import { buildKb } from '@/lib/kb/build';
import { searchKb } from '@/lib/kb/search';
import { writeKb } from '@/lib/kb/write';
import { createGraphQuery } from '@/lib/pocket-graph/query';

const { mock } = require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } };

const sql = bunSql();
for (const p of [ROSA, LEO]) await writeKb(sql, buildKb(KB, p));
// The saved records themselves too (medicines, doctors, bills, allergies…): on the phone they sit in the same
// database as the graph, and the facts read them (a stop date, a phone number, what is owed).
for (const [table, rows] of Object.entries(KB as unknown as Record<string, unknown>)) {
  if (!Array.isArray(rows) || !rows.length || typeof rows[0] !== 'object') continue;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r as object)).concat('deleted_at'))];
  await sql.exec(`CREATE TABLE IF NOT EXISTS "${table}" (${cols.map((c) => `"${c}"`).join(', ')})`);
  for (const r of rows as Record<string, unknown>[]) {
    const vals = cols.map((c) => {
      const v = r[c];
      return v == null ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : (v as string | number);
    });
    await sql.run(`INSERT INTO "${table}" VALUES (${cols.map(() => '?').join(', ')})`, ...vals);
  }
}
const query = createGraphQuery(sql, { indexedProps: healthIndexedProps() });
const people = [
  { id: ROSA, name: 'Rosa Delgado', relation: 'me' },
  { id: LEO, name: 'Leo Delgado', relation: 'child' },
];

// ---------- stand-ins ----------
let secs = 0;
let aiOn = true;
let status = 'ready';
let aiFails = '';
let opened: string[] = [];
let meds = ['Metformin 1000 mg', 'Losartan 50 mg', 'Atorvastatin 40 mg'];
class Stopped extends Error {
  code = 'stopped';
}
mock.module('react-native', () => ({ Linking: { openURL: async (u: string) => void opened.push(u) }, Platform: { OS: 'ios', select: (o: any) => o.ios }, AccessibilityInfo: {} }));
mock.module('expo-router', () => ({ router: { push: (h: string) => void opened.push(h) } }));
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {}, multiGet: async () => [] } }));
mock.module('@/lib/ai', () => ({
  aiState: () => ({ status, progress: 0.42, error: '', hold: 'none' }),
  aiReady: () => aiOn,
  aiDownloaded: async () => false,
  aiSupported: () => true,
  startAI: async () => {},
  stopAI: () => {},
  isAIStopped: (e: unknown) => e instanceof Stopped,
  usingCloud: () => false,
  parseJSON: () => null,
  AIStopped: Stopped,
  cloudProvider: () => null,
  runAI: async (parts: { text: string }[], onToken: ((t: string) => void) | undefined, _m: unknown, system: string, o: { phoneSystem?: string } = {}) => {
    // CHAT_DUMP=1: print what the model is given (system and prompt), to see why an answer came out as it did.
    if (process.env.CHAT_DUMP) console.error(`--- system\n${o.phoneSystem ?? system}\n--- prompt\n${parts.map((p) => p.text).join('\n')}\n---`);
    const r = await fetch('http://127.0.0.1:8765', { method: 'POST', body: JSON.stringify({ system: o.phoneSystem ?? system, prompt: parts.map((p) => p.text).join('\n') }) });
    const x = (await r.json()) as { text?: string; error?: string; s: number };
    if (x.error) throw new Error(x.error);
    secs = x.s;
    onToken?.(x.text ?? '');
    return x.text ?? '';
  },
}));
mock.module('@/lib/consent', () => ({ cloudAllows: () => true }));
mock.module('@/lib/people', () => ({ activePerson: () => null, formKey: () => null, peopleReady: Promise.resolve(), activeId: () => ROSA, peopleNow: () => people, usePeople: () => ({ active: ROSA, people }) }));
mock.module('@/lib/repo/base', () => ({ realSource: async () => null,uuid: async () => null,transaction: async () => null,writeProvenance: async () => null,writeHistory: async () => null,makeRepo: async () => null,withStatus: async () => null,sameText: async () => null, onDataChanged: () => () => {}, db: () => null, now: () => Date.now(), write: async (f: () => Promise<void>) => f() }));
mock.module('@/lib/kb/phone', () => ({ ensurePersonKb: async () => true, kbSearch: (person: string, question: string, o: { cloud?: boolean; k?: number } = {}) => searchKb(sql, { person, question, today: KB_TODAY, cloud: o.cloud, k: o.k }) }));
mock.module('@/lib/health-graph/runtime', () => ({ graphSql: () => sql, graphRuntime: async () => ({ sql, query, decisions: {}, history: {}, schema: null, sync: async () => false }) }));
mock.module('@/lib/graph/device-embedder', () => ({ deviceEmbedder: async () => null, embedderDownloaded: async () => false, embedderSupported: () => false, onEmbedProgress: () => {} }));
mock.module('@/lib/graph/builder', () => ({ ingestNote: async () => {} }));
mock.module('@/lib/graph/store', () => ({ loadSnapshot: async () => KB }));
mock.module('@/lib/learn-exchange', () => ({ learnFromExchange: async () => 0 }));
mock.module('@/lib/progress', () => ({ track: () => {} }));
mock.module('@/lib/you', () => ({ saveSourceText: async () => null }));
mock.module('@/lib/tell', () => ({ isLongAnswer: () => false }));
mock.module('@/lib/doses', () => ({ myMeds: async () => meds }));
mock.module('@/lib/voice-mode', () => ({ closeVoiceMode: () => {}, sayOut: () => {}, setVoicePrefs: async () => {}, stopSaying: () => {}, voicePrefs: () => ({ muted: true }) }));
mock.module('@/lib/voice-actions', () => ({
  bloodWords: async () => 'BLOOD',
  doctorToCall: async () => ({ name: 'Dr. Anita Patel', phone: '561-555-0100', tel: '5615550100' }),
  priceWords: async (m: string) => `PRICE ${m}`,
  resultsWords: async () => 'RESULTS',
  tookWords: async () => 'TOOK',
  videoWords: () => 'VIDEO',
}));

// The drug lists, as they answer: new brands are known, everyday words are not (nameMatches below guards the real one).
const realRx = { ...(require('@/lib/rx') as typeof import('@/lib/rx')) };
mock.module('@/lib/rx', () => ({ ...realRx, normalize: async () => ({ ok: false }) }));
const chat = require('@/lib/chat') as typeof import('@/lib/chat');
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
