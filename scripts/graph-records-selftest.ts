// Hospital records (FHIR) into the graph: src/lib/graph/fhir.ts. Made-up records, no real person.
// Run: bun scripts/graph-records-selftest.ts
import { readFhir, resourcesIn } from '../src/lib/graph/fhir';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

const loinc = (code: string, display: string) => ({ coding: [{ system: 'http://loinc.org', code, display }], text: display });
const BUNDLE = {
  resourceType: 'Bundle',
  type: 'collection',
  entry: [
    { resource: { resourceType: 'Patient', id: 'pt1' } },
    {
      resource: {
        resourceType: 'Observation', id: 'a1c', status: 'final',
        category: [{ coding: [{ code: 'laboratory' }] }],
        code: loinc('4548-4', 'Hemoglobin A1c'),
        valueQuantity: { value: 7.1, unit: '%' },
        referenceRange: [{ low: { value: 4.8 }, high: { value: 5.6 } }],
        interpretation: [{ coding: [{ code: 'H' }] }],
        effectiveDateTime: '2026-10-02T09:15:00-04:00',
      },
    },
    {
      resource: {
        resourceType: 'Observation', id: 'hiv', status: 'final',
        category: [{ coding: [{ code: 'laboratory' }] }],
        code: loinc('56888-1', 'HIV 1+2 Ab+HIV1 p24 Ag'),
        valueCodeableConcept: { text: 'Non-reactive' },
        effectiveDateTime: '2026-10-02',
      },
    },
    {
      resource: {
        resourceType: 'Observation', id: 'bp', status: 'final',
        category: [{ coding: [{ code: 'vital-signs' }] }],
        code: loinc('85354-9', 'Blood pressure panel'),
        component: [
          { code: loinc('8480-6', 'Systolic'), valueQuantity: { value: 134, unit: 'mmHg' } },
          { code: loinc('8462-4', 'Diastolic'), valueQuantity: { value: 84, unit: 'mmHg' } },
        ],
        effectiveDateTime: '2026-10-02T09:00:00Z',
      },
    },
    { resource: { resourceType: 'Observation', id: 'oops', status: 'entered-in-error', code: loinc('2345-7', 'Glucose'), valueQuantity: { value: 1, unit: 'mg/dL' } } },
    { resource: { resourceType: 'Medication', id: 'med9', code: { coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '860975', display: 'Metformin 500 MG Oral Tablet' }] } } },
    { resource: { resourceType: 'MedicationRequest', id: 'mr1', status: 'active', medicationReference: { reference: 'Medication/med9' }, dosageInstruction: [{ text: 'Take 1 tablet twice a day' }], authoredOn: '2025-03-01' } },
    { resource: { resourceType: 'MedicationStatement', id: 'ms1', status: 'stopped', medicationCodeableConcept: { text: 'Lisinopril 10 mg' }, effectivePeriod: { start: '2024-01-01', end: '2025-06-01' } } },
    { resource: { resourceType: 'Condition', id: 'c1', clinicalStatus: { coding: [{ code: 'active' }] }, code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'E11.9', display: 'Type 2 diabetes mellitus' }] }, onsetDateTime: '2021-04-10' } },
    { resource: { resourceType: 'Condition', id: 'c2', clinicalStatus: { coding: [{ code: 'resolved' }] }, code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'Z34.00', display: 'Normal pregnancy supervision' }] } } },
    { resource: { resourceType: 'Condition', id: 'c3', verificationStatus: { coding: [{ code: 'refuted' }] }, code: { text: 'Gout' } } },
    { resource: { resourceType: 'AllergyIntolerance', id: 'al1', code: { text: 'Penicillin' }, reaction: [{ manifestation: [{ text: 'Hives' }], severity: 'moderate' }] } },
    { resource: { resourceType: 'Immunization', id: 'im1', status: 'completed', vaccineCode: { text: 'Influenza, seasonal' }, occurrenceDateTime: '2026-09-30' } },
    { resource: { resourceType: 'Immunization', id: 'im2', status: 'not-done', vaccineCode: { text: 'Shingles' } } },
    { resource: { resourceType: 'Procedure', id: 'pr1', status: 'completed', code: { text: 'Colonoscopy' }, performedDateTime: '2019-06-01' } },
    { resource: { resourceType: 'Immunization', id: 'im1', status: 'completed', vaccineCode: { text: 'Influenza, seasonal' }, occurrenceDateTime: '2026-09-30' } },
  ],
};

const r = readFhir(BUNDLE);
const by = (ref: string) => r.items.find((i) => i.ref === ref);
ok(r.items.length === 10, `10 records read (${r.items.length})`);

const a1c = by('fhir:Observation/a1c');
ok(a1c?.table === 'lab_results' && a1c.data.value === '7.1' && a1c.data.unit === '%' && a1c.data.range === '4.8-5.6' && a1c.data.flag === 'H', 'A1c: value, unit, range, flag');
ok(a1c?.table === 'lab_results' && a1c.data.observed_on === '2026-10-02' && a1c.data.loinc === '4548-4', 'A1c: day and LOINC');
ok(a1c && !a1c.sensitive, 'A1c is not private');

const hiv = by('fhir:Observation/hiv');
ok(hiv?.table === 'lab_results' && hiv.sensitive && hiv.data.value === 'Non-reactive', 'HIV test: read and marked private');

const bp = by('fhir:Observation/bp');
ok(bp?.table === 'vitals' && bp.data.name === 'Blood pressure' && bp.data.value_text === '134/84' && bp.data.unit === 'mmHg', 'blood pressure from its two parts');
ok(bp?.table === 'vitals' && bp.data.measured_on === '2026-10-02' && bp.data.measured_at === Date.parse('2026-10-02T09:00:00Z'), 'blood pressure: day and time');

ok(!by('fhir:Observation/oops'), 'entered-in-error is skipped');
const mr = by('fhir:MedicationRequest/mr1');
ok(mr?.table === 'medications' && mr.data.display === 'Metformin 500 MG Oral Tablet' && mr.data.rxcui === '860975' && mr.data.sig === 'Take 1 tablet twice a day' && mr.data.taking === 'yes', 'medicine by reference: name, RxNorm, directions');
const ms = by('fhir:MedicationStatement/ms1');
ok(ms?.table === 'medications' && ms.data.taking === 'no' && ms.data.stopped_on === '2025-06-01', 'stopped medicine: not taking, stop date');

const c1 = by('fhir:Condition/c1');
ok(c1?.table === 'conditions' && c1.data.label === 'Type 2 diabetes mellitus' && c1.data.code === 'E11.9' && c1.data.clinical_status === 'active' && c1.data.since === '2021-04-10' && !c1.sensitive, 'condition: name, ICD-10, active, since');
const c2 = by('fhir:Condition/c2');
ok(c2?.sensitive && c2.table === 'conditions' && c2.data.clinical_status === 'resolved', 'pregnancy code is private');
ok(!by('fhir:Condition/c3'), 'refuted condition is skipped');

const al = by('fhir:AllergyIntolerance/al1');
ok(al?.table === 'allergies' && al.data.substance === 'Penicillin' && al.data.reaction === 'Hives' && al.data.severity === 'moderate', 'allergy: what, reaction, how bad');
const im = by('fhir:Immunization/im1');
ok(im?.table === 'vaccines' && im.data.given_on === '2026-09-30', 'shot with its date');
ok(!by('fhir:Immunization/im2'), 'a shot not given is skipped');
ok(r.items.filter((i) => i.ref === 'fhir:Immunization/im1').length === 1, 'the same record is read once');
ok(by('fhir:Procedure/pr1')?.table === 'procedures', 'procedure');
ok(r.newest === '2026-10-02', `newest date (${r.newest})`);

// Apple Health Records gives {fhirResource}; a single resource and a list also work.
const apple = [{ fhirResource: BUNDLE.entry[1].resource }, { fhirResource: BUNDLE.entry[11].resource }];
ok(readFhir(apple).items.length === 2, 'Apple Health Records shape');
ok(resourcesIn(BUNDLE.entry[11].resource).length === 1, 'one resource');
// A record without an id still gets a stable ref.
const noId = { resourceType: 'Immunization', status: 'completed', vaccineCode: { text: 'Tdap' }, occurrenceDateTime: '2026-08-20' };
ok(readFhir(noId).items[0]?.ref === readFhir({ ...noId }).items[0]?.ref && /^fhir:Immunization\/h/.test(readFhir(noId).items[0]?.ref ?? ''), 'stable ref without an id');
// Nothing guessed from junk.
ok(readFhir(null).items.length === 0 && readFhir('hello').items.length === 0 && readFhir({ a: 1 }).items.length === 0, 'junk reads as nothing');
ok(readFhir({ resourceType: 'Observation', id: 'x', code: { text: 'Glucose' } }).items.length === 0, 'an observation with no value is skipped');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
