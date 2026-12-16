/**
 * One shared fallback for private health names (Foundation: privacy).
 *
 * The lab catalog marks known sensitive tests (`sensitive: true`). A report line the catalog doesn't
 * know, a medicine or a condition has no flag, so this name check catches the rest: HIV and PrEP,
 * HIV medicines, opioid-use treatment, pregnancy, sexually spread infections, hepatitis and drug
 * screens, in English, Spanish and Haitian Creole.
 *
 * Use it TOGETHER with the catalog flag (`test?.sensitive || isSensitiveName(name)`), everywhere a
 * name could leave the private review screen: cloud AI, notifications, Home, sharing, read aloud.
 * Pure (no React Native): scripts/ai-selftest.ts checks it with bun.
 */

// Word starts (matched anywhere, accents removed, lowercase).
const STEMS = [
  // HIV and PrEP, and HIV medicines
  'pre-exposure',
  'antiretro',
  'biktarvy',
  'truvada',
  'descovy',
  'genvoya',
  'stribild',
  'odefsey',
  'complera',
  'atripla',
  'triumeq',
  'dovato',
  'juluca',
  'symtuza',
  'cabenuva',
  'apretude',
  'sunlenca',
  'yeztugo',
  'tivicay',
  'isentress',
  'prezista',
  'prezcobix',
  'emtricitabine',
  'tenofovir',
  'dolutegravir',
  'bictegravir',
  'cabotegravir',
  'lenacapavir',
  'raltegravir',
  'darunavir',
  'efavirenz',
  'rilpivirine',
  'abacavir',
  'lamivudine',
  'zidovudine',
  // Opioid-use treatment
  'buprenorphine',
  'suboxone',
  'subutex',
  'zubsolv',
  'sublocade',
  'brixadi',
  'naltrexone',
  'vivitrol',
  'methadone',
  'metadona',
  // Pregnancy
  'hcg',
  'pregnan',
  'prenatal',
  'antenatal',
  'gestational',
  'postpartum',
  'obstetric',
  'embaraz',
  'gwoses',
  'ansent',
  // Sexually spread infections
  'chlamydia',
  'clamidia',
  'klamidya',
  'gonorr',
  'gonore',
  'syphilis',
  'sifilis',
  'trich',
  'tricomon',
  'herpes',
  'hepatitis',
  'epatit',
  'papiloma',
  'hpv',
  'sexually transmitted',
  'transmision sexual',
  'transmitida sexual',
  'enfeksyon seksyel',
  // Drug screens
  'drug screen',
  'tox screen',
  'toxicolog',
  'cannabin',
  'marijuana',
  'opiat',
  'opioid',
  'fentanyl',
  'cocaine',
  'cocain',
  'kokayin',
  'amphet',
  'anfetamin',
  'methamphet',
  'deteccion de drogas',
  'prueba de drogas',
  'tes dwog',
];
// Short words that must stand alone ("hiv", not "archive").
const WORDS = ['hiv', 'vih', 'sida', 'aids', 'prep', 'arv', 'arvs', 'rpr', 'vdrl', 'thc', 'hsv', 'std', 'sti', 'stis', 'stds', 'ets', 'its', 'uds', 'mat'];
// "benzo" for benzodiazepines, but not benzonatate (a cough medicine) or benzoyl peroxide.
const BENZO = /benzo(?!nat|yl|ic|ate)/;

const strip = (s: string) =>
  ` ${String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\- ]+/g, ' ')} `;

const STEM_RE = new RegExp(STEMS.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'));
const WORD_RE = new RegExp(`[^a-z0-9](${WORDS.join('|')})[^a-z0-9]`);

/** True when a test, medicine or condition name is private health information. */
export function isSensitiveName(name: string | null | undefined): boolean {
  if (!name) return false;
  const t = strip(name);
  // "its" and "ets" (Spanish STI abbreviations) and "mat" are too common as plain words: only when upper case.
  const upper = ` ${String(name).replace(/[^A-Za-z0-9]+/g, ' ')} `;
  if (/ (ITS|ETS|MAT) /.test(upper)) return true;
  const w = t.match(WORD_RE)?.[1];
  if (w && w !== 'its' && w !== 'ets' && w !== 'mat') return true;
  return STEM_RE.test(t) || BENZO.test(t);
}
