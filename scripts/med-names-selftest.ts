// @ts-nocheck -- a bun script: checked by running it, not by the app's tsc.
// "Metfo" is asked about before it is saved; real names, brands, Spanish names, supplements and teas are not blocked.
// Run: bun scripts/med-names-selftest.ts
import { fixName, knownMedicine, medicinesIn, suggestMedicines, unknownMedicines } from '@/lib/med-names';
import { COMMON_MEDS } from '@/lib/route-words';
let pass = 0;
let fail = 0;
const ok = (c, what, got = '') => (c ? pass++ : (fail++, console.log('FAIL', what, got)));

for (const m of ['metformin', 'Metformin ER 500 mg twice a day', 'metformina', 'Lipitor', 'atorvastatin 20 mg', 'Eliquis', 'omeprazol', 'vitamin D', 'baby aspirin', 'fish oil', 'insulin glargine', 'insulina', 'Tylenol PM', 'furosemida', 'ibuprofeno', 'levothyroxine 50mcg']) ok(knownMedicine(m), `known: ${m}`);
const unknown = COMMON_MEDS.filter((m) => !knownMedicine(m));
ok(unknown.length <= COMMON_MEDS.length * 0.03, 'the everyday medicines are known', unknown);
for (const [typed, want] of [['Metfo', 'metformin'], ['metfo 500 mg', 'metformin'], ['lisinipril', 'lisinopril'], ['lipator', 'lipitor'], ['ozempik', 'ozempic'], ['losarten', 'losartan'], ['metfòmin', 'metformin'], ['paracetamol', 'acetaminophen'], ['levotiroxina', 'levothyroxine'], ['wozouvastatin', 'rosuvastatin'], ['atorvastatn', 'atorvastatin'], ['gabapentn', 'gabapentin']])
  ok(suggestMedicines(typed)[0] === want, `${typed} → ${want}`, suggestMedicines(typed));
for (const x of ['ginger tea', 'Leqembi', 'zzzzz', 'water pill', 'birth control', 'manzanilla']) ok(!suggestMedicines(x).length, `no wrong guess for ${x}`, suggestMedicines(x));
ok(unknownMedicines(['Metfo', 'aspirin']).length === 1, 'only the unknown one is asked about');
ok(fixName('metfo 500 mg', 'metformin') === 'metformin 500 mg', 'the dose is kept');
ok(fixName('Metfo', 'metformin') === 'metformin', 'a bare name is replaced');
ok(JSON.stringify(medicinesIn('is atorvastatin 20 mg a lot?')) === '[{"medicine":"atorvastatin","strength":"20 mg"}]', 'name and strength in a question');
ok(medicinesIn('losartan 12.5 mg and ibuprofen').length === 2, 'two medicines');
for (const q of ['Is there a free clinic near me?', 'what is my glucose', 'help me find a dentist who takes payment plans', 'how do I lower my cholesterol', 'my knee hurts and I need a doctor']) ok(!medicinesIn(q).length, `no medicine in: ${q}`, medicinesIn(q));
const t0 = performance.now();
suggestMedicines('metfoo');
ok(performance.now() - t0 < 50, 'quick');
console.log(`med-names: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
