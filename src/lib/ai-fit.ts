/**
 * Fit a question into Gemma's window on the phone (8,192 tokens, ai-context.ts). The model refuses
 * anything longer ("Input token ids are too long"), so before every on-phone call the instructions,
 * the profile and the question are trimmed to the space left after the answer and the function list.
 *
 * What is kept, in order: the base instructions (safety rules are at their end), the question and the
 * lines just before it, then as many saved records and profile lines as fit. Pure: checked by
 * scripts/ai-selftest.ts with bun.
 */
import { PROFILE_HEADER } from '@/lib/ai-profile';

/** Gemma's tokenizer, roughly, for health text with numbers and JSON: about 3 letters a token. */
export const PHONE_CHARS_PER_TOKEN = 3;
export const LEFT_OUT = '…(some older notes were left out so this fits on the phone)…';

/** Letters left for instructions + question, after the answer, the functions and a safety margin. */
export function phoneBudget(contextTokens: number, answerTokens: number, toolsChars: number, shrink = 1): number {
  const tokens = contextTokens - answerTokens - 400;
  return Math.max(2000, Math.floor((tokens * PHONE_CHARS_PER_TOKEN - toolsChars) * shrink));
}

const cutLines = (lines: string[], max: number): string[] => {
  const out: string[] = [];
  let n = 0;
  for (const l of lines) {
    const line = l.length > 400 ? `${l.slice(0, 397)}…` : l;
    if (n + line.length + 1 > max) break;
    out.push(line);
    n += line.length + 1;
  }
  return out;
};

/** Shorten a profile block to `max` letters: whole lines from the top, the closing "make it personal" line kept. */
export function fitProfile(profile: string, max: number): string {
  if (profile.length <= max) return profile;
  const lines = profile.split('\n');
  const last = lines[lines.length - 1].startsWith('- ') ? '' : lines.pop()!;
  const kept = cutLines(lines, Math.max(0, max - last.length - 1));
  return [...kept, last].filter(Boolean).join('\n');
}

/** Shorten a question to `max` letters: keep the end (the question and what follows it), then records from the top. */
export function fitText(text: string, max: number): string {
  if (text.length <= max) return text;
  const at = text.lastIndexOf('Person: ');
  let tail = at > 0 ? text.slice(at) : text.slice(Math.floor(text.length * 0.7));
  if (tail.length > max * 0.8) tail = `…${tail.slice(tail.length - Math.floor(max * 0.8))}`;
  const head = text.slice(0, text.length - tail.length);
  const room = max - tail.length - LEFT_OUT.length - 2;
  const kept = room > 0 ? cutLines(head.split('\n'), room) : [];
  return [...kept, LEFT_OUT, tail].join('\n');
}

/**
 * Fit instructions and question into `budget` letters. The profile (after PROFILE_HEADER) gets up to a
 * third of the space; the question gets the rest. Returns them unchanged when they already fit.
 */
export function fitForPhone(system: string, text: string, budget: number): { system: string; text: string; trimmed: boolean } {
  if (system.length + text.length <= budget) return { system, text, trimmed: false };
  const at = system.indexOf(PROFILE_HEADER);
  const base = at >= 0 ? system.slice(0, at).trimEnd() : system;
  const profile = at >= 0 ? system.slice(at) : '';
  const room = Math.max(1200, budget - base.length);
  const profileMax = Math.min(profile.length, Math.floor(room / 3), Math.max(0, room - Math.min(text.length, room - Math.floor(room / 3))));
  const p = profile ? fitProfile(profile, Math.max(profileMax, Math.min(profile.length, 600))) : '';
  const sys = p ? `${base}\n\n${p}` : base;
  return { system: sys, text: fitText(text, Math.max(800, budget - sys.length)), trimmed: true };
}

/** The phone model said the input was too long (LiteRT-LM wording). */
export const isTooLong = (e: unknown) => /too long|exceed|maximum number of tokens|context/i.test(String((e as any)?.message ?? e));

/**
 * First run with no size chosen: the smaller, tuned size (fewer misses on the sealed test, about half the time
 * per answer, a smaller download; docs/audits/2026-12-21-usability-and-ai.md C3). The bigger stock size stays a
 * choice in AI settings. Someone who already has the bigger one on the phone, from the old default, keeps it, so
 * an update never makes them download again.
 */
export function defaultDeviceModel(e4bOnPhone: boolean): 'e2b' | 'e4b' {
  return e4bOnPhone ? 'e4b' : 'e2b';
}

/** The smallest window Gemma 4 is loaded with on a phone (ai-context.ts DEVICE_CONTEXT). */
const PHONE_MIN_WINDOW = 8192;

/**
 * The window to load Gemma 4 with on this phone. The model can take 128K, but its working memory
 * (the KV cache) grows with the window, so the size follows the phone's RAM: phones under 8 GB stay
 * at 8K (an iPhone 14 Pro Max has 6 GB), 8 GB phones get 16K, 12 GB and up 32K. The bigger
 * model (e4b) gets half, since its weights already take more. If the phone still refuses, ai.ts halves it.
 * iPhones report a little under their size (8 GB reads about 7.5), so the steps start just below.
 */
export function phoneWindowFor(ramGB: number | null | undefined, model: 'e2b' | 'e4b'): number {
  const r = ramGB ?? 0;
  // Gemma runs at full precision (ai.ts), which doubles the memory of each token. Measured on a Mac for E2B:
  // 8K 1.7 GB, 16K 2.9 GB, 32K 4.9 GB. A prompt never passes PHONE_PROMPT_CAP, so more room was never used.
  const e2b = r >= 11 ? 32768 : r >= 7 ? 16384 : PHONE_MIN_WINDOW;
  return model === 'e4b' ? Math.max(PHONE_MIN_WINDOW, e2b / 2) : e2b;
}

/** Room for the reply: twice as long when the window is bigger (long lists from a document fit). */
export const phoneAnswerFor = (window: number) => (window >= 16384 ? 2048 : 1024);

/** What one question may send to Gemma on the phone, at most: a bigger window keeps answers quick by not filling all of it. */
export const PHONE_PROMPT_CAP = 16384;
/**
 * A question in a chat sends less: on a phone, reading 16K tokens before the first word took a minute
 * or more (Gemma 4 E4B). Reading a document (long output) still gets PHONE_PROMPT_CAP.
 */
export const PHONE_CHAT_CAP = 6144;
