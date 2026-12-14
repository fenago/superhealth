/**
 * Which AI answers, and the exact request sent when the person uses their own Anthropic key.
 * Pure (no native modules), so scripts/ai-selftest.ts can check it with bun. Design: docs/ai-v2.md.
 *
 * Engines, in the order the app offers them:
 * 1. 'device'          Gemma 4 on the phone (default). Nothing leaves the phone.
 * 2. a Google model id the person's own Google key, for bigger Gemma models (Gemini listed after Gemma)
 * 3. an Anthropic id   the person's own Anthropic key ("Other options"; ids start with "claude-")
 * 4. "ollama:<model>"  the person's own Ollama key (Ollama's cloud, "Other options"). The prefix keeps an
 *                      Ollama model such as a Gemma build from being read as a Google id.
 * Model ids are never written here: they come from each provider's model list (model-pick.ts).
 */
export type EngineKind = 'device' | 'google' | 'anthropic' | 'ollama';

/** Ollama engine ids are the model name from Ollama's list with this prefix. */
export const OLLAMA_PREFIX = 'ollama:';
export const ollamaEngineId = (name: string) => `${OLLAMA_PREFIX}${name}`;
/** The model name Ollama's API wants, from an engine id. */
export const ollamaModelName = (engine: string) => (engine.startsWith(OLLAMA_PREFIX) ? engine.slice(OLLAMA_PREFIX.length) : engine);

// No model ids live in the app: the Anthropic choices come from the person's key (anthropic-ai.ts
// listAnthropicModels), curated by model-pick.ts.

export function engineKind(engine: string): EngineKind {
  if (engine.startsWith(OLLAMA_PREFIX)) return 'ollama';
  if (/^claude-/i.test(engine)) return 'anthropic';
  if (/gemma|gemini/i.test(engine)) return 'google';
  return 'device'; // 'device', or an unknown/old saved value: Gemma on the phone
}

export type KeyPart = { type: 'text'; text: string } | { type: 'image'; base64: string; mime?: string };

/**
 * Family-pattern feature gates for two optional fields. An id they don't recognize (a future model)
 * gets neither field: if unsure, don't send it. If the API still rejects one with a 400, the call is
 * retried once without it (stripRejectedFields).
 */
const FALLBACK_OK = /^claude-(fable|opus|sonnet)-5(-\d{1,2})?$/;
const EFFORT_OK = /^claude-(fable|mythos|opus-5|opus-4-[5-9]|sonnet-5|sonnet-4-6|haiku-5)(-|$)/;
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * The Messages API body. Only what the screen passed in is sent: the instructions, the parts
 * (already redacted by ai.ts per the consent switches) and at most one photo. No ids, no location.
 */
export type AnthropicTool = { name: string; description: string; input_schema: Record<string, unknown> };

export function buildAnthropicBody(model: string, system: string, parts: KeyPart[], tools?: AnthropicTool[]) {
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
  // The phone's sensor and app tools, only the ones the person allowed (sensor-tools.ts anthropicTools).
  if (tools?.length) body.tools = tools;
  return body;
}

/** Optional fields the API may reject on a model we didn't know about, and the words its error uses for each. */
const OPTIONAL_FIELDS: { field: string; words: RegExp }[] = [
  { field: 'output_config', words: /output_config|effort/i },
  { field: 'fallbacks', words: /fallback/i },
];

/**
 * After a 400: the same body without the optional field(s) the error names, for one retry.
 * Null when the error is about something else (then there is no retry).
 */
export function stripRejectedFields<T extends Record<string, unknown>>(body: T, message: string | undefined): T | null {
  const drop = OPTIONAL_FIELDS.filter((f) => f.field in body && f.words.test(message ?? '')).map((f) => f.field);
  if (!drop.length) return null;
  const next = { ...body };
  for (const f of drop) delete next[f];
  return next;
}

/**
 * The request for Ollama's hosted Anthropic-compatible Messages API (https://ollama.com/v1/messages,
 * docs.ollama.com/api/anthropic-compatibility). Same shape as Anthropic's, so tool use works the same way,
 * minus what Ollama's cloud doesn't take: Anthropic-only fields (effort, fallbacks) and tool_choice.
 */
export function buildOllamaBody(engine: string, system: string, parts: KeyPart[], tools?: AnthropicTool[]) {
  const body = buildAnthropicBody(ollamaModelName(engine), system, parts, tools);
  delete body.output_config;
  delete body.fallbacks;
  delete body.tool_choice;
  body.max_tokens = 8192;
  return body;
}

/** What went wrong with an Ollama call, in a word the screen can explain in plain language. */
export type OllamaProblem = 'key' | 'plan' | 'limit' | 'busy' | 'model' | 'other';
export function ollamaProblem(status: number, message: string = ''): OllamaProblem {
  const m = message.toLowerCase();
  if (status === 402 || /subscri|upgrade|paid plan|requires a plan|billing|credit|balance/.test(m)) return 'plan';
  if (status === 401) return 'key';
  if (status === 403) return /model/.test(m) ? 'plan' : 'key';
  if (status === 404 || /not[ _-]?found|does not exist|unknown model|no such model/.test(m)) return 'model';
  if (status === 429) return /usage|quota|weekly|hourly|daily|session/.test(m) ? 'limit' : 'busy';
  if (status >= 500 || /overloaded|unavailable|try again later/.test(m)) return 'busy';
  return 'other';
}
