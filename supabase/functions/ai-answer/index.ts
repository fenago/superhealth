// deno-lint-ignore-file no-explicit-any
// Super Health AI: the app's own cloud AI. The phone sends a question (and the app's answer-layout
// instructions); this function adds the server-owned safety rules, calls the AI provider, and returns
// the answer. Design: docs/ai-v2.md. Client: src/lib/ai-cloud.ts.
//
// Privacy:
//   - The provider key lives only here, in Edge Function secrets. Never in the app.
//   - Stateless: no request or answer text is logged or stored. Logs carry only task, provider, model,
//     status, time and token counts. The only table write is a per-person daily counter (ai_usage).
//   - The phone decides what is sent (consent.ts: 5 per-type switches, off by default); this function
//     never fetches anything else about the person.
//   - Use a provider account with zero data retention / no training before going live (backlog B-058).
//
// Secrets (supabase secrets set …):
//   AI_PROVIDER          'anthropic' (default) or 'google'
//   AI_MODEL             model id. Default for anthropic: claude-sonnet-5-5. Required for google.
//   ANTHROPIC_API_KEY    when AI_PROVIDER is anthropic
//   GOOGLE_AI_KEY        when AI_PROVIDER is google
//   AI_DAILY_LIMIT       questions per person per day (default 50)
//   AI_DAILY_LIMIT_ANON  for anonymous sign-ins (default 25)
//   AI_MAX_TOKENS        answer length cap (default 2048)
//   AI_EFFORT            anthropic effort: low (default) | medium | high
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   set by Supabase automatically
//
// Needs: migration supabase/migrations/20261212000000_ai_usage.sql, and Anonymous sign-ins turned on
// (Authentication → Sign In / Providers) so people without an account can use it.
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import { createClient } from 'npm:@supabase/supabase-js@2';

import { PROMPT_VERSION, SAFETY, SERVER_HEADER } from './prompt.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const TASKS = new Set(['chat', 'photo', 'summarize', 'tool']);
const LANGS = new Set(['en', 'es', 'ht']);
const MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const LIMITS = { systemChars: 16_000, textChars: 24_000, parts: 8, imageB64Chars: 3_400_000 };
/** Models that accept the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2']);
const REFUSED = "I can't help with that one here. For health questions, a pharmacist or a nurse line can help, and their advice is free.";

type Part = { type: 'text'; text: string } | { type: 'image'; base64: string; mime: string };
type Req = { task: string; lang: string; system: string; parts: Part[] };
type Out = { text: string; model: string; inTokens: number; outTokens: number; refused: boolean };

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/** Strict check of the body. Returns an error message, or the cleaned request. */
function validate(b: any): string | Req {
  if (!b || typeof b !== 'object') return 'bad body';
  if (!TASKS.has(b.task)) return 'bad task';
  const lang = LANGS.has(b.lang) ? b.lang : 'en';
  if (typeof b.system !== 'string' || b.system.length > LIMITS.systemChars) return 'bad system';
  if (!Array.isArray(b.parts) || !b.parts.length || b.parts.length > LIMITS.parts) return 'bad parts';
  let chars = 0;
  let images = 0;
  const parts: Part[] = [];
  for (const p of b.parts) {
    if (p?.type === 'text' && typeof p.text === 'string') {
      chars += p.text.length;
      parts.push({ type: 'text', text: p.text });
    } else if (p?.type === 'image' && typeof p.base64 === 'string') {
      images++;
      const mime = MIMES.has(p.mime) ? p.mime : 'image/jpeg';
      if (p.base64.length > LIMITS.imageB64Chars) return 'image too large';
      parts.push({ type: 'image', base64: p.base64, mime });
    } else return 'bad part';
  }
  if (chars > LIMITS.textChars || images > 1) return 'too large';
  if (!parts.some((p) => p.type === 'text')) return 'no text';
  return { task: b.task, lang, system: b.system, parts };
}

async function askAnthropic(model: string, system: string, parts: Part[], maxTokens: number): Promise<Out> {
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) throw new Error('ANTHROPIC_API_KEY missing');
  const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 55_000 });
  const content: Anthropic.Beta.BetaContentBlockParam[] = parts.map((p) =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : { type: 'image', source: { type: 'base64', media_type: p.mime as 'image/jpeg', data: p.base64 } },
  );
  const effort = (['low', 'medium', 'high'].includes(Deno.env.get('AI_EFFORT') ?? '') ? Deno.env.get('AI_EFFORT') : 'low') as 'low' | 'medium' | 'high';
  const params: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content }],
    output_config: { effort },
  };
  // On a policy decline, let Anthropic retry on its default fallback model inside the same call.
  if (FALLBACK_MODELS.has(model)) Object.assign(params, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  const r: any = await client.beta.messages.create(params as any);
  const refused = r.stop_reason === 'refusal';
  const text = refused
    ? REFUSED
    : (r.content ?? [])
        .filter((b: { type: string }) => b.type === 'text')
        .map((b: { text: string }) => b.text)
        .join('');
  return { text, model: String(r.model ?? model), inTokens: r.usage?.input_tokens ?? 0, outTokens: r.usage?.output_tokens ?? 0, refused };
}

async function askGoogle(model: string, system: string, parts: Part[], maxTokens: number): Promise<Out> {
  const key = Deno.env.get('GOOGLE_AI_KEY');
  if (!key) throw new Error('GOOGLE_AI_KEY missing');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: parts.map((p) => (p.type === 'text' ? { text: p.text } : { inline_data: { mime_type: p.mime, data: p.base64 } })) }],
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.4 },
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`google ${res.status}`);
  const cand = j.candidates?.[0];
  const text = (cand?.content?.parts ?? [])
    .filter((p: { thought?: boolean; text?: string }) => !p.thought && p.text)
    .map((p: { text: string }) => p.text)
    .join('');
  const refused = !text && cand?.finishReason === 'SAFETY';
  return { text: refused ? REFUSED : text, model, inTokens: j.usageMetadata?.promptTokenCount ?? 0, outTokens: j.usageMetadata?.candidatesTokenCount ?? 0, refused };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const started = Date.now();

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Not signed in' }, 401);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: who, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !who.user) return json({ error: 'Not signed in' }, 401);

  const body = validate(await req.json().catch(() => null));
  if (typeof body === 'string') return json({ error: body }, body.includes('large') ? 413 : 400);

  const anon = !!(who.user as { is_anonymous?: boolean }).is_anonymous;
  const limit = anon ? num(Deno.env.get('AI_DAILY_LIMIT_ANON'), 25) : num(Deno.env.get('AI_DAILY_LIMIT'), 50);
  const { data: count, error: usageErr } = await admin.rpc('ai_usage_bump', { p_user: who.user.id, p_limit: limit });
  if (usageErr) {
    console.log(JSON.stringify({ fn: 'ai-answer', status: 500, step: 'usage' }));
    return json({ error: 'Try again later' }, 500);
  }
  if (typeof count !== 'number' || count < 0) return json({ error: 'limit', remaining: 0 }, 429);

  const provider = Deno.env.get('AI_PROVIDER') === 'google' ? 'google' : 'anthropic';
  const model = Deno.env.get('AI_MODEL') || (provider === 'anthropic' ? 'claude-sonnet-5-5' : '');
  if (!model) return json({ error: 'AI_MODEL missing' }, 500);
  const system = `${SERVER_HEADER}\n\n${body.system.trim()}\n\n${SAFETY}`;
  const maxTokens = Math.min(num(Deno.env.get('AI_MAX_TOKENS'), 2048), 8192);

  try {
    const out = provider === 'anthropic' ? await askAnthropic(model, system, body.parts, maxTokens) : await askGoogle(model, system, body.parts, maxTokens);
    // Counts only. Never the question or the answer.
    console.log(
      JSON.stringify({ fn: 'ai-answer', v: PROMPT_VERSION, task: body.task, provider, model: out.model, status: 200, ms: Date.now() - started, in: out.inTokens, out: out.outTokens, refused: out.refused, anon }),
    );
    return json({ text: out.text, model: out.model, remaining: Math.max(0, limit - count) });
  } catch (e) {
    console.log(JSON.stringify({ fn: 'ai-answer', v: PROMPT_VERSION, task: body.task, provider, model, status: 502, ms: Date.now() - started, err: String((e as Error)?.name ?? 'error') }));
    return json({ error: 'The AI could not answer just now' }, 502);
  }
});
