/**
 * Self-test for "readers that check each other" (src/lib/reader/*): the grounding check, the
 * cross-check merge, the OCR number fixes, and the lab / bottle / said adapters. Pure, no AI, fast.
 * Run: bun scripts/reader-check-selftest.ts. Synthetic data only (patient "Rosa Test").
 */
/* eslint-disable @typescript-eslint/no-require-imports */
declare const process: { exit(code: number): never };
type BunMock = { mock: { module: (id: string, f: () => unknown) => void } };
const { mock } = require('bun:test') as BunMock;
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
mock.module('@/lib/ai', () => ({ aiState: () => ({}), aiReady: () => false, usingCloud: () => false, parseJSON: () => null, runAI: async () => '' }));

const { findQuote, numbersIn, valueIn, nameIn, groundItem, sameValue, locate } = require('@/lib/reader/ground') as typeof import('@/lib/reader/ground');
const { crossCheck, closeName, firstJSON } = require('@/lib/reader/crosscheck') as typeof import('@/lib/reader/crosscheck');
const { fixOcrDigits, fixWordLetters } = require('@/lib/reader/ocr-fix') as typeof import('@/lib/reader/ocr-fix');
const { crossCheckLabs, genericLabRows, readLabRules, LAB_SPEC, sameLabName } = require('@/lib/reader/labs') as typeof import('@/lib/reader/labs');
const { crossCheckBottles } = require('@/lib/reader/bottles') as typeof import('@/lib/reader/bottles');
const { checkSaid } = require('@/lib/reader/said') as typeof import('@/lib/reader/said');
const { parseLabelText } = require('@/lib/snap-parse') as typeof import('@/lib/snap-parse');
type ReaderItem = import('@/lib/reader/types').ReaderItem;
type Found = import('@/lib/extract').Found;

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail?: unknown) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
  }
};

/* ------------------------------ OCR number fixes ------------------------------ */
ok('fix l3l', fixOcrDigits('Glucose l3l High') === 'Glucose 131 High');
ok('fix 5OO and dates', fixOcrDigits('METFORMIN 5OO MG\nFILLED O9/01/2026') === 'METFORMIN 500 MG\nFILLED 09/01/2026');
ok('fix decimal comma, keep thousands', fixOcrDigits('4,1 and 1,200') === '4.1 and 1200');
ok('words untouched', fixOcrDigits('Gluc0se A1c B12 TW1CE x10E3/uL SO IS') === 'Gluc0se A1c B12 TW1CE x10E3/uL SO IS');
ok('Rx with S', fixOcrDigits('RX# 76S4321-01') === 'RX# 7654321-01');
// Android (ML Kit) slips seen on scanned pages: B→8, G→6, Ø→0 only in clear numbers; 9-for-0 in impossible dates.
ok('android date B', fixOcrDigits('Collected B1/16/2025') === 'Collected 01/16/2025');
ok('android date 9 for 0', fixOcrDigits('Reported 91/16/2925') === 'Reported 01/16/2025');
ok('android ranges', fixOcrDigits('Platelets G-149 Ref B-40.Ø') === 'Platelets 6-149 Ref 8-40.0');
ok('android decimal Ø', fixOcrDigits('Hemoglobin 13.Ø g/dL', { commas: false }) === 'Hemoglobin 13.0 g/dL');
ok('real dates kept', fixOcrDigits('12/31/2024 01/02/1999 10.5-14.0') === '12/31/2024 01/02/1999 10.5-14.0');
const keep = 'B12 B-12 Vitamin B6 IgG IgM GLUCOSE BUN SGOT G6PD HbA1c BIG GOOD BOB Ø O2Sat HDL LDL mg/dL IU/L Bilirubin GGT';
ok('words never change', fixOcrDigits(keep) === keep && fixOcrDigits(keep, { commas: false }) === keep);
ok('commas kept when asked', fixOcrDigits('4,1 and 1,200', { commas: false }) === '4,1 and 1,200');
{
  const { ocrText } = require('@/lib/ocr-layout') as typeof import('@/lib/ocr-layout');
  const page = [
    { text: 'Collected: B1/16/2025', x: 0.05, y: 0.1, w: 0.4, h: 0.02 },
    { text: 'Vitamin B12', x: 0.05, y: 0.2, w: 0.2, h: 0.02 },
    { text: '5OO', x: 0.5, y: 0.2, w: 0.1, h: 0.02 },
    { text: 'G-149', x: 0.7, y: 0.2, w: 0.1, h: 0.02 },
  ];
  const t = ocrText([page]);
  ok('ocrText fixes numbers on every page', t.includes('01/16/2025') && t.includes('Vitamin B12') && t.includes('500') && t.includes('6-149'));
}
ok('drug letters', fixWordLetters('METF0RMIN HCL') === 'METFORMIN HCL' && fixWordLetters('Vitamin D3') === 'Vitamin D3');

/* ------------------------------ ground.ts ------------------------------ */
const SRC = `TEST, ROSA DOB: 05/06/1968
Glucose
01
l3l High 118 03/02/2026 mg/dL 70-99
Creatlnine 1.O2 High mg/dL 0.57-1.00
Sodium 138 mmol/L 134-144
Hemoglobin A1c 7.4 High % 4.8-5.6
Total Protein 17.4 g/dL`;
ok('numbers undo OCR', numbersIn('l3l High 118').includes(131));
ok('value alone, not inside 17.4', !valueIn('7.4', 'Total Protein 17.4 g/dL') && valueIn('7.4', 'A1c 7.4 High'));
ok('value "7.40" = 7.4', valueIn('7.40', 'A1c 7.4 High'));
ok('word value', valueIn('Negative', 'Glucose NEGATIVE Negative') && !valueIn('Positive', 'Glucose Negative'));
ok('quote with OCR slips', !!findQuote(SRC, 'Creatinine 1.02 High mg/dL 0.57-1.00'));
ok('quote not there', !findQuote(SRC, 'Ferritin 9 Low ng/mL 15-150'));
ok('name with OCR slip', nameIn('Creatinine', 'Creatlnine 1.O2 High'));
ok('short name as a word', nameIn('BUN', 'BUN 14 mg/dL') && !nameIn('ALT', 'BASALT 3'));
ok('lab other name', sameLabName('Cholesterol', 'Mi colesterol fue 210') && nameIn('Cholesterol', 'Mi colesterol fue 210', sameLabName));
const lab = (name: string, value: string, extra: Record<string, string> = {}, by: ReaderItem['by'] = 'ai', ref?: string): ReaderItem => ({ kind: 'lab', name, fields: { value, unit: '', range: '', flag: '', ...extra }, quote: '', confidence: 0.6, by, ref });
{
  const g = groundItem(SRC, lab('Glucose', '131'), LAB_SPEC.ground);
  ok('lab over 3 lines grounded', !('reason' in g) && /Glucose[\s\S]*l3l/.test(g.item.quote) && g.item.where?.line === 2, g);
  const bad = groundItem(SRC, lab('Glucose', '140'), LAB_SPEC.ground);
  ok('wrong value dropped', 'reason' in bad && bad.reason === 'no-value', bad);
  const none = groundItem(SRC, lab('Ferritin', '9'), LAB_SPEC.ground);
  ok('made-up test dropped', 'reason' in none && none.reason === 'no-name', none);
  const rng = groundItem(SRC, lab('Sodium', '138', { range: '135-145' }), LAB_SPEC.ground);
  ok('made-up range dropped, item kept', !('reason' in rng) && rng.item.fields.range === '' && rng.fieldsDropped === 1, rng);
  const flag = groundItem(SRC, lab('Sodium', '138', { flag: 'H' }), LAB_SPEC.ground);
  ok('made-up flag dropped', !('reason' in flag) && flag.item.fields.flag === '', flag);
  const q = groundItem(SRC, { ...lab('Hemoglobin A1c', '7.4'), quote: 'Hemoglobin A1c 7.4 High % 4.8-5.6' }, LAB_SPEC.ground);
  ok('quote given and found', !('reason' in q) && q.item.quote.startsWith('Hemoglobin A1c 7.4'), q);
}
{
  const COLS = 'CHEMISTRY\nTest\nGlucose\nSodium\nPotassium\nResult\n95\n141\n4.4 L\nUnits\nmg/dL';
  ok('split columns grounded', !!locate(COLS, lab('Sodium', '141'), LAB_SPEC.ground));
  ok('split columns: value not there', !locate(COLS, lab('Sodium', '139'), LAB_SPEC.ground));
}
ok('sameValue', sameValue('value', '< 0.5', '<0.5') && sameValue('value', '7.40', '7.4') && sameValue('flag', 'High', 'H') && !sameValue('value', '7.4', '7.1') && sameValue('value', 'l12', '112'));
ok('closeName', closeName('Metf Rmin Hcl', 'Metformin HCl') && !closeName('HDL', 'LDL') && !closeName('Sodium', 'Potassium'));
ok('firstJSON', firstJSON<{ a: number }>('```json\n{"a":1}\n```')?.a === 1 && firstJSON('no') === null);

/* ------------------------------ crosscheck.ts ------------------------------ */
{
  const src = 'Glucose 131 H mg/dL 70-99\nSodium 138 mmol/L 134-144 (was 139)\nPotassium 3.3 L mmol/L 3.5-5.2\nChloride 101 mmol/L';
  const rules = [lab('Glucose', '131', {}, 'rules', 'g'), lab('Sodium', '138', {}, 'rules', 's'), lab('Chloride', '101', {}, 'rules', 'c')];
  const ai = [lab('Glucose', '131', {}, 'ai', 'ag'), lab('Sodium', '139', {}, 'ai', 'as'), lab('Potassium', '3.3', {}, 'ai', 'ak'), lab('Ferritin', '9', {}, 'ai', 'af'), lab('Glucose', '131', {}, 'ai', 'ag2')];
  const r = crossCheck(src, rules, ai, () => LAB_SPEC);
  const by = (ref: string) => r.items.find((x) => x.ref === ref);
  ok('agree → both', by('g')?.by === 'both' && by('g')?.status === 'ok' && by('g')!.confidence > 0.9, by('g'));
  ok('disagree → rules value kept, review', by('s')?.fields.value === '138' && by('s')?.status === 'review' && by('s')?.ai?.value === '139', by('s'));
  ok('rules only kept', by('c')?.by === 'rules' && by('c')?.status === 'ok' && !!by('c')?.where);
  ok('AI only, grounded → suggested', by('ak')?.by === 'ai' && by('ak')?.status === 'suggested');
  ok('made up → dropped', !by('af') && r.dropped.length === 1 && r.counts.hallucinated === 1);
  ok('repeat → once', r.items.length === 4, r.items.map((x) => x.ref));
  ok('counts', r.counts.agree === 1 && r.counts.disagree === 1 && r.counts.rulesOnly === 1 && r.counts.aiOnly === 1, r.counts);
}

/* ------------------------------ labs ------------------------------ */
{
  const UNKNOWN = 'SUNRISE CLINIC LAB\nCollected 10/02/2026\nGluc0se, fasting l12 H mg/dL 70-99\nTSH 2.31 uIU/mL 0.45-4.50\nPage 1 of 1';
  const rows = genericLabRows(UNKNOWN);
  ok('generic rows read an unknown layout, OCR fixed', rows.length === 2 && rows[0].value === '112' && rows[0].flag === 'H' && rows[0].range === '70-99' && rows[1].name === 'TSH', rows);
  const read = readLabRules(UNKNOWN);
  ok('readLabRules falls back to generic rows', !read.exact && read.rows.length === 2);
  const ai = [{ ...rows[0], id: 'a1', value: 'l12' }, { id: 'a2', panel: '', name: 'Vitamin B12', value: '410', unit: 'pg/mL', range: '', flag: '' }];
  const c = crossCheckLabs(UNKNOWN, read.rows, ai);
  ok('lab check: AI value with OCR slip agrees', c.result.counts.agree === 1 && c.result.counts.hallucinated === 1 && !Object.keys(c.review).length, c.result.counts);
}

/* ------------------------------ bottles ------------------------------ */
{
  const GLARE = 'CVS pharm4cy\nRX# 76S4321-01\nROSA TEST\nTAKE 1 TABLET BY M0UTH TW1CE DAILY\nMETF0RMIN HCL 5OO MG TAB\nQTY: 6O\nDR. ANA EXAMPLE\nFILLED O9/01/2026';
  const b = parseLabelText(GLARE);
  ok('glare label read by rules', b?.drug === 'Metformin Hcl' && b?.strength === '500 mg' && b?.quantity === 60 && b?.rxNumber === '7654321-01' && b?.filled === '2026-09-01', b);
  const r = crossCheckBottles(GLARE, [{ drug: 'Metformin HCl', strength: '500 mg', quantity: 90, rxNumber: '7654321-01', prescriber: 'Dr. Ana Example', expires: '2027-09-01' }]);
  const one = r.bottles[0];
  ok('bottle: one, both readers', r.bottles.length === 1 && one.by === 'both', r.bottles);
  ok('bottle: AI qty not on label dropped, rules kept', one.quantity === 60 && r.result.counts.fieldsDropped >= 2, { one, c: r.result.counts });
  const two = crossCheckBottles(GLARE, [{ drug: 'Lisinopril', strength: '10 mg' }]);
  ok('bottle: made-up second bottle dropped', two.bottles.length === 1 && two.result.counts.hallucinated === 1, two.result.counts);
}

/* ------------------------------ said ------------------------------ */
{
  const text = 'No known allergies. My A1c was 7.2 in March, down from 7.8. I take metformin 500 mg twice a day.';
  const f = (x: Partial<Found> & Pick<Found, 'type' | 'name'>, key: string): Found => ({ key, on: true, ...x });
  const rules = [f({ type: 'none', name: '', none: 'allergies' }, 'r1'), f({ type: 'lab', name: 'A1c', value: '7.2', detail: '%' }, 'r2'), f({ type: 'fact', name: 'I take metformin 500 mg twice a day.' }, 'r3')];
  const ai = [
    f({ type: 'none', name: '', none: 'allergies' }, 'a1'),
    f({ type: 'lab', name: 'Hemoglobin A1c', value: '7.8', detail: '%' }, 'a2'),
    f({ type: 'medication', name: 'metformin', detail: '500 mg', how: 'twice a day' }, 'a3'),
    f({ type: 'medication', name: 'lisinopril', detail: '10 mg' }, 'a4'),
    f({ type: 'none', name: '', none: 'meds' }, 'a5'),
  ];
  const r = checkSaid(text, rules, ai);
  const k = (key: string) => r.items.find((x) => x.key === key);
  ok('said: none agreed', k('r1')?.type === 'none' && !k('ai-a1'));
  ok('said: A1c differs → rules value, check shown', k('r2')?.value === '7.2' && k('r2')?.check === '7.8', k('r2'));
  ok('said: AI medicine on the text → suggested', k('ai-a3')?.suggested === true && k('ai-a3')?.how === 'twice a day');
  ok('said: made-up medicine and "no medicines" dropped', !k('ai-a4') && !k('ai-a5') && r.counts.hallucinated === 2, r.counts);
  ok('said: rules sentence replaced by the AI', !k('r3'));
}

/* ------------------------------ privacy: a cloud AI never sees a private test ------------------------------ */
// Pasted visit notes become visits (My Care's "No doctor visit saved" was wrong after a paste).
async function pastedVisits() {
  const { extractFacts, visitsByRules } = require('@/lib/extract') as typeof import('@/lib/extract');
  const { newVisitDay, savedVisitDays, visitDayOf } = require('@/lib/visit-days') as typeof import('@/lib/visit-days');
  const note = `Quest Diagnostics / Sunrise Family Clinic
Patient: Rosa Test
Date of Service: 11/20/2026
Provider: Dr. Ana Ruiz
Reason for visit: Yearly check-up
Blood pressure 128/82. Follow up in 6 months.`;
  const r = await extractFacts(note, { rulesOnly: true });
  const visits = r.items.filter((f) => f.type === 'visit');
  ok('pasted note: one visit with its date', visits.length === 1 && visits[0].date === '2026-11-20', visits);
  ok('pasted note: doctor and reason kept', visits[0]?.detail === 'Dr. Ana Ruiz' && visits[0]?.name === 'Yearly check-up', visits[0]);
  ok('pasted note: the date line is not also a loose fact', !r.items.some((f) => f.type === 'fact' && /date of service/i.test(f.name)), r.items.map((f) => f.name));
  const noDate = await extractFacts('Saw Dr. Ana Ruiz for a check-up. Blood pressure 128/82. Follow up in 6 months.', { rulesOnly: true });
  ok('no date → no visit (never today)', !noDate.items.some((f) => f.type === 'visit'), noDate.items);
  const today = new Date('2026-12-15T12:00:00');
  ok('other date forms', ['Visit date: Nov 20, 2026', 'Encounter Date - 2026-11-20', 'Seen on 11/20/26', 'Fecha de la visita: 20 de noviembre de 2026'].every((x) => visitsByRules(x, today)[0]?.date === '2026-11-20'), ['Visit date: Nov 20, 2026', 'Seen on 11/20/26'].map((x) => visitsByRules(x, today)));
  ok('an upcoming appointment is not a visit', visitsByRules('Appointment date: 01/10/2027', today).length === 0);
  ok('two headers, same day → one visit', visitsByRules('Date of service: 11/20/2026\nVisit date: 11/20/2026', today).length === 1);
  ok('month only → the 15th; year only → none', visitDayOf('2026-11') === '2026-11-15' && visitDayOf('2026') === null && visitDayOf('') === null);
  const saved = savedVisitDays([{ values: { visited_on: '2026-11-20' } }]);
  ok('a day that already has a visit is not saved twice', newVisitDay('2026-11-20', saved, '2026-12-15') === null);
  ok('a new past day is saved once', newVisitDay('2026-10-02', saved, '2026-12-15') === '2026-10-02' && newVisitDay('2026-10-02', saved, '2026-12-15') === null);
  ok('a future day is not a visit', newVisitDay('2027-01-10', saved, '2026-12-15') === null);
  // The rules and the AI both found the visit: one per day, the one naming the doctor kept.
  const rv: Found = { key: 'r1', type: 'visit', name: 'Doctor visit', date: '2026-11-20', on: true };
  const av: Found = { key: 'a1', type: 'visit', name: 'Yearly check-up', detail: 'Dr. Ana Ruiz', date: '2026-11-20', on: true };
  const merged = checkSaid(note, [rv], [av]).items.filter((f) => f.type === 'visit');
  ok('rules + AI: one visit per day', merged.length === 1 && merged[0].detail === 'Dr. Ana Ruiz', merged);
}

async function privacy() {
  const { checkLabText } = require('@/lib/reader/labs') as typeof import('@/lib/reader/labs');
  const TEXT = 'Collected 10/02/2026\nGlucose 95 mg/dL 65-99\nHIV-1/2 Antigen and Antibodies Non Reactive Non Reactive\nChlamydia trachomatis, NAA Negative Negative\nTSH 1.9 uIU/mL 0.45-4.50';
  const rules = genericLabRows(TEXT);
  const seen: string[] = [];
  const ask = async (_s: string, user: string) => {
    seen.push(user);
    return JSON.stringify({ results: [{ name: 'Glucose', value: '95', unit: 'mg/dL', range: '65-99' }] });
  };
  const cloud = await checkLabText(TEXT, rules, ask, { cloud: true });
  ok('cloud: no private line reaches the AI', seen.length > 0 && seen.every((u) => !/hiv|chlamydia/i.test(u)), seen);
  ok('cloud: private rows not checked, nothing marked', !Object.keys(cloud.review).length && !cloud.suggestions.some((r) => /hiv|chlamydia/i.test(r.name)));
  seen.length = 0;
  await checkLabText(TEXT, rules, ask, { cloud: false });
  ok('on the phone: Gemma may see everything', seen.some((u) => /hiv/i.test(u)));
}

// Pill-bottle labels print the patient's name next to the drug ("ROSUVASTATIN LEE"): never part of the name.
{
  const { tidyMedText, cleanMedName, splitMedText } = require('@/lib/med-name') as typeof import('@/lib/med-name');
  ok('label: "Rosuvastatin Lee 40mg" with last name Lee → "Rosuvastatin 40mg"', tidyMedText('Rosuvastatin Lee 40mg', ['Rosa Lee']).raw_text === 'Rosuvastatin 40mg');
  ok('label: the reader\'s patient field comes off the name', cleanMedName('ROSUVASTATIN TEST', ['Rosa Test']) === 'ROSUVASTATIN');
  ok('label: a name alone is never emptied', cleanMedName('Lee', ['Rosa Lee']) === 'Lee');
  const parts = splitMedText('OZEMPIC · 0.25 mg · Administer 0.5 mg under the skin weekly');
  ok('label: name, strength and directions split', parts.name === 'OZEMPIC' && parts.strength === '0.25 mg' && /under the skin/.test(parts.directions), parts);
}

await privacy();
await pastedVisits();
console.log(`reader-check: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
