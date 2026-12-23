/**
 * Turn the raw model list a provider's API returns for the person's own key into a short, smart
 * choice: at most "Best quality", "Balanced", "Fastest and cheapest" (plus "Gemma (open model)" for
 * Google). Nothing here names a model: every id comes from the provider's API, so new models show up
 * on their own and old ones drop out. Pure (no native imports), so scripts/model-pick-selftest.ts
 * checks it with bun.
 */
export type Provider = 'google' | 'anthropic' | 'ollama';
export type Tier = 'best' | 'balanced' | 'fast' | 'gemma' | 'other';

/** One model as the provider's API describes it. */
export type RawModel = {
  id: string;
  /** Display name from the API, e.g. "Gemini 2.5 Pro". */
  name?: string;
  /** ISO date or epoch ms, when the API gives one (Anthropic does). */
  createdAt?: string | number;
  /** Google: supportedGenerationMethods. Missing means "unknown", not "none". */
  methods?: string[];
  /** Ollama: size in bytes (0 when Ollama doesn't say) and capabilities ("completion", "tools", "vision"…). */
  sizeBytes?: number;
  caps?: string[];
  /** The most tokens it can read at once, when the API says. */
  window?: number;
};

export type ModelChoice = { id: string; name: string; tier: Tier; stable: boolean; window?: number };
export type Curated = {
  /** 3–4 picks, in tier order. */
  choices: ModelChoice[];
  /** The whole filtered list, for "Show all models". */
  all: ModelChoice[];
  /** The id to use when the person hasn't picked one: balanced, else best, else fast, else anything. */
  recommended: string | null;
};

export const TIER_ORDER: Tier[] = ['best', 'balanced', 'fast', 'gemma', 'other'];

/** Models that can't hold a chat: embeddings, speech, pictures, live audio, robots, tuning and the like. */
const JUNK =
  /embed|tts|text-to-speech|speech|transcri|audio|image|imagen|veo|lyria|video|live|robotics|computer-use|aqa|tuning|tuned|learnlm|moderation|guard|search|realtime|native-audio|diffusion/i;
/** Previews and experiments. */
const UNSTABLE = /preview|experimental|(^|-)exp($|-)|alpha|beta|(^|-)test($|-)/i;
/** Variants of a model made for a special job (they are kept for "Show all", ranked below the plain one). */
const VARIANT = /customtools|thinking|flash-8b/i;

const created = (m: RawModel) => {
  if (m.createdAt == null) return 0;
  const n = typeof m.createdAt === 'number' ? m.createdAt : Date.parse(m.createdAt);
  return Number.isFinite(n) ? n : 0;
};

/** True for an id with a date or build number on the end (a pinned snapshot, not the alias). */
export const isSnapshot = (id: string) => /-(\d{8}|\d{4}|0\d\d)$/.test(id);
const isLatestAlias = (id: string) => /-latest$/i.test(id);

/**
 * The model with its snapshot, preview and alias endings taken off, so that a dated snapshot
 * (…-sonnet-4-5-20250929) and its alias (…-sonnet-4-5), or a dated preview (…-2.5-pro-preview-06-05)
 * and the stable model (…-2.5-pro), count as one model.
 */
export function baseId(id: string): string {
  let s = id.toLowerCase().replace(/^models\//, '');
  for (let i = 0; i < 4; i++) {
    const before = s;
    s = s
      .replace(/-\d{8}$/, '')
      .replace(/-(preview|exp|experimental)(-\d{2}-\d{2,4}|-\d{4})?$/, '')
      .replace(/-0\d\d$/, '')
      .replace(/-latest$/, '');
    if (s === before) break;
  }
  return s;
}

/** Version numbers parsed from the id, newest first when compared: [3, 5] for gemini-3.5-pro, [5, 5] for claude-opus-5-5. */
export function versionOf(provider: Provider, id: string): number[] {
  const b = baseId(id);
  if (provider === 'google') {
    const m = b.match(/^(?:gemini|gemma)-(\d+(?:\.\d+)*)/);
    return m ? m[1].split('.').map(Number) : [];
  }
  // claude-opus-4-6, claude-opus-4, claude-3-5-sonnet, claude-3-opus. Short number groups only (no dates).
  const nums = b
    .replace(/^claude-/, '')
    .split('-')
    .filter((p) => /^\d{1,2}$/.test(p))
    .map(Number);
  return nums;
}

function cmpVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Gemma size in billions of parameters (e4b counts as 4), for ranking Gemma models. */
export function gemmaSize(id: string): number {
  const m = baseId(id).match(/(?:^|-)e?(\d+(?:\.\d+)?)b(?:-|$)/);
  return m ? Number(m[1]) : 0;
}

/** Tier by family word. Unknown families are 'other': still listed under "Show all", never guessed. */
export function tierOf(provider: Provider, id: string): Tier {
  const b = baseId(id);
  // Ollama names say little about size; its tiers come from the size Ollama reports (ollamaTier).
  if (provider === 'ollama') return /gemma/.test(b) ? 'gemma' : 'other';
  if (provider === 'google' && /gemma/.test(b)) return 'gemma';
  if (/(^|-)(flash-lite|lite|haiku|nano|mini|flash-8b)(-|$)/.test(b)) return 'fast';
  if (/(^|-)(pro|opus|ultra)(-|$)/.test(b)) return 'best';
  if (/(^|-)(flash|sonnet|medium)(-|$)/.test(b)) return 'balanced';
  return 'other';
}

/** Is this a chat model the app can use? */
export function usable(provider: Provider, m: RawModel): boolean {
  const id = String(m.id ?? '').replace(/^models\//, '');
  if (!id) return false;
  if (provider === 'ollama') {
    if (!/^ollama:/.test(id)) return false;
    if (m.caps && !m.caps.includes('completion')) return false;
  } else if (provider === 'google') {
    if (m.methods && !m.methods.includes('generateContent')) return false;
    if (!/gemini|gemma/i.test(id)) return false;
  } else if (!/^claude-/i.test(id)) return false;
  return !JUNK.test(id);
}

/** Higher is better: stable over preview, plain over variant, alias over snapshot, then newer. */
function rank(provider: Provider, a: RawModel, b: RawModel): number {
  const score = (m: RawModel) => (UNSTABLE.test(m.id) ? 0 : 4) + (VARIANT.test(m.id) ? 0 : 2) + (isSnapshot(m.id) || isLatestAlias(m.id) ? 0 : 1);
  const s = score(b) - score(a);
  if (s) return s;
  const v = cmpVersion(versionOf(provider, b.id), versionOf(provider, a.id));
  if (v) return v;
  if (tierOf(provider, a.id) === 'gemma') {
    const g = gemmaSize(b.id) - gemmaSize(a.id);
    if (g) return g;
  }
  const c = created(b) - created(a);
  if (c) return c;
  return a.id.localeCompare(b.id);
}

/** Newest generation first (stability ignored), for ordering the full list. */
function newest(provider: Provider, a: RawModel, b: RawModel): number {
  const v = cmpVersion(versionOf(provider, b.id), versionOf(provider, a.id));
  if (v) return v;
  const c = created(b) - created(a);
  if (c) return c;
  return rank(provider, a, b);
}

const toChoice = (provider: Provider, m: RawModel): ModelChoice => ({
  id: m.id,
  name: m.name?.trim() || m.id,
  tier: tierOf(provider, m.id),
  stable: !UNSTABLE.test(m.id),
  ...(m.window ? { window: m.window } : {}),
});

/** Turn the API's raw list into a few clear choices plus the full filtered list. */
export function curateModels(provider: Provider, raw: RawModel[]): Curated {
  if (provider === 'ollama') return curateOllama(raw);
  const seen = new Set<string>();
  const list: RawModel[] = [];
  for (const r of raw ?? []) {
    if (!r || typeof r.id !== 'string') continue;
    const m = { ...r, id: r.id.replace(/^models\//, '') };
    if (!usable(provider, m) || seen.has(m.id)) continue;
    seen.add(m.id);
    list.push(m);
  }

  // Collapse aliases, dated snapshots and previews of the same model to the best one of each.
  const groups = new Map<string, RawModel[]>();
  for (const m of list) {
    const k = baseId(m.id);
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  const heads = [...groups.values()].map((g) => [...g].sort((a, b) => rank(provider, a, b))[0]);

  const tiers: Tier[] = provider === 'google' ? ['best', 'balanced', 'fast', 'gemma'] : ['best', 'balanced', 'fast'];
  const choices: ModelChoice[] = [];
  for (const tier of tiers) {
    const inTier = heads.filter((m) => tierOf(provider, m.id) === tier);
    if (!inTier.length) continue;
    // Stable first; among stable, the newest generation (rank does both).
    choices.push(toChoice(provider, [...inTier].sort((a, b) => rank(provider, a, b))[0]));
  }

  const all = [...list]
    .sort((a, b) => TIER_ORDER.indexOf(tierOf(provider, a.id)) - TIER_ORDER.indexOf(tierOf(provider, b.id)) || newest(provider, a, b))
    .map((m) => toChoice(provider, m));

  const by = (t: Tier) => choices.find((c) => c.tier === t)?.id;
  const recommended = by('balanced') ?? by('best') ?? by('fast') ?? by('gemma') ?? all[0]?.id ?? null;
  return { choices, all, recommended };
}

/** The best-quality pick (for the one-time deeper lab analysis), or the recommended one if there is no "best". */
export const bestQuality = (c: Curated): string | null => c.choices.find((x) => x.tier === 'best')?.id ?? c.recommended;

/**
 * The saved model is gone from the provider's list: the new pick in the same tier, else the recommended one.
 * Returns null when the saved model is still there (nothing to do) or when there is nothing to switch to.
 */
export function replacementFor(provider: Provider, saved: string, c: Curated): string | null {
  if (!saved || c.all.some((m) => m.id === saved)) return null;
  const tier = tierOf(provider, saved);
  return c.choices.find((x) => x.tier === tier)?.id ?? c.recommended;
}

/** True when an API error means the model doesn't exist (any more) for this key. */
export const isModelNotFound = (status: number | undefined, message: string | undefined) =>
  status === 404 || /not[ _-]?found|does not exist|is not supported for generatecontent|unknown model|no such model/i.test(message ?? '');

// ---- Ollama's cloud (the person's own Ollama key) ----

const GB = 1e9;
/**
 * Ollama's tier by the size it reports: under 30 GB fast, under 300 GB balanced, bigger is best.
 * Gemma models get their own tier. Size 0 means Ollama didn't say: 'other' (listed, never guessed).
 */
export function ollamaTier(m: RawModel): Tier {
  if (/gemma/i.test(m.id)) return 'gemma';
  const s = m.sizeBytes ?? 0;
  if (s <= 0) return 'other';
  if (s < 30 * GB) return 'fast';
  if (s < 300 * GB) return 'balanced';
  return 'best';
}

/** Within a tier: can use the phone's tools first, then newest, then bigger. */
function ollamaRank(a: RawModel, b: RawModel): number {
  const tools = (m: RawModel) => (m.caps?.includes('tools') ? 1 : 0);
  return tools(b) - tools(a) || created(b) - created(a) || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0) || a.id.localeCompare(b.id);
}

/**
 * Ollama's list made into choices. The default (recommended) follows one simple rule: a Gemma model if
 * the key's list has one (the app's own family), else a mid-size model, else a small one, else the biggest,
 * always preferring one that can use the phone's tools.
 */
export function curateOllama(raw: RawModel[]): Curated {
  const seen = new Set<string>();
  const list: RawModel[] = [];
  for (const r of raw ?? []) {
    if (!r || typeof r.id !== 'string' || seen.has(r.id) || !usable('ollama', r)) continue;
    seen.add(r.id);
    list.push(r);
  }
  const choice = (m: RawModel): ModelChoice => ({ id: m.id, name: m.name?.trim() || m.id.replace(/^ollama:/, ''), tier: ollamaTier(m), stable: !UNSTABLE.test(m.id), ...(m.window ? { window: m.window } : {}) });
  const head = (t: Tier) => list.filter((m) => ollamaTier(m) === t).sort(ollamaRank)[0];
  const choices = (['best', 'balanced', 'fast', 'gemma'] as Tier[]).map(head).filter((m): m is RawModel => !!m).map(choice);
  const all = [...list]
    .sort((a, b) => TIER_ORDER.indexOf(ollamaTier(a)) - TIER_ORDER.indexOf(ollamaTier(b)) || ollamaRank(a, b))
    .map(choice);
  const by = (t: Tier) => choices.find((c) => c.tier === t)?.id;
  const recommended = by('gemma') ?? by('balanced') ?? by('fast') ?? by('best') ?? all[0]?.id ?? null;
  return { choices, all, recommended };
}
