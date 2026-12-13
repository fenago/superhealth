/**
 * On-phone translation of the app's words for a language without a full shipped file (or with keys missing).
 * The pure logic (batching, validation, safety glossary, cache diffing) is in i18n-machine.ts.
 *
 * - Starts in the background after first paint (LanguageProvider in i18n.tsx calls startTranslation).
 * - Engine: Gemma on the phone. If Gemma isn't ready, the app stays in English for the missing lines and
 *   the language screen offers to download Gemma, or (opt-in, with consent) to use the person's own Google key,
 *   which receives only the app's interface words, never health details or anything the person typed.
 * - Cached per language in the app's encrypted key-value store, with a hash of each English line, so after
 *   an update only changed lines are translated again.
 */
import { useSyncExternalStore } from 'react';

import { englishCatalog, shippedCatalog } from '@/i18n';
import { setMachineStrings } from '@/i18n/machine-store';
import { aiState, runAI } from '@/lib/ai';
import * as cloud from '@/lib/cloud-ai';
import { cacheStrings, emptyCache, parseBatch, pendingKeys, translateCatalog, translationPrompt, type Catalog, type MachineCache, type Translator } from '@/lib/i18n-machine';
import AsyncStorage from '@/lib/store';

export type TranslationStatus = {
  lang: string;
  /** idle: nothing to do. working: translating now. needs-engine: waiting for Gemma (or the Google opt-in). */
  phase: 'idle' | 'loading' | 'working' | 'done' | 'needs-engine' | 'error';
  done: number;
  total: number;
  /** Lines shown machine-translated right now. */
  machineCount: number;
  engine: 'device' | 'google' | null;
};

const CACHE_KEY = (lang: string) => `hsl-mt-${lang}`;
export const GOOGLE_OK_KEY = 'hsl-mt-google-ok';

let status: TranslationStatus = { lang: 'en', phase: 'idle', done: 0, total: 0, machineCount: 0, engine: null };
const listeners = new Set<() => void>();
const set = (p: Partial<TranslationStatus>) => {
  status = { ...status, ...p };
  listeners.forEach((l) => l());
};
export const translationStatus = () => status;
export function useTranslationStatus(): TranslationStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
    () => status,
  );
}

async function loadCache(lang: string): Promise<MachineCache> {
  const raw = await AsyncStorage.getItem(CACHE_KEY(lang)).catch(() => null);
  if (!raw) return emptyCache(lang);
  try {
    const c = JSON.parse(raw) as MachineCache;
    return c?.v === 1 && c.entries ? c : emptyCache(lang);
  } catch {
    return emptyCache(lang);
  }
}
const saveCache = (c: MachineCache) => AsyncStorage.setItem(CACHE_KEY(c.lang), JSON.stringify(c)).catch(() => {});

/** Delete the on-phone translations for one language (or all known ones). */
export async function clearTranslations(lang: string) {
  await AsyncStorage.removeItem(CACHE_KEY(lang)).catch(() => {});
  if (status.lang === lang) {
    setMachineStrings(lang, {});
    set({ machineCount: 0, done: 0 });
  }
}

const deviceTranslator: Translator = async (lang, batch) => {
  const out = await runAI([{ type: 'text', text: JSON.stringify(batch) }], undefined, undefined, translationPrompt(lang), { device: true, tools: false });
  return parseBatch(out) ?? {};
};

async function googleTranslator(): Promise<Translator | null> {
  const key = await cloud.getKey().catch(() => null);
  if (!key) return null;
  const engine = aiState().engine;
  let model = /gemma|gemini/i.test(engine) ? engine : '';
  if (!model) {
    const models = await cloud.listModels(key).catch(() => []);
    model = models[0]?.id ?? '';
  }
  if (!model) return null;
  // Only the app's own interface words go to Google: no profile, no tools, nothing the person typed.
  return async (lang, batch) => parseBatch(await cloud.askCloud(model, [{ type: 'text', text: JSON.stringify(batch) }], translationPrompt(lang))) ?? {};
}

export const googleTranslationAllowed = async () => (await AsyncStorage.getItem(GOOGLE_OK_KEY).catch(() => null)) === '1';
/** The person said yes to sending the app's interface words (only those) to Google with their own key. */
export async function allowGoogleTranslation(ok: boolean) {
  if (ok) await AsyncStorage.setItem(GOOGLE_OK_KEY, '1');
  else await AsyncStorage.removeItem(GOOGLE_OK_KEY);
  if (ok && status.lang !== 'en') startTranslation(status.lang, true).catch(() => {});
}

let run = 0;
let poll: ReturnType<typeof setInterval> | null = null;

/**
 * Load the cache for `lang`, show what's there, then translate what's missing in the background.
 * Safe to call again (a language switch cancels the earlier run).
 */
export async function startTranslation(lang: string, force = false): Promise<void> {
  if (!force && status.lang === lang && (status.phase === 'working' || status.phase === 'loading')) return;
  const me = ++run;
  if (poll) clearInterval(poll);
  poll = null;
  if (lang === 'en') {
    setMachineStrings('en', {});
    set({ lang, phase: 'idle', done: 0, total: 0, machineCount: 0, engine: null });
    return;
  }
  set({ lang, phase: 'loading', done: 0, total: 0, engine: null });
  const en: Catalog = englishCatalog();
  const shipped = shippedCatalog(lang);
  let cache = await loadCache(lang);
  if (me !== run) return;
  const show = (c: MachineCache) => {
    const s = cacheStrings(c);
    setMachineStrings(lang, s);
    return Object.keys(s).filter((k) => !shipped[k]).length;
  };
  set({ machineCount: show(cache) });
  const pending = pendingKeys(en, cache, shipped);
  if (!pending.length) {
    set({ phase: 'done', total: 0, done: 0 });
    return;
  }
  let translator: Translator | null = null;
  let engine: TranslationStatus['engine'] = null;
  if (aiState().status === 'ready') {
    translator = deviceTranslator;
    engine = 'device';
  } else if (await googleTranslationAllowed()) {
    translator = await googleTranslator();
    engine = translator ? 'google' : null;
  }
  if (me !== run) return;
  if (!translator) {
    set({ phase: 'needs-engine', total: pending.length, done: 0 });
    // Pick it up by itself once Gemma has finished downloading and loading.
    poll = setInterval(() => {
      if (me !== run) return;
      if (aiState().status === 'ready') startTranslation(lang, true).catch(() => {});
    }, 20000);
    return;
  }
  set({ phase: 'working', total: pending.length, done: 0, engine });
  try {
    const r = await translateCatalog({
      lang,
      en,
      cache,
      shipped,
      translator,
      cancelled: () => me !== run,
      onBatch: async (c, p) => {
        cache = c;
        if (me !== run) return;
        set({ done: p.done, machineCount: show(c) });
        await saveCache(c);
      },
    });
    if (me !== run) return;
    await saveCache(r.cache);
    set({ phase: 'done', machineCount: show(r.cache) });
  } catch {
    if (me === run) set({ phase: 'error' });
  }
}
