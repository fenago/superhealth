/**
 * The chat on the made-up test person Rosa (and her son Leo), with everything the phone has: the graph (pocket-graph,
 * pg_* tables), the knowledge base, and the saved records. The model call is swapped in by the caller:
 * chat-real-answers.ts sends it to Gemma on this Mac; graph-answers-selftest.ts keeps the prompt and grades it.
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

export const sql = bunSql();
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
let aiOn = true;
let status = 'ready';
let aiFails = '';
export let opened: string[] = [];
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
    const text = await harness.model(o.phoneSystem ?? system, parts.map((p) => p.text).join('\n'));
    onToken?.(text);
    return text;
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
export const chat = require('@/lib/chat') as typeof import('@/lib/chat');
/** Set model() to answer; it gets the system text and the prompt the phone would send. */
export const harness = { model: async (_system: string, _prompt: string): Promise<string> => '' };
void aiFails;
void opened;
