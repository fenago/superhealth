/**
 * Plural categories (zero, one, two, few, many, other) for a number in a language. Pure, no React Native.
 *
 * Hermes (React Native's engine) doesn't ship Intl.PluralRules on iOS or Android (its Intl covers Collator,
 * NumberFormat and DateTimeFormat), so this uses Intl.PluralRules only when it exists (web, Node, Bun) and
 * otherwise a small table of the CLDR cardinal rules for the languages in languages.ts.
 */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

const NONE = new Set(['zh', 'ja', 'ko', 'vi', 'th', 'id', 'ms', 'km', 'lo', 'my', 'yue', 'yo', 'ig']);
const ZERO_ONE = new Set(['fr', 'pt', 'hi', 'bn', 'gu', 'fa', 'am', 'pa', 'ht']);
const SLAVIC = new Set(['ru', 'uk', 'be']);

/** CLDR rules from the table (exported for the self-test). */
export function tableRule(lang: string, n: number): PluralCategory {
  const base = lang.toLowerCase().split('-')[0];
  const abs = Math.abs(n);
  const i = Math.floor(abs);
  const v = Number.isInteger(abs) ? 0 : 1;
  const i10 = i % 10;
  const i100 = i % 100;
  if (NONE.has(base)) return 'other';
  if (ZERO_ONE.has(base)) return i === 0 || i === 1 ? 'one' : 'other';
  if (SLAVIC.has(base)) {
    if (v) return 'other';
    if (i10 === 1 && i100 !== 11) return 'one';
    if (i10 >= 2 && i10 <= 4 && (i100 < 12 || i100 > 14)) return 'few';
    return 'many';
  }
  if (base === 'pl') {
    if (v) return 'other';
    if (i === 1) return 'one';
    if (i10 >= 2 && i10 <= 4 && (i100 < 12 || i100 > 14)) return 'few';
    return 'many';
  }
  if (base === 'cs' || base === 'sk') {
    if (v) return 'many';
    if (i === 1) return 'one';
    if (i >= 2 && i <= 4) return 'few';
    return 'other';
  }
  if (base === 'ar') {
    if (v) return 'other';
    if (abs === 0) return 'zero';
    if (abs === 1) return 'one';
    if (abs === 2) return 'two';
    if (i100 >= 3 && i100 <= 10) return 'few';
    if (i100 >= 11 && i100 <= 99) return 'many';
    return 'other';
  }
  if (base === 'he' || base === 'iw') {
    if (!v && i === 1) return 'one';
    if (!v && i === 2) return 'two';
    return 'other';
  }
  if (base === 'ro') {
    if (!v && i === 1) return 'one';
    if (v || abs === 0 || (i100 >= 2 && i100 <= 19)) return 'few';
    return 'other';
  }
  if (base === 'tl' || base === 'fil') {
    if (!v && (i === 1 || i === 2 || i === 3 || ![4, 6, 9].includes(i10))) return 'one';
    return 'other';
  }
  // English and most others: one for exactly 1.
  return !v && i === 1 ? 'one' : 'other';
}

type PR = { new (l: string): { select(n: number): string } };

/** The plural category for n in lang. */
export function pluralRule(lang: string, n: number): PluralCategory {
  const P = (globalThis as { Intl?: { PluralRules?: PR } }).Intl?.PluralRules;
  if (P) {
    try {
      return new P(lang === 'ht' ? 'fr' : lang).select(n) as PluralCategory;
    } catch {}
  }
  return tableRule(lang, n);
}
