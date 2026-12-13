/**
 * Which AI answers, and the exact request sent when the person uses their own Anthropic key.
 * Pure (no native modules), so scripts/ai-selftest.ts can check it with bun. Design: docs/ai-v2.md.
 *
 * Engines, in the order the app offers them:
 * 1. 'device'          Gemma 4 on the phone (default). Nothing leaves the phone.
 * 2. a Google model id the person's own Google key, for bigger Gemma models (Gemini listed after Gemma)
 * 3. an Anthropic id   the person's own Anthropic key ("Other options"; ids start with "claude-")
 */
export type EngineKind = 'device' | 'google' | 'anthropic';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';
/** The Anthropic models offered under "Other options", default first. Never the app's default engine. */
export const ANTHROPIC_MODELS: { id: string; label: string }[] = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
];

export function engineKind(engine: string): EngineKind {
  if (/^claude-/i.test(engine)) return 'anthropic';
  if (/gemma|gemini/i.test(engine)) return 'google';
  return 'device'; // 'device', or an unknown/old saved value: Gemma on the phone
}

export type KeyPart = { type: 'text'; text: string } | { type: 'image'; base64: string; mime?: string };

/** Models that accept the server-side refusal fallback ("default" form) and the effort setting. */
const FALLBACK_OK = /^claude-(fable-5-[12]|opus-5-5|opus-5|sonnet-5-5)$/;
const EFFORT_OK = /^claude-(fable|mythos|opus-5|opus-4-[5-9]|sonnet-5|sonnet-4-6|haiku-5)/;
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * The Messages API body. Only what the screen passed in is sent: the instructions, the parts
 * (already redacted by ai.ts per the consent switches) and at most one photo. No ids, no location.
 */
export function buildAnthropicBody(model: string, system: string, parts: KeyPart[]) {
  const images = parts.filter((p): p is Extract<KeyPart, { type: 'image' }> => p.type === 'image' && !!p.base64).slice(0, 1);
  const text = parts.filter((p): p is Extract<KeyPart, { type: 'text' }> => p.type === 'text' && !!p.text).map((p) => p.text).join('\n\n');
  const content = [
    ...images.map((p) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: p.mime ?? 'image/jpeg', data: p.base64 } })),
    { type: 'text' as const, text: text || '(no text)' },
  ];
  const body: Record<string, unknown> = { model, max_tokens: 16000, system, messages: [{ role: 'user', content }] };
  // Low effort keeps everyday answers quick and cheap on the person's key.
  if (EFFORT_OK.test(model)) body.output_config = { effort: 'low' };
  // On a safety decline, let the API retry on its default fallback model inside the same call.
  if (FALLBACK_OK.test(model)) body.fallbacks = 'default';
  return body;
}
