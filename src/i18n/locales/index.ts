/**
 * Full translation files, one per shipped language beyond the area files' en/es/ht: flat JSON
 * { "area.key": "text" }. See README.md in this folder. Loaded lazily, only for the language in use.
 *
 * Add a language: drop <code>.json here, add a line below, and mark it `shipped` in src/lib/languages.ts.
 */
const FILES: Record<string, () => Record<string, string>> = {
  'zh-Hans': () => require('./zh-Hans.json'),
  vi: () => require('./vi.json'),
  tl: () => require('./tl.json'),
  ar: () => require('./ar.json'),
  ko: () => require('./ko.json'),
  ru: () => require('./ru.json'),
  fr: () => require('./fr.json'),
  pt: () => require('./pt.json'),
};

const loaded = new Map<string, Record<string, string>>();

/** The shipped file for a language ({} when there is none or it is still empty). */
export function localeStrings(lang: string): Record<string, string> {
  let m = loaded.get(lang);
  if (!m) {
    try {
      m = FILES[lang]?.() ?? {};
    } catch {
      m = {};
    }
    loaded.set(lang, m);
  }
  return m;
}

/** Languages that have a file in this folder. */
export const LOCALE_FILES = Object.keys(FILES);
