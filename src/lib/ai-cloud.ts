/* eslint-disable @typescript-eslint/no-require-imports */
import type { SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

import { authSession } from '@/lib/auth';
import { SUPABASE_KEY, SUPABASE_URL } from '@/lib/config';
import { buildCloudBody, type CloudReply, type CloudRequest } from '@/lib/ai-payload';

/**
 * Super Health AI: our own cloud AI, through the Supabase Edge Function `ai-answer`
 * (supabase/functions/ai-answer). The provider key (Anthropic by default) lives only in the
 * function's secrets; the app never sees it. Design: docs/ai-v2.md.
 *
 * - Who is asking: the person's own sign-in if they have one, otherwise a private anonymous
 *   sign-in kept in its own storage slot, so it never shows as "signed in" anywhere in the app.
 *   The function needs it to rate-limit per person; it is not linked to anything else.
 * - What is sent: only the parts handed in here. ai.ts strips the saved list and memory first
 *   unless the person allowed them (consent.ts), and never calls this without their consent.
 * - Nothing is stored by the function: no request or answer bodies in logs or tables.
 */
export const aiCloudAvailable = !!SUPABASE_URL && !!SUPABASE_KEY;
/** Who answers for Super Health AI, named in the consent text. Keep in step with AI_PROVIDER in the function's secrets. */
export const AI_PROVIDER_NAME = 'Anthropic (Claude)';
const FN_URL = `${SUPABASE_URL}/functions/v1/ai-answer`;
const ANON_STORAGE_KEY = 'sb-superhealth-ai-anon';

export type { AITask, CloudPart, CloudReply, CloudRequest } from '@/lib/ai-payload';

let anon: SupabaseClient | null = null;
function anonClient(): SupabaseClient | null {
  if (!aiCloudAvailable) return null;
  if (anon) return anon;
  if (Platform.OS !== 'web') require('expo-sqlite/localStorage/install');
  const { createClient } = require('@supabase/supabase-js');
  anon = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { storage: (globalThis as any).localStorage, storageKey: ANON_STORAGE_KEY, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
  });
  return anon;
}

/** An access token for the function: the person's sign-in, or a private anonymous one. */
async function accessToken(): Promise<string> {
  const s = authSession();
  if (s?.access_token && (s.expires_at ?? 0) * 1000 > Date.now() + 30_000) return s.access_token;
  const c = anonClient();
  if (!c) throw new Error('Super Health AI is not set up in this version.');
  const { data } = await c.auth.getSession();
  if (data.session?.access_token) return data.session.access_token;
  const r = await c.auth.signInAnonymously();
  if (r.error || !r.data.session) throw new Error('Could not reach Super Health AI. Check your internet and try again.');
  return r.data.session.access_token;
}

/** Ask Super Health AI. Answers arrive whole (no streaming yet). */
export async function askSuperHealth(req: CloudRequest): Promise<CloudReply> {
  if (!aiCloudAvailable) throw new Error('Super Health AI is not set up in this version.');
  const body = buildCloudBody(req);
  if (body.parts.some((p) => p.type === 'image') === false && req.parts.some((p) => p.type === 'image'))
    throw new Error('That photo is too large to send. Try again closer, or crop it.');
  const token = await accessToken();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60_000);
  try {
    const res = await fetch(FN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: SUPABASE_KEY, authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const j = await res.json().catch(() => ({}));
    if (res.status === 429) throw new Error('You’ve asked a lot today. Super Health AI will be back tomorrow, or turn on Private mode in AI settings.');
    if (!res.ok || typeof j.text !== 'string') throw new Error('Super Health AI couldn’t answer just now. Please try again.');
    return { text: j.text, model: String(j.model ?? ''), remaining: typeof j.remaining === 'number' ? j.remaining : null };
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Super Health AI took too long. Please try again.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Forget the anonymous sign-in (Clear my info). */
export async function forgetAICloud() {
  const c = anonClient();
  if (!c) return;
  await c.auth.signOut({ scope: 'local' }).catch(() => {});
}
