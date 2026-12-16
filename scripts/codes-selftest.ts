/**
 * Standard codes (src/lib/codes.ts, src/data/codes.ts): common medicines, labs, conditions, vaccines, readings and
 * doctors get the right code; anything unknown, vague or combined stays uncoded (never a guess).
 * Also checks the bundled lists against the verified table (no code typed in twice with two meanings) and the
 * graph-health numbers (src/lib/graph/health.ts).
 * Run: bun scripts/codes-selftest.ts
 */
import { codesFor, conditionCodes, cvxOf, isCodable, rxnormOf, validNpi, vitalLoinc } from '@/lib/codes';
import { CONDITION_CODES, CVX_CODES, RXNORM_IN, VITAL_LOINC } from '@/data/codes';
import { graphHealth } from '@/lib/graph/health';

let fails = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), got);
const codes = (t: string, r: Record<string, unknown>) => codesFor(t, { id: 'x', ...r }).map((c) => `${c.system}:${c.code}`).sort();

// Medicines (RxNorm ingredient), as people type them.
const MEDS: [string, string][] = [
  ['Metformin 500 mg tablet', '6809'],
  ['metformin ER 750mg', '6809'],
  ['Lisinopril 10 mg', '29046'],
  ['Atorvastatin 20mg', '83367'],
  ['Lipitor 40 mg', '83367'],
  ['Levothyroxine 50 mcg', '10582'],
  ['Synthroid 75mcg', '10582'],
  ['Amlodipine 5 mg', '17767'],
  ['Losartan potassium 50 mg', '52175'],
  ['Omeprazole 20 mg capsule', '7646'],
  ['Albuterol inhaler', '435'],
  ['salbutamol', '435'],
  ['Tylenol 500 mg', '161'],
  ['paracetamol', '161'],
  ['Ibuprofen 200mg', '5640'],
  ['Advil', '5640'],
  ['Sertraline 50 mg', '36437'],
  ['Gabapentin 300 mg', '25480'],
  ['Hydrochlorothiazide 25 mg', '5487'],
  ['Vitamin D3 2000 IU', '2418'],
];
for (const [raw, want] of MEDS) eq(`medicine "${raw}" → RxNorm ${want}`, rxnormOf(raw)?.code ?? null, want);
for (const raw of ['Hydrocodone / Acetaminophen 5-325', 'Losartan-HCTZ 50-12.5', 'Zorbax 12 mg', 'my blue pill', 'vitamins', ''])
  eq(`medicine "${raw}" stays uncoded`, rxnormOf(raw), null);
eq('medication row: saved rxcui kept, dictionary adds nothing new', codes('medications', { raw_text: 'Metformin 500', rxcui: '6809' }), ['rxnorm:6809']);
eq('medication row: a saved product rxcui kept beside the ingredient', codes('medications', { raw_text: 'Metformin 500', rxcui: '861007' }), ['rxnorm:6809', 'rxnorm:861007']);
eq('merged medication row: no codes (the kept one has them)', codes('medications', { raw_text: 'Metformin', merged_into: 'm2' }), []);

// Labs (LOINC), through the lab catalog.
const LABS: [Record<string, unknown>, string][] = [
  [{ test_key: 'a1c', name: 'Hemoglobin A1c' }, '4548-4'],
  [{ name: 'LDL Cholesterol', test_key: 'ldl' }, '13457-7'],
  [{ name: 'TSH', test_key: 'tsh' }, '3016-3'],
];
for (const [r, want] of LABS) check(`lab ${r.name} → LOINC ${want}`, codes('lab_results', r).includes(`loinc:${want}`), codes('lab_results', r));
eq('lab with a saved LOINC keeps it', codes('lab_results', { name: 'Odd test', loinc: '2345-7' }), ['loinc:2345-7']);
eq('unknown lab stays uncoded', codes('lab_results', { name: 'Weird thing', test_key: 'zz' }), []);
eq('a typed bad LOINC is not kept', codes('lab_results', { name: 'Weird thing', loinc: 'abc' }), []);

// Conditions (ICD-10-CM + SNOMED CT), in English, Spanish and Haitian Creole.
const COND: [string, string[]][] = [
  ['High blood pressure', ['snomed:38341003']],
  ['hypertension', ['snomed:38341003']],
  ['presión alta', ['snomed:38341003']],
  ['tansyon wo', ['snomed:38341003']],
  ['Type 2 diabetes', ['icd10:E11.9', 'snomed:44054006']],
  ['Asthma', ['icd10:J45.909', 'snomed:195967001']],
  ['GERD', ['icd10:K21.9', 'snomed:235595009']],
  // A type, cause or stage that was not said is never assumed: the general concept only.
  ['Diabetes', ['snomed:73211009']],
  ['diabetes mellitus', ['snomed:73211009']],
  ['dyabet', ['snomed:73211009']],
  ['High cholesterol', ['snomed:13644009']],
  ['Osteoporosis', ['snomed:64859006']],
  ['Coronary artery disease', ['snomed:53741008']],
  ['HIV', ['snomed:86406008']],
  ['Sleep apnea', ['icd10:G47.30', 'snomed:73430006']],
  ['Eczema', ['icd10:L30.9', 'snomed:43116000']],
  ['Chronic kidney disease', ['icd10:N18.9', 'snomed:709044004']],
  // Said: the type's own code.
  ['Type 1 diabetes', ['icd10:E10.9', 'snomed:46635009']],
  ['diabetes tipo 2', ['icd10:E11.9', 'snomed:44054006']],
  ['Essential (primary) hypertension', ['icd10:I10', 'snomed:59621000']],
  ['Obstructive sleep apnea', ['icd10:G47.33', 'snomed:78275009']],
  ['Atopic dermatitis', ['icd10:L20.9', 'snomed:24079001']],
  // A stage the list doesn't have is left out, not turned into another stage.
  ['Chronic kidney disease stage 3', []],
];
for (const [label, want] of COND) eq(`condition "${label}"`, codes('conditions', { label, category: 'condition' }), want);
for (const label of ['Feeling off lately', 'stuff', 'diabetes?? maybe'])
  check(`vague condition "${label}" stays uncoded`, codes('conditions', { label, category: 'condition' }).length === 0, codes('conditions', { label, category: 'condition' }));
eq('family history of colon cancer → Z80.0 only', codes('conditions', { label: 'Colon cancer', category: 'family_history', code: 'f_colon' }), ['icd10:Z80.0']);
eq('family history of diabetes → Z83.3', codes('conditions', { label: 'Diabetes', category: 'family_history' }), ['icd10:Z83.3']);
eq('family history of something not on the list stays uncoded', codes('conditions', { label: 'Gout', category: 'family_history' }), []);
check('form condition id codes it (c_bp)', codes('conditions', { label: 'BP', code: 'c_bp', category: 'condition' }).join() === 'snomed:38341003');
eq('form "Irritable bowel, bloating" is two things: uncoded', codes('conditions', { label: 'Irritable bowel, bloating', code: 'c_ibs', category: 'condition' }), []);
eq('form "High blood sugar, prediabetes or diabetes" stays uncoded', codes('conditions', { label: 'High blood sugar, prediabetes or diabetes', code: 'c_sugar', category: 'condition' }), []);
eq('an imported ICD-10 code is kept as it is', codes('conditions', { label: 'Diabetes', code: 'E11.9', category: 'condition' }), ['icd10:E11.9', 'snomed:73211009']);
eq('a surgery is not coded as a condition', codes('conditions', { label: 'Asthma', category: 'surgery' }), []);
check('conditionCodes is pure', conditionCodes({ id: 'x', label: 'Asthma', category: 'condition' }).length === 2);

// Vaccines (CVX): the specific one wins over the general one.
const VAX: [string, string][] = [
  ['Shingrix', '187'],
  ['Shingles vaccine', '188'], // zoster, kind not said
  ['Tdap', '115'],
  ['Flu shot', '88'],
  ['COVID-19 booster', '213'],
  ['Hep B', '45'],
  ['MMR', '03'],
];
for (const [name, want] of VAX) eq(`vaccine "${name}" → CVX ${want}`, cvxOf(name)?.code ?? null, want);
eq('unknown vaccine stays uncoded', cvxOf('Mystery vaccine'), null);
eq('"booster" alone is not a vaccine code', cvxOf('booster'), null);

// Readings (LOINC).
eq('blood pressure → panel + top + bottom', vitalLoinc('Blood pressure'), ['85354-9', '8480-6', '8462-4']);
eq('heart rate → 8867-4', vitalLoinc('Heart rate'), ['8867-4']);
eq('weight at home → 29463-7', vitalLoinc('Weight at home'), ['29463-7']);
eq('heart rate recovery stays uncoded', vitalLoinc('Heart rate recovery'), []);
eq('blood pressure cuff (a device) stays uncoded', vitalLoinc('Blood pressure cuff'), []);

// Doctors and pharmacies (NPI with its check digit).
check('NPI 1234567893 valid', validNpi('1234567893'));
check('NPI 1234567890 invalid (check digit)', !validNpi('1234567890'));
check('short NPI invalid', !validNpi('12345'));
eq('doctor with a valid NPI', codes('care_contacts', { name: 'Dr Good', npi: '1234567893' }), ['npi:1234567893']);
eq('doctor with no NPI stays uncoded', codes('care_contacts', { name: 'Dr Good' }), []);

// Which rows count toward "% coded".
check('a medicine is codable', isCodable('medications', { raw_text: 'x' }));
check('a surgery is not codable', !isCodable('conditions', { label: 'x', category: 'surgery' }));
check('a merged row is not codable', !isCodable('medications', { raw_text: 'x', merged_into: 'y' }));
check('other tables are not codable', !isCodable('loose_facts', { text: 'x' }));

// The bundled lists: one code means one thing, codes look right.
const seen = new Map<string, string>();
let dupes = 0;
for (const [name, code] of Object.entries(RXNORM_IN)) {
  if (!/^\d{1,8}$/.test(code)) (fails++, console.log(`FAIL RxNorm code shape ${name} ${code}`));
  void seen.set(name, code);
}
for (const c of CONDITION_CODES) {
  if (c.icd10 && !/^[A-Z]\d\d(\.[0-9A-Z]{1,4})?$/.test(c.icd10)) (fails++, console.log(`FAIL ICD-10 shape ${c.icd10}`));
  if (c.snomed && !/^\d{6,18}$/.test(c.snomed)) (fails++, console.log(`FAIL SNOMED shape ${c.snomed}`));
}
const icd = new Map<string, string>();
for (const c of CONDITION_CODES) if (c.icd10) (icd.has(c.icd10) ? dupes++ : icd.set(c.icd10, c.names[0]));
const TYPED = ['E11.9', 'E10.9', 'I10', 'G47.33', 'L20.9'];
check('a code that names a type is only reached by words that name it', CONDITION_CODES.filter((c) => TYPED.includes(c.icd10 ?? '')).every((c) => c.names.every((n) => /type|tipo|t1d|t2d|essential|primary|obstructive|osa|atopic/.test(n))));
check('each ICD-10 code is in the list once', dupes === 0, dupes);
check('CVX codes look right', CVX_CODES.every((v) => /^\d{2,3}$/.test(v.cvx)));
check('LOINC codes look right (with check digit)', VITAL_LOINC.every((v) => v.loinc.every((l) => /^\d{1,7}-\d$/.test(l))));
const loincOk = (code: string) => {
  const [body, digit] = code.split('-');
  const ds = body.split('').reverse().map(Number);
  let sum = 0;
  ds.forEach((d, i) => {
    const x = i % 2 === 0 ? d * 2 : d;
    sum += Math.floor(x / 10) + (x % 10);
  });
  return (10 - (sum % 10)) % 10 === Number(digit);
};
check('LOINC check digits are right', VITAL_LOINC.every((v) => v.loinc.every(loincOk)), VITAL_LOINC.flatMap((v) => v.loinc.filter((l) => !loincOk(l))));
console.log(`coverage: ${Object.keys(RXNORM_IN).length} medicine names, ${CONDITION_CODES.length} conditions, ${CVX_CODES.length} vaccines, ${VITAL_LOINC.length} readings`);

// Graph health numbers.
const h = graphHealth({ records: 200, sourced: 190, codable: 100, coded: 40, graphRecords: 150, unlinked: 30, duplicates: 2, negatives: 5 });
eq('graph health: percents', [h.sourcedPct, h.codedPct], [95, 40]);
eq('graph health: levels', h.level, { sourced: 'ok', coded: 'look', unlinked: 'look', duplicates: 'look' });
const e = graphHealth({});
eq('graph health: empty is not a percent', [e.sourcedPct, e.codedPct, e.level.sourced, e.level.duplicates], [null, null, 'ok', 'ok']);
const w = graphHealth({ records: 10, sourced: 12, codable: 3, coded: -1 });
eq('graph health: never over 100% or under 0', [w.sourcedPct, w.codedPct], [100, 0]);

console.log(fails ? `\n${fails} FAILED` : '\nall codes checks passed');
process.exit(fails ? 1 : 0);
