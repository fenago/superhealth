// FHIR meaning, not just shape (docs/architecture/uscdi-gap.md §3, F1-F4): src/lib/graph/fhir.ts.
// Made-up records only, no real person.
// Run: bun scripts/fhir-meaning-selftest.ts
import { conditionForAI, editedConditionStatus, isUnconfirmed } from '../src/lib/condition-status';
import { noneKnown, readFhir, type FhirItem } from '../src/lib/graph/fhir';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

const snomed = (code: string, display: string) => ({ coding: [{ system: 'http://snomed.info/sct', code, display }], text: display });
const loinc = (code: string, display: string) => ({ coding: [{ system: 'http://loinc.org', code, display }], text: display });
const cat = (code: string) => [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code }] }];
const ver = (code: string) => ({ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-ver-status', code }] });
const clin = (code: string) => ({ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code }] });
const bundle = (...resources: object[]) => ({ resourceType: 'Bundle', type: 'collection', entry: resources.map((resource) => ({ resource })) });
const find = (items: FhirItem[], ref: string) => items.find((i) => i.ref === ref);

/* ---------------- F1: "No known allergies / problems" ---------------- */
{
  const r = readFhir(
    bundle(
      { resourceType: 'AllergyIntolerance', id: 'nka', code: snomed('716186003', 'No known allergy'), verificationStatus: ver('confirmed') },
      { resourceType: 'Condition', id: 'nkp', code: { text: 'No known problems' }, clinicalStatus: clin('active') },
      { resourceType: 'MedicationStatement', id: 'nkm', status: 'active', medicationCodeableConcept: { coding: [{ system: 'http://hl7.org/fhir/uv/ips/CodeSystem/absent-unknown-uv-ips', code: 'no-known-medications' }], text: 'No known medications' } },
      { resourceType: 'Observation', id: 'wt', status: 'final', category: cat('vital-signs'), code: loinc('29463-7', 'Body weight'), valueQuantity: { value: 70, unit: 'kg' }, effectiveDateTime: '2026-11-01' },
    ),
  );
  ok(!r.items.some((i) => i.table === 'allergies'), 'F1: "No known allergy" (SNOMED 716186003) is not an allergy');
  ok(!r.items.some((i) => i.table === 'conditions'), 'F1: "No known problems" is not a condition');
  ok(!r.items.some((i) => i.table === 'medications'), 'F1: "No known medications" is not a medicine');
  ok(r.none.includes('allergies') && r.none.includes('conditions') && r.none.includes('meds'), 'F1: all three become "none known" answers');
  ok(find(r.items, 'fhir:Observation/wt')?.table === 'vitals', 'F1: a normal vital in the same file still imports');
}
{
  // Text only, verificationStatus refuted, as some portals send it.
  const r = readFhir({ resourceType: 'AllergyIntolerance', id: 'nka2', code: { text: 'no known allergy' }, verificationStatus: ver('refuted') });
  ok(r.items.length === 0 && r.none.includes('allergies'), 'F1: text "no known allergy" + refuted is a "none", not an allergy');
  ok(readFhir({ resourceType: 'AllergyIntolerance', id: 'nkda', code: { text: 'NKDA' } }).none[0] === 'drug_allergies', 'F1: NKDA is "no known drug allergies"');
  ok(readFhir({ resourceType: 'AllergyIntolerance', id: 'nkfa', code: snomed('429625007', 'No known food allergy') }).none[0] === 'food_allergies', 'F1: no known food allergy');
  // IPS "no information" is nothing, not a "none".
  const info = readFhir({ resourceType: 'AllergyIntolerance', id: 'ni', code: { coding: [{ code: 'no-allergy-info' }], text: 'No information about allergies' } });
  ok(info.items.length === 0 && info.none.length === 0 && info.skipped === 1, 'F1: "no information about allergies" saves nothing');
  // Entered in error: not even a "none".
  ok(readFhir({ resourceType: 'AllergyIntolerance', id: 'nkx', code: snomed('716186003', 'No known allergy'), verificationStatus: ver('entered-in-error') }).none.length === 0, 'F1: an NKA entered in error is ignored');
  // A real allergy in the same file wins over "no known allergies".
  const both = readFhir(
    bundle(
      { resourceType: 'AllergyIntolerance', id: 'nka3', code: snomed('716186003', 'No known allergy') },
      { resourceType: 'AllergyIntolerance', id: 'pcn', category: ['medication'], code: { text: 'Penicillin' }, verificationStatus: ver('confirmed'), reaction: [{ manifestation: [{ text: 'Hives' }], severity: 'moderate' }] },
    ),
  );
  ok(both.none.length === 0 && find(both.items, 'fhir:AllergyIntolerance/pcn')?.table === 'allergies', 'F1: a real allergy in the same file keeps it and drops the "none"');
  // NKFA next to a drug allergy is fine.
  const nkfa = readFhir(
    bundle({ resourceType: 'AllergyIntolerance', id: 'nkfa2', code: { text: 'No known food allergies' } }, { resourceType: 'AllergyIntolerance', id: 'sulfa', category: ['medication'], code: { text: 'Sulfa drugs' } }),
  );
  ok(nkfa.none.includes('food_allergies') && nkfa.items.length === 1, 'F1: "no known food allergies" next to a drug allergy is kept');
  // Words that only look alike are real records.
  ok(noneKnown({ text: 'Peanut' }, 'allergy') === null && noneKnown({ text: 'No smoking related problems' }, 'med') === null, 'F1: ordinary names are not "none"');
  ok(readFhir({ resourceType: 'Condition', id: 'htn', code: { text: 'Hypertension' }, clinicalStatus: clin('active') }).items[0]?.table === 'conditions', 'F1: a real condition still imports');
}

/* ---------------- F2: medicines not taken ---------------- */
{
  const med = (id: string, extra: object) => ({ resourceType: 'MedicationStatement', id, medicationCodeableConcept: { text: 'Metformin 500 mg tablet' }, ...extra });
  const r = readFhir(
    bundle(
      med('nt', { status: 'not-taken' }),
      med('eie', { status: 'entered-in-error' }),
      med('stu3', { status: 'active', taken: 'n' }),
      med('bool', { status: 'active', taken: false }),
      med('dstu2', { status: 'active', wasNotTaken: true }),
      { resourceType: 'MedicationRequest', id: 'cx', status: 'cancelled', intent: 'order', medicationCodeableConcept: { text: 'Lisinopril 10 mg' } },
      { resourceType: 'MedicationRequest', id: 'dnp', status: 'active', intent: 'order', doNotPerform: true, medicationCodeableConcept: { text: 'Ibuprofen 800 mg' } },
      { resourceType: 'MedicationRequest', id: 'draft', status: 'draft', intent: 'proposal', medicationCodeableConcept: { text: 'Atorvastatin 20 mg' } },
      med('stop', { status: 'stopped', effectivePeriod: { start: '2025-01-01', end: '2026-06-30' } }),
      med('on', { status: 'active', effectivePeriod: { start: '2026-02-01' }, dosage: [{ text: '1 tablet by mouth twice a day' }] }),
      { resourceType: 'MedicationRequest', id: 'rx', status: 'active', intent: 'order', authoredOn: '2026-03-04', medicationCodeableConcept: { coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '197361', display: 'Amlodipine 5 MG Oral Tablet' }] } },
    ),
  );
  for (const id of ['MedicationStatement/nt', 'MedicationStatement/eie', 'MedicationStatement/stu3', 'MedicationStatement/bool', 'MedicationStatement/dstu2', 'MedicationRequest/cx', 'MedicationRequest/dnp', 'MedicationRequest/draft'])
    ok(!find(r.items, `fhir:${id}`), `F2: ${id} is not imported as a medicine`);
  const stop = find(r.items, 'fhir:MedicationStatement/stop');
  ok(stop?.table === 'medications' && stop.data.taking === 'no' && stop.data.stopped_on === '2026-06-30', 'F2: stopped stays stopped, with its date');
  const on = find(r.items, 'fhir:MedicationStatement/on');
  ok(on?.table === 'medications' && on.data.taking === 'yes' && on.data.sig === '1 tablet by mouth twice a day', 'F2: an active medicine still imports');
  const rx = find(r.items, 'fhir:MedicationRequest/rx');
  ok(rx?.table === 'medications' && rx.data.rxcui === '197361' && rx.data.taking === 'yes', 'F2: an active prescription still imports');
  // A stopped medicine does not block "no current medicines"... but an active one does.
  ok(r.none.length === 0, 'F2: nothing here is a "none"');
}

/* ---------------- F3: unconfirmed diagnoses ---------------- */
{
  const cond = (id: string, v: string, c = 'active') => ({ resourceType: 'Condition', id, clinicalStatus: clin(c), verificationStatus: ver(v), code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'E11.9', display: 'Type 2 diabetes mellitus' }] } });
  const r = readFhir(bundle(cond('prov', 'provisional'), cond('diff', 'differential'), cond('unc', 'unconfirmed'), cond('ref', 'refuted'), cond('eie', 'entered-in-error'), cond('conf', 'confirmed'), cond('old', 'confirmed', 'resolved')));
  for (const id of ['prov', 'diff', 'unc']) {
    const c = find(r.items, `fhir:Condition/${id}`);
    ok(c?.table === 'conditions' && c.data.clinical_status === 'suspected', `F3: ${id} is kept as suspected, never active`);
  }
  ok(!find(r.items, 'fhir:Condition/ref') && !find(r.items, 'fhir:Condition/eie'), 'F3: refuted and entered-in-error are dropped');
  const conf = find(r.items, 'fhir:Condition/conf');
  ok(conf?.table === 'conditions' && conf.data.clinical_status === 'active' && conf.data.code === 'E11.9', 'F3: a confirmed active condition still imports as active');
  const old = find(r.items, 'fhir:Condition/old');
  ok(old?.table === 'conditions' && old.data.clinical_status === 'resolved', 'F3: a resolved condition stays resolved');
  // STU3 sends the statuses as plain codes.
  const stu3 = readFhir({ resourceType: 'Condition', id: 's3', clinicalStatus: 'active', verificationStatus: 'provisional', code: { text: 'Asthma' } });
  ok(stu3.items[0]?.table === 'conditions' && stu3.items[0].data.clinical_status === 'suspected', 'F3: STU3 plain-code provisional is suspected');
  ok(readFhir({ resourceType: 'Condition', id: 's3r', verificationStatus: 'refuted', code: { text: 'Asthma' } }).items.length === 0, 'F3: STU3 refuted is dropped');
}

/* ---------------- F4: smoking, PHQ, GAD and social needs are not lab results ---------------- */
{
  const obs = (id: string, code: object, value: object, cats = 'survey') => ({ resourceType: 'Observation', id, status: 'final', category: cat(cats), code, effectiveDateTime: '2026-09-15', ...value });
  const r = readFhir(
    bundle(
      obs('smk', loinc('72166-2', 'Tobacco smoking status'), { valueCodeableConcept: snomed('266919005', 'Never smoker') }, 'social-history'),
      obs('phq9', loinc('44261-6', 'PHQ-9 total score'), { valueInteger: 12 }),
      obs('phq9q9', loinc('44260-8', 'Thoughts that you would be better off dead'), { valueCodeableConcept: { text: 'Several days' } }),
      obs('gad7', loinc('70274-6', 'GAD-7 total score'), { valueInteger: 6 }),
      obs('food1', loinc('88122-7', 'Within the past 12 months we worried whether our food would run out'), { valueCodeableConcept: { text: 'Often true' } }, 'sdoh'),
      obs('food2', { coding: [{ system: 'http://loinc.org', code: '88123-5' }] }, { valueCodeableConcept: { text: 'Sometimes true' } }, 'survey'),
      obs('house', loinc('71802-3', 'Housing status'), { valueCodeableConcept: { text: 'I have housing' } }, 'sdoh'),
      obs('ride', loinc('93030-5', 'Has lack of transportation kept you from medical appointments'), { valueCodeableConcept: { text: 'Yes' } }, 'sdoh'),
      obs('alc', loinc('75626-2', 'Total score [AUDIT-C]'), { valueInteger: 3 }, 'survey'),
      // Normal cases that must still import as labs.
      obs('a1c', loinc('4548-4', 'Hemoglobin A1c'), { valueQuantity: { value: 6.1, unit: '%' } }, 'laboratory'),
      obs('ldl', loinc('13457-7', 'LDL cholesterol'), { valueQuantity: { value: 98, unit: 'mg/dL' } }, 'laboratory'),
    ),
  );
  const labs = r.items.filter((i) => i.table === 'lab_results').map((i) => i.ref);
  ok(labs.length === 2 && labs.includes('fhir:Observation/a1c') && labs.includes('fhir:Observation/ldl'), `F4: only real labs are lab results (got ${labs.join(', ')})`);
  const smk = find(r.items, 'fhir:Observation/smk');
  ok(smk?.table === 'conditions' && smk.data.category === 'about' && smk.data.label === 'Tobacco smoking status: Never smoker' && smk.data.since === '2026-09-15' && !smk.sensitive, 'F4: smoking status is a fact, not private');
  for (const id of ['phq9', 'gad7', 'food1', 'food2', 'house', 'ride', 'alc']) {
    const f = find(r.items, `fhir:Observation/${id}`);
    ok(f?.table === 'conditions' && f.data.category === 'about' && f.sensitive && f.data.clinical_status === null, `F4: ${id} is a private fact`);
  }
  ok((find(r.items, 'fhir:Observation/phq9')?.data as { label?: string })?.label === 'PHQ-9 total score: 12', 'F4: PHQ-9 keeps its score');
  ok((find(r.items, 'fhir:Observation/food2')?.data as { label?: string })?.label === "Food bought didn't last: Sometimes true", 'F4: a coded answer with no name gets a plain name');
  ok(!find(r.items, 'fhir:Observation/phq9q9'), 'F4: a single PHQ-9 question (self-harm) is skipped; the score is kept');
  // A PHQ-9 sent without a category is still not a lab.
  const bare = readFhir({ resourceType: 'Observation', id: 'phqbare', status: 'final', code: { text: 'PHQ-9 Depression Score' }, valueInteger: 4 });
  ok(bare.items[0]?.table === 'conditions' && bare.items[0].sensitive, 'F4: PHQ-9 by name, no category, is a private fact');
  // A vital in a social-history file is still a vital.
  ok(readFhir(obs('bp', loinc('8867-4', 'Heart rate'), { valueQuantity: { value: 64, unit: '/min' } }, 'vital-signs')).items[0]?.table === 'vitals', 'F4: vitals are untouched');
  // An HIV lab stays a private lab result.
  const hiv = readFhir(obs('hiv', loinc('75622-1', 'HIV 1 and 2 Ag+Ab'), { valueCodeableConcept: { text: 'Non-reactive' } }, 'laboratory')).items[0];
  ok(hiv?.table === 'lab_results' && hiv.sensitive, 'F4: a private lab is still a private lab result');
}

/* ---------------- A suspected condition never reads as a diagnosis (condition-status.ts) ---------------- */
{
  const prov = readFhir({ resourceType: 'Condition', id: 'pd', clinicalStatus: clin('active'), verificationStatus: ver('provisional'), code: { text: 'Type 2 diabetes' } }).items[0];
  const row = { clinical_status: prov?.table === 'conditions' ? prov.data.clinical_status : null };
  ok(isUnconfirmed(row), 'safety: an imported provisional condition is unconfirmed');
  ok(!isUnconfirmed({ clinical_status: 'active' }) && !isUnconfirmed({ clinical_status: null }) && !isUnconfirmed(null), 'safety: active / unknown are not "unconfirmed"');
  ok(conditionForAI('Type 2 diabetes', true) === 'possible Type 2 diabetes (not confirmed)', 'safety: the AI reads "possible X (not confirmed)"');
  ok(conditionForAI('Asthma', false) === 'Asthma' && conditionForAI('Asthma', undefined) === 'Asthma', 'safety: a confirmed condition reads as itself');
  // Edits (the "I noticed" editor): never make a condition 'active'.
  ok(editedConditionStatus('suspected', false) === 'suspected', 'safety: editing a suspected condition keeps it suspected');
  ok(editedConditionStatus('suspected', true) === 'resolved', 'safety: ticking "resolved" resolves it');
  ok(editedConditionStatus('resolved', false) === null, 'safety: unticking "resolved" never turns it into active');
  ok(editedConditionStatus('active', false) === 'active' && editedConditionStatus(null, false) === null && editedConditionStatus(undefined, false) === null, 'safety: other statuses are kept');
  for (const st of ['suspected', 'resolved', 'active', null]) for (const tick of [true, false]) ok(!(st !== 'active' && editedConditionStatus(st, tick) === 'active'), `safety: no edit makes ${st} active (resolved ticked: ${tick})`);
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
