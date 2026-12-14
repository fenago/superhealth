import { useSyncExternalStore } from 'react';

import { engineKind } from '@/lib/ai-engine';
import { getAnthropicKey, listAnthropicModels } from '@/lib/anthropic-ai';
import { getEngine, getKey, listModels, setEngine } from '@/lib/cloud-ai';
import { getOllamaKey, listOllamaModels } from '@/lib/ollama-ai';
import { bestQuality, curateModels, isModelNotFound, replacementFor, type Curated, type Provider, type RawModel } from '@/lib/model-pick';
import AsyncStorage from '@/lib/store';

/**
 * The model list each provider's API gave for the person's own key, saved with the time it was fetched.
 * - Refreshed in the background when it is more than 7 days old, or right after a call fails with
 *   "model not found".
 * - Offline (or the API is down): the saved list is used.
 * - If the person's chosen model has disappeared, it switches to the new pick in the same tier and
 *   leaves a one-line notice for AI settings.
 * Only model names are saved here, never the key.
 */
const WEEK = 7 * 24 * 3600 * 1000;
const cacheKey = (p: Provider) => `hsl-models-${p}`;
const NOTICE_KEY = 'hsl-model-notice';

type Cache = { at: number; raw: RawModel[] };
export type ModelList = { curated: Curated; at: number; offline: boolean };

async function readCache(p: Provider): Promise<Cache | null> {
  try {
    const s = await AsyncStorage.getItem(cacheKey(p));
    const c = s ? (JSON.parse(s) as Cache) : null;
    return c && Array.isArray(c.raw) ? c : null;
  } catch {
    return null;
  }
}

/** Save a list just fetched (for example when the key is saved, which already lists the models). */
export async function saveModelList(p: Provider, raw: RawModel[]): Promise<ModelList> {
  const at = Date.now();
  await AsyncStorage.setItem(cacheKey(p), JSON.stringify({ at, raw })).catch(() => {});
  return { curated: curateModels(p, raw), at, offline: false };
}
export async function clearModelList(p: Provider) {
  await AsyncStorage.removeItem(cacheKey(p)).catch(() => {});
}

async function fetchRaw(p: Provider): Promise<RawModel[] | null> {
  if (p === 'google') {
    const k = await getKey();
    return k ? listModels(k) : null;
  }
  if (p === 'ollama') {
    const k = await getOllamaKey();
    return k ? listOllamaModels(k) : null;
  }
  const k = await getAnthropicKey();
  return k ? listAnthropicModels(k) : null;
}

/**
 * The curated list for a provider: the saved one if it is fresh, else a new one from the API.
 * `force` always asks the API. If the API can't be reached, the saved list is used (offline: true).
 * Null when there is no key and nothing saved. Throws only when there is no saved list to fall back on.
 */
export async function getModelList(p: Provider, opts: { force?: boolean } = {}): Promise<ModelList | null> {
  const cache = await readCache(p);
  const fresh = cache && Date.now() - cache.at < WEEK;
  if (cache && fresh && !opts.force) return { curated: curateModels(p, cache.raw), at: cache.at, offline: false };
  try {
    const raw = await fetchRaw(p);
    if (!raw) return cache ? { curated: curateModels(p, cache.raw), at: cache.at, offline: true } : null;
    return await saveModelList(p, raw);
  } catch (e) {
    if (cache) return { curated: curateModels(p, cache.raw), at: cache.at, offline: true };
    throw e;
  }
}

/** The best-quality model for this key, from the (cached) curated list. */
export async function bestModel(p: Provider): Promise<string | null> {
  const l = await getModelList(p).catch(() => null);
  return l ? bestQuality(l.curated) : null;
}

// ---- The "your model changed" notice ----
export type ModelNotice = { provider: Provider; from: string; to: string; at: number } | null;
let notice: ModelNotice = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
AsyncStorage.getItem(NOTICE_KEY)
  .then((s) => {
    if (s) {
      notice = JSON.parse(s) as ModelNotice;
      emit();
    }
  })
  .catch(() => {});

export function useModelNotice(): ModelNotice {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => notice,
  );
}
export async function dismissModelNotice() {
  notice = null;
  emit();
  await AsyncStorage.removeItem(NOTICE_KEY).catch(() => {});
}

/**
 * If the saved engine belongs to this provider and is no longer in its list, switch to the new pick in
 * the same tier and leave a notice. Returns the new id, or null when nothing changed.
 */
export async function reconcileSaved(p: Provider, curated: Curated): Promise<string | null> {
  const engine = await getEngine();
  if (engineKind(engine) !== p) return null;
  const next = replacementFor(p, engine, curated);
  if (!next || next === engine) return null;
  await setEngine(next);
  notice = { provider: p, from: engine, to: next, at: Date.now() };
  emit();
  await AsyncStorage.setItem(NOTICE_KEY, JSON.stringify(notice)).catch(() => {});
  return next;
}

/** Background check at startup: refresh a list older than 7 days and fix a vanished model. Returns true if the engine changed. */
export async function refreshStaleModels(): Promise<boolean> {
  let changed = false;
  for (const p of ['google', 'anthropic', 'ollama'] as Provider[]) {
    try {
      const l = await getModelList(p);
      // Only a list fresh from the API can say a model is gone; a saved list may just be old.
      if (l && !l.offline && (await reconcileSaved(p, l.curated))) changed = true;
    } catch {
      // Offline with nothing saved: try again next time.
    }
  }
  return changed;
}

/** A call failed. If it was "model not found", refresh that list now and fix the saved model. Returns true if the engine changed. */
export async function onModelError(p: Provider, e: unknown): Promise<boolean> {
  const err = e as { status?: number; apiMessage?: string; message?: string } | null;
  if (!isModelNotFound(err?.status, err?.apiMessage || err?.message)) return false;
  try {
    const l = await getModelList(p, { force: true });
    return !!(l && !l.offline && (await reconcileSaved(p, l.curated)));
  } catch {
    return false;
  }
}
