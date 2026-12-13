import AsyncStorage from '@/lib/store';
import { createContext, PropsWithChildren, useContext, useEffect, useState } from 'react';

import common from '@/i18n/common';
import type { Run, Tr } from '@/lib/content';
import { forAndroid, isAndroidOS } from '@/lib/platform-words';

export type Lang = 'en' | 'es' | 'ht';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'ht', label: 'Kreyòl' },
];

const KEY = 'hsl-lang';

type Ctx = { lang: Lang; setLang: (l: Lang) => void };
const LangContext = createContext<Ctx>({ lang: 'en', setLang: () => {} });

export function LanguageProvider({ children }: PropsWithChildren) {
  const [lang, setLangState] = useState<Lang>('en');
  useEffect(() => {
    AsyncStorage.getItem(KEY).then((v) => {
      if (v === 'es' || v === 'ht') setLangState(v);
    });
  }, []);
  const setLang = (l: Lang) => {
    setLangState(l);
    AsyncStorage.setItem(KEY, l).catch(() => {});
  };
  return <LangContext.Provider value={{ lang, setLang }}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);

/** Pick the translated runs for the current language, falling back to English. */
export function pickRuns(runs: Run[] | undefined, tr: Tr | undefined, lang: Lang): Run[] {
  if (lang !== 'en' && tr && tr[lang]) return tr[lang]!;
  return runs ?? [];
}

/**
 * App chrome strings. They now live in the typed catalog (src/i18n/common.ts); `t(key, lang)` is kept
 * so existing screens keep working. New code: `useT()` from '@/i18n' with keys like 'safety.call911'.
 */
export type UIKey = keyof typeof common.en;
export function t(key: UIKey, lang: Lang): string {
  const s = (lang !== 'en' ? common[lang][key] : undefined) || common.en[key];
  return isAndroidOS ? forAndroid(s, lang) : s;
}
