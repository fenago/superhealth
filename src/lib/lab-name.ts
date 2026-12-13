import { matchTest, type LabTest } from '@/data/lab-catalog';

/**
 * Lab test names as people say them ("my A1c", "cholesterol", "vitamin D", "hep C test") → the app's
 * test key. Pure.
 *
 * The lab catalog (src/data/lab-catalog.ts, its names and aliases) decides first: a catalog test with
 * an engine id gives that id (the same key a report import stores, so a said A1c and a printed one
 * are one series). Everyday words the catalog doesn't hold ("bad cholesterol", Spanish and Creole
 * names, "hep C") use the short list below, which keeps the keys saved by earlier builds.
 *
 * Returns null when the name isn't known; callers then keep the name as said (labKeyOrSlug).
 */
const ALIASES: [string, RegExp][] = [
  ['a1c', /^(hb\s*a1c|hemoglobin a1c|a1c|glycated hemoglobin|glyco\w* hemoglobin|hemoglobina (a1c|glicosilada)|az[uú]car promedio)$/],
  ['glu', /^((fasting )?(blood )?(glucose|sugar)|glucosa|az[uú]car( en (la )?sangre)?|sik( nan san)?)$/],
  ['ldl', /^(ldl|ldl[- ]?c|ldl cholesterol|bad cholesterol|colesterol (malo|ldl)|ldl chol calc.*)$/],
  ['hdl', /^(hdl|hdl[- ]?c|hdl cholesterol|good cholesterol|colesterol (bueno|hdl))$/],
  ['chol', /^((total )?cholesterol|colesterol( total)?|kolestewòl)$/],
  ['tg', /^(triglycerides?|trigs?|triglic[eé]ridos?|trigliserid)$/],
  ['apob', /^(apo\s*b|apolipoprotein b)$/],
  ['lpa', /^(lp\s*\(?a\)?|lipoprotein\s*\(?a\)?)$/],
  ['crp', /^((hs[- ]?)?crp|c[- ]reactive protein|prote[ií]na c reactiva)$/],
  ['tt', /^((total )?testosterone|testosterona)$/],
  ['psa', /^(psa|prostate specific antigen)$/],
  ['vitd', /^(vitamin d|vit d|25[- ]?oh(?: vitamin)? d|vitamina d|vitamin d3)$/],
  ['egfr', /^(e?gfr|kidney function|filtrado glomerular)$/],
  ['creat', /^(creatinine|creatinina)$/],
  ['tsh', /^(tsh|thyroid( test)?|tiroides)$/],
  ['hgb', /^(hemoglobin|hgb|hb|hemoglobina)$/],
  ['ferritin', /^(ferritin|ferritina)$/],
  ['b12', /^(b12|vitamin b12|vitamina b12)$/],
  ['alt', /^(alt|sgpt)$/],
  ['ast', /^(ast|sgot)$/],
  ['potassium', /^(potassium|k|potasio)$/],
  ['sodium', /^(sodium|na|sodio)$/],
  ['uacr', /^(uacr|urine albumin|microalbumin|albumin[- ]creatinine ratio)$/],
  ['hcv', /^(hep(atitis)? c( antibody| test)?|hcv( antibody)?)$/],
  ['hbv', /^(hep(atitis)? b( surface antigen| test)?|hbsag)$/],
  ['hiv', /^(hiv( test)?|vih)$/],
  ['inr', /^(inr|pt\/inr)$/],
  ['platelets', /^(platelets?|plaquetas)$/],
  ['wbc', /^(wbc|white (blood )?count|white blood cells|gl[oó]bulos blancos)$/],
];

const clean = (name: string) =>
  String(name ?? '')
    .toLowerCase()
    .replace(/^(my|mi|mis|the|el|la|nivel de|level of|levels?)\s+/g, '')
    .replace(/\s+(level|levels|test|result|results|number|nivel|count)$/g, '')
    .replace(/[^a-z0-9áéíóúñèò()\/ -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Everyday words → a catalog name, for words the catalog's aliases don't hold. */
const SPOKEN: [RegExp, string][] = [
  [/^(bad cholesterol|colesterol malo)$/, 'LDL Cholesterol'],
  [/^(good cholesterol|colesterol bueno)$/, 'HDL Cholesterol'],
  [/^(a1c|hb ?a1c|az[uú]car promedio|hemoglobina (a1c|glicosilada))$/, 'Hemoglobin A1c'],
];

/** The catalog test for a name as said, or null. */
export function matchLabTest(name: string): LabTest | null {
  const s = clean(name);
  if (!s) return null;
  for (const [re, n] of SPOKEN) if (re.test(s)) return matchTest(n);
  return matchTest(s) ?? matchTest(name);
}

export function matchLabName(name: string): string | null {
  const s = clean(name);
  if (!s) return null;
  const t = matchLabTest(name);
  if (t?.engine && t.specimen === 'blood') return t.engine;
  for (const [key, re] of ALIASES) if (re.test(s)) return key;
  return null;
}

/** The test key to store: the known key, or the name as said made into a short key ("said:hep b core"). */
export function labKeyOrSlug(name: string): string {
  return matchLabName(name) ?? `said:${clean(name).slice(0, 40)}`;
}
