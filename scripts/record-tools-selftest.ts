// Self-test for the AI's answer tools (src/lib/record-tools.ts): result vs the report's range, and "is it in my records".
// Run: bun scripts/record-tools-selftest.ts
import { markDone, shotsHeadline, trend, checkResultRange, findInRecords, nameMatches, type Records } from '../src/lib/record-tools';

let pass = 0;
let fail = 0;
const ok = (c: unknown, what: string, got?: unknown) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL', what, got ?? '');
  }
};

// ---- names
ok(nameMatches('metformin', ['Metformin HCl 500 MG tablet']), 'metformin matches the label');
ok(nameMatches('vitamin d', ['Vitamin D, 25-Hydroxy']), 'vitamin d matches the printed name');
ok(!nameMatches('hemoglobin', ['Hemoglobin A1c']), 'hemoglobin alone is not A1c');
ok(nameMatches('A1c', ['Hemoglobin A1c']), 'A1c matches Hemoglobin A1c');
ok(!nameMatches('', ['anything']), 'empty never matches');
ok(!nameMatches('gout', ['Type 2 diabetes']), 'gout is not diabetes');

// ---- ranges
const labs = [
  { test_key: 'a1c', name: 'Hemoglobin A1c', value: 6.1, unit: '%', ref_text: '<5.7', ref_low: null, ref_high: 5.7, observed_on: '2026-11-02', status: 'confirmed' },
  { test_key: 'a1c', name: 'Hemoglobin A1c', value: 5.9, unit: '%', ref_text: '<5.7', ref_low: null, ref_high: 5.7, observed_on: '2026-05-01', status: 'confirmed' },
  { test_key: 'ldl', name: 'LDL Cholesterol', value: 88, unit: 'mg/dL', ref_low: null, ref_high: 100, ref_text: '<100', observed_on: '2026-11-02', status: 'confirmed' },
  { test_key: 'egfr', name: 'eGFR', value: 55, unit: 'mL/min', ref_low: null, ref_high: null, ref_text: '> OR = 60', observed_on: '2026-11-02', status: 'confirmed' },
  { test_key: 'glucose', name: 'Glucose', value: 113, unit: 'mg/dL', ref_low: 65, ref_high: 99, observed_on: '2026-11-02', status: 'confirmed' },
  { test_key: 'tsh', name: 'TSH', value: 2.1, unit: 'mIU/L', ref_low: null, ref_high: null, observed_on: '2026-11-02', status: 'confirmed' },
  { test_key: 'hiv', name: 'HIV 1/2 Antibody', value: null, value_text: 'Non-reactive', interpretation: 'negative', observed_on: '2026-11-02', status: 'confirmed', sensitive: 1 },
  { test_key: 'hdl', name: 'HDL Cholesterol', value: 30, unit: 'mg/dL', ref_low: 40, ref_high: null, ref_text: '> OR = 40', observed_on: '2026-11-02', status: 'rejected' },
];
const a1c = checkResultRange('A1c', labs);
ok(a1c.found && a1c.position === 'above', 'A1c 6.1 vs <5.7 is above');
ok(a1c.found && a1c.value === 6.1 && a1c.date === '2026-11-02', 'newest A1c is used');
ok(a1c.found && a1c.previous?.value === 5.9, 'previous A1c is given');
ok(/ABOVE/.test(a1c.answer), 'answer says ABOVE');
ok(checkResultRange('LDL', labs).position === 'inside', 'LDL 88 vs <100 is inside');
ok(checkResultRange('eGFR', labs).position === 'below', 'eGFR 55 vs >= 60 is below');
ok(checkResultRange('glucose', labs).position === 'above', 'glucose 113 vs 65-99 is above (not 13)');
const tsh = checkResultRange('TSH', labs);
ok(tsh.position === 'no range to compare' && /no range/.test(tsh.answer), 'TSH with no range is not called normal');
const vitd = checkResultRange('vitamin D', labs);
ok(!vitd.found && /No vitamin D result/.test(vitd.answer), 'missing test says not in records');
ok(!checkResultRange('HDL', labs).found, 'rejected rows are ignored');
ok(checkResultRange('HIV', labs).found, 'on the phone a private result is found');
const hivCloud = checkResultRange('HIV', labs, { hide: true });
ok(!hivCloud.found && /private results/.test(hivCloud.answer), 'for a cloud AI a private result is hidden, and it says so');
ok(checkResultRange('hemoglobin', labs).found === false, 'hemoglobin does not return the A1c');
ok(checkResultRange('glycated', labs, { aliases: ['Hemoglobin A1c'] }).found, 'catalog aliases find the test');

// ---- records
const rec: Records = {
  labs,
  allergies: [
    { substance: 'Penicillin', reaction: 'hives', severity: 'moderate', status: 'confirmed' },
    { substance: 'Shellfish', status: 'rejected' },
  ],
  conditions: [
    { label: 'Type 2 diabetes', since: '2019', status: 'confirmed' },
    { label: 'Gout', relative: 'father', status: 'confirmed' },
    { label: 'Asthma', clinical_status: 'resolved', resolved_on: '2010', status: 'confirmed' },
    { label: 'Sleep apnea', clinical_status: 'suspected', status: 'confirmed' },
    { label: 'Depression', status: 'confirmed', sensitive: 1 },
  ],
  medicines: [
    { raw_text: 'metformin 500mg', display: 'Metformin 500 mg tablet', dose_text: 'twice a day', reason: 'diabetes', status: 'confirmed' },
    { raw_text: 'lisinopril 10', display: 'Lisinopril 10 mg tablet', stopped_on: '2026-08-01', stop_reason: 'cough', status: 'confirmed' },
    { raw_text: 'atorvastatin', taking: 'no', status: 'confirmed' },
  ],
};
const pen = findInRecords('allergy', 'penicillin', rec);
ok(pen.found && /hives/.test(pen.answer), 'penicillin allergy found with reaction');
ok(!findInRecords('allergy', 'latex', rec).found, 'no latex allergy');
ok(!findInRecords('allergy', 'shellfish', rec).found, 'a rejected allergy is not listed');
ok(/I don't see latex/.test(findInRecords('allergy', 'latex', rec).answer), 'not-found answer is plain');
ok(findInRecords('condition', 'diabetes', rec).found, 'diabetes found');
const gout = findInRecords('condition', 'gout', rec);
ok(!gout.found && /father/.test(gout.answer) && /not theirs/.test(gout.answer), "father's gout is not theirs, and it says so");
ok(/In the past/.test(findInRecords('condition', 'asthma', rec).answer), 'resolved asthma is past');
ok(/suspected/.test(findInRecords('condition', 'sleep apnea', rec).answer), 'suspected is not called confirmed');
ok(!findInRecords('condition', 'high blood pressure', rec).found, 'unlisted condition is not found');
ok(findInRecords('condition', 'depression', rec).found, 'private condition found on the phone');
ok(!findInRecords('condition', 'depression', rec, { hide: true }).found, 'private condition hidden from a cloud AI');
const met = findInRecords('medicine', 'metformin', rec);
ok(met.found && met.taking_now === true && /twice a day/.test(met.answer), 'metformin taken now with dose');
const lis = findInRecords('medicine', 'lisinopril', rec);
ok(lis.found && lis.taking_now === false && /stopped/.test(lis.answer) && /2026-08-01/.test(lis.answer), 'lisinopril stopped with date');
ok(findInRecords('medicine', 'atorvastatin', rec).taking_now === false, 'taking: no counts as not now');
ok(!findInRecords('medicine', 'warfarin', rec).found, 'unlisted medicine not found');
ok(findInRecords('lab', 'A1c', rec).found, 'lab kind finds A1c');
ok(!findInRecords('lab', 'PSA', rec).found, 'lab kind: missing PSA');

// Which way a number moved, said in code (the model said kidneys were "working better" when eGFR went down).
const eg = trend('eGFR', 77, { value: 86, observed_on: '2024-10-08' });
ok(/^Down from 86 on 2024-10-08/.test(eg) && /wrong direction/.test(eg), 'eGFR down is the wrong direction', eg);
ok(/right direction/.test(trend('Hemoglobin A1c', 6.1, { value: 6.8 })), 'A1c down is the right direction');
ok(/wrong direction/.test(trend('Cholesterol, HDL', 38, { value: 45 })), 'HDL down is the wrong direction, not read as cholesterol');
ok(/do not call/.test(trend('Vitamin D', 40, { value: 30 })), 'no better/worse for a test without a clear direction');
ok(/^Same as/.test(trend('LDL', 100, { value: 100 })), 'same value');
ok(trend('LDL', 100, { value: null }) === '', 'no earlier number, nothing said');
const kid = checkResultRange('eGFR', [
  { test_key: 'egfr', name: 'eGFR', value: 77, unit: 'mL/min/1.73m2', ref_low: 60, observed_on: '2026-11-03' },
  { test_key: 'egfr', name: 'eGFR', value: 86, unit: 'mL/min/1.73m2', ref_low: 60, observed_on: '2024-10-08' },
]);
ok(/INSIDE/.test(kid.answer) && /Down from 86/.test(kid.answer) && /wrong direction/.test(kid.answer), 'range answer carries the direction', kid.answer);
// Shots and screenings the records already show.
const recs = [
  { name: 'INFLUENZA (FLU) VACCINE', given_on: '2026-11-10' },
  { name: 'Zoster recombinant (Shingrix), dose 1', given_on: '2024-05-02' },
  { name: 'Zoster recombinant (Shingrix), dose 2', given_on: '2024-09-11' },
  { name: 'Colonoscopy', done_on: '2021-03-01' },
  { name: 'Tdap', given_on: '2012-01-01' },
];
const items = [{ title: 'Get your flu shot' }, { title: 'Shingles vaccine' }, { title: 'Colon cancer screening' }, { title: 'Tetanus booster (Tdap)' }, { title: 'Get your blood pressure checked' }, { title: 'Pneumococcal vaccine' }];
const m = markDone(items, recs, '2026-12-21');
ok(/^DONE this flu season/.test(m[0].inRecords ?? ''), 'flu given in November is done this season', m[0].inRecords);
ok(/^DONE: 2 doses/.test(m[1].inRecords ?? ''), 'two shingles doses are done', m[1].inRecords);
ok(/^DONE on 2021-03-01/.test(m[2].inRecords ?? '') && /2031/.test(m[2].inRecords ?? ''), 'colonoscopy lasts 10 years', m[2].inRecords);
ok(/may be due/.test(m[3].inRecords ?? ''), 'a 2012 Tdap may be due', m[3].inRecords);
ok(m[4].inRecords === undefined, 'an unknown item is left alone');
ok(/No date/.test(m[5].inRecords ?? ''), 'nothing in the records says so');
ok(/before this season/.test(markDone([{ title: 'Flu vaccine' }], recs, '2027-09-15')[0].inRecords ?? ''), 'last year\'s flu shot: due this season');
ok(/^DONE this flu season/.test(markDone([{ title: 'Flu vaccine' }], [{ name: 'flu shot', given_on: '2026-10-01' }], '2027-03-01')[0].inRecords ?? ''), 'October shot still counts in March');
ok(/second dose/.test(markDone([{ title: 'Shingles vaccine' }], [{ name: 'Shingrix', given_on: '2026-10-01' }], '2026-12-21')[0].inRecords ?? ''), 'one shingles dose: the second may be due');
ok(!markDone([{ title: 'Flu vaccine' }], [{ name: 'flu shot', given_on: '2026-11-01', status: 'rejected' }], '2026-12-21')[0].inRecords?.startsWith('DONE'), 'a rejected row does not count');

const hl = shotsHeadline(m);
ok(hl === 'Your records show your flu shot, shingles vaccine and colon cancer screening are done. Here is what may still be due for your age.', 'headline names what is done', hl);
ok(shotsHeadline([{ title: 'Get your flu shot' }]) === 'Your records do not show any of these yet.', 'nothing done');

console.log(`record-tools: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
