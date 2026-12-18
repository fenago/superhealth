/**
 * Hospital records (FHIR R4) into the person's graph (version 2, Phase 6; docs/v2-plan.md).
 *
 * Hospitals and patient portals hand records out as FHIR: a Bundle file from a portal's "download my
 * record", or the resources Apple Health Records and Health Connect's medical records give an app.
 * This turns them into rows for the app's own tables, each with where it came from:
 * `source_ref` = 'fhir:<ResourceType>/<id>' (or a hash of the resource when it has no id), so the
 * same record never comes in twice and the walk can say "from your hospital record".
 *
 * - Lab results, vitals, medicines, conditions, allergies, shots and procedures. Anything else is skipped.
 * - Nothing is guessed: a value, name or date the record doesn't hold stays empty.
 * - Private results (HIV, STDs, pregnancy, drug screens; by LOINC/ICD-10 code or by name) are marked
 *   sensitive, so they never go to a cloud AI, Home or notifications.
 * - Meaning, not just shape (docs/architecture/uscdi-gap.md §3, F1-F4):
 *   F1 "No known allergies / problems / medicines" is a "none known" answer (`none`), never a row.
 *   F2 a medicine not taken, cancelled, a draft or a "do not take" order is skipped; stopped stays stopped.
 *   F3 a provisional / differential / unconfirmed diagnosis is 'suspected', never active; refuted is dropped.
 *   F4 smoking status, PHQ / GAD scores and social-needs answers are facts about the person (a conditions
 *   row, category 'about'), not lab results; all but smoking are private. Single PHQ / GAD questions
 *   are skipped (the score is kept). Build 50 moves these to their own tables (uscdi-gap.md §5.2-5.5).
 * Pure: scripts/graph-records-selftest.ts checks it with bun.
 */
import { isSensitiveCode } from '@/lib/lab-words-core';
import { isSensitiveName } from '@/lib/sensitive';

type J = Record<string, any>;

/** A lab line in the same shape a photographed report gives (lab-import.ts ReviewRow), ready for cleanRow. */
export type FhirLab = { name: string; value: string; unit: string; range: string; flag: string; panel: string; observed_on: string | null; loinc: string | null };
export type FhirVital = { name: string; value_text: string; unit: string | null; measured_on: string | null; measured_at: number | null };
export type FhirMed = { raw_text: string; display: string; rxcui: string | null; sig: string | null; started_on: string | null; stopped_on: string | null; taking: 'yes' | 'no' | null; /** The record gives the time it was taken (not only the day an order was written). */ start_stated?: boolean };
/** `category: 'about'` is a fact about the person (smoking, a screening score), not a diagnosis (F4). */
export type FhirCondition = { label: string; code: string | null; since: string | null; clinical_status: 'active' | 'resolved' | 'suspected' | null; category?: 'about' };
export type FhirAllergy = { substance: string; reaction: string | null; severity: 'mild' | 'moderate' | 'severe' | null };
export type FhirVaccine = { name: string; given_on: string | null; place?: string | null };
export type FhirProcedure = { name: string; done_on: string | null; facility?: string | null; reason?: string | null };

export type FhirItem =
  | { table: 'lab_results'; ref: string; sensitive: boolean; data: FhirLab }
  | { table: 'vitals'; ref: string; sensitive: false; data: FhirVital }
  | { table: 'medications'; ref: string; sensitive: boolean; data: FhirMed }
  | { table: 'conditions'; ref: string; sensitive: boolean; data: FhirCondition }
  | { table: 'allergies'; ref: string; sensitive: false; data: FhirAllergy }
  | { table: 'vaccines'; ref: string; sensitive: false; data: FhirVaccine }
  | { table: 'procedures'; ref: string; sensitive: boolean; data: FhirProcedure };

/** "None known" answers a record can give (F1): record_none keeps the first three, answered_none the rest. */
export type FhirNone = 'allergies' | 'meds' | 'conditions' | 'drug_allergies' | 'food_allergies';

export type FhirRead = {
  items: FhirItem[];
  skipped: number;
  /** The newest date in the file, for "records up to …". */ newest: string | null;
  /** "No known allergies" and the like, only when the same file lists none of that kind (F1). */
  none: FhirNone[];
};

const s = (x: unknown) => (typeof x === 'string' ? x.trim() : x == null ? '' : String(x).trim());
const day = (x: unknown): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s(x));
  return m ? m[1] : null;
};
const ms = (x: unknown): number | null => {
  const t = Date.parse(s(x));
  return Number.isNaN(t) || !/T\d/.test(s(x)) ? null : t;
};
/** The name of a CodeableConcept: its text, else the first coding's display. */
const named = (c: J | undefined): string => s(c?.text) || s((c?.coding ?? []).find((k: J) => s(k?.display))?.display);
const codeIn = (c: J | undefined, system: RegExp): string | null => s((c?.coding ?? []).find((k: J) => system.test(s(k?.system)))?.code) || null;
const LOINC = /loinc/i;
const RXNORM = /rxnorm/i;
const ICD10 = /icd-?10/i;

/** A short stable id for a resource without one (FNV-1a over its JSON). */
function hash(o: unknown): string {
  const t = JSON.stringify(o) ?? '';
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}
const refOf = (r: J) => `fhir:${s(r.resourceType)}/${s(r.id) || `h${hash(r)}`}`;

/** Every resource in what was given: a Bundle, a list of resources, Apple's {fhirResource} records, or one resource. */
export function resourcesIn(input: unknown): J[] {
  if (Array.isArray(input)) return input.flatMap(resourcesIn);
  if (!input || typeof input !== 'object') return [];
  const o = input as J;
  if (o.fhirResource) return resourcesIn(o.fhirResource);
  if (o.resource && !o.resourceType) return resourcesIn(o.resource);
  if (o.resourceType === 'Bundle') return (o.entry ?? []).flatMap((e: J) => resourcesIn(e?.resource));
  return o.resourceType ? [o] : [];
}

function quantity(q: J | undefined): { value: string; unit: string } | null {
  if (!q || q.value == null) return null;
  return { value: `${s(q.comparator)}${s(q.value)}`, unit: s(q.unit) || s(q.code) };
}
function valueOf(o: J): { value: string; unit: string } | null {
  return (
    quantity(o.valueQuantity) ??
    (o.valueString != null ? { value: s(o.valueString), unit: '' } : null) ??
    (o.valueCodeableConcept ? { value: named(o.valueCodeableConcept), unit: '' } : null) ??
    (o.valueInteger != null ? { value: s(o.valueInteger), unit: '' } : null) ??
    (o.valueBoolean != null ? { value: o.valueBoolean ? 'yes' : 'no', unit: '' } : null)
  );
}
function rangeText(o: J): string {
  const r = (o.referenceRange ?? [])[0];
  if (!r) return '';
  if (s(r.text)) return s(r.text);
  const lo = r.low?.value;
  const hi = r.high?.value;
  if (lo != null && hi != null) return `${lo}-${hi}`;
  if (hi != null) return `<${hi}`;
  if (lo != null) return `>${lo}`;
  return '';
}
const FLAGS: Record<string, string> = { H: 'H', HH: 'H', HU: 'H', L: 'L', LL: 'L', LU: 'L', A: 'A', AA: 'A', POS: 'A', N: '', NEG: '' };
const flagOf = (o: J) => FLAGS[s(o.interpretation?.[0]?.coding?.[0]?.code).toUpperCase()] ?? '';
const categories = (o: J): string[] => (o.category ?? []).flatMap((c: J) => (c?.coding ?? []).map((k: J) => s(k?.code).toLowerCase()));
/** Every code in a CodeableConcept, any system. */
const codesOf = (c: J | undefined): string[] => (c?.coding ?? []).map((k: J) => s(k?.code)).filter(Boolean);
/** A status that is a CodeableConcept in R4 and a plain code in STU3 / DSTU2. */
const statusCode = (x: unknown): string => (typeof x === 'string' ? x : s((x as J)?.coding?.[0]?.code)).toLowerCase();

/* ---------------- F1: "none known" ---------------- */

/** SNOMED CT and the HL7 IPS "absent or unknown" codes that mean "nothing of this kind". */
const NONE_CODES: Record<string, FhirNone> = {
  '716186003': 'allergies', // No known allergy
  '409137002': 'drug_allergies', // No known drug allergy
  '428607008': 'allergies', // No known environmental allergy (the person has no allergy row to show)
  '429625007': 'food_allergies', // No known food allergy
  '160245001': 'conditions', // No current problems or disability
  'no-known-allergies': 'allergies',
  'no-known-medication-allergies': 'drug_allergies',
  'no-known-food-allergies': 'food_allergies',
  'no-known-environmental-allergies': 'allergies',
  'no-known-problems': 'conditions',
  'no-known-medications': 'meds',
};
/** IPS "no information about …": not a "none", just nothing to save. */
const NO_INFO = /^no-[a-z-]*-info$/;

/** What a "no known …" record says there is none of, from its codes or its words. Null for a real record. */
export function noneKnown(code: J | undefined, kind: 'allergy' | 'condition' | 'med'): FhirNone | 'no-info' | null {
  for (const c of codesOf(code)) {
    if (NONE_CODES[c]) return NONE_CODES[c];
    if (NO_INFO.test(c)) return 'no-info';
  }
  const t = named(code).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/^nkda$|\bno known (drug|medication|medicine) allerg/.test(t)) return 'drug_allergies';
  if (/^nkfa$|\bno known food allerg/.test(t)) return 'food_allergies';
  if (/^nka$|^no allergies$|^none known$|\bno known allerg|\bno (known )?(allergies|allergy) (known|reported|on file)/.test(t)) return kind === 'med' ? null : 'allergies';
  if (kind === 'condition' && /^(no|none) (known |current |active |significant |chronic )?(medical )?(problems?|conditions?|diagnos[ie]s|illness(es)?|medical history)\b/.test(t)) return 'conditions';
  if (kind === 'med' && /^(no|none|not taking any) (known |current |active |regular )?(medications?|medicines?|meds|prescriptions?)\b/.test(t)) return 'meds';
  return null;
}

/* ---------------- F4: facts about the person that are not lab results ---------------- */

const SMOKING = new Set(['72166-2', '11367-0']);
/** Screening scores kept as private facts, with a name when the record has none. */
const SCREEN_NAMES: Record<string, string> = {
  '72166-2': 'Tobacco smoking status',
  '11367-0': 'History of tobacco use',
  '44261-6': 'PHQ-9 depression score',
  '55758-7': 'PHQ-2 depression score',
  '89204-2': 'PHQ-9 depression score',
  '71354-5': 'Edinburgh depression score',
  '70274-6': 'GAD-7 anxiety score',
  '70272-0': 'GAD-2 anxiety score',
  '88122-7': 'Worried food would run out',
  '88123-5': "Food bought didn't last",
  '88124-3': 'Food insecurity',
  '71802-3': 'Housing status',
  '93033-9': 'Worried about losing housing',
  '93030-5': 'Transportation kept from medical care',
  '93031-3': 'Transportation kept from medical care',
  '93029-7': 'Transportation kept from medical care',
};
const MENTAL = new Set(['44261-6', '55758-7', '89204-2', '71354-5', '70274-6', '70272-0']);
/** Single PHQ-9 / GAD-7 questions (item 9 asks about self-harm): skipped, the score is kept. */
const SCREEN_ITEMS = new Set(['44250-9', '44255-8', '44259-0', '44254-1', '44251-7', '44258-2', '44252-5', '44253-3', '44260-8', '69725-0', '68509-9', '69733-4', '69734-2', '69735-9', '69689-8', '69736-7']);
const SOCIAL = new Set(['88122-7', '88123-5', '88124-3', '71802-3', '93033-9', '93030-5', '93031-3', '93029-7']);
const FACT_CATS = ['social-history', 'survey', 'sdoh', 'functional-status', 'disability-status', 'cognitive-status'];
const MENTAL_NAME = /\bphq-?\s?\d|\bgad-?\s?\d|\bepds\b|edinburgh|depression (screen|score|scale)|anxiety (screen|score|scale)|suicid|self-harm/i;

/** How a non-vital Observation should be kept: a fact (with privacy), skipped, or (null) a lab result. */
function factKind(loinc: string | null, name: string, cats: string[]): { sensitive: boolean } | 'skip' | null {
  if (loinc && SCREEN_ITEMS.has(loinc)) return 'skip';
  if (loinc && SMOKING.has(loinc)) return { sensitive: false };
  if ((loinc && (MENTAL.has(loinc) || SOCIAL.has(loinc))) || MENTAL_NAME.test(name)) return { sensitive: true };
  if (cats.includes('laboratory')) return null;
  if (cats.some((c) => FACT_CATS.includes(c))) return { sensitive: !(cats.includes('social-history') && /smok|tobacco|cigar/i.test(name)) };
  return null;
}

/** Vital-sign LOINC codes the app keeps as readings (names match health-import.ts). */
const VITALS: Record<string, { name: string; unit?: string }> = {
  '85354-9': { name: 'Blood pressure', unit: 'mmHg' },
  '55284-4': { name: 'Blood pressure', unit: 'mmHg' },
  '29463-7': { name: 'Weight' },
  '8867-4': { name: 'Heart rate', unit: 'bpm' },
  '40443-4': { name: 'Resting heart rate', unit: 'bpm' },
  '59408-5': { name: 'Oxygen level', unit: '%' },
  '2708-6': { name: 'Oxygen level', unit: '%' },
  '8310-5': { name: 'Temperature' },
  '9279-1': { name: 'Breathing rate', unit: 'breaths/min' },
  '8302-2': { name: 'Height' },
  '39156-5': { name: 'BMI', unit: 'kg/m2' },
};

function observation(o: J): FhirItem | null {
  const name = named(o.code);
  const loinc = codeIn(o.code, LOINC);
  if (!name && !loinc) return null;
  if (['entered-in-error', 'cancelled'].includes(s(o.status))) return null;
  const when = o.effectiveDateTime ?? o.effectivePeriod?.start ?? o.issued;
  const cats = categories(o);
  const vital = loinc ? VITALS[loinc] : undefined;
  if (vital || cats.includes('vital-signs')) {
    let v = valueOf(o);
    if (loinc === '85354-9' || loinc === '55284-4' || (!v && (o.component ?? []).length)) {
      const part = (code: string) => (o.component ?? []).find((c: J) => codeIn(c.code, LOINC) === code)?.valueQuantity?.value;
      const sys = part('8480-6');
      const dia = part('8462-4');
      v = sys != null && dia != null ? { value: `${sys}/${dia}`, unit: 'mmHg' } : null;
    }
    if (!v || !v.value) return null;
    return { table: 'vitals', ref: refOf(o), sensitive: false, data: { name: vital?.name ?? name, value_text: v.value, unit: v.unit || vital?.unit || null, measured_on: day(when), measured_at: ms(when) } };
  }
  const v = valueOf(o);
  if (!v || !v.value) return null;
  const sensitive = isSensitiveCode(loinc ? { system: 'loinc', code: loinc } : null) || isSensitiveName(name);
  const fact = factKind(loinc, name, cats);
  if (fact === 'skip') return null;
  if (fact) {
    const label = `${name || (loinc && SCREEN_NAMES[loinc]) || loinc}: ${[v.value, v.unit].filter(Boolean).join(' ')}`;
    return { table: 'conditions', ref: refOf(o), sensitive: fact.sensitive || sensitive, data: { label, code: null, since: day(when), clinical_status: null, category: 'about' } };
  }
  return {
    table: 'lab_results',
    ref: refOf(o),
    sensitive,
    data: { name: name || loinc!, value: v.value, unit: v.unit, range: rangeText(o), flag: flagOf(o), panel: '', observed_on: day(when), loinc },
  };
}

function medication(o: J, meds: Map<string, J>): FhirItem | null {
  const ref = s(o.medicationReference?.reference);
  const m = o.medicationCodeableConcept ?? (ref ? meds.get(ref)?.code ?? meds.get(ref.split('/').pop() ?? '')?.code : undefined);
  const name = named(m);
  // F2: never taken, cancelled, entered in error, only a draft, or a "do not take" order: not a medicine they take.
  const taken = typeof o.taken === 'string' ? o.taken.toLowerCase() : o.taken;
  if (!name || ['entered-in-error', 'cancelled', 'not-taken', 'draft'].includes(s(o.status)) || o.doNotPerform === true || o.wasNotTaken === true || taken === 'n' || taken === false) return null;
  const sig = s((o.dosageInstruction ?? o.dosage ?? [])[0]?.text) || null;
  const done = ['stopped', 'completed'].includes(s(o.status));
  return {
    table: 'medications',
    ref: refOf(o),
    sensitive: isSensitiveName(name),
    data: {
      raw_text: [name, sig].filter(Boolean).join(', '),
      display: name,
      rxcui: codeIn(m, RXNORM),
      sig,
      started_on: day(o.authoredOn ?? o.effectivePeriod?.start ?? o.effectiveDateTime),
      stopped_on: done ? day(o.effectivePeriod?.end) : null,
      taking: done ? 'no' : s(o.status) === 'active' ? 'yes' : null,
      ...(!o.authoredOn && day(o.effectivePeriod?.start) ? { start_stated: true } : {}),
    },
  };
}

function condition(o: J): FhirItem | null {
  const label = named(o.code);
  const ver = statusCode(o.verificationStatus);
  if (!label || ver === 'entered-in-error' || ver === 'refuted') return null;
  const icd = codeIn(o.code, ICD10);
  const st = statusCode(o.clinicalStatus);
  // F3: a working diagnosis ("possible diabetes") is kept as suspected, never as active.
  const unsure = ver === 'provisional' || ver === 'differential' || ver === 'unconfirmed';
  return {
    table: 'conditions',
    ref: refOf(o),
    sensitive: isSensitiveCode(icd ? { system: 'icd10', code: icd } : null) || isSensitiveName(label),
    data: { label, code: icd, since: day(o.onsetDateTime ?? o.onsetPeriod?.start ?? o.recordedDate), clinical_status: unsure ? 'suspected' : st === 'active' || st === 'recurrence' || st === 'relapse' ? 'active' : st === 'resolved' || st === 'inactive' || st === 'remission' ? 'resolved' : null },
  };
}

function allergy(o: J): FhirItem | null {
  const substance = named(o.code);
  const ver = statusCode(o.verificationStatus);
  if (!substance || ver === 'entered-in-error' || ver === 'refuted') return null;
  const re = (o.reaction ?? [])[0];
  const sev = s(re?.severity);
  return {
    table: 'allergies',
    ref: refOf(o),
    sensitive: false,
    data: { substance, reaction: named(re?.manifestation?.[0]) || s(re?.description) || null, severity: sev === 'mild' || sev === 'moderate' || sev === 'severe' ? sev : null },
  };
}

/** Read hospital records. Never throws: anything it can't read is counted in `skipped`. */
export function readFhir(input: unknown): FhirRead {
  const all = resourcesIn(input);
  const meds = new Map<string, J>();
  for (const r of all)
    if (r.resourceType === 'Medication' && r.id) {
      meds.set(`Medication/${r.id}`, r);
      meds.set(s(r.id), r);
    }
  const items: FhirItem[] = [];
  const seen = new Map<string, { at: number; version: number }>();
  let skipped = 0;
  const none = new Set<FhirNone>();
  /** The FHIR categories of each real allergy read, so "no known food allergies" can't contradict one. */
  const allergyCats: string[][] = [];
  // The same resource twice (a result, then its correction): keep the newest version, by
  // meta.versionId, then meta.lastUpdated, then a corrected/amended status over a final one.
  const rank = (r: J) => ({
    version: Number(r.meta?.versionId) || 0,
    at: Date.parse(s(r.meta?.lastUpdated) || s(r.issued) || '') || (/^(corrected|amended)$/.test(s(r.status)) ? 1 : 0),
  });
  const newer = (a: { at: number; version: number }, b: { at: number; version: number }) => a.version > b.version || (a.version === b.version && a.at > b.at);
  for (const r of all) {
    let it: FhirItem | null = null;
    try {
      // F1: "No known allergies / problems / medicines" is an answer, not a record. Entered in error: ignored.
      const negKind = r.resourceType === 'AllergyIntolerance' ? 'allergy' : r.resourceType === 'Condition' ? 'condition' : /^Medication(Statement|Request|Order)$/.test(s(r.resourceType)) ? 'med' : null;
      if (negKind) {
        const nk = noneKnown(negKind === 'med' ? (r.medicationCodeableConcept ?? r.code) : r.code, negKind);
        if (nk) {
          const err = statusCode(r.verificationStatus) === 'entered-in-error' || s(r.status) === 'entered-in-error';
          if (nk !== 'no-info' && !err) none.add(nk);
          skipped++;
          continue;
        }
      }
      switch (r.resourceType) {
        case 'Observation':
          it = observation(r);
          break;
        case 'MedicationRequest':
        case 'MedicationStatement':
        case 'MedicationOrder':
          it = medication(r, meds);
          break;
        case 'Condition':
          it = condition(r);
          break;
        case 'AllergyIntolerance':
          it = allergy(r);
          break;
        case 'Immunization':
          it = named(r.vaccineCode) && s(r.status) !== 'entered-in-error' && s(r.status) !== 'not-done' ? { table: 'vaccines', ref: refOf(r), sensitive: false, data: { name: named(r.vaccineCode), given_on: day(r.occurrenceDateTime ?? r.date), place: s(r.location?.display) || s(r.performer?.[0]?.actor?.display) || null } } : null;
          break;
        case 'Procedure':
          it = named(r.code) && s(r.status) !== 'entered-in-error' && s(r.status) !== 'not-done' ? { table: 'procedures', ref: refOf(r), sensitive: isSensitiveName(named(r.code)), data: { name: named(r.code), done_on: day(r.performedDateTime ?? r.performedPeriod?.start), facility: s(r.performer?.[0]?.actor?.display) || s(r.location?.display) || null, reason: named(r.reasonCode?.[0]) || null } } : null;
          break;
        case 'Medication':
        case 'Patient':
        case 'Bundle':
          continue;
      }
    } catch {
      it = null;
    }
    if (!it) {
      skipped++;
      continue;
    }
    if (it.table === 'allergies') allergyCats.push((r.category ?? []).map((c: unknown) => s(c).toLowerCase()));
    const k = rank(r);
    const had = seen.get(it.ref);
    if (had) {
      skipped++;
      if (!newer(k, had)) continue;
      items.splice(items.findIndex((x) => x.ref === it!.ref), 1);
    }
    seen.set(it.ref, k);
    items.push(it);
  }
  const dates = items
    .map((i) => ('observed_on' in i.data ? i.data.observed_on : 'measured_on' in i.data ? i.data.measured_on : 'given_on' in i.data ? i.data.given_on : 'done_on' in i.data ? i.data.done_on : 'started_on' in i.data ? i.data.started_on : 'since' in i.data ? i.data.since : null))
    .filter((d): d is string => !!d)
    .sort();
  // A "none known" never stands next to a real one of the same kind in the same file.
  const has = (t: FhirItem['table']) => items.some((i) => i.table === t && !(i.table === 'conditions' && i.data.category === 'about') && !(i.table === 'medications' && i.data.taking === 'no'));
  const keep = [...none].filter((w) =>
    w === 'allergies' ? !has('allergies') : w === 'drug_allergies' ? !allergyCats.some((c) => !c.length || c.includes('medication')) : w === 'food_allergies' ? !allergyCats.some((c) => !c.length || c.includes('food')) : w === 'conditions' ? !has('conditions') : !has('medications'),
  );
  return { items, skipped, newest: dates[dates.length - 1] ?? null, none: keep };
}
