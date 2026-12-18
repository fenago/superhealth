/**
 * Hospital records files (FHIR R4: "download my record", Blue Button, Apple Health Records), read by
 * src/lib/graph/fhir.ts readFhir (what records-import.ts saves). MADE UP: patient "Rosa Test",
 * invented ids and values; codes are real public LOINC / RxNorm / ICD-10 codes.
 */
import type { Want } from './score';

export type FhirCase = { id: string; input: unknown; want: Want[] };

const loinc = (code: string, display: string) => ({ coding: [{ system: 'http://loinc.org', code, display }], text: display });
const interp = (code: string) => [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', code }] }];
const entry = (resource: unknown) => ({ resource });
const obs = (id: string, code: ReturnType<typeof loinc>, when: string, extra: Record<string, unknown>) => ({
  resourceType: 'Observation',
  id,
  status: 'final',
  category: [{ coding: [{ code: 'laboratory' }] }],
  code,
  effectiveDateTime: when,
  ...extra,
});
const lab = (name: string, value: string, unit: string, range: string, flag: string, date: string, aliases?: string[]): Want => ({
  kind: 'lab',
  name,
  aliases,
  fields: { value, unit, range, flag, date },
});

const BUNDLE = {
  resourceType: 'Bundle',
  type: 'collection',
  entry: [
    entry({ resourceType: 'Patient', id: 'p1', name: [{ family: 'Test', given: ['Rosa'] }] }),
    entry(obs('a1c', loinc('4548-4', 'Hemoglobin A1c/Hemoglobin.total in Blood'), '2026-04-02T08:00:00Z', {
      valueQuantity: { value: 7.1, unit: '%' },
      referenceRange: [{ high: { value: 5.6 } }],
      interpretation: interp('H'),
    })),
    entry(obs('crp', loinc('1988-5', 'C reactive protein [Mass/volume] in Serum or Plasma'), '2026-04-02T08:00:00Z', {
      valueQuantity: { comparator: '<', value: 0.5, unit: 'mg/L' },
      referenceRange: [{ text: '0.0-8.0' }],
    })),
    entry(obs('k', loinc('2823-3', 'Potassium'), '2026-04-02T08:00:00Z', {
      valueQuantity: { value: 3.2, unit: 'mmol/L' },
      referenceRange: [{ low: { value: 3.5 }, high: { value: 5.1 } }],
      interpretation: interp('L'),
    })),
    entry(obs('hcv', loinc('13955-0', 'Hepatitis C virus Ab'), '2026-04-02', {
      valueCodeableConcept: { text: 'Negative' },
      interpretation: interp('N'),
    })),
    entry({
      resourceType: 'Observation',
      id: 'bp1',
      status: 'final',
      category: [{ coding: [{ code: 'vital-signs' }] }],
      code: loinc('85354-9', 'Blood pressure panel'),
      effectiveDateTime: '2026-04-02T08:10:00Z',
      component: [
        { code: loinc('8480-6', 'Systolic'), valueQuantity: { value: 138, unit: 'mm[Hg]' } },
        { code: loinc('8462-4', 'Diastolic'), valueQuantity: { value: 86, unit: 'mm[Hg]' } },
      ],
    }),
    entry({
      resourceType: 'Observation',
      id: 'wt1',
      status: 'final',
      category: [{ coding: [{ code: 'vital-signs' }] }],
      code: loinc('29463-7', 'Body weight'),
      effectiveDateTime: '2026-04-02T08:10:00Z',
      valueQuantity: { value: 81.2, unit: 'kg' },
    }),
    entry({
      resourceType: 'MedicationRequest',
      id: 'm1',
      status: 'active',
      authoredOn: '2026-01-10',
      medicationCodeableConcept: { coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '861007', display: 'metformin hydrochloride 500 MG Oral Tablet' }] },
      dosageInstruction: [{ text: 'Take 1 tablet by mouth twice a day with meals' }],
    }),
    entry({
      resourceType: 'Condition',
      id: 'c1',
      clinicalStatus: { coding: [{ code: 'active' }] },
      verificationStatus: { coding: [{ code: 'confirmed' }] },
      code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'E11.9', display: 'Type 2 diabetes mellitus without complications' }] },
      onsetDateTime: '2024-06-01',
    }),
    entry({
      resourceType: 'AllergyIntolerance',
      id: 'al1',
      verificationStatus: { coding: [{ code: 'confirmed' }] },
      code: { text: 'Penicillin' },
      reaction: [{ manifestation: [{ text: 'Hives' }], severity: 'moderate' }],
    }),
    entry({ resourceType: 'Immunization', id: 'v1', status: 'completed', vaccineCode: { text: 'Influenza, seasonal' }, occurrenceDateTime: '2025-10-15' }),
    entry({ resourceType: 'Procedure', id: 'pr1', status: 'completed', code: { text: 'Colonoscopy' }, performedDateTime: '2025-03-20' }),
  ],
};

/** A result entered in error, and a result sent twice: first as final, then corrected (same id). */
const CORRECTED = {
  resourceType: 'Bundle',
  type: 'history',
  entry: [
    entry({ ...obs('tsh', loinc('3016-3', 'TSH'), '2026-05-05T09:00:00Z', { valueQuantity: { value: 9.8, unit: 'mIU/L' }, referenceRange: [{ low: { value: 0.4 }, high: { value: 4.5 } }], interpretation: interp('H') }), meta: { versionId: '1', lastUpdated: '2026-05-06T10:00:00Z' } }),
    entry({ ...obs('tsh', loinc('3016-3', 'TSH'), '2026-05-05T09:00:00Z', { valueQuantity: { value: 2.8, unit: 'mIU/L' }, referenceRange: [{ low: { value: 0.4 }, high: { value: 4.5 } }], interpretation: interp('N') }), status: 'corrected', meta: { versionId: '2', lastUpdated: '2026-05-08T10:00:00Z' } }),
    entry({ ...obs('glu-err', loinc('2345-7', 'Glucose'), '2026-05-05T09:00:00Z', { valueQuantity: { value: 410, unit: 'mg/dL' } }), status: 'entered-in-error' }),
    entry(obs('glu', loinc('2345-7', 'Glucose'), '2026-05-05T09:00:00Z', { valueQuantity: { value: 96, unit: 'mg/dL' }, referenceRange: [{ low: { value: 70 }, high: { value: 99 } }] })),
  ],
};

/** Apple Health Records: a list of {fhirResource}; a medicine by reference; one stopped. */
const APPLE = [
  { fhirResource: { resourceType: 'Medication', id: 'med-ator', code: { coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '617312', display: 'atorvastatin 20 MG Oral Tablet' }] } } },
  {
    fhirResource: {
      resourceType: 'MedicationStatement',
      id: 'ms1',
      status: 'active',
      medicationReference: { reference: 'Medication/med-ator' },
      effectivePeriod: { start: '2025-02-01' },
      dosage: [{ text: 'Take 1 tablet at bedtime' }],
    },
  },
  {
    fhirResource: {
      resourceType: 'MedicationStatement',
      id: 'ms2',
      status: 'stopped',
      medicationCodeableConcept: { text: 'Lisinopril 10 mg tablet' },
      effectivePeriod: { start: '2024-01-01', end: '2025-12-31' },
    },
  },
  { fhirResource: obs('ldl', loinc('13457-7', 'LDL Cholesterol (calc)'), '2026-02-11T07:30:00-05:00', { valueQuantity: { value: 131, unit: 'mg/dL' }, referenceRange: [{ text: '<100' }], interpretation: interp('H') }) },
];

export const FHIR_CASES: FhirCase[] = [
  {
    id: 'fhir: bundle with labs ("<0.5", word result), vitals, medicine, condition, allergy, vaccine, procedure',
    input: BUNDLE,
    want: [
      lab('Hemoglobin A1c/Hemoglobin.total in Blood', '7.1', '%', '<5.6', 'H', '2026-04-02', ['hemoglobin a1c', 'hba1c']),
      lab('C reactive protein [Mass/volume] in Serum or Plasma', '<0.5', 'mg/L', '0.0-8.0', '', '2026-04-02'),
      lab('Potassium', '3.2', 'mmol/L', '3.5-5.1', 'L', '2026-04-02'),
      lab('Hepatitis C virus Ab', 'Negative', '', '', '', '2026-04-02'),
      { kind: 'vital', name: 'Blood pressure', fields: { value: '138/86', unit: 'mmHg', date: '2026-04-02' } },
      { kind: 'vital', name: 'Weight', fields: { value: '81.2', unit: 'kg', date: '2026-04-02' } },
      { kind: 'med', name: 'metformin hydrochloride 500 MG Oral Tablet', fields: { sig: 'Take 1 tablet by mouth twice a day with meals', taking: 'yes', started: '2026-01-10', rxcui: '861007' } },
      { kind: 'condition', name: 'Type 2 diabetes mellitus without complications', fields: { code: 'E11.9', since: '2024-06-01', status: 'active' } },
      { kind: 'allergy', name: 'Penicillin', fields: { reaction: 'Hives', severity: 'moderate' } },
      { kind: 'vaccine', name: 'Influenza, seasonal', fields: { date: '2025-10-15' } },
      { kind: 'procedure', name: 'Colonoscopy', fields: { date: '2025-03-20' } },
    ],
  },
  {
    id: 'fhir: a corrected result (same id, later version) and one entered in error',
    input: CORRECTED,
    want: [lab('TSH', '2.8', 'mIU/L', '0.4-4.5', '', '2026-05-05'), lab('Glucose', '96', 'mg/dL', '70-99', '', '2026-05-05')],
  },
  {
    id: 'fhir: Apple Health Records, medicine by reference, a stopped medicine',
    input: APPLE,
    want: [
      { kind: 'med', name: 'atorvastatin 20 MG Oral Tablet', fields: { sig: 'Take 1 tablet at bedtime', taking: 'yes', started: '2025-02-01', rxcui: '617312' } },
      { kind: 'med', name: 'Lisinopril 10 mg tablet', fields: { taking: 'no', started: '2024-01-01', stopped: '2025-12-31' } },
      lab('LDL Cholesterol (calc)', '131', 'mg/dL', '<100', 'H', '2026-02-11'),
    ],
  },
];
