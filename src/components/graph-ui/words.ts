/**
 * Words for the graph screens that depend on a kind, a link or a day (keys built at runtime, with the raw
 * value as the fallback so an unknown kind or link still reads).
 */
import { useCallback } from 'react';

import { translateOr } from '@/i18n';
import { localeOf } from '@/lib/format';
import { useLang, type Lang } from '@/lib/i18n';
import type { IsoDay } from '@/lib/pocket-graph/core/model';
import { relKey, type SourceKind } from '@/lib/graph-ui/pure';

const slug = (rel: string) => rel.toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');

export const kindWord = (kind: string, lang: Lang) => translateOr(`graphui.k_${kind}`, lang, translateOr('graphui.k_other', lang, kind));
/** Group title for a link on a page ("Prescribed by", "Medicines they prescribed"). */
export const relTitle = (rel: string, dir: 'out' | 'in', lang: Lang) =>
  rel === 'mentioned with' ? translateOr('graphui.both_mentioned_with', lang, rel) : translateOr(`graphui.${relKey(rel, dir)}`, lang, rel.charAt(0).toUpperCase() + rel.slice(1));
/** A link as words in a sentence ("prescribed by"). */
export const relVerb = (rel: string, lang: Lang) => translateOr(`graphui.v_${slug(rel)}`, lang, rel);
const SOURCE_KEY: Record<SourceKind, string> = { lab: 'srcLab', pharmacy: 'srcPharmacy', told: 'srcTold', ai: 'srcAi', confirmed: 'srcConfirmed', possible: 'srcPossible' };
export const sourceWord = (s: SourceKind, lang: Lang) => translateOr(`graphui.${SOURCE_KEY[s]}`, lang, s);

/** A partial ISO day in words: '2024' → 2024, '2024-03' → Mar 2024, '2024-03-05' → Mar 5, 2024. */
export function dayWords(day: IsoDay | null | undefined, lang: Lang): string {
  if (!day) return '';
  const [y, m, d] = day.split('-').map(Number);
  if (!y) return day;
  if (!m) return String(y);
  const dt = new Date(Date.UTC(y, m - 1, d || 15, 12));
  if (isNaN(dt.getTime())) return day;
  return dt.toLocaleDateString(localeOf(lang), d ? { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } : { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The words above, bound to the person's language. */
export function useGraphWords() {
  const { lang } = useLang();
  return {
    lang,
    kind: useCallback((k: string) => kindWord(k, lang), [lang]),
    relTitle: useCallback((r: string, d: 'out' | 'in') => relTitle(r, d, lang), [lang]),
    relVerb: useCallback((r: string) => relVerb(r, lang), [lang]),
    source: useCallback((s: SourceKind) => sourceWord(s, lang), [lang]),
    day: useCallback((d: IsoDay | null | undefined) => dayWords(d, lang), [lang]),
  };
}
