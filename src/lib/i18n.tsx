import AsyncStorage from '@/lib/store';
import { createContext, PropsWithChildren, useContext, useEffect, useState } from 'react';

import type { Run, Tr } from '@/lib/content';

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

/** App chrome strings (the guide content itself is translated from the artifact). */
const UI = {
  home: { en: 'Home', es: 'Inicio', ht: 'Akèy' },
  myList: { en: 'My list', es: 'Mi lista', ht: 'Lis mwen' },
  guide: { en: 'Guide', es: 'Guía', ht: 'Gid' },
  myHealth: { en: 'My health', es: 'Mi salud', ht: 'Sante mwen' },
  learn: { en: 'Learn', es: 'Aprender', ht: 'Aprann' },
  chat: { en: 'Chat', es: 'Chat', ht: 'Chat' },
  fullList: { en: 'Full list', es: 'Lista completa', ht: 'Lis konplè' },
  more: { en: 'More', es: 'Más', ht: 'Plis' },
  search: { en: 'Search', es: 'Buscar', ht: 'Chèche' },
  buildMyList: { en: 'Build my list', es: 'Crear mi lista', ht: 'Fè lis mwen' },
  language: { en: 'Language', es: 'Idioma', ht: 'Lang' },
  emergency: { en: 'Emergency', es: 'Emergencia', ht: 'Ijans' },
  call911: { en: 'Call 911', es: 'Llamar al 911', ht: 'Rele 911' },
  crisis: { en: 'Mental health crisis', es: 'Crisis de salud mental', ht: 'Kriz sante mantal' },
  call988: { en: 'Call or text 988', es: 'Llamar o textear al 988', ht: 'Rele oswa tekste 988' },
  browse: { en: 'Browse the guide', es: 'Explorar la guía', ht: 'Gade gid la' },
  notTranslated: {
    en: '',
    es: 'Esta parte todavía está en inglés. La estamos traduciendo.',
    ht: 'Pati sa a toujou an angle. N ap tradui l.',
  },
} as const;

export type UIKey = keyof typeof UI;
export function t(key: UIKey, lang: Lang): string {
  return UI[key][lang] || UI[key].en;
}
