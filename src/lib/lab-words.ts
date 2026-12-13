import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import AsyncStorage from '@/lib/store';
import {
  MONTH_MS,
  cite,
  cleanCode,
  healthfinderKey,
  healthfinderUrl,
  isFresh,
  medlineKey,
  medlineUrl,
  pageLang,
  parseHealthfinder,
  parseMedline,
  parseSuggest,
  parseUspstf,
  redactKey,
  suggestQuery,
  suggestUrl,
  uspstfUrl,
  validKey,
  type Cached,
  type Code,
  type MedlineResult,
  type PreventionResult,
  type Sex,
  type SuggestKind,
  type Suggestion,
  type UspstfFlags,
  type UspstfResult,
} from '@/lib/lab-words-core';

export * from '@/lib/lab-words-core';

/**
 * Lab and prevention words, the phone half (see lab-words-core.ts for the rules). Results are kept in
 * the encrypted on-phone store (lib/store.ts): MedlinePlus pages forever, MyHealthfinder and USPSTF for
 * a month, so they work offline after the first look. Nothing about the person is sent: a code, the
 * letters typed, or an age and sex.
 */

const TIMEOUT = 12_000;
async function getJson(url: string): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    // Never echo a URL that may carry the USPSTF key.
    throw new Error(redactKey(String(e instanceof Error ? e.message : e)));
  } finally {
    clearTimeout(timer);
  }
}

async function readCache<T>(key: string): Promise<Cached<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Cached<T>) : null;
  } catch {
    return null;
  }
}
const writeCache = <T>(key: string, data: T, at = Date.now()) => AsyncStorage.setItem(key, JSON.stringify({ at, data } satisfies Cached<T>)).catch(() => {});

/* ---------------------------------- MedlinePlus Connect ---------------------------------- */

/** The saved explanation only (no network). */
export async function explainCached(code: Code, lang: string): Promise<MedlineResult | null> {
  const c = cleanCode(code);
  if (!c) return null;
  return (await readCache<MedlineResult>(medlineKey(c, lang)))?.data ?? null;
}

/**
 * Plain-language MedlinePlus pages for a lab test or condition code, in English or Spanish. Saved
 * forever after the first look. Only the code and the language are sent. Throws when offline and
 * not saved yet.
 */
export async function explainCode(code: Code, lang: string): Promise<MedlineResult | null> {
  const c = cleanCode(code);
  if (!c) return null;
  const saved = await explainCached(c, lang);
  if (saved) return saved;
  const url = medlineUrl(c, lang);
  if (!url) return null;
  const now = Date.now();
  const result: MedlineResult = { code: c, lang: pageLang(lang), pages: parseMedline(await getJson(url)), ...cite('medline', now) };
  // An empty answer is saved too, so a code MedlinePlus doesn't know isn't asked again and again.
  await writeCache(medlineKey(c, lang), result, now);
  return result;
}

/* ---------------------------------- Clinical Tables autocomplete ---------------------------------- */

const memo = new Map<string, Suggestion[]>();

/**
 * Suggestions while typing a condition, lab test or medicine. Only the letters typed are sent, and
 * nothing at all when they spell a private name. Kept in memory for the session only.
 */
export async function suggest(kind: SuggestKind, typed: string): Promise<Suggestion[]> {
  const q = suggestQuery(typed);
  if (!q) return [];
  const k = `${kind}:${q}`;
  const hit = memo.get(k);
  if (hit) return hit;
  const list = parseSuggest(kind, await getJson(suggestUrl(kind, q)));
  if (memo.size > 200) memo.clear();
  memo.set(k, list);
  return list;
}

/* ---------------------------------- MyHealthfinder ---------------------------------- */

/**
 * Screenings and shots recommended for an age and sex, in English or Spanish. Saved for a month.
 * `network: false` reads the saved copy only (Home, the weekly review at startup).
 */
export async function preventionFor(age: number, sex: Sex, lang: string, opts: { network?: boolean } = {}): Promise<PreventionResult | null> {
  const url = healthfinderUrl(age, sex, lang);
  if (!url) return null;
  const key = healthfinderKey(age, sex, lang);
  const saved = await readCache<PreventionResult>(key);
  const now = Date.now();
  if (saved && isFresh(saved, now, MONTH_MS)) return saved.data;
  if (opts.network === false) return saved?.data ?? null;
  try {
    const { heading, items } = parseHealthfinder(await getJson(url));
    if (!items.length) return saved?.data ?? null;
    const result: PreventionResult = { age: Math.floor(age), sex, lang: pageLang(lang), heading, items, ...cite('healthfinder', now) };
    await writeCache(key, result, now);
    return result;
  } catch (e) {
    // Offline: last month's list is still right.
    if (saved) return saved.data;
    throw e;
  }
}

/* ---------------------------------- USPSTF (needs the owner's free key) ---------------------------------- */

const KEY = 'hsl-uspstf-key';
const secure = Platform.OS !== 'web';
let mem: string | null = null; // web preview only: never stored

/** The key from the Keychain (Settings), else from optional build config. Null: the feature stays hidden. */
export async function getUspstfKey(): Promise<string | null> {
  const stored = secure ? await SecureStore.getItemAsync(KEY).catch(() => null) : mem;
  const k = stored || process.env.EXPO_PUBLIC_USPSTF_KEY || null;
  return validKey(k) ? k.trim() : null;
}
export async function setUspstfKey(k: string): Promise<boolean> {
  if (!validKey(k)) return false;
  if (secure) await SecureStore.setItemAsync(KEY, k.trim());
  else mem = k.trim();
  return true;
}
export async function clearUspstfKey() {
  if (secure) await SecureStore.deleteItemAsync(KEY).catch(() => {});
  mem = null;
}
export const uspstfReady = async () => !!(await getUspstfKey());

const uspstfCacheKey = (f: UspstfFlags) => `hsl-uspstf:${Math.floor(f.age)}:${f.sex}:${f.pregnant ? 1 : 0}:${f.tobacco ? 1 : 0}`;

/** Official USPSTF A and B recommendations for these flags, or null when there's no key. Saved for a month. */
export async function uspstfFor(f: UspstfFlags, opts: { network?: boolean } = {}): Promise<UspstfResult | null> {
  const key = await getUspstfKey();
  if (!key) return null;
  const url = uspstfUrl(key, f);
  if (!url) return null;
  const ck = uspstfCacheKey(f);
  const saved = await readCache<UspstfResult>(ck);
  const now = Date.now();
  if (saved && isFresh(saved, now, MONTH_MS)) return saved.data;
  if (opts.network === false) return saved?.data ?? null;
  try {
    const result: UspstfResult = { recs: parseUspstf(await getJson(url)), ...cite('uspstf', now) };
    if (result.recs.length) await writeCache(ck, result, now);
    return result;
  } catch (e) {
    if (saved) return saved.data;
    throw e;
  }
}
