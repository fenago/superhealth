/**
 * Standard codes for a record, worked out on the phone with no network (graph-core.md §0d "standard codes").
 *
 * RxNorm for medicines, prescriptions and medicine allergies; LOINC for lab results and readings; ICD-10-CM and
 * SNOMED CT for conditions and symptoms (ICD-10 Z codes for family history); CVX for vaccines; NPI for doctors,
 * pharmacies and labs. A record can have several (blood pressure: the panel and both parts; a condition: ICD-10
 * and SNOMED).
 *
 * Where they come from, best first:
 * 1. 'saved': a code already on the row (medications.rxcui from a pill bottle or RxNav, lab_results.loinc from the
 *    report, care_contacts.npi from the NPI Registry), checked for shape (NPI check digit).
 * 2. 'dictionary': the bundled lists (data/codes.ts, lab-words-core.ts CATALOG_LOINC), by exact name only.
 * Never guessed: a name not in the lists stays uncoded, and so does a combination product or a vague form answer.
 *
 * Pure: used by repo/codes.ts (write time and the one-time backfill) and scripts/codes-selftest.ts.
 */
import { CONDITION_CODES, CVX_CODES, FAMILY_HISTORY_ICD10, FORM_CONDITION, RXNORM_IN, VITAL_LOINC } from '@/data/codes';
import { loincOf } from '@/lib/graph/integrity';
import { genericName, norm } from '@/lib/kb/vocab';

export type CodeSystem = 'rxnorm' | 'loinc' | 'icd10' | 'snomed' | 'cvx' | 'npi';
export type RecordCode = { system: CodeSystem; code: string; how: 'saved' | 'dictionary'; display?: string | null };
type Row = Record<string, any>;

/** The tables whose rows get codes (record_codes.entity_table). */
export const CODED_TABLES = ['medications', 'prescriptions', 'allergies', 'lab_results', 'vitals', 'conditions', 'vaccines', 'care_contacts'] as const;

const byName = <T extends { names: string[] }>(list: T[]) => {
  const m = new Map<string, T>();
  for (const x of list) for (const n of x.names) if (!m.has(norm(n))) m.set(norm(n), x);
  return m;
};
const COND = byName(CONDITION_CODES);
const FHX = byName(FAMILY_HISTORY_ICD10);
const VITAL = byName(VITAL_LOINC);
const RX = new Map(Object.entries(RXNORM_IN).map(([k, v]) => [norm(k), v]));

/** A label without what doesn't change its meaning: "(controlled)", "history of", "my". */
const tidy = (s: string) =>
  norm(String(s ?? '').replace(/\([^)]*\)/g, ' '))
    .replace(/^(my|history of|hx of|diagnosed with|known)\s+/, '')
    .replace(/\s+(controlled|well controlled|diagnosed)$/, '')
    .trim();

/** NPI: 10 digits with a Luhn check digit over "80840" + the first nine (CMS NPI standard). */
export function validNpi(v: unknown): boolean {
  const s = String(v ?? '').trim();
  if (!/^\d{10}$/.test(s)) return false;
  const digits = `80840${s.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === Number(s[9]);
}

/** A medicine name's RxNorm ingredient code: the longest leading phrase in the list, else the generic of a brand. */
export function rxnormOf(raw: string): { code: string; name: string } | null {
  const t = norm(raw);
  if (!t) return null;
  // A combination product ("hydrocodone / acetaminophen", "losartan-hctz") is not one ingredient: uncoded.
  if (/\s[/+]\s|\/|\+|\band\b/.test(String(raw)) || /-(hctz|hct)\b/i.test(String(raw))) return null;
  const ws = t.split(' ');
  for (let n = Math.min(3, ws.length); n >= 1; n--) {
    const p = ws.slice(0, n).join(' ');
    if (RX.has(p)) return { code: RX.get(p)!, name: p };
  }
  const g = norm(genericName(raw));
  return g && RX.has(g) ? { code: RX.get(g)!, name: g } : null;
}

/** A vaccine name's CVX: the most specific listed name found as whole words. */
export function cvxOf(name: string): { code: string; name: string } | null {
  const t = ` ${norm(String(name ?? '').replace(/\b(vaccine|vaccination|shot|dose|booster|vacuna|vaksen)\b/gi, ' '))} `;
  if (!t.trim()) return null;
  for (const x of CVX_CODES) for (const n of x.names) if (t.includes(` ${norm(n)} `)) return { code: x.cvx, name: n };
  return null;
}

/** A reading's LOINC codes, by its exact name ("Blood pressure", "Weight"); "Heart rate recovery" is not heart rate. */
export function vitalLoinc(name: string): string[] {
  const t = tidy(name).replace(/\s+(reading|at home|home|manual)$/, '');
  return VITAL.get(t)?.loinc ?? [];
}

/** A condition label's ICD-10-CM and SNOMED codes (family history: the Z code). */
export function conditionCodes(r: Row): RecordCode[] {
  const out: RecordCode[] = [];
  const label = tidy(r.label ?? '');
  const form = typeof r.code === 'string' ? r.code : '';
  if (r.category === 'family_history') {
    const hit = FHX.get(label) ?? (form ? FHX.get(form) : undefined);
    if (hit) out.push({ system: 'icd10', code: hit.icd10, how: 'dictionary', display: label || form });
    return out;
  }
  if (r.category && !['condition', 'symptom', 'other'].includes(String(r.category))) return out;
  // An ICD-10-CM code saved with the record (a health-record import) says more than its label: kept as it is.
  const saved = /^[A-TV-Z]\d[0-9A-Z](\.[0-9A-Z]{1,4})?$/i.test(form) ? form.toUpperCase() : null;
  if (saved) out.push({ system: 'icd10', code: saved, how: 'saved', display: label });
  const hit = COND.get(label) ?? (form && FORM_CONDITION[form] ? COND.get(norm(FORM_CONDITION[form])) : undefined);
  if (!hit) return out;
  if (hit.icd10 && !saved) out.push({ system: 'icd10', code: hit.icd10, how: 'dictionary', display: label });
  if (hit.snomed) out.push({ system: 'snomed', code: hit.snomed, how: 'dictionary', display: label });
  return out;
}

/** Every standard code for one row of a coded table. Rows that were merged into another get none. */
export function codesFor(table: string, r: Row | null | undefined): RecordCode[] {
  if (!r || r.merged_into) return [];
  const out: RecordCode[] = [];
  const add = (system: CodeSystem, code: string | null | undefined, how: RecordCode['how'], display?: string | null) => {
    if (code && !out.some((c) => c.system === system && c.code === code)) out.push({ system, code: String(code), how, display: display ?? null });
  };
  switch (table) {
    case 'medications':
    case 'prescriptions': {
      const name = String((table === 'medications' ? r.display || r.raw_text : r.drug_text) ?? '');
      if (r.rxcui && /^\d{1,8}$/.test(String(r.rxcui))) add('rxnorm', String(r.rxcui), 'saved', name);
      const hit = rxnormOf(name);
      if (hit) add('rxnorm', hit.code, 'dictionary', hit.name);
      break;
    }
    case 'allergies': {
      if (r.rxcui && /^\d{1,8}$/.test(String(r.rxcui))) add('rxnorm', String(r.rxcui), 'saved', r.substance);
      // Only a medicine allergy has an RxNorm code (a food or pollen never matches the medicine list).
      const hit = r.category && r.category !== 'drug' ? null : rxnormOf(String(r.substance ?? '').replace(/\ballerg(y|ies|ic)\b/gi, ''));
      if (hit) add('rxnorm', hit.code, 'dictionary', hit.name);
      break;
    }
    case 'lab_results': {
      if (r.loinc && /^\d{1,7}-\d$/.test(String(r.loinc))) add('loinc', String(r.loinc), 'saved', r.name);
      else {
        const l = loincOf({ id: '', ...r, loinc: null }); // a typed code that isn't a LOINC: match by the test instead
        if (l && /^\d{1,7}-\d$/.test(l)) add('loinc', l, 'dictionary', r.name ?? r.test_key);
      }
      break;
    }
    case 'vitals':
      for (const c of vitalLoinc(String(r.name ?? ''))) add('loinc', c, 'dictionary', r.name);
      break;
    case 'conditions':
      for (const c of conditionCodes(r)) add(c.system, c.code, c.how, c.display);
      break;
    case 'vaccines': {
      const hit = cvxOf(String(r.name ?? ''));
      if (hit) add('cvx', hit.code, 'dictionary', hit.name);
      break;
    }
    case 'care_contacts':
      if (validNpi(r.npi)) add('npi', String(r.npi).trim(), 'saved', r.name);
      break;
  }
  return out;
}

/** The record kinds the graph health numbers count as "could have a code". */
export const isCodable = (table: string, r: Row) => {
  if (!(CODED_TABLES as readonly string[]).includes(table) || r.merged_into) return false;
  if (table === 'conditions') return ['condition', 'symptom', 'family_history', 'other'].includes(String(r.category ?? 'condition'));
  if (table === 'care_contacts') return ['doctor', 'pharmacy', 'lab', 'clinic'].includes(String(r.kind));
  return true;
};
