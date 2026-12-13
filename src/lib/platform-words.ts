/* eslint-disable @typescript-eslint/no-require-imports */
import type { Lang } from '@/lib/i18n';

/** Platform.OS, read so this file stays pure: plain bun scripts (scripts/*-selftest.ts) can't load react-native. */
function platformOS(): string {
  try {
    return (require('react-native') as typeof import('react-native')).Platform.OS;
  } catch {
    return 'ios';
  }
}

/**
 * Words that depend on the phone. The app was written for iPhone, so on Android the message catalog
 * (src/i18n/index.ts translate) runs every string through `forAndroid`, and a key `<key>_android`
 * in a catalog replaces `<key>` on Android (for steps that differ, like where a setting lives).
 * iPhone strings are never changed.
 */
export const isAndroidOS = platformOS() === 'android';

/** "Health Connect" on Android; Apple Health in the person's language on iPhone. */
export function healthName(lang: Lang = 'en'): string {
  if (isAndroidOS) return 'Health Connect';
  return lang === 'es' ? 'Apple Salud' : 'Apple Health';
}

const WORDS: Record<Lang, [RegExp, string][]> = {
  en: [
    [/\biPhones\b/g, 'phones'],
    [/\biPhone\b/g, 'phone'],
    [/\bApple Watch\b/g, 'smartwatch'],
    [/\bFace ID\b/g, 'fingerprint'],
    [/\bSiri\b/g, 'shortcuts'],
  ],
  es: [
    [/\blos iPhone\b/g, 'los teléfonos'],
    [/\biPhone\b/g, 'teléfono'],
    [/\bApple Watch\b/g, 'reloj inteligente'],
    [/\bFace ID\b/g, 'huella'],
    [/\bSiri\b/g, 'atajos'],
  ],
  ht: [
    [/\biPhone\b/g, 'telefòn'],
    [/\bApple Watch\b/g, 'mont entelijan'],
    [/\bFace ID\b/g, 'anprent dwèt'],
    [/\bSiri\b/g, 'rakousi'],
  ],
};

/** An iPhone-worded string, reworded for Android. Pure: safe in tests on any platform. */
export function forAndroid(s: string, lang: Lang = 'en'): string {
  let out = s.replace(/Salud de Apple|Apple (Health|Salud|Sante)/g, 'Health Connect');
  for (const [re, to] of WORDS[lang] ?? WORDS.en) out = out.replace(re, to);
  return out;
}

/** English (or `lang`) text outside the i18n catalog: reworded for Android, unchanged on iPhone. */
export function phoneWords(s: string, lang: Lang = 'en'): string {
  return isAndroidOS ? forAndroid(s, lang) : s;
}
