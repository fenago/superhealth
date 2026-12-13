/**
 * On-phone translation of the app's words, the pure part (no React Native), so scripts/i18n-selftest.ts can test it.
 * The runtime that stores results and drives Gemma is src/lib/i18n-runtime.ts.
 *
 * How it works:
 * 1. `pendingKeys` compares the English catalog with what is cached for the language. A key is translated
 *    again only when its English text changed (each cached line keeps a hash of the English it came from).
 * 2. `translateCatalog` sends the missing lines to a translator in batches of about 40, as JSON.
 * 3. `validateLine` keeps a line only when its {placeholders} match the English, it isn't empty, its length
 *    is sensible and the app's own terms (911, 988, Super Health…) survived.
 * 4. `guardSafety` handles safety lines (the safety.* area, 911/988, medicine warnings): a fixed glossary
 *    translation when we have one, otherwise the machine translation followed by the English in parentheses.
 *
 * Only the app's own interface words are ever translated here, never anything the person typed or their health details.
 */
import { SAFETY_GLOSSARY } from '@/i18n/safety-glossary';
import { aiLanguageName, langInfo } from '@/lib/languages';

export const BATCH_SIZE = 40;
/** Words that must come through unchanged. */
export const APP_TERMS = ['Super Health', 'Gemma', 'Apple Health', 'Google', 'Anthropic', 'GoodRx', 'Medicare', 'Medicaid', '911', '988', '1-800-222-1222'];

export type Catalog = Record<string, string>; // 'area.key' → text
/** A cached translation: [hash of the English it was made from, translated text]. */
export type CacheEntry = [string, string];
export type MachineCache = { v: 1; lang: string; entries: Record<string, CacheEntry> };
export type Translator = (lang: string, batch: Catalog) => Promise<Catalog>;

/** Short, stable hash (FNV-1a, 32-bit, base 36). */
export function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** One hash for the whole English catalog: changes whenever any English line changes. */
export function catalogHash(en: Catalog): string {
  return hashText(
    Object.keys(en)
      .sort()
      .map((k) => `${k}\u0001${en[k]}`)
      .join('\u0002'),
  );
}

export const emptyCache = (lang: string): MachineCache => ({ v: 1, lang, entries: {} });

/** The {placeholders} in a line, sorted, so "{a} {b}" and "{b} … {a}" match. */
export function placeholders(s: string): string[] {
  return (s.match(/\{\w+\}/g) ?? []).sort();
}

export type LineCheck = { ok: true } | { ok: false; why: 'empty' | 'placeholders' | 'length' | 'terms' };

/** Is a machine translation of `en` good enough to show? */
export function validateLine(en: string, out: unknown): LineCheck {
  if (typeof out !== 'string' || !out.trim()) return { ok: false, why: 'empty' };
  if (placeholders(en).join('|') !== placeholders(out).join('|')) return { ok: false, why: 'placeholders' };
  // Sensible length: Chinese or Korean can be much shorter, German longer. Very short English (OK, Save) gets room.
  const a = en.replace(/\{\w+\}/g, '').length;
  const b = out.replace(/\{\w+\}/g, '').length;
  if (a >= 8 && (b < a * 0.15 || b > a * 4 + 20)) return { ok: false, why: 'length' };
  if (a < 8 && b > 60) return { ok: false, why: 'length' };
  for (const term of APP_TERMS) if (en.includes(term) && !out.includes(term)) return { ok: false, why: 'terms' };
  return { ok: true };
}

/** Safety-critical: the safety area, anything that names 911/988/Poison Control, and medicine warnings. */
export function isSafetyKey(key: string, en: string): boolean {
  if (key.startsWith('safety.')) return true;
  if (/\b(911|988|1-800-222-1222)\b|poison control|overdose|emergency room|\bER\b/i.test(en)) return true;
  if (key.startsWith('medicine.') && /\b(stop|skip|change|double)\b.*\b(medicine|dose|pill)|pharmacist|prescriber|warning|danger/i.test(en)) return true;
  return false;
}

/** For a safety line: the fixed glossary translation if we have one, otherwise the translation with the English after it. */
export function guardSafety(lang: string, key: string, en: string, machine: string): string {
  const fixed = SAFETY_GLOSSARY[lang]?.[key];
  if (fixed) return fixed;
  if (!isSafetyKey(key, en)) return machine;
  return machine.trim() === en.trim() ? en : `${machine} (${en})`;
}

/** Keys that still need a machine translation: not in the shipped file and not cached for the current English. */
export function pendingKeys(en: Catalog, cache: MachineCache, shipped?: Catalog): string[] {
  return Object.keys(en).filter((k) => {
    if (!en[k] || shipped?.[k]) return false;
    const c = cache.entries[k];
    return !c || c[0] !== hashText(en[k]);
  });
}

/** Drop cached lines whose key no longer exists in English. */
export function pruneCache(en: Catalog, cache: MachineCache): MachineCache {
  const entries: Record<string, CacheEntry> = {};
  for (const [k, v] of Object.entries(cache.entries)) if (k in en) entries[k] = v;
  return { ...cache, entries };
}

export function chunk<T>(list: T[], size: number = BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** System prompt for one batch. The batch itself goes as a JSON object in the message. */
export function translationPrompt(lang: string): string {
  const name = aiLanguageName(lang);
  const info = langInfo(lang);
  return `You translate the buttons, titles and short messages of a free health app from English to ${name} (${info.code}).
Rules:
- Reply with ONLY a JSON object with exactly the same keys as the one you get. Each value is the ${name} text. No notes, no code fences.
- Keep every {placeholder} in curly braces exactly as written, untranslated. They are filled in later.
- Keep these exactly as written: ${APP_TERMS.join(', ')}.
- Use plain, warm, everyday words a 12-year-old could read. Speak to the person as "you", informally if the language has a choice.
- Keep it about as short as the English. Keep emoji, numbers, $ amounts and line breaks.
- Health words must stay accurate. Never soften a warning.`;
}

/** Pull the first JSON object out of a model reply (models sometimes wrap it in ``` fences). */
export function parseBatch(text: string): Catalog | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Catalog) : null;
  } catch {
    return null;
  }
}

export type Progress = { done: number; total: number; failed: number };

/**
 * Translate the pending keys in batches and fold the good lines into the cache. Lines that fail validation
 * are retried once in a smaller batch, then left in English. `onBatch` gets the updated cache after every
 * batch (so the screen can switch over bit by bit and progress can be shown). Stops early when `cancelled()`.
 */
export async function translateCatalog(opts: {
  lang: string;
  en: Catalog;
  cache: MachineCache;
  shipped?: Catalog;
  translator: Translator;
  batchSize?: number;
  onBatch?: (cache: MachineCache, p: Progress) => void | Promise<void>;
  cancelled?: () => boolean;
}): Promise<{ cache: MachineCache; progress: Progress; failedKeys: string[] }> {
  const { lang, en, translator } = opts;
  let cache = pruneCache(en, opts.cache);
  const pending = pendingKeys(en, cache, opts.shipped);
  const progress: Progress = { done: 0, total: pending.length, failed: 0 };
  const retry: string[] = [];
  const failedKeys: string[] = [];

  const run = async (keys: string[], last: boolean) => {
    const batch: Catalog = {};
    for (const k of keys) batch[k] = en[k];
    let out: Catalog | null = null;
    try {
      out = await translator(lang, batch);
    } catch {
      out = null;
    }
    const entries = { ...cache.entries };
    for (const k of keys) {
      const got = out?.[k];
      if (validateLine(en[k], got).ok) {
        entries[k] = [hashText(en[k]), guardSafety(lang, k, en[k], (got as string).trim())];
        progress.done++;
      } else if (last) {
        failedKeys.push(k);
        progress.failed++;
        progress.done++;
      } else retry.push(k);
    }
    cache = { ...cache, entries };
    await opts.onBatch?.(cache, { ...progress });
  };

  for (const keys of chunk(pending, opts.batchSize ?? BATCH_SIZE)) {
    if (opts.cancelled?.()) break;
    await run(keys, false);
  }
  for (const keys of chunk(retry.splice(0), Math.max(5, Math.floor((opts.batchSize ?? BATCH_SIZE) / 4)))) {
    if (opts.cancelled?.()) break;
    await run(keys, true);
  }
  return { cache, progress, failedKeys };
}

/** The translations as a flat 'area.key' → text map, for translate(). */
export function cacheStrings(cache: MachineCache): Catalog {
  const out: Catalog = {};
  for (const [k, [, text]] of Object.entries(cache.entries)) out[k] = text;
  return out;
}
