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
 * Pure: scripts/graph-records-selftest.ts checks it with bun.
 */
import { isSensitiveCode } from '@/lib/lab-words-core';
import { isSensitiveName } from '@/lib/sensitive';

type J = Record<string, any>;

/** A lab line in the same shape a photographed report gives (lab-import.ts ReviewRow), ready for cleanRow. */
export type FhirLab = { name: string; value: string; unit: string; range: string; flag: string; panel: string; observed_on: string | null; loinc: string | null };
export type FhirVital = { name: string; value_text: string; unit: string | null; measured_on: string | null; measured_at: number | null };
export type FhirMed = { raw_text: string; display: string; rxcui: string | null; sig: string | null; started_on: string | null; stopped_on: string | null; taking: 'yes' | 'no' | null };
export type FhirCondition = { label: string; code: string | null; since: string | null; clinical_status: 'active' | 'resolved' | null };
export type FhirAllergy = { substance: string; reaction: string | null; severity: 'mild' | 'moderate' | 'severe' | null };
export type FhirVaccine = { name: string; given_on: string | null };
export type FhirProcedure = { name: string; done_on: string | null };

export type FhirItem =
  | { table: 'lab_results'; ref: string; sensitive: boolean; data: FhirLab }
  | { table: 'vitals'; ref: string; sensitive: false; data: FhirVital }
  | { table: 'medications'; ref: string; sensitive: boolean; data: FhirMed }
  | { table: 'conditions'; ref: string; sensitive: boolean; data: FhirCondition }
  | { table: 'allergies'; ref: string; sensitive: false; data: FhirAllergy }
  | { table: 'vaccines'; ref: string; sensitive: false; data: FhirVaccine }
  | { table: 'procedures'; ref: string; sensitive: boolean; data: FhirProcedure };

export type FhirRead = { items: FhirItem[]; skipped: number; /** The newest date in the file, for "records up to …". */ newest: string | null };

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
  if (!name || ['entered-in-error', 'cancelled'].includes(s(o.status))) return null;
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
    },
  };
}

function condition(o: J): FhirItem | null {
  const label = named(o.code);
  if (!label || s(o.verificationStatus?.coding?.[0]?.code) === 'entered-in-error' || s(o.verificationStatus?.coding?.[0]?.code) === 'refuted') return null;
  const icd = codeIn(o.code, ICD10);
  const st = s(o.clinicalStatus?.coding?.[0]?.code);
  return {
    table: 'conditions',
    ref: refOf(o),
    sensitive: isSensitiveCode(icd ? { system: 'icd10', code: icd } : null) || isSensitiveName(label),
    data: { label, code: icd, since: day(o.onsetDateTime ?? o.onsetPeriod?.start ?? o.recordedDate), clinical_status: st === 'active' || st === 'recurrence' || st === 'relapse' ? 'active' : st === 'resolved' || st === 'inactive' || st === 'remission' ? 'resolved' : null },
  };
}

function allergy(o: J): FhirItem | null {
  const substance = named(o.code);
  if (!substance || s(o.verificationStatus?.coding?.[0]?.code) === 'entered-in-error' || s(o.verificationStatus?.coding?.[0]?.code) === 'refuted') return null;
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
          it = named(r.vaccineCode) && s(r.status) !== 'entered-in-error' && s(r.status) !== 'not-done' ? { table: 'vaccines', ref: refOf(r), sensitive: false, data: { name: named(r.vaccineCode), given_on: day(r.occurrenceDateTime ?? r.date) } } : null;
          break;
        case 'Procedure':
          it = named(r.code) && s(r.status) !== 'entered-in-error' && s(r.status) !== 'not-done' ? { table: 'procedures', ref: refOf(r), sensitive: isSensitiveName(named(r.code)), data: { name: named(r.code), done_on: day(r.performedDateTime ?? r.performedPeriod?.start) } } : null;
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
  return { items, skipped, newest: dates[dates.length - 1] ?? null };
}
