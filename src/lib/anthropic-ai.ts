import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { buildAnthropicBody, FALLBACK_BETA, type KeyPart } from '@/lib/ai-engine';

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

export type AnthropicModel = { id: string; label: string };

/** Ask Anthropic which models this key can use. Also checks the key works before it is saved. */
export async function listAnthropicModels(key: string): Promise<AnthropicModel[]> {
  const res = await fetch(`${API}/models?limit=100`, { headers: headers(key) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(friendly(res.status, j?.error?.message));
  return (j.data ?? [])
    .filter((m: any) => /^claude-/.test(String(m.id)))
    .map((m: any) => ({ id: String(m.id), label: String(m.display_name ?? m.id) }));
}

/** Ask an Anthropic model. Answers arrive whole. Sensor tools are not offered here. */
export async function askAnthropic(model: string, parts: KeyPart[], system: string): Promise<string> {
  const key = await getAnthropicKey();
  if (!key) throw new Error('No Anthropic key saved.');
  const body = buildAnthropicBody(model, system, parts);
  const res = await fetch(`${API}/messages`, {
    method: 'POST',
    headers: { ...headers(key), ...(body.fallbacks ? { 'anthropic-beta': FALLBACK_BETA } : {}) },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(friendly(res.status, j?.error?.message));
  if (j.stop_reason === 'refusal') throw new Error('The AI couldn’t answer that. Try asking another way.');
  return (j.content ?? [])
    .filter((b: any) => b?.type === 'text')
    .map((b: any) => b.text)
    .join('');
}
