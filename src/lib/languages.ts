/**
 * Every language a person can pick. Pure data + helpers (no React Native), so scripts and self-tests can use it.
 *
 * - `code` is a BCP-47 tag and is what the app stores as its language (`Lang` in i18n.tsx).
 * - `shipped`: we ship a full translation file (src/i18n/<area>.ts es/ht objects, or
 *   src/i18n/locales/<code>.json). Everything else is "Translated on your phone" by Gemma, see i18n-machine.ts.
 * - `rtl`: written right to left. Switching to or from one needs an app restart (I18nManager.forceRTL).
 * - `stt`: locale for speech recognition (expo-speech-recognition). `tts`: locale for expo-speech.
 *   null = the phones don't offer one, so the mic or read-aloud falls back to English.
 * - `intl`: the locale handed to Intl (dates, numbers, money, plurals).
 * - `ai`: the language's name in English, used in AI prompts ("Answer in Vietnamese").
 *
 * Speech codes follow what iOS and Android publish. Where a language has no voice (Haitian Creole,
 * Hmong, Somali…) the closest widely installed one is used or null.
 */
export type LanguageInfo = {
  code: string;
  native: string;
  english: string;
  rtl: boolean;
  stt: string | null;
  tts: string | null;
  intl: string;
  shipped: boolean;
};

const L = (code: string, native: string, english: string, stt: string | null, tts: string | null, o: { rtl?: boolean; intl?: string; shipped?: boolean } = {}): LanguageInfo => ({
  code,
  native,
  english,
  rtl: !!o.rtl,
  stt,
  tts,
  intl: o.intl ?? code,
  shipped: !!o.shipped,
});

/** The top U.S. languages first (shipped), then other widely spoken languages, by English name. */
export const LANGUAGES: LanguageInfo[] = [
  L('en', 'English', 'English', 'en-US', 'en-US', { intl: 'en-US', shipped: true }),
  L('es', 'Español', 'Spanish', 'es-US', 'es-US', { intl: 'es-US', shipped: true }),
  L('ht', 'Kreyòl ayisyen', 'Haitian Creole', 'fr-FR', 'fr-FR', { intl: 'fr-HT', shipped: true }),
  L('zh-Hans', '简体中文', 'Simplified Chinese', 'zh-CN', 'zh-CN', { intl: 'zh-Hans-CN', shipped: true }),
  L('vi', 'Tiếng Việt', 'Vietnamese', 'vi-VN', 'vi-VN', { intl: 'vi-VN', shipped: true }),
  L('tl', 'Tagalog', 'Tagalog (Filipino)', 'fil-PH', 'fil-PH', { intl: 'fil-PH', shipped: true }),
  L('ar', 'العربية', 'Arabic', 'ar-SA', 'ar-SA', { rtl: true, intl: 'ar', shipped: true }),
  L('ko', '한국어', 'Korean', 'ko-KR', 'ko-KR', { intl: 'ko-KR', shipped: true }),
  L('ru', 'Русский', 'Russian', 'ru-RU', 'ru-RU', { intl: 'ru-RU', shipped: true }),
  L('fr', 'Français', 'French', 'fr-FR', 'fr-FR', { intl: 'fr-FR', shipped: true }),
  L('pt', 'Português', 'Portuguese', 'pt-BR', 'pt-BR', { intl: 'pt-BR', shipped: true }),

  L('am', 'አማርኛ', 'Amharic', 'am-ET', null),
  L('hy', 'Հայերեն', 'Armenian', 'hy-AM', null),
  L('bn', 'বাংলা', 'Bengali', 'bn-IN', 'bn-IN'),
  L('my', 'မြန်မာ', 'Burmese', 'my-MM', null),
  L('yue', '粵語', 'Cantonese', 'yue-CN', 'zh-HK', { intl: 'zh-Hant-HK' }),
  L('zh-Hant', '繁體中文', 'Traditional Chinese', 'zh-TW', 'zh-TW', { intl: 'zh-Hant-TW' }),
  L('cs', 'Čeština', 'Czech', 'cs-CZ', 'cs-CZ'),
  L('da', 'Dansk', 'Danish', 'da-DK', 'da-DK'),
  L('nl', 'Nederlands', 'Dutch', 'nl-NL', 'nl-NL'),
  L('fa', 'فارسی', 'Persian (Farsi)', 'fa-IR', null, { rtl: true }),
  L('fi', 'Suomi', 'Finnish', 'fi-FI', 'fi-FI'),
  L('de', 'Deutsch', 'German', 'de-DE', 'de-DE'),
  L('el', 'Ελληνικά', 'Greek', 'el-GR', 'el-GR'),
  L('gu', 'ગુજરાતી', 'Gujarati', 'gu-IN', null),
  L('ha', 'Hausa', 'Hausa', null, null),
  L('he', 'עברית', 'Hebrew', 'he-IL', 'he-IL', { rtl: true }),
  L('hi', 'हिन्दी', 'Hindi', 'hi-IN', 'hi-IN'),
  L('hmn', 'Hmoob', 'Hmong', null, null, { intl: 'en-US' }),
  L('hu', 'Magyar', 'Hungarian', 'hu-HU', 'hu-HU'),
  L('ig', 'Igbo', 'Igbo', null, null),
  L('id', 'Bahasa Indonesia', 'Indonesian', 'id-ID', 'id-ID'),
  L('it', 'Italiano', 'Italian', 'it-IT', 'it-IT'),
  L('ja', '日本語', 'Japanese', 'ja-JP', 'ja-JP'),
  L('km', 'ខ្មែរ', 'Khmer', 'km-KH', null),
  L('lo', 'ລາວ', 'Lao', 'lo-LA', null),
  L('ms', 'Bahasa Melayu', 'Malay', 'ms-MY', 'ms-MY'),
  L('mr', 'मराठी', 'Marathi', 'mr-IN', null),
  L('ne', 'नेपाली', 'Nepali', 'ne-NP', null),
  L('nb', 'Norsk', 'Norwegian', 'nb-NO', 'nb-NO'),
  L('ps', 'پښتو', 'Pashto', null, null, { rtl: true }),
  L('pl', 'Polski', 'Polish', 'pl-PL', 'pl-PL'),
  L('pa', 'ਪੰਜਾਬੀ', 'Punjabi', 'pa-IN', null),
  L('ro', 'Română', 'Romanian', 'ro-RO', 'ro-RO'),
  L('so', 'Soomaali', 'Somali', null, null),
  L('sw', 'Kiswahili', 'Swahili', 'sw-KE', null),
  L('sv', 'Svenska', 'Swedish', 'sv-SE', 'sv-SE'),
  L('ta', 'தமிழ்', 'Tamil', 'ta-IN', 'ta-IN'),
  L('te', 'తెలుగు', 'Telugu', 'te-IN', 'te-IN'),
  L('th', 'ไทย', 'Thai', 'th-TH', 'th-TH'),
  L('ti', 'ትግርኛ', 'Tigrinya', null, null),
  L('tr', 'Türkçe', 'Turkish', 'tr-TR', 'tr-TR'),
  L('uk', 'Українська', 'Ukrainian', 'uk-UA', 'uk-UA'),
  L('ur', 'اردو', 'Urdu', 'ur-PK', null, { rtl: true }),
  L('yo', 'Yorùbá', 'Yoruba', null, null),
];

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code.toLowerCase(), l]));

/** The registry entry for a code, or null for a code we don't list. Case-insensitive. */
export function languageInfo(code: string | null | undefined): LanguageInfo | null {
  return code ? (BY_CODE.get(code.toLowerCase()) ?? null) : null;
}

/** Always an entry: unknown codes get a generic one (LTR, no speech, Intl tries the code itself). */
export function langInfo(code: string): LanguageInfo {
  return languageInfo(code) ?? { code, native: code, english: code, rtl: false, stt: null, tts: null, intl: code, shipped: false };
}

/** True when the language is written right to left (ar, he, fa, ur, ps). */
export const isRTL = (code: string) => langInfo(code).rtl;

/** The English name for AI prompts: "Answer in Vietnamese." */
export const aiLanguageName = (code: string) => langInfo(code).english;

/** Locale for Intl. Falls back to en-US when the runtime doesn't know the tag. */
export function intlLocale(code: string): string {
  const want = langInfo(code).intl;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([want]).length ? want : 'en-US';
  } catch {
    return 'en-US';
  }
}

/** Speech-recognition locale (falls back to English when the language has none). */
export const sttLocale = (code: string) => langInfo(code).stt ?? 'en-US';
/** Read-aloud locale (falls back to English when the phone has no voice for the language). */
export const ttsLocale = (code: string) => langInfo(code).tts ?? 'en-US';

/** The shape expo-localization's getLocales() returns (only the fields we read). */
export type DeviceLocale = { languageTag?: string | null; languageCode?: string | null; languageScriptCode?: string | null; regionCode?: string | null };

/**
 * The best registry language for the phone's preferred languages, or 'en'. Walks the list in order, so a
 * phone set to "Tagalog, then Spanish" gets Tagalog. Handles Chinese script and region (zh-TW → zh-Hant),
 * Filipino (fil → tl), Norwegian (no/nn → nb), Hebrew (iw → he), Cantonese and plain region tags (pt-BR → pt).
 */
export function matchDeviceLanguage(locales: DeviceLocale[] | null | undefined): string {
  for (const loc of locales ?? []) {
    const tag = (loc.languageTag ?? '').replace(/_/g, '-');
    const parts = tag.split('-');
    let code = (loc.languageCode ?? parts[0] ?? '').toLowerCase();
    if (!code) continue;
    const script = (loc.languageScriptCode ?? parts.find((p) => p.length === 4) ?? '').toLowerCase();
    const region = (loc.regionCode ?? parts.find((p, i) => i > 0 && (p.length === 2 || /^\d{3}$/.test(p))) ?? '').toUpperCase();
    if (code === 'zh') {
      if (script === 'hant' || (!script && ['TW', 'HK', 'MO'].includes(region))) return 'zh-Hant';
      return 'zh-Hans';
    }
    if (code === 'fil') code = 'tl';
    if (code === 'no' || code === 'nn') code = 'nb';
    if (code === 'iw') code = 'he';
    if (code === 'in') code = 'id';
    const hit = languageInfo(code);
    if (hit) return hit.code;
  }
  return 'en';
}

/** Search the list by native name, English name or code. Shipped languages first, then A–Z by English name. */
export function searchLanguages(query: string): LanguageInfo[] {
  const q = query.trim().toLowerCase();
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const fq = fold(q);
  const list = q ? LANGUAGES.filter((l) => fold(l.native).includes(fq) || fold(l.english).includes(fq) || l.code.toLowerCase().startsWith(q)) : LANGUAGES;
  return [...list.filter((l) => l.shipped), ...list.filter((l) => !l.shipped).sort((a, b) => a.english.localeCompare(b.english))];
}
