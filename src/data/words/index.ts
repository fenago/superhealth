/**
 * Plain words for the data files, per language, without copying the medical data.
 *
 * src/data/engine.js, lab-catalog.ts and blood-types.ts keep ranges, ids and panels in one place, in English.
 * A translation is a flat JSON file per data file and language, keyed by stable id and field:
 *
 *   src/data/words/lab-catalog.vi.json   { "glucose.whatIs": "…", "glucose.ifHigh": "…", "glucose.ifLow": "…" }
 *   src/data/words/engine.es.json        { "<item id>.<field>": "…" }
 *
 * `dataWords('lab-catalog', lang, test.id, 'whatIs', test.whatIs)` returns the translation or the English.
 * Get the English to translate with `bun scripts/i18n-export.ts --data lab-catalog --out <file>`.
 * Add a file: put it here and add one line to FILES below (bundled lazily, only for the language in use).
 * Clinical wording: translations of ifHigh/ifLow need clinical-safety-reviewer sign-off like the English.
 */
type Words = Record<string, string>;

const FILES: Record<string, Record<string, () => Words>> = {
  "lab-catalog": {
    // vi: () => require('./lab-catalog.vi.json'),
  },
  engine: {},
};

const cache = new Map<string, Words>();

function wordsFor(file: string, lang: string): Words {
  const k = `${file}:${lang}`;
  let w = cache.get(k);
  if (!w) {
    try {
      w = FILES[file]?.[lang]?.() ?? {};
    } catch {
      w = {};
    }
    cache.set(k, w);
  }
  return w;
}

/** True when the data file has words for this language (so screens can drop their "shown in English" note). */
export const hasDataWords = (file: string, lang: string) =>
  lang === "en" || Object.keys(wordsFor(file, lang)).length > 0;

/** The words for `id.field` in `lang`, or the English passed in. */
export function dataWords(
  file: string,
  lang: string,
  id: string,
  field: string,
  english: string,
): string {
  if (lang === "en") return english;
  return wordsFor(file, lang)[`${id}.${field}`] || english;
}
