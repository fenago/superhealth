/**
 * Dates, times, numbers, money and plurals in the person's language, through Intl (plurals: src/lib/plural.ts,
 * because Hermes has no Intl.PluralRules).
 * No React Native imports. Every helper takes an optional `lang`; without one it uses the app's
 * current language (set by LanguageProvider through setFormatLang), so helpers outside React work too.
 *
 *   fmtDate(new Date(), lang, { month: 'short', day: 'numeric' })   // "13 déc."
 *   fmtMoney(42)                                                      // "$42" (en), "42 $US" (fr)
 *   plural(lang, n, { one: '{n} pill', other: '{n} pills' })
 *
 * Money is always US dollars (the app's prices are U.S. prices); only how it's written changes.
 * AI prompts stay in English formatting on purpose (the model reads them, not the person).
 */
import { intlLocale } from '@/lib/languages';
import { pluralRule, type PluralCategory } from '@/lib/plural';

let current = 'en';
/** Called by LanguageProvider when the language changes. */
export function setFormatLang(lang: string) {
  current = lang;
}
export const formatLang = () => current;

/** The Intl locale for a language (ht → fr-HT, zh-Hans → zh-Hans-CN…), en-US if the phone doesn't know it. */
export const localeOf = (lang?: string) => intlLocale(lang ?? current);

const asDate = (d: Date | number | string) => (d instanceof Date ? d : new Date(d));

export function fmtDate(d: Date | number | string, lang?: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }): string {
  const x = asDate(d);
  if (isNaN(x.getTime())) return String(d);
  try {
    return x.toLocaleDateString(localeOf(lang), opts);
  } catch {
    return x.toLocaleDateString('en-US', opts);
  }
}

export function fmtTime(d: Date | number | string, lang?: string, opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }): string {
  const x = asDate(d);
  if (isNaN(x.getTime())) return String(d);
  try {
    return x.toLocaleTimeString(localeOf(lang), opts);
  } catch {
    return x.toLocaleTimeString('en-US', opts);
  }
}

export function fmtDateTime(d: Date | number | string, lang?: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }): string {
  const x = asDate(d);
  if (isNaN(x.getTime())) return String(d);
  try {
    return x.toLocaleString(localeOf(lang), opts);
  } catch {
    return x.toLocaleString('en-US', opts);
  }
}

export function fmtNumber(n: number, lang?: string, opts: Intl.NumberFormatOptions = { maximumFractionDigits: 2 }): string {
  try {
    return new Intl.NumberFormat(localeOf(lang), opts).format(n);
  } catch {
    return n.toLocaleString('en-US', opts);
  }
}

/** US dollars, whole dollars unless `cents` (or the amount has cents and is under $10). */
export function fmtMoney(n: number, lang?: string, o: { cents?: boolean } = {}): string {
  const cents = o.cents ?? (n < 10 && Math.round(n * 100) % 100 !== 0);
  const loc = localeOf(lang);
  const opts: Intl.NumberFormatOptions = { style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 };
  try {
    // en-US: "$42". Other locales write dollars their own way ("42 $US", "US$42").
    return new Intl.NumberFormat(loc, opts).format(cents ? n : Math.round(n));
  } catch {
    return `$${cents ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`;
  }
}

export type PluralForms = Partial<Record<PluralCategory, string>> & { other: string };

/** The right plural form for n in the language, with {n} filled in (formatted for the language). */
export function plural(lang: string | undefined, n: number, forms: PluralForms): string {
  const s = forms[pluralRule(lang ?? current, n)] ?? forms.other;
  return s.replace(/\{n\}/g, fmtNumber(n, lang));
}
