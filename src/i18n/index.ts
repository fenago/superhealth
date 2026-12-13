import { useCallback } from 'react';

import { useLang, type Lang } from '@/lib/i18n';

import ai from './ai';
import celebrate from './celebrate';
import charts from './charts';
import common from './common';
import doctor from './doctor';
import home from './home';
import labs from './labs';
import medicine from './medicine';
import onboarding from './onboarding';
import profile from './profile';
import safety from './safety';

/**
 * The app's message catalog, one file per area so engineers working on different screens don't collide.
 *
 * - Add a string: put it in the area file's `en` object first (English is the source of truth),
 *   then `es` and `ht`. A key in es/ht that isn't in en fails `tsc`.
 * - New area: create `src/i18n/<area>.ts` (copy one, no imports) and add it to CATALOGS below.
 * - Use it: `const t = useT(); t('safety.call911')`, or with variables `t('charts.saveAbout', { amount: '$42' })`.
 *   Missing es/ht strings fall back to English. Outside React: `translate(key, lang, vars)`.
 * - Coverage: `node scripts/i18n-coverage.mjs` lists keys that still lack es or ht.
 */
export const CATALOGS = { ai, common, safety, doctor, medicine, labs, home, onboarding, profile, charts, celebrate } as const;

type Catalogs = typeof CATALOGS;
export type Area = keyof Catalogs;
export type MessageKey = { [A in Area]: `${A}.${keyof Catalogs[A]['en'] & string}` }[Area];
export type Vars = Record<string, string | number>;

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

/** One string in `lang`, falling back to English, with `{name}` placeholders filled from `vars`. */
export function translate(key: MessageKey, lang: Lang, vars?: Vars): string {
  const dot = key.indexOf('.');
  const cat = CATALOGS[key.slice(0, dot) as Area] as { en: Record<string, string>; es: Record<string, string | undefined>; ht: Record<string, string | undefined> };
  const k = key.slice(dot + 1);
  const s = (lang !== 'en' ? cat[lang][k] : undefined) || cat.en[k] || '';
  return fill(s, vars);
}

export type TFn = (key: MessageKey, vars?: Vars) => string;

/** `t(key, vars)` in the person's language. Re-renders when the language changes. */
export function useT(): TFn {
  const { lang } = useLang();
  return useCallback((key: MessageKey, vars?: Vars) => translate(key, lang, vars), [lang]);
}
