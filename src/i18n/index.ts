import { useCallback, useContext, useSyncExternalStore } from 'react';

import type { Lang } from '@/lib/i18n';
import { LangContext } from './lang-context';
import { pluralRule } from '@/lib/plural';
import { localeStrings } from './locales';
import { machineString, machineVersion, subscribeMachine } from './machine-store';
import { forAndroid, isAndroidOS } from '@/lib/platform-words';

import ai from './ai';
import care from './care';
import carefind from './carefind';
import celebrate from './celebrate';
import charts from './charts';
import coach from './coach';
import common from './common';
import language from './language';
import screens from './screens';
import toolsa from './toolsa';
import toolsb from './toolsb';
import toolsc from './toolsc';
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
import backup from './backup';
import hometests from './hometests';
import wxalerts from './wxalerts';
import rxprices from './rxprices';
import labwords from './labwords';
import labcorp from './labcorp';
import labpick from './labpick';
import problem from './problem';
import va from './va';
import webres from './webres';
import imports from './imports';
import graphui from './graphui';
import graphtools from './graphtools';
import how from './how';
import depth from './depth';
import search from './search';
import fallrisk from './fallrisk';
import numbers from './numbers';
import nextstep from './nextstep';
import rowlink from './rowlink';
import eggs from './eggs';
import teeth from './teeth';
import life from './life';
import sugar from './sugar';
import food from './food';
import diabetes from './diabetes';

/**
 * The app's message catalog, one file per area so engineers working on different screens don't collide.
 *
 * - Add a string: put it in the area file's `en` object first (English is the source of truth),
 *   then `es` and `ht`. A key in es/ht that isn't in en fails `tsc`.
 * - New area: create `src/i18n/<area>.ts` (copy one, no imports) and add it to CATALOGS below.
 * - Use it: `const t = useT(); t('safety.call911')`, or with variables `t('charts.saveAbout', { amount: '$42' })`.
 *   Outside React: `translate(key, lang, vars)`.
 * - Any language (BCP-47, see src/lib/languages.ts). Lookup order for a line:
 *   1. the area file's es/ht object (Spanish, Haitian Creole),
 *   2. the shipped full file src/i18n/locales/<lang>.json ({"area.key": "text"}),
 *   3. the on-phone machine translation cache (src/lib/i18n-runtime.ts),
 *   4. English.
 * - Coverage: `node scripts/i18n-coverage.mjs` (every locale). Top-ups: `bun scripts/i18n-export.ts`.
 */
export const CATALOGS = { about, backup, ai, care, carefind, common, safety, doctor, medicine, labs, labres, learn, home, onboarding, profile, charts, celebrate, tools, you, steps, share, weekly, voice, coach, vitals, skin, cabinet, receipt, fast, labday, steady, triggers, language, toolsa, toolsb, toolsc, screens , hometests, wxalerts, rxprices, labwords, labcorp, labpick, problem, va, webres, imports, graphtools, graphui, how, depth, search, fallrisk, numbers, nextstep, rowlink, eggs, teeth, life, sugar, food, diabetes } as const;

type Catalogs = typeof CATALOGS;
export type Area = keyof Catalogs;
type PluralBase<K> = K extends `${infer B}_other` ? B : never;
type AreaKeys<A extends Area> = keyof Catalogs[A]['en'] & string;
/** 'area.key', plus 'area.key' for plural keys written as key_one/key_other (call those with a numeric `count`). */
export type MessageKey = { [A in Area]: `${A}.${AreaKeys<A> | PluralBase<AreaKeys<A>>}` }[Area];
export type Vars = Record<string, string | number>;

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

type AreaCat = { en: Record<string, string>; es: Record<string, string | undefined>; ht: Record<string, string | undefined> };

/** The line for `key` in `lang` only (area es/ht, locale file, on-phone cache), without falling back to English. */
function inLang(key: string, lang: Lang): string | undefined {
  if (lang === 'en') return undefined;
  const dot = key.indexOf('.');
  const cat = CATALOGS[key.slice(0, dot) as Area] as AreaCat | undefined;
  if ((lang === 'es' || lang === 'ht') && cat) {
    const s = cat[lang][key.slice(dot + 1)];
    if (s) return s;
  }
  return localeStrings(lang)[key] || machineString(lang, key) || undefined;
}
function inEnglish(key: string): string | undefined {
  const dot = key.indexOf('.');
  const cat = CATALOGS[key.slice(0, dot) as Area] as AreaCat | undefined;
  return cat?.en[key.slice(dot + 1)] || undefined;
}

/** The raw line for `key` in `lang`, following the lookup order above. undefined when the key doesn't exist. */
export function lookup(key: string, lang: Lang): string | undefined {
  return inLang(key, lang) ?? inEnglish(key);
}

/**
 * With a numeric `count`, a key may have plural variants `key_zero|_one|_two|_few|_many|_other` (any source may add
 * them, e.g. ru.json can have `_few` and `_many`). Order: the language's own category, its `_other`, its base key,
 * then English's category, `_other` and base key.
 */
export function lookupPlural(key: string, lang: Lang, count: number): string | undefined {
  const rule = pluralRule(lang, count);
  const enRule = pluralRule('en', count);
  return (
    inLang(`${key}_${rule}`, lang) ??
    inLang(`${key}_other`, lang) ??
    inLang(key, lang) ??
    inEnglish(`${key}_${enRule}`) ??
    inEnglish(`${key}_other`) ??
    inEnglish(key)
  );
}

/** Where a line comes from in `lang`: 'shipped' (area file or locale file), 'machine' (on the phone) or 'english'. */
export function lineSource(key: string, lang: Lang): 'shipped' | 'machine' | 'english' {
  const dot = key.indexOf('.');
  const cat = CATALOGS[key.slice(0, dot) as Area] as AreaCat | undefined;
  const k = key.slice(dot + 1);
  if (lang === 'en' || !cat) return lang === 'en' ? 'shipped' : 'english';
  if ((lang === 'es' || lang === 'ht') && cat[lang][k]) return 'shipped';
  if (localeStrings(lang)[key]) return 'shipped';
  if (machineString(lang, key)) return 'machine';
  return 'english';
}

/** Every English line as a flat 'area.key' → text map (the source for translators and the on-phone translation). */
export function englishCatalog(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [area, cat] of Object.entries(CATALOGS)) for (const [k, v] of Object.entries((cat as AreaCat).en)) if (v) out[`${area}.${k}`] = v;
  return out;
}

/** The shipped lines for a language as a flat map (area es/ht objects plus locales/<lang>.json). */
export function shippedCatalog(lang: Lang): Record<string, string> {
  const out: Record<string, string> = {};
  if (lang === 'es' || lang === 'ht')
    for (const [area, cat] of Object.entries(CATALOGS)) for (const [k, v] of Object.entries((cat as AreaCat)[lang])) if (v) out[`${area}.${k}`] = v;
  if (lang !== 'en') Object.assign(out, localeStrings(lang));
  return out;
}

/** One string in `lang` (any language, see the lookup order above), with `{name}` placeholders filled from `vars`. */
export function translate(key: MessageKey, lang: Lang, vars?: Vars): string {
  const n = vars?.count;
  let s = typeof n === 'number' ? lookupPlural(key, lang, n) : lookup(key, lang);
  if (isAndroidOS) {
    // A `<key>_android` line wins, but only in the person's own language (or English when theirs has none at all).
    const own = typeof n === 'number' ? undefined : inLang(`${key}_android`, lang) ?? (inLang(key, lang) ? undefined : inEnglish(`${key}_android`));
    s = forAndroid(own ?? s ?? '', lang);
  }
  return fill(s ?? '', vars);
}

export type TFn = (key: MessageKey, vars?: Vars) => string;

/** For keys built at runtime (like `tools.n_${id}`): the string, or `fallback` when the key doesn't exist. */
export function translateOr(key: string, lang: Lang, fallback: string, vars?: Vars): string {
  const dot = key.indexOf('.');
  const cat = CATALOGS[key.slice(0, dot) as Area] as { en: Record<string, string> } | undefined;
  const k = key.slice(dot + 1);
  if (!cat || !(k in cat.en || `${k}_other` in cat.en)) return fallback;
  return translate(key as MessageKey, lang, vars);
}

/** `t(key, vars)` in the person's language. Re-renders when the language changes. */
export function useT(): TFn {
  const { lang } = useContext(LangContext);
  // Re-render as on-phone translations arrive, batch by batch.
  const v = useSyncExternalStore(subscribeMachine, machineVersion, machineVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((key: MessageKey, vars?: Vars) => translate(key, lang, vars), [lang, v]);
}
