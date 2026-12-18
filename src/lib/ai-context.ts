/**
 * How much of the AI's context window a question used (the context meter in Ask and in voice).
 * Every question starts fresh: the AI reads its instructions, the person's profile, the records the super
 * brain found, the recent conversation (or its summary after "Compact") and the question, then writes the
 * answer. The meter shows those parts against the model's window. Counts are estimates (about 4 letters
 * a token), shown as "about".
 */
import { useSyncExternalStore } from 'react';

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

export type ContextPart = 'instructions' | 'profile' | 'records' | 'conversation' | 'question' | 'answer';
export const CONTEXT_PARTS: ContextPart[] = ['instructions', 'profile', 'records', 'conversation', 'question', 'answer'];
export type ContextUse = { parts: Record<ContextPart, number>; used: number; limit: number; where: 'phone' | 'google' | 'anthropic' | 'ollama' };

/** Tokens in a piece of text, roughly (4 letters a token; longer for other alphabets). */
export function tokens(s: string | number): number {
  const n = typeof s === 'number' ? s : s.length;
  return Math.ceil(n / 4);
}

export function contextUse(chars: Partial<Record<ContextPart, number>>, where: ContextUse['where']): ContextUse {
  const parts = Object.fromEntries(CONTEXT_PARTS.map((p) => [p, tokens(Math.max(0, chars[p] ?? 0))])) as Record<ContextPart, number>;
  const used = CONTEXT_PARTS.reduce((a, p) => a + parts[p], 0);
  return { parts, used, limit: where === 'phone' ? loadedWindow : CLOUD_CONTEXT[where], where };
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
