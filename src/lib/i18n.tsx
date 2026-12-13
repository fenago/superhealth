import AsyncStorage from '@/lib/store';
import { getLocales } from 'expo-localization';
import { PropsWithChildren, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DevSettings, I18nManager, Platform } from 'react-native';

import common from '@/i18n/common';
import { LangContext } from '@/i18n/lang-context';
import { localeStrings } from '@/i18n/locales';
import { machineString } from '@/i18n/machine-store';
import type { Run, Tr } from '@/lib/content';
import { forAndroid, isAndroidOS } from '@/lib/platform-words';
import { setFormatLang } from '@/lib/format';
import { isRTL, langInfo, languageInfo, LANGUAGES, matchDeviceLanguage } from '@/lib/languages';

/**
 * The app's language: any BCP-47 tag from src/lib/languages.ts ('en', 'es', 'ht', 'zh-Hans', 'vi', 'ar'…).
 * Spanish and Haitian Creole live in the area files' es/ht objects (BaseLang); other languages come from
 * src/i18n/locales/<lang>.json or are translated on the phone (src/lib/i18n-runtime.ts).
 */
export type Lang = string;
/** The languages the area catalogs (src/i18n/<area>.ts) carry directly. */
export type BaseLang = 'en' | 'es' | 'ht';
/** 'es' or 'ht' when the language is one of those, else 'en': for data that only exists in the three. */
export const baseLang = (l: Lang | null | undefined): BaseLang => (l === 'es' || l === 'ht' ? l : 'en');

/** Every language the person can pick, as { id, label } (label = the native name). */
export const LANGS: { id: Lang; label: string }[] = LANGUAGES.map((l) => ({ id: l.code, label: l.native }));

export const LANG_KEY = 'hsl-lang';

/** The phone's language, if we list it, else English. */
export function deviceLanguage(): Lang {
  try {
    return matchDeviceLanguage(getLocales());
  } catch {
    return 'en';
  }
}

/** The saved language (or the phone's), outside React: AI prompts, notifications, background jobs. */
export async function savedLang(): Promise<Lang> {
  const v = await AsyncStorage.getItem(LANG_KEY).catch(() => null);
  return languageInfo(v)?.code ?? deviceLanguage();
}

/** Layout direction now vs what the language wants. A change needs an app restart. */
export function directionMismatch(l: Lang): boolean {
  return Platform.OS !== 'web' && I18nManager.isRTL !== isRTL(l);
}

/** Ask React Native to lay the app out right to left (or back). Takes effect after a restart. */
export function applyDirection(l: Lang) {
  const rtl = isRTL(l);
  if (Platform.OS === 'web') {
    const doc = (globalThis as { document?: { documentElement?: { dir: string; lang: string } } }).document;
    if (doc?.documentElement) {
      doc.documentElement.dir = rtl ? 'rtl' : 'ltr';
      doc.documentElement.lang = l;
    }
    return;
  }
  if (I18nManager.isRTL === rtl) return;
  I18nManager.allowRTL(rtl);
  I18nManager.forceRTL(rtl);
}

/** Restart so a direction change shows. expo-updates reloadAsync in release builds; dev reload otherwise. false = ask the person to restart. */
export async function reloadForDirection(): Promise<boolean> {
  if (Platform.OS === 'web') return true;
  try {
    // Lazy, like privacy.ts restartApp: expo-updates isn't available on every platform.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Updates = require('expo-updates') as typeof import('expo-updates');
    if (Updates.isEnabled) {
      await Updates.reloadAsync();
      return true;
    }
  } catch {}
  try {
    if (__DEV__) {
      DevSettings.reload();
      return true;
    }
  } catch {}
  return false;
}

export function LanguageProvider({ children }: PropsWithChildren) {
  const [lang, setLangState] = useState<Lang>(() => {
    const d = deviceLanguage();
    setFormatLang(d);
    return d;
  });
  const [chosen, setChosen] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(LANG_KEY).then((v) => {
      const hit = languageInfo(v);
      if (hit) {
        setLangState(hit.code);
        setChosen(true);
      }
    });
  }, []);
  // Keep the layout direction in step (takes effect next launch), and start the on-phone translation after first paint.
  useEffect(() => {
    applyDirection(lang);
    setFormatLang(lang);
    // After first paint (and the splash), so translating never slows the app's start.
    const timer = setTimeout(() => {
      // Lazy: the runtime pulls in the AI engine, which itself imports this file.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const rt = require('@/lib/i18n-runtime') as typeof import('@/lib/i18n-runtime');
      rt.startTranslation(lang).catch(() => {});
    }, lang === 'en' ? 0 : 1500);
    return () => clearTimeout(timer);
  }, [lang]);
  const setLang = useCallback(async (l: Lang) => {
    const code = langInfo(l).code;
    setLangState(code);
    setChosen(true);
    await AsyncStorage.setItem(LANG_KEY, code).catch(() => {});
    const restart = directionMismatch(code);
    applyDirection(code);
    return restart;
  }, []);
  const value = useMemo(() => ({ lang, setLang, chosen }), [lang, setLang, chosen]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);

/** Pick the translated runs for the current language, falling back to English. (Guide content has es/ht only.) */
export function pickRuns(runs: Run[] | undefined, tr: Tr | undefined, lang: Lang): Run[] {
  const b = baseLang(lang);
  if (b !== 'en' && tr && tr[b]) return tr[b]!;
  return runs ?? [];
}

/**
 * App chrome strings. They now live in the typed catalog (src/i18n/common.ts); `t(key, lang)` is kept
 * so existing screens keep working. New code: `useT()` from '@/i18n' with keys like 'safety.call911'.
 * Same lookup order as translate(): es/ht → locales/<lang>.json → on-phone translation → English.
 */
export type UIKey = keyof typeof common.en;
export function t(key: UIKey, lang: Lang): string {
  const a = (s: string) => (isAndroidOS ? forAndroid(s, lang) : s);
  if (lang === 'es' || lang === 'ht') {
    const s = common[lang][key];
    if (s) return a(s);
  }
  if (lang !== 'en') {
    const s = localeStrings(lang)[`common.${key}`] || machineString(lang, `common.${key}`);
    if (s) return a(s);
  }
  return a(common.en[key]);
}
