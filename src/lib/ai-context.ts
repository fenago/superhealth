/**
 * How much of the AI's context window a question used (the context meter in Ask and in voice).
 * Every question starts fresh: the AI reads its instructions, the person's profile, the records the super
 * brain found, the recent conversation (or its summary after "Compact") and the question, then writes the
 * answer. The meter shows those parts against the model's window, measured on what was really sent. Counts are
 * estimates (3 letters a token on the phone, 4 in the cloud), shown as "about".
 */
import { useSyncExternalStore } from 'react';

import { LEFT_OUT, PHONE_CHARS_PER_TOKEN } from '@/lib/ai-fit';
import { PROFILE_HEADER } from '@/lib/ai-profile';
import AsyncStorage from '@/lib/store';

/** Gemma 4 on the phone: the smallest window it is loaded with (every phone gets at least this). */
export const DEVICE_CONTEXT = 8192;
export const DEVICE_ANSWER = 1024;

export { phoneWindowFor, phoneAnswerFor, PHONE_PROMPT_CAP, PHONE_CHAT_CAP } from '@/lib/ai-fit';

let loadedWindow = DEVICE_CONTEXT;
/** The window the model on this phone was actually loaded with (ai.ts sets it after a load). */
export const phoneWindow = () => loadedWindow;
export function setPhoneWindow(n: number) {
  loadedWindow = Math.max(2048, Math.floor(n));
}
/** The person's own cloud models (Gemini: about a million tokens; Claude: 200,000; Ollama varies by model, 128,000 is a safe guess). */
export const CLOUD_CONTEXT = { google: 1_000_000, anthropic: 200_000, ollama: 128_000 } as const;

export type ContextPart = 'instructions' | 'profile' | 'records' | 'conversation' | 'checks' | 'question' | 'answer';
export const CONTEXT_PARTS: ContextPart[] = ['instructions', 'profile', 'records', 'conversation', 'checks', 'question', 'answer'];
export type ContextUse = { parts: Record<ContextPart, number>; used: number; limit: number; where: 'phone' | 'google' | 'anthropic' | 'ollama'; /** The words of each part, as the AI got them. In memory only: never saved, never sent. */ texts: Record<ContextPart, string>; /** Some older notes were left out so it fit on the phone. */ trimmed: boolean };

/** What was really sent to the AI (ai.ts RunOpts.onSent): after trimming on the phone, after redaction for a cloud key. */
export type Sent = { system: string; text: string; where: ContextUse['where'] };

/** The chat's last line, which repeats the question (ai-ask.ts). */
const CLOSING = '\n\nAnswer this now, and only this:';

/**
 * Split what was sent into its parts. `question` is what the person asked, `looked` what the app or the AI
 * checked for it (sensors, prices, saved lists): some of that is inside the sent text, some came after.
 */
export function splitSent(sent: Sent, question: string, looked: string[], answer: string): Record<ContextPart, string> {
  const at = sent.system.indexOf(PROFILE_HEADER);
  let text = sent.text;
  for (const l of looked) if (l && text.includes(l)) text = text.replace(l, () => '');
  const end = text.lastIndexOf(CLOSING);
  const head = question.trim().slice(0, 80);
  const found = head ? text.lastIndexOf(head, end < 0 ? undefined : end - 1) : 0;
  let q = Math.max(0, found);
  if (text.slice(0, q).endsWith('Person: ')) q -= 'Person: '.length;
  const before = text.slice(0, q);
  const starts = ['Summary of the earlier conversation:\n', 'Conversation so far:\n'].map((m) => before.indexOf(m)).filter((i) => i >= 0);
  const talk = starts.length ? Math.min(...starts) : before.length;
  return {
    instructions: (at < 0 ? sent.system : sent.system.slice(0, at)).trim(),
    profile: at < 0 ? '' : sent.system.slice(at).trim(),
    records: before.slice(0, talk).trim(),
    conversation: before.slice(talk).trim(),
    checks: looked.join('\n\n').trim(),
    question: text.slice(q).trim(),
    answer: answer.trim(),
  };
}

export function contextUse(texts: Record<ContextPart, string>, where: ContextUse['where']): ContextUse {
  const per = where === 'phone' ? PHONE_CHARS_PER_TOKEN : 4;
  const parts = Object.fromEntries(CONTEXT_PARTS.map((p) => [p, Math.ceil(texts[p].length / per)])) as Record<ContextPart, number>;
  const used = CONTEXT_PARTS.reduce((a, p) => a + parts[p], 0);
  return { parts, used, limit: where === 'phone' ? loadedWindow : CLOUD_CONTEXT[where], where, texts, trimmed: Object.values(texts).some((x) => x.includes(LEFT_OUT)) };
}

/** After "Compact": the summary takes the conversation's place. */
export function withConversation(x: ContextUse, summary: string): ContextUse {
  const n = Math.ceil(summary.length / (x.where === 'phone' ? PHONE_CHARS_PER_TOKEN : 4));
  return { ...x, parts: { ...x.parts, conversation: n }, texts: { ...x.texts, conversation: summary }, used: x.used - x.parts.conversation + n };
}

/** "2.9k" style short numbers. */
export const short = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n));

/* ----------------------- shown or hidden (one setting) ----------------------- */

const KEY = 'hsl-context-meter';
let shown = true;
const subs = new Set<() => void>();
AsyncStorage.getItem(KEY)
  .then((v) => {
    if (v === '0') {
      shown = false;
      subs.forEach((s) => s());
    }
  })
  .catch(() => {});
export function setContextShown(v: boolean) {
  shown = v;
  subs.forEach((s) => s());
  AsyncStorage.setItem(KEY, v ? '1' : '0').catch(() => {});
}
const get = () => shown;
export const useContextShown = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    get,
    get,
  );
