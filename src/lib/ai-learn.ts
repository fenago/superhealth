import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { aiBusyNow, aiReady, aiState, runAI, usingCloud } from '@/lib/ai';
import { factsFromMemoryBlock, parseSummary, summaryPrompt, type ProposedFact, type Turn } from '@/lib/ai-summary';
import { cloudAllows } from '@/lib/consent';
import { dbAvailable } from '@/lib/db';
import type { Lang } from '@/lib/i18n';
import { learningAllowedNow } from '@/lib/learn-prefs';
import { dropNoticed, propose, type NoticedTable } from '@/lib/noticed';
import * as repo from '@/lib/repo';
import AsyncStorage from '@/lib/store';

/**
 * Ongoing personalization (docs/ai-v2.md): the profile keeps growing from what people already do.
 *
 * Chats. When a chat ends (New chat, leaving the screen, or the app going to the background):
 *   1. Memory suggestions the person didn't answer in the chat go to the "I noticed" inbox at once
 *      (no AI call, nothing leaves the phone).
 *   2. The chat is queued for a short summary. The queue is worked through on a gentle schedule: when
 *      the app is open and the AI is idle, at most once every 30 minutes and 6 times a day. The summary
 *      runs on Gemma on the phone, or with the person's own Google/Anthropic key only if they turned on
 *      "Work in the background" for it. Otherwise it waits. The summary goes to chat_summaries and its
 *      facts to the inbox as suggestions (source 'chat', source_ref = the summary id).
 *   A chat with emergency or crisis words is never summarized and nothing from it is proposed.
 *
 * Photos. Pill bottle, lab report and bill reads propose what they found (source 'photo').
 * If the person then saves it on that screen, the suggestion is removed so it isn't asked twice.
 *
 * Nothing is ever saved as confirmed here: only the person's yes in the inbox does that.
 */

type MemoryBlock = Parameters<typeof factsFromMemoryBlock>[0];
export type ChatMsg = { role: 'me' | 'ai'; text: string; flag?: unknown; memory?: MemoryBlock | null; saved?: 'yes' | 'no' };
type Pending = { personId: string; chatId: string; start: number; end: number; turns: Turn[]; lang: Lang; docId?: string };

const QUEUE = 'hsl-ai-summary-queue-v1';
const LOG = 'hsl-ai-summary-log-v1'; // timestamps of recent runs, for the daily cap
const MIN_TURNS = 4;
const GAP_MS = 30 * 60_000;
const PER_DAY = 6;
const KEEP_MS = 3 * 86_400_000;

const newChatId = () => `chat:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function readJSON<T>(key: string, fallback: T): Promise<T> {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Called when a chat ends. Safe to call more than once for the same chat (it replaces the queued copy). */
export async function chatEnded(personId: string, chatId: string, msgs: ChatMsg[], lang: Lang) {
  if (!dbAvailable || !msgs.length) return;
  if (msgs.some((m) => m.flag)) return; // never learn from an emergency or crisis
  if (!(await learningAllowedNow('chats'))) return; // "Learn about me" → chats is off or paused
  // The finished chat is a document (store first, extract second). It holds the summary once made,
  // never the transcript (docs/schema-edge-cases.md §1c).
  const doc = await repo
    .saveSourceDocument(personId, { subkind: 'chat', origin: 'chat', title: chatId, source: 'chat', sourceRef: chatId, extractState: 'pending' })
    .catch(() => null);
  const unanswered = msgs.filter((m) => m.memory && !m.saved).flatMap((m) => factsFromMemoryBlock(m.memory!));
  if (unanswered.length) await propose(personId, unanswered, { source: 'chat', source_ref: chatId });
  const turns: Turn[] = msgs.map((m) => ({ role: m.role, text: m.text }));
  if (turns.length < MIN_TURNS) {
    await repo.setExtractState(doc?.id, 'skipped');
    return;
  }
  const q = (await readJSON<Pending[]>(QUEUE, [])).filter((p) => p.chatId !== chatId && Date.now() - p.end < KEEP_MS);
  q.push({ personId, chatId, start: Date.now(), end: Date.now(), turns: turns.slice(-16), lang, docId: doc?.id });
  await AsyncStorage.setItem(QUEUE, JSON.stringify(q.slice(-5))).catch(() => {});
  scheduleDrain(15_000);
}

let timer: ReturnType<typeof setTimeout> | null = null;
let draining = false;
function scheduleDrain(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    drainSummaries().catch(() => {});
  }, ms);
}

/** Work through queued chats, gently. Exported for a dev self-test. */
export async function drainSummaries(): Promise<number> {
  if (draining || !dbAvailable || AppState.currentState !== 'active') return 0;
  const s = aiState();
  // Which engine would run it: the phone, or a cloud AI only with background consent.
  const cloudOK = usingCloud(s) && cloudAllows('background');
  if (!(cloudOK || s.status === 'ready') || !aiReady(s)) return 0;
  if (aiBusyNow()) {
    scheduleDrain(60_000);
    return 0;
  }
  const log = (await readJSON<number[]>(LOG, [])).filter((t) => Date.now() - t < 86_400_000);
  if (log.length >= PER_DAY || (log.length && Date.now() - Math.max(...log) < GAP_MS)) return 0;
  const q = await readJSON<Pending[]>(QUEUE, []);
  const job = q.shift();
  if (!job) return 0;
  // Switched off after the chat was queued: drop it unread.
  if (!(await learningAllowedNow('chats'))) {
    await AsyncStorage.setItem(QUEUE, JSON.stringify(q)).catch(() => {});
    await repo.setExtractState(job.docId, 'skipped');
    return 0;
  }
  draining = true;
  try {
    await AsyncStorage.setItem(QUEUE, JSON.stringify(q)).catch(() => {});
    await AsyncStorage.setItem(LOG, JSON.stringify([...log, Date.now()])).catch(() => {});
    const raw = await runAI([{ type: 'text', text: summaryPrompt(job.turns, job.lang) }], undefined, undefined, undefined, {
      tools: false,
      background: true,
    });
    const parsed = parseSummary(raw);
    if (!parsed) {
      await repo.setExtractState(job.docId, 'failed');
      return 0;
    }
    await repo.setExtractState(job.docId, 'done', parsed.summary || undefined);
    let ref = job.chatId;
    if (parsed.summary) {
      const row = await repo.chatSummaries.add(job.personId, {
        period_start: job.start,
        period_end: job.end,
        summary: parsed.summary,
        engine: cloudOK ? 'cloud' : 'device',
        source: 'chat',
        source_ref: job.chatId,
      });
      ref = row.id;
    }
    const added = await propose(job.personId, parsed.facts, { source: 'chat', source_ref: ref });
    return added.length;
  } catch {
    // 'busy' or no engine: put it back for later.
    const back = await readJSON<Pending[]>(QUEUE, []);
    await AsyncStorage.setItem(QUEUE, JSON.stringify([job, ...back].slice(0, 5))).catch(() => {});
    return 0;
  } finally {
    draining = false;
  }
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  AppState.addEventListener('change', (st) => {
    if (st === 'active') scheduleDrain(20_000);
  });
  scheduleDrain(20_000);
}

/**
 * For a chat screen: queues the chat for learning when it ends. Returns `endChat()` to call on
 * "New chat". Leaving the screen or sending the app to the background also ends it.
 */
export function useChatLearning(personId: string, msgs: ChatMsg[], lang: Lang) {
  const chat = useRef(newChatId());
  const latest = useRef({ personId, msgs, lang });
  useEffect(() => {
    latest.current = { personId, msgs, lang };
  }, [personId, msgs, lang]);
  const end = () => {
    const { personId: p, msgs: m, lang: l } = latest.current;
    if (m.length) chatEnded(p, chat.current, m, l).catch(() => {});
  };
  useEffect(() => {
    listen();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') end();
    });
    return () => {
      sub.remove();
      end();
    };
  }, []);
  return {
    endChat: () => {
      end();
      chat.current = newChatId();
    },
  };
}

// ---------------------------------------------------------------- photos
export type Proposed = { table: NoticedTable; id: string }[];
/**
 * A photo read becomes a documents row first (what was read, as text; the photo file itself is kept
 * by the screen when the person saves it), and facts point at it as doc:<id>.
 */
async function photoRef(personId: string, subkind: 'pill_bottle' | 'lab_report' | 'bill', text: string): Promise<string> {
  const d = await repo
    .saveSourceDocument(personId, { text, subkind, origin: 'camera', source: 'photo', extractState: 'done', title: text.slice(0, 80) })
    .catch(() => null);
  return d ? repo.docRef(d.id) : `photo:${subkind}:${Date.now().toString(36)}`;
}

/** A pill bottle was read. Proposes the medicine; returns what was proposed so a save can drop it. */
export async function noticeFromPill(personId: string, b: { name?: string; strength?: string | null }): Promise<Proposed> {
  const name = (b.name ?? '').trim();
  if (!name || !(await learningAllowedNow('photos'))) return [];
  const text = `${name}${b.strength ? ` ${b.strength}` : ''}`;
  return propose(personId, [{ kind: 'med', text, promise: 'medicine' }], { source: 'photo', source_ref: await photoRef(personId, 'pill_bottle', text) });
}

/** Lab results were read (units already checked by the screen). */
export async function noticeFromLabs(personId: string, rows: { k: string; value: string; unit?: string }[]): Promise<Proposed> {
  if (!(await learningAllowedNow('photos'))) return [];
  const facts: ProposedFact[] = rows
    .map((r) => ({ r, v: parseFloat(r.value.replace(',', '.')) }))
    .filter((x) => Number.isFinite(x.v))
    .map(({ r, v }) => ({ kind: 'lab', text: `${r.k.toUpperCase()} ${v}`, test: r.k, value: v, unit: r.unit || undefined, promise: 'labs' }));
  if (!facts.length) return [];
  return propose(personId, facts, { source: 'photo', source_ref: await photoRef(personId, 'lab_report', facts.map((f) => f.text).join('\n')) });
}

/** A medical bill was read: remember the money worry, never the bill's details. */
export async function noticeFromBill(personId: string, b: { provider?: string; you_owe?: number | null; total?: number | null }): Promise<Proposed> {
  const amount = b.you_owe ?? b.total;
  if (!amount || !Number.isFinite(amount) || amount <= 0 || !(await learningAllowedNow('photos'))) return [];
  const who = (b.provider ?? '').trim().slice(0, 40);
  const text = `Has a medical bill${who ? ` from ${who}` : ''} of about $${Math.round(amount).toLocaleString('en-US')}`;
  return propose(personId, [{ kind: 'money', text, promise: 'doctor' }], { source: 'photo', source_ref: await photoRef(personId, 'bill', text) });
}

/** The person saved what the photo found on the photo screen itself: drop the inbox copy. */
export const settledFromPhoto = (rows: Proposed) => dropNoticed(rows);
