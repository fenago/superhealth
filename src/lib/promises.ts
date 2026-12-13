import { useMemo } from 'react';

import type { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { translate, type MessageKey } from '@/i18n';
import { useLang, type Lang } from '@/lib/i18n';

/**
 * The three promises Super Health keeps: see a doctor, pay less for medicines, get lab tests.
 * One name, one color and one icon each, used everywhere (Home door, hub header, chart highlight,
 * win banner) so people always know which story they are in. See imagineer.md "The Path".
 */
export type PromiseId = 'doctor' | 'medicine' | 'labs';

export type CarePromise = {
  id: PromiseId;
  /** Catalog keys for the name ("See a doctor") and one-line promise under it. */
  nameKey: MessageKey;
  sublineKey: MessageKey;
  /** Theme tokens: `color` is text-safe on the screen background, `soft` is a fill behind it. */
  color: ThemeColor;
  soft: ThemeColor;
  sf: string;
  emoji: string;
};

export const PROMISE_IDS: PromiseId[] = ['doctor', 'medicine', 'labs'];

export const PROMISES: Record<PromiseId, CarePromise> = {
  doctor: { id: 'doctor', nameKey: 'doctor.name', sublineKey: 'doctor.subline', color: 'doctor', soft: 'doctorSoft', sf: 'stethoscope', emoji: '🩺' },
  medicine: { id: 'medicine', nameKey: 'medicine.name', sublineKey: 'medicine.subline', color: 'medicine', soft: 'medicineSoft', sf: 'pills', emoji: '💊' },
  labs: { id: 'labs', nameKey: 'labs.name', sublineKey: 'labs.subline', color: 'labs', soft: 'labsSoft', sf: 'testtube.2', emoji: '🧪' },
};

export const isPromiseId = (id: string): id is PromiseId => id === 'doctor' || id === 'medicine' || id === 'labs';

/** The promise's name in `lang` (English by default), for data files and non-React code. */
export const promiseName = (id: PromiseId, lang: Lang = 'en') => translate(PROMISES[id].nameKey, lang);
export const promiseSubline = (id: PromiseId, lang: Lang = 'en') => translate(PROMISES[id].sublineKey, lang);

/** A promise resolved for the current language and theme: translated name and subline, real colors. */
export function usePromise(id: PromiseId) {
  const { lang } = useLang();
  const c = useTheme();
  return useMemo(() => {
    const p = PROMISES[id];
    return { ...p, name: promiseName(id, lang), subline: promiseSubline(id, lang), accent: c[p.color], accentSoft: c[p.soft] };
  }, [id, lang, c]);
}
