import { aiSignal } from '@/lib/ai-signal';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { buildAnthropicBody, FALLBACK_BETA, stripRejectedFields, type KeyPart } from '@/lib/ai-engine';
import type { CloudTools } from '@/lib/cloud-ai';
import type { RawModel } from '@/lib/model-pick';
import { anthropicTools } from '@/lib/sensor-tools';

/**
 * Optional and advanced: the person's own Anthropic key, called straight from the phone (no server
 * of ours in between). Offered under "Other options", after Gemma on the phone and the Google key.
 * The key lives in the iPhone Keychain and goes only to Anthropic's API. Usage is billed to it.
 */
const KEY = 'hsl-anthropic-key';
const API = 'https://api.anthropic.com/v1';
export const ANTHROPIC_KEY_URL = 'https://platform.claude.com/settings/keys';

const secure = Platform.OS !== 'web';
export async function getAnthropicKey(): Promise<string | null> {
  return secure ? SecureStore.getItemAsync(KEY) : null;
}
export async function setAnthropicKey(k: string) {
  if (secure) await SecureStore.setItemAsync(KEY, k.trim());
}
export async function clearAnthropicKey() {
  if (secure) await SecureStore.deleteItemAsync(KEY);
}

const headers = (key: string) => ({ 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' });

function friendly(status: number, message?: string) {
  if (status === 401 || status === 403) return 'That Anthropic key didn’t work. Check it and try again.';
  if (status === 429) return 'Anthropic says to slow down. Please try again in a minute.';
  return message ?? `Anthropic said ${status}.`;
}
/** An error that keeps the HTTP status, so a "model not found" can refresh the model list (model-cache.ts). */
function apiError(status: number, message?: string) {
  return Object.assign(new Error(friendly(status, message)), { status, apiMessage: message ?? '' });
}

/**
 * Ask Anthropic which models this key can use (all pages). Also checks the key works before it is saved.
 * The raw list is curated by model-pick.ts; no model id is written in the app.
 */
export async function listAnthropicModels(key: string): Promise<RawModel[]> {
  const out: RawModel[] = [];
  let after = '';
  for (let page = 0; page < 5; page++) {
    const res = await fetch(`${API}/models?limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ''}`, { headers: headers(key) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw apiError(res.status, j?.error?.message);
    for (const m of j.data ?? []) {
      if (/^claude-/.test(String(m?.id))) out.push({ id: String(m.id), name: String(m.display_name ?? m.id), createdAt: m.created_at, ...(m.max_input_tokens > 0 ? { window: Number(m.max_input_tokens) } : {}) });
    }
    if (!j.has_more || !j.last_id) break;
    after = String(j.last_id);
  }
  return out;
}

async function post(key: string, body: Record<string, unknown>) {
  const res = await fetch(`${API}/messages`, {
    method: 'POST',
    headers: { ...headers(key), ...(body.fallbacks ? { 'anthropic-beta': FALLBACK_BETA } : {}) },
    body: JSON.stringify(body),
    signal: aiSignal(),
  });
  const j = await res.json().catch(() => ({}));
  return { res, j };
}

/**
 * One Messages call. If the API rejects an optional field this model doesn't know (effort, fallbacks)
 * with a 400, it is retried once without that field.
 */
async function send(key: string, body: Record<string, unknown>) {
  let { res, j } = await post(key, body);
  if (res.status === 400) {
    const lighter = stripRejectedFields(body, j?.error?.message);
    if (lighter) {
      for (const k of Object.keys(body)) if (!(k in lighter)) delete body[k]; // later rounds skip it too
      ({ res, j } = await post(key, body));
    }
  }
  if (!res.ok) throw apiError(res.status, j?.error?.message);
  if (j.stop_reason === 'refusal') throw new Error('The AI couldn’t answer that. Try asking another way.');
  return j;
}

const textOf = (content: any[]) =>
  (content ?? [])
    .filter((b: any) => b?.type === 'text')
    .map((b: any) => b.text)
    .join('');

const MAX_TOOL_ROUNDS = 4;

/**
 * Ask an Anthropic model. Answers arrive whole. With `tools`, Claude can check the same phone sensors
 * and app data Gemini can (sensor-tools.ts), through Anthropic tool use: only the tools the person
 * allowed for Anthropic are offered, and each one is run on the phone (runTool, with the consent check).
 * At most 4 rounds of tool calls, then Claude answers with what it has.
 */
export async function askAnthropic(model: string, parts: KeyPart[], system: string, tools?: CloudTools): Promise<string> {
  const key = await getAnthropicKey();
  if (!key) throw new Error('No Anthropic key saved.');
  const defs = tools ? anthropicTools() : [];
  const body = buildAnthropicBody(model, system, parts, defs) as Record<string, unknown> & { messages: any[] };
  for (let round = 0; ; round++) {
    // The last round may not call tools again, so there is always an answer.
    if (defs.length && round >= MAX_TOOL_ROUNDS) body.tool_choice = { type: 'none' };
    const j = await send(key, body);
    const content: any[] = j.content ?? [];
    const calls = content.filter((b: any) => b?.type === 'tool_use');
    if (!tools || !calls.length || j.stop_reason !== 'tool_use' || round >= MAX_TOOL_ROUNDS) return textOf(content);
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
