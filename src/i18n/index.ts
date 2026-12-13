import { useCallback } from 'react';

import { useLang, type Lang } from '@/lib/i18n';
import { forAndroid, isAndroidOS } from '@/lib/platform-words';

import ai from './ai';
import care from './care';
import celebrate from './celebrate';
import charts from './charts';
import coach from './coach';
import common from './common';
import doctor from './doctor';
import fast from './fast';
import home from './home';
import labday from './labday';
import labs from './labs';
import labres from './labres';
import learn from './learn';
import medicine from './medicine';
import onboarding from './onboarding';
import profile from './profile';
import safety from './safety';
import share from './share';
import steady from './steady';
import steps from './steps';
import tools from './tools';
import voice from './voice';
import triggers from './triggers';
import weekly from './weekly';
import vitals from './vitals';
import skin from './skin';
import cabinet from './cabinet';
import receipt from './receipt';
import you from './you';
import about from './about';
import hometests from './hometests';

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
export const CATALOGS = { about, ai, care, common, safety, doctor, medicine, labs, labres, learn, home, onboarding, profile, charts, celebrate, tools, you, steps, share, weekly, voice, coach, vitals, skin, cabinet, receipt, fast, labday, steady, triggers, hometests } as const;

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
  const pick = (id: string) => (lang !== 'en' ? cat[lang][id] : undefined) || cat.en[id];
  // Android: a `<key>_android` string wins, and iPhone words (Apple Health, iPhone…) are reworded.
  if (isAndroidOS) return fill(forAndroid(pick(`${k}_android`) || pick(k) || '', lang), vars);
  return fill(pick(k) || '', vars);
}

export type TFn = (key: MessageKey, vars?: Vars) => string;

/** For keys built at runtime (like `tools.n_${id}`): the string, or `fallback` when the key doesn't exist. */
export function translateOr(key: string, lang: Lang, fallback: string, vars?: Vars): string {
  const dot = key.indexOf('.');
  const cat = CATALOGS[key.slice(0, dot) as Area] as { en: Record<string, string> } | undefined;
  if (!cat || !(key.slice(dot + 1) in cat.en)) return fallback;
  return translate(key as MessageKey, lang, vars);
}

/** `t(key, vars)` in the person's language. Re-renders when the language changes. */
export function useT(): TFn {
  const { lang } = useLang();
  return useCallback((key: MessageKey, vars?: Vars) => translate(key, lang, vars), [lang]);
}
