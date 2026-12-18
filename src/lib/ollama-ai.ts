import { aiSignal } from '@/lib/ai-signal';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { buildOllamaBody, ollamaEngineId, ollamaProblem, type KeyPart, type OllamaProblem } from '@/lib/ai-engine';
import type { CloudTools } from '@/lib/cloud-ai';
import type { RawModel } from '@/lib/model-pick';
import { anthropicTools } from '@/lib/sensor-tools';

/**
 * Optional and advanced: the person's own Ollama key, for open models in Ollama's cloud, called straight
 * from the phone (no server of ours in between). Offered under "Other options".
 * The key lives in the iPhone Keychain and goes only to ollama.com. Usage counts against their Ollama plan.
 *
 * Endpoint: Ollama's hosted Anthropic-compatible Messages API, POST https://ollama.com/v1/messages
 * (docs.ollama.com/api/anthropic-compatibility). It takes the same body as Anthropic's, so the phone's
 * tools work through the same tool-use rounds as Claude. Not supported there: tool_choice (so the last
 * round just returns what the model wrote). The model list is GET https://ollama.com/api/tags.
 */
const KEY = 'hsl-ollama-key';
const API = 'https://ollama.com';
export const OLLAMA_KEY_URL = 'https://ollama.com/settings/keys';

const secure = Platform.OS !== 'web';
export async function getOllamaKey(): Promise<string | null> {
  return secure ? SecureStore.getItemAsync(KEY) : null;
}
export async function setOllamaKey(k: string) {
  if (secure) await SecureStore.setItemAsync(KEY, k.trim());
}
export async function clearOllamaKey() {
  if (secure) await SecureStore.deleteItemAsync(KEY);
}

const headers = (key: string) => ({ 'content-type': 'application/json', authorization: `Bearer ${key}`, 'anthropic-version': '2023-06-01' });

const WORDS: Record<OllamaProblem, string> = {
  key: 'That Ollama key didn’t work. Check it and try again.',
  plan: 'Your Ollama plan doesn’t cover this model, or its credits ran out. Check your plan at ollama.com, or pick another model.',
  limit: 'You’ve used up your Ollama plan’s limit for now. It resets soon; check ollama.com/settings.',
  busy: 'Ollama is very busy right now. Please try again in a minute.',
  model: 'That Ollama model isn’t available right now. Pick another one in AI settings.',
  other: 'Ollama couldn’t answer.',
};
/** An error with the HTTP status (so "model not found" can refresh the list) and a `problem` the screen can put in plain words. */
function apiError(status: number, message?: string) {
  const problem = ollamaProblem(status, message);
  const text = problem === 'other' && message ? `${WORDS.other} ${message}` : WORDS[problem];
  return Object.assign(new Error(text), { status, apiMessage: message ?? '', problem });
}
const errText = (j: any): string | undefined => j?.error?.message ?? (typeof j?.error === 'string' ? j.error : undefined);

/** The cloud models Ollama offers, as raw rows for model-pick.ts (ids carry the "ollama:" prefix). No model id is written in the app. */
export async function listOllamaModels(key?: string): Promise<RawModel[]> {
  const res = await fetch(`${API}/api/tags`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw apiError(res.status, errText(j));
  return (j.models ?? [])
    .filter((m: any) => m && typeof (m.model ?? m.name) === 'string')
    .map((m: any) => ({
      id: ollamaEngineId(String(m.model ?? m.name)),
      name: String(m.name ?? m.model),
      createdAt: m.modified_at,
      sizeBytes: Number(m.size) || 0,
      caps: Array.isArray(m.capabilities) ? m.capabilities.map(String) : undefined,
    }));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postOnce(key: string, body: Record<string, unknown>) {
  const res = await fetch(`${API}/v1/messages`, { method: 'POST', headers: headers(key), body: JSON.stringify(body), signal: aiSignal() });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw apiError(res.status, errText(j));
  return j;
}

/** One call, tried up to 3 times when Ollama is busy (429, 5xx), like the Google key (cloud-ai.ts). */
async function send(key: string, body: Record<string, unknown>) {
  let last: any;
  for (const delay of [0, 1500, 4000]) {
    if (delay) await wait(delay);
    try {
      return await postOnce(key, body);
    } catch (e: any) {
      last = e;
      if (e?.problem !== 'busy' || aiSignal()?.aborted) throw e;
    }
  }
  throw last;
}

/**
 * Check a key before it is saved: a one-word question to the model that would be used. A wrong key
 * fails here; a key that works but whose plan doesn't cover that model is still saved (the person can
 * pick another), and the reason is returned so the screen can say it.
 */
export async function checkOllamaKey(key: string, engine: string | null): Promise<OllamaProblem | null> {
  if (!engine) return null;
  try {
    await postOnce(key, { ...buildOllamaBody(engine, 'Reply with one word.', [{ type: 'text', text: 'Hi' }]), max_tokens: 1 });
    return null;
  } catch (e: any) {
    if (e?.problem === 'key') throw e;
    return (e?.problem as OllamaProblem) ?? 'other';
  }
}

export const ollamaProblemWords = (p: OllamaProblem) => WORDS[p];

const textOf = (content: any[]) =>
  (content ?? [])
    .filter((b: any) => b?.type === 'text')
    .map((b: any) => b.text)
    .join('');

const MAX_TOOL_ROUNDS = 4;

/**
 * Ask an Ollama cloud model. Answers arrive whole. With `tools`, the model can check the same phone
 * sensors and app data as Claude and Gemini (sensor-tools.ts), only the ones the person allowed for
 * Ollama, each run on the phone with the consent check. Tool support depends on the model; a model
 * without it just answers. At most 4 rounds of tool calls.
 */
export async function askOllama(engine: string, parts: KeyPart[], system: string, tools?: CloudTools): Promise<string> {
  const key = await getOllamaKey();
  if (!key) throw new Error('No Ollama key saved.');
  const defs = tools ? anthropicTools() : [];
  const body = buildOllamaBody(engine, system, parts, defs) as Record<string, unknown> & { messages: any[] };
  for (let round = 0; ; round++) {
    const j = await send(key, body);
    const content: any[] = j.content ?? [];
    const calls = content.filter((b: any) => b?.type === 'tool_use');
    if (!tools || !calls.length || round >= MAX_TOOL_ROUNDS) {
      const text = textOf(content);
      if (text.trim()) return text;
      if (!calls.length) return text;
      return 'Sorry, I couldn’t finish checking. Please ask again.';
    }
    body.messages.push({ role: 'assistant', content });
    const results = await Promise.all(
      calls.map(async (c: any) => {
        tools.onCall?.(c.name);
        const r = await tools.run(String(c.name), (c.input ?? {}) as Record<string, unknown>);
        const err = !!(r && typeof r === 'object' && 'error' in (r as object));
        return { type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(r ?? null), ...(err ? { is_error: true } : {}) };
      }),
    );
    body.messages.push({ role: 'user', content: results });
  }
}
