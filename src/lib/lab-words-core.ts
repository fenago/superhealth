/**
 * Lab and prevention words (Labs promise, build 30 rows 12–15). The pure half: URL builders, parsers,
 * the privacy gates and the cache rules. No React Native, no storage, no fetch, so
 * scripts/build30-labs-selftest.ts checks all of it with bun. The phone half is lab-words.ts.
 *
 * - MedlinePlus Connect (NLM): plain-language pages for a lab test (LOINC) or a condition (ICD-10-CM),
 *   in English or Spanish. Only the bare code is sent. Cached on the phone forever.
 * - NLM Clinical Tables: autocomplete for a condition, a lab test or a medicine. Only the letters typed
 *   are sent, and never when they spell a private test or medicine (HIV, pregnancy, STI, drug screen).
 * - MyHealthfinder (HHS / ODPHP): screenings and shots recommended for an age and sex. Nothing else.
 *   Cached for a month.
 * - USPSTF Prevention TaskForce: the official recommendation and its grade. Needs a free key the
 *   owner signs up for; read from the Keychain or optional config, never written in code. No key:
 *   the feature is simply not shown.
 *
 * Every result carries its source and the date it was checked, so the AI can cite it.
 */
import { isSensitiveName } from '@/lib/sensitive';

/* ---------------------------------- sources ---------------------------------- */

export const SOURCES = {
  medline: { name: 'MedlinePlus (U.S. National Library of Medicine)', short: 'MedlinePlus', url: 'https://medlineplus.gov/' },
  clinical: { name: 'NLM Clinical Tables (U.S. National Library of Medicine)', short: 'NLM Clinical Tables', url: 'https://clinicaltables.nlm.nih.gov/' },
  healthfinder: { name: 'MyHealthfinder (U.S. Department of Health and Human Services)', short: 'MyHealthfinder', url: 'https://odphp.health.gov/myhealthfinder' },
  uspstf: { name: 'U.S. Preventive Services Task Force', short: 'USPSTF', url: 'https://www.uspreventiveservicestaskforce.org/' },
} as const;
export type SourceId = keyof typeof SOURCES;

/** What every tool result carries, so the AI says where a fact came from and when. */
export type Cited = { source: string; checked: string };
export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const cite = (id: SourceId, checkedAt: number): Cited => ({ source: SOURCES[id].name, checked: isoDay(checkedAt) });

/** MedlinePlus and MyHealthfinder speak English and Spanish. Anything else reads the English page. */
export const pageLang = (lang: string | null | undefined): 'en' | 'es' => (String(lang ?? '').toLowerCase().split(/[-_]/)[0] === 'es' ? 'es' : 'en');

/* ---------------------------------- codes ---------------------------------- */

export type CodeSystem = 'loinc' | 'icd10';
export type Code = { system: CodeSystem; code: string };

const LOINC_RE = /^\d{1,7}-\d$/;
const ICD10_RE = /^[A-TV-Z]\d[0-9A-Z](\.[0-9A-Z]{1,4})?$/;

/** A clean code, or null. Anything that isn't exactly a code never leaves the phone. */
export function cleanCode(c: Partial<Code> | null | undefined): Code | null {
  if (!c?.system || !c.code) return null;
  const code = String(c.code).trim().toUpperCase();
  if (c.system === 'loinc' && LOINC_RE.test(code)) return { system: 'loinc', code };
  if (c.system === 'icd10' && ICD10_RE.test(code)) return { system: 'icd10', code };
  return null;
}

/**
 * Private codes: HIV, sexually spread infections, hepatitis, pregnancy and drug use. Their bare code may
 * be looked up (never anything else), and they never go to a cloud AI, Home or notifications.
 */
const SENSITIVE_LOINC = new Set(['56888-1', '20507-0', '5196-1', '13955-0', '43180-9', '21198-7', '2106-3', '80360-1', '70167-2', '10524-7', '21440-3', '19659-2']);
const SENSITIVE_ICD10 = /^(A5\d|A6[0-4]|B1[5-9]|B2[0-4]|Z21|R75|Z11\.[34]|Z20\.[26]|Z71\.7|Z72\.5|O\d|Z3[2-9]|Z3A|F1[1-9])/;
export function isSensitiveCode(c: Partial<Code> | null | undefined): boolean {
  const k = cleanCode(c);
  if (!k) return false;
  return k.system === 'loinc' ? SENSITIVE_LOINC.has(k.code) : SENSITIVE_ICD10.test(k.code);
}

/**
 * LOINC codes for the bundled lab catalog (data/lab-catalog.ts ids). Each one was checked against the
 * NLM LOINC table (clinicaltables.nlm.nih.gov) on 2026-12-13. A test without a code here simply shows
 * no MedlinePlus page.
 */
export const CATALOG_LOINC: Record<string, string> = {
  'white-blood-cells': '6690-2', 'red-blood-cells': '789-8', hemoglobin: '718-7', hematocrit: '4544-3', mcv: '787-2', mch: '785-6', mchc: '786-4', rdw: '788-0',
  platelets: '777-3', mpv: '32623-1', neutrophils: '751-8', lymphocytes: '731-0', monocytes: '742-7', eosinophils: '711-2', basophils: '704-7', 'immature-granulocytes': '51584-1',
  glucose: '2345-7', bun: '3094-0', creatinine: '2160-0', egfr: '33914-3', 'bun-creatinine-ratio': '3097-3', sodium: '2951-2', potassium: '2823-3', chloride: '2075-0',
  'carbon-dioxide': '2028-9', calcium: '17861-6', 'total-protein': '2885-2', albumin: '1751-7', globulin: '10834-0', 'a-g-ratio': '1759-0', 'bilirubin-total': '1975-2',
  'alkaline-phosphatase': '6768-6', ast: '1920-8', alt: '1742-6', 'total-cholesterol': '2093-3', triglycerides: '2571-8', 'hdl-cholesterol': '2085-9', 'ldl-cholesterol': '13457-7',
  'vldl-cholesterol': '13458-5', 'non-hdl-cholesterol': '43396-1', 'cholesterol-hdl-ratio': '9830-1', 'apolipoprotein-b': '1884-6', 'lipoprotein-a': '43583-4', 'hs-crp': '30522-7',
  homocysteine: '13965-9', troponin: '89579-7', 'bnp-nt-probnp': '33762-6', 'hemoglobin-a1c': '4548-4', 'estimated-average-glucose': '27353-2', 'insulin-fasting': '20448-7',
  'c-peptide': '1986-9', tsh: '3016-3', 'free-t4': '3024-7', 'free-t3': '3051-0', 'total-t4': '3026-2', 'tpo-antibodies': '8099-4', 'thyroglobulin-antibodies': '8098-6',
  'iron-serum': '2498-4', tibc: '2500-7', uibc: '2501-5', 'iron-saturation': '2502-3', ferritin: '2276-4', 'vitamin-d-25-hydroxy': '62292-8', 'vitamin-b12': '2132-9', folate: '2284-8',
  magnesium: '19123-9', phosphorus: '2777-1', 'bilirubin-direct': '1968-7', ggt: '2324-2', 'uric-acid': '3084-1', amylase: '1798-8', lipase: '3040-3', 'testosterone-total': '2986-8',
  'testosterone-free': '2991-8', shbg: '13967-5', estradiol: '2243-4', lh: '10501-5', fsh: '15067-2', prolactin: '2842-3', psa: '2857-1', progesterone: '2839-9', 'dhea-sulfate': '2191-5',
  'hcg-quantitative': '21198-7', 'cortisol-am': '2143-6', crp: '1988-5', esr: '4537-7', ana: '8061-4', 'rheumatoid-factor': '11572-5', pt: '5902-2', inr: '6301-6', ptt: '3173-2',
  fibrinogen: '3255-7', 'd-dimer': '48065-7', 'hiv-1-2-antigen-antibody': '56888-1', syphilis: '20507-0', 'hepatitis-b-surface-antigen': '5196-1', 'hepatitis-b-surface-antibody': '16935-9',
  'hepatitis-c-antibody': '13955-0', herpes: '43180-9', 'hepatitis-a-antibody': '13951-9', 'blood-type': '882-1', 'ige-total': '19113-0', 'lead-blood': '5671-3',
  'u-color': '5778-6', 'u-appearance': '5767-9', 'u-specific-gravity': '5811-5', 'u-ph': '5803-2', 'u-protein': '2888-6', 'u-glucose': '2350-7', 'u-ketones': '2514-8', 'u-blood': '5794-3',
  'u-bilirubin': '5770-3', 'u-urobilinogen': '5818-0', 'u-nitrite': '5802-4', 'u-leukocyte-esterase': '5799-2', 'u-wbc': '5821-4', 'u-rbc': '13945-1', 'u-epithelial-cells': '11277-1',
  'u-casts': '9842-6', 'u-bacteria': '25145-4', 'u-yeast': '5822-2', 'u-mucus': '8247-9', 'u-urine-albumin-creatinine-ratio': '9318-7', 'u-urine-culture': '630-4',
  'u-urine-pregnancy-test': '2106-3', 'u-24-hour-urine-protein': '2889-4', 'u-chlamydia-gonorrhea': '80360-1', 'u-trichomonas': '70167-2', 'st-fit': '29771-3',
  'st-stool-dna-test': '77353-1', 'st-h-pylori-stool-antigen': '17780-8', 'st-stool-culture-gi-pathogen-panel': '625-4', 'st-c-difficile-toxin': '34713-8', 'st-ova-parasites': '10704-5',
  'st-calprotectin': '38445-3', 'sw-rapid-strep-test': '78012-2', 'sw-influenza-a-b': '80382-5', 'sw-covid-19': '94500-6', 'sw-rsv': '40988-8', 'sw-pap-test': '10524-7',
  'sw-hpv-test': '21440-3', 'u-creatinine': '2161-8', 'u-albumin': '14957-5',
};

/** LOINC panel codes for the orderable tests (data/lab-tests.ts ids). STI has no single code. */
export const ORDERABLE_LOINC: Record<string, string> = {
  a1c: '4548-4',
  lipid: '24331-1',
  cmp: '24323-8',
  cbc: '58410-2',
  tsh: '3016-3',
  vitd: '62292-8',
  b12: '2132-9',
  urine: '24356-8',
  pregnancy: '2106-3',
};

export const loincFor = (catalogId: string | null | undefined): Code | null => (catalogId && CATALOG_LOINC[catalogId] ? { system: 'loinc', code: CATALOG_LOINC[catalogId] } : null);

/* ---------------------------------- MedlinePlus Connect ---------------------------------- */

const CS: Record<CodeSystem, string> = { loinc: '2.16.840.1.113883.6.1', icd10: '2.16.840.1.113883.6.90' };

/** The request: the code system, the code and the language. Nothing else. */
export function medlineUrl(code: Code, lang: string): string | null {
  const c = cleanCode(code);
  if (!c) return null;
  const q = [`mainSearchCriteria.v.cs=${CS[c.system]}`, `mainSearchCriteria.v.c=${encodeURIComponent(c.code)}`, 'knowledgeResponseType=application/json'];
  if (pageLang(lang) === 'es') q.push('informationRecipient.languageCode.c=es');
  return `https://connect.medlineplus.gov/service?${q.join('&')}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** MedlinePlus summaries are HTML: keep paragraphs and list items as plain lines. */
export function htmlToText(html: string): string {
  return String(html ?? '')
    .replace(/<\s*(br|\/p|\/li|\/h\d|\/ul|\/ol)\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (ENTITIES[e.toLowerCase()]) return ENTITIES[e.toLowerCase()];
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return m;
    })
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export type MedlinePage = { title: string; url: string; summary: string };
export type MedlineResult = Cited & { code: Code; lang: 'en' | 'es'; pages: MedlinePage[] };

/** MedlinePlus Connect JSON → pages. Only medlineplus.gov links are kept. */
export function parseMedline(j: any): MedlinePage[] {
  const entries: any[] = Array.isArray(j?.feed?.entry) ? j.feed.entry : [];
  const out: MedlinePage[] = [];
  for (const e of entries) {
    const title = htmlToText(e?.title?._value ?? '');
    const link = (Array.isArray(e?.link) ? e.link : []).map((l: any) => String(l?.href ?? '')).find((h: string) => /^https:\/\/([a-z0-9-]+\.)*medlineplus\.gov\//i.test(h));
    if (!title || !link) continue;
    out.push({ title, url: link.replace(/[?&]utm_[^&]+/g, '').replace(/\?$/, ''), summary: htmlToText(e?.summary?._value ?? '').slice(0, 2400) });
  }
  return out.slice(0, 3);
}

/** The first few lines of a page, for a short card (full page one tap away). */
export function shortSummary(summary: string, maxChars = 420): string {
  const lines = summary.split('\n').filter((l) => !/\?$/.test(l) || l.length > 80);
  let out = '';
  for (const l of lines) {
    if ((out + l).length > maxChars && out) break;
    out += (out ? '\n' : '') + l;
  }
  if (out.length <= maxChars) return out;
  // Too long: end at the last full sentence that fits, else cut with "…".
  const cut = out.slice(0, maxChars);
  const dot = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  return dot > maxChars / 3 ? cut.slice(0, dot + 1) : `${cut.slice(0, maxChars - 1).trimEnd()}…`;
}

/** Cache key: one per code and language, kept forever. */
export const medlineKey = (c: Code, lang: string) => `hsl-mlc:${c.system}:${c.code}:${pageLang(lang)}`;

/* ---------------------------------- Clinical Tables autocomplete ---------------------------------- */

export type SuggestKind = 'condition' | 'lab' | 'medicine';
export type Suggestion = { label: string; kind: SuggestKind; icd10?: string; loinc?: string; rxcui?: string };

/**
 * The letters to send, or null: too short, too long, or they spell something private
 * (then only the phone's own list is used).
 */
export function suggestQuery(typed: string): string | null {
  const t = String(typed ?? '')
    .replace(/[^\p{L}\p{N} .'\-/]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length < 2 || t.length > 60) return null;
  if (isSensitiveName(t)) return null;
  // Digits that look like a date, phone or ID are never sent.
  if (/\d{4,}/.test(t)) return null;
  return t.toLowerCase();
}

export function suggestUrl(kind: SuggestKind, q: string, max = 7): string {
  const terms = encodeURIComponent(q);
  if (kind === 'condition') return `https://clinicaltables.nlm.nih.gov/api/conditions/v3/search?terms=${terms}&maxList=${max}&df=consumer_name&ef=icd10cm_codes`;
  if (kind === 'lab') return `https://clinicaltables.nlm.nih.gov/api/loinc_items/v3/search?terms=${terms}&maxList=${max}&type=question&df=LONG_COMMON_NAME&ef=LOINC_NUM`;
  return `https://clinicaltables.nlm.nih.gov/api/rxterms/v3/search?terms=${terms}&maxList=${max}&ef=RXCUIS`;
}

/** Clinical Tables answer: [total, codes, extra fields, display rows]. Private names are dropped. */
export function parseSuggest(kind: SuggestKind, j: any): Suggestion[] {
  if (!Array.isArray(j) || !Array.isArray(j[3])) return [];
  const codes: string[] = Array.isArray(j[1]) ? j[1].map(String) : [];
  const ef = j[2] && typeof j[2] === 'object' ? j[2] : {};
  const out: Suggestion[] = [];
  j[3].forEach((row: unknown, i: number) => {
    const label = (Array.isArray(row) ? row : [row]).map((x) => String(x ?? '')).join(' ').replace(/\s+/g, ' ').trim();
    if (!label || isSensitiveName(label)) return;
    if (kind === 'condition') {
      const icd = String(ef.icd10cm_codes?.[i] ?? '').split(',')[0].trim().toUpperCase();
      const c = cleanCode({ system: 'icd10', code: icd });
      if (c && isSensitiveCode(c)) return;
      out.push({ label, kind, icd10: c?.code });
    } else if (kind === 'lab') {
      const c = cleanCode({ system: 'loinc', code: String(ef.LOINC_NUM?.[i] ?? codes[i] ?? '') });
      if (c && isSensitiveCode(c)) return;
      out.push({ label, kind, loinc: c?.code });
    } else {
      const rx = (ef.RXCUIS?.[i] ?? [])[0];
      out.push({ label, kind, rxcui: rx && /^\d{1,9}$/.test(String(rx)) ? String(rx) : undefined });
    }
  });
  const seen = new Set<string>();
  return out.filter((s) => (seen.has(s.label.toLowerCase()) ? false : (seen.add(s.label.toLowerCase()), true)));
}

/* ---------------------------------- MyHealthfinder ---------------------------------- */

export type Sex = 'M' | 'F';
export type PreventionKind = 'screening' | 'concern' | 'risk' | 'other';
export type PreventionItem = {
  /** MyHealthfinder topic id: the same in English and Spanish. */
  id: string;
  title: string;
  kind: PreventionKind;
  url: string;
  /** HIV, STI, hepatitis, pregnancy, drug use: never on Home, in notifications, the weekly actions or cloud AI. */
  sensitive: boolean;
  /** A home test from the drugstore that does this (data/home-tests.ts id). */
  homeTest?: string;
  /** An orderable lab test (data/lab-tests.ts id) that does this. */
  labTest?: string;
};
export type PreventionResult = Cited & { age: number; sex: Sex; lang: 'en' | 'es'; heading: string; items: PreventionItem[] };

/** Age is sent as a whole number (0–120) and sex as male or female. Nothing else. */
export function healthfinderUrl(age: number, sex: Sex, lang: string): string | null {
  const a = Math.floor(Number(age));
  if (!Number.isFinite(a) || a < 0 || a > 120 || (sex !== 'M' && sex !== 'F')) return null;
  return `https://odphp.health.gov/myhealthfinder/api/v4/myhealthfinder.json?lang=${pageLang(lang)}&age=${a}&sex=${sex === 'F' ? 'female' : 'male'}`;
}

/** MyHealthfinder topics that link to a test the person can get from the app. Ids are language-independent. */
export const TOPIC_TESTS: Record<string, { homeTest?: string; labTest?: string }> = {
  '538': { homeTest: 'fit' }, // colorectal cancer screening → FIT kit
  '30536': { homeTest: 'a1c', labTest: 'a1c' }, // type 2 diabetes
  '30564': { homeTest: 'hiv' }, // HIV screening (private)
  '30594': { labTest: 'lipid' }, // heart attack and stroke risk → cholesterol
};
// HIV, hepatitis, syphilis, chlamydia, birth control, pregnancy, drug and alcohol use, relationship violence, TB.
const SENSITIVE_TOPICS = new Set(['30564', '30565', '30575', '30612', '350', '30538', '327', '33303', '30558', '30537', '30609']);
const KIND: Record<string, PreventionKind> = { 'screenings/visits/vaccines': 'screening', 'concerned about': 'concern', 'at risk for': 'risk' };

export function parseHealthfinder(j: any): { heading: string; items: PreventionItem[] } {
  const r = j?.Result;
  const list: any[] = r?.Resources?.All?.Resource ?? r?.Resources?.all?.Resource ?? [];
  const items: PreventionItem[] = [];
  for (const x of Array.isArray(list) ? list : []) {
    const id = String(x?.Id ?? '').trim();
    const title = htmlToText(String(x?.MyHFTitle ?? x?.Title ?? ''));
    const url = String(x?.AccessibleVersion ?? '');
    if (!id || !title || !/^https:\/\/([a-z0-9-]+\.)*health\.gov\//i.test(url)) continue;
    const kind = KIND[String(x?.MyHFCategory ?? '').trim().toLowerCase()] ?? 'other';
    const sensitive = SENSITIVE_TOPICS.has(id) || isSensitiveName(title) || isSensitiveName(String(x?.Categories ?? ''));
    items.push({ id, title, kind, url, sensitive, ...TOPIC_TESTS[id] });
  }
  return { heading: htmlToText(String(r?.MyHFHeading ?? '')), items };
}

export const healthfinderKey = (age: number, sex: Sex, lang: string) => `hsl-hf:${Math.floor(age)}:${sex}:${pageLang(lang)}`;

/* ---------------------------------- USPSTF ---------------------------------- */

export type UspstfFlags = { age: number; sex: Sex; pregnant?: boolean; tobacco?: boolean };
export type UspstfRec = { title: string; grade: string; text: string; often?: string };
export type UspstfResult = Cited & { recs: UspstfRec[] };

/** A key looks like letters and digits. Anything else is treated as no key. */
export const validKey = (k: string | null | undefined): k is string => !!k && /^[A-Za-z0-9_-]{8,128}$/.test(k.trim());

export function uspstfUrl(key: string, f: UspstfFlags): string | null {
  if (!validKey(key)) return null;
  const a = Math.floor(Number(f.age));
  if (!Number.isFinite(a) || a < 0 || a > 120 || (f.sex !== 'M' && f.sex !== 'F')) return null;
  const q = [`key=${encodeURIComponent(key.trim())}`, `age=${a}`, `sex=${f.sex === 'F' ? 'Female' : 'Male'}`];
  if (f.pregnant != null) q.push(`pregnant=${f.pregnant ? 'Y' : 'N'}`);
  if (f.tobacco != null) q.push(`tobacco=${f.tobacco ? 'Y' : 'N'}`);
  return `https://data.uspreventiveservicestaskforce.org/api/json?${q.join('&')}`;
}

/** Only grade A and B recommendations (the ones to do), and none from the "no key" warning reply. */
export function parseUspstf(j: any): UspstfRec[] {
  if (!j || j.apiKeyWarning) return [];
  const list: any[] = Array.isArray(j.specificRecommendations) ? j.specificRecommendations : [];
  const out: UspstfRec[] = [];
  for (const r of list) {
    const grade = String(r?.grade ?? '').trim().toUpperCase();
    const title = htmlToText(String(r?.title ?? ''));
    if (!title || !/^[AB]$/.test(grade) || title.startsWith('!')) continue;
    out.push({ title, grade, text: htmlToText(String(r?.text ?? '')).slice(0, 600), often: htmlToText(String(r?.servFreq ?? '')).slice(0, 200) || undefined });
  }
  return out.slice(0, 20);
}

/** Never let a key reach a log or an error message. */
export const redactKey = (s: string) => s.replace(/([?&]key=)[^&]+/g, '$1•••');

/* ---------------------------------- caching ---------------------------------- */

export const MONTH_MS = 30 * 86_400_000;
export type Cached<T> = { at: number; data: T };
export const isFresh = (c: Cached<unknown> | null | undefined, now: number, ttl: number | null) => !!c && typeof c.at === 'number' && (ttl == null || now - c.at < ttl);

/* ---------------------------------- the AI ---------------------------------- */

/**
 * What a tool may hand the AI. A cloud AI (the person's own Google or Anthropic key) never gets a
 * private test's explanation or a private prevention topic.
 */
export function forAI<T extends { sensitive?: boolean }>(items: T[], cloud: boolean): T[] {
  return cloud ? items.filter((x) => !x.sensitive) : items;
}
