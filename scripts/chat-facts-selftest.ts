/**
 * The facts the app works out in code before the AI answers, checked on Rosa's test records (from the
 * 100-question real-answer run): stopped medicines, dose changes and why, family history, vaccine series,
 * colon screening, bills, goals, doctors, allergy clashes, low sugar, follow-ups. Run: bun scripts/chat-facts-selftest.ts
 */
import { KB, KB_TODAY, ROSA } from './kb-testset/generate';
import { bunSql } from './kb/bun-sql';
import type { AllergyRow } from '@/lib/allergy-check';
import type { GraphRuntime } from '@/lib/health-graph/runtime';

// No phone here: the app modules that reach for React Native get stand-ins, then load.
const { mock } = require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } };
mock.module('react-native', () => ({ Linking: { openURL: async () => {} }, Platform: { OS: 'ios', select: (o: { ios?: unknown }) => o.ios }, AccessibilityInfo: {} }));
mock.module('expo-router', () => ({ router: { push: () => {} } }));
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {}, multiGet: async () => [] } }));
mock.module('@/lib/consent', () => ({ cloudAllows: () => false }));
const { allergyClash } = await import('@/lib/allergy-check');
const { answerNotes, isLowSugar } = await import('@/lib/answer-notes');
const { aboutEarlier } = await import('@/lib/follow-up');
const { allergyAsked, labAsked, coverageLine, colonScreening, conditionsNamed, doctorsNamed, goalChecks, medsNamed, owed, vaccinesNamed } = await import('@/lib/health-graph/facts');
const { voiceIntent } = await import('@/lib/voice-intent');

let bad = 0;
const ok = (name: string, pass: boolean, got?: unknown) => {
  if (!pass) bad++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : `\n     got: ${String(got).slice(0, 400)}`}`);
};

const sql = bunSql();
for (const [table, rows] of Object.entries(KB as unknown as Record<string, unknown>)) {
  if (!Array.isArray(rows) || !rows.length || typeof rows[0] !== 'object') continue;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r as object)).concat('deleted_at'))];
  await sql.exec(`CREATE TABLE IF NOT EXISTS "${table}" (${cols.map((c) => `"${c}"`).join(', ')})`);
  for (const r of rows as Record<string, unknown>[])
    await sql.run(`INSERT INTO "${table}" VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => { const v = r[c]; return v == null ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : (v as string | number); }));
}
const rt = { sql } as unknown as GraphRuntime;

// Medicines: the old strength is STOPPED, the new one taken now; dose changes carry their reason.
const glu = await medsNamed(rt, ROSA, 'Am I still taking Glucophage 500?');
ok('Glucophage 500 stopped, 1000 taken now', /STOPPED/.test(glu) && /TAKING NOW/.test(glu), glu);
const ins = await medsNamed(rt, ROSA, 'Tell me about my insulin Has the dose changed? Why?');
ok('insulin change says why (low sugar)', /14 to 12/.test(ins) && /why: .*low blood sugar/i.test(ins), ins);

// Conditions and family history.
const dm = await conditionsNamed(rt, ROSA, 'How long have I had diabetes?', KB_TODAY);
ok('diabetes since 2021: 5 years and 9 months', /5 years and 9 months/.test(dm), dm);
const cough = await conditionsNamed(rt, ROSA, 'Did my cough go away?', KB_TODAY);
ok('cough went away', /WENT AWAY/.test(cough), cough);
const heart = await conditionsNamed(rt, ROSA, 'Does anyone in my family have heart disease?', KB_TODAY);
ok('family heart disease: yes', /^.*YES, their family history lists heart disease/m.test(heart), heart);
const dmFam = await conditionsNamed(rt, ROSA, 'Does diabetes run in my family?', KB_TODAY);
ok('family diabetes: not listed', /does NOT list/.test(dmFam) && !/YES/.test(dmFam), dmFam);

// Worked-out lines asked for by the fine-tune check (docs/v2/finetune-computed-facts.md).
const sulfa = await allergyAsked(rt, ROSA, 'Am I allergic to sulfa?');
ok('allergy check: sulfa IS on the list', /^Allergy check: "sulfa" IS on their saved allergy list: Sulfa drugs/.test(sulfa), sulfa);
const pen = await allergyAsked(rt, ROSA, 'Am I allergic to penicillin?');
ok('allergy check: penicillin NOT on the list, saved ones named', /"penicillin" is NOT on their saved allergy list\. Saved \(2\): Sulfa drugs.*Lisinopril \(a side effect, not an allergy\)/.test(pen), pen);
ok('allergy check: Spanish', /"penicilina" is NOT/.test(await allergyAsked(rt, ROSA, '¿Soy alérgica a la penicilina?')));
ok('allergy check: not for "what are my allergies"', (await allergyAsked(rt, ROSA, 'What are my allergies?')) === '');
const gout = await conditionsNamed(rt, ROSA, 'Do I have gout?', KB_TODAY);
ok('condition check: gout NOT saved, list given', /^Condition check: "gout" is NOT on their saved conditions\. Saved \(5\): Type 2 diabetes;.*Dry cough \(went away\)/.test(gout), gout);
ok('condition check: diabetes still YES', /answer is YES \(Type 2 diabetes/.test(await conditionsNamed(rt, ROSA, 'Do I have diabetes?', KB_TODAY)));
for (const q of ['Do I have to fast before my labs?', 'Do I have an appointment next week?', 'Am I due for a mammogram?', 'Do I have any refills left?'])
  ok(`condition check: not for "${q}"`, !/Condition check/.test(await conditionsNamed(rt, ROSA, q, KB_TODAY)), await conditionsNamed(rt, ROSA, q, KB_TODAY));
const g500 = await medsNamed(rt, ROSA, 'Am I still taking Glucophage 500?', KB_TODAY);
ok('yes/no: Glucophage 500 is NO (stopped), 1000 named as now', /^From their saved list: NO, Metformin 500 mg is STOPPED \(Jul 18, 2023\).*They take Metformin 1000 mg/.test(g500), g500);
const met = await medsNamed(rt, ROSA, 'Am I taking metformin?', KB_TODAY);
ok('yes/no: metformin YES', /^From their saved list: YES, Metformin 1000 mg/.test(met), met);
ok('same strength in two wordings is not "different doses"', !/different doses/.test(met), met);
ok('taking-now line says how long', /since Jul 18, 2023 \(3 years/.test(met), met);
await sql.run("INSERT INTO medications (id, person_id, display, dose_text, started_on, taking) VALUES ('zl1', 'zed', 'Lisinopril 10 mg tablet', 'once a day', '2016-10-21', 'yes')");
await sql.run("INSERT INTO medications (id, person_id, display, dose_text, started_on, taking) VALUES ('zl2', 'zed', 'Lisinopril/HCTZ 20/12.5 mg', 'once a day', '2016-05-02', 'yes')");
const two = await medsNamed(rt, 'zed', 'What dose of lisinopril do I take?', KB_TODAY);
ok('two current doses: says which started later', /Lisinopril: 2 entries are marked current at different doses: Lisinopril 10 mg tablet \(since Oct 21, 2016\) and Lisinopril\/HCTZ 20\/12\.5 mg \(since May 2, 2016\)\. The newer start is Lisinopril 10 mg tablet\./.test(two), two);

// Names a photo reader garbled, brand names, salt words, Spanish (fine-tune harvest: 120 of 792 lacked the line).
for (const [id, display, taking, stopped] of [
  ['g1', '1isinopril 10 MG Oral Tablet', 'yes', null], ['g2', 'Napr0xen sodium 220 MG Oral Tablet', 'stopped', '2025-01-20'],
  ['g3', 's0dium fluoride 0.0272 MG/MG Oral Gel', 'yes', null], ['g4', '24 HR Metf0rmin hydrochloride 500 MG Extended Release Oral Tablet', 'yes', null],
  ['g5', 'Amlodipine 5 MG Oral Tablet', 'yes', null], ['g6', 'Advi1 200 MG', 'stopped', '2022-08-12'],
] as const) await sql.run("INSERT INTO medications (id, person_id, display, taking, stopped_on) VALUES (?, 'gar', ?, ?, ?)", id, display, taking, stopped);
const yn = async (q: string) => (await medsNamed(rt, 'gar', q, KB_TODAY)).split('\n')[0];
ok('garbled "1isinopril" answers "am I still taking lisinopril"', /YES, 1isinopril 10 MG/.test(await yn('Am I still taking lisinopril?')), await yn('Am I still taking lisinopril?'));
ok('garbled "Napr0xen": stopped is NO', /NO, Napr0xen sodium/.test(await yn('Am I still taking naproxen?')), await yn('Am I still taking naproxen?'));
ok('"sodium" is sodium fluoride, not naproxen sodium', /YES, s0dium fluoride/.test(await yn('Am I still taking sodium?')), await yn('Am I still taking sodium?'));
ok('"24 HR Metf0rmin" is metformin', /YES, 24 HR Metf0rmin/.test(await yn('Am I still taking metformin?')), await yn('Am I still taking metformin?'));
ok('brand asked, generic saved: Norvasc is amlodipine', /YES, Amlodipine 5 MG/.test(await yn('Am I still taking Norvasc?')), await yn('Am I still taking Norvasc?'));
ok('garbled brand "Advi1": stopped is NO', /NO, Advi1 200 MG/.test(await yn('Am I still taking advil?')), await yn('Am I still taking advil?'));
ok('Spanish "¿Todavía tomo lisinopril?"', /YES, 1isinopril/.test(await yn('¿Todavía tomo lisinopril?')), await yn('¿Todavía tomo lisinopril?'));

// Everyday lab names found by code: platelets (not the platelet SIZE test), WBC saved as "Leukocytes", and "my last
// cholesterol" as the total, not the LDL.
const labCols = (await sql.all<{ name: string }>('PRAGMA table_info(lab_results)')).map((c) => c.name);
for (const c of ['loinc', 'display', 'value', 'unit', 'ref_low', 'ref_high', 'status', 'test_key', 'observed_on']) if (!labCols.includes(c)) await sql.exec(`ALTER TABLE lab_results ADD COLUMN "${c}"`);
for (const [id, key, loinc, display, value, on, lo, hi] of [
  ['l1', 'platelet-mean-volume-in-blood', '32623-1', 'Platelet [Entitic mean volume] in Blood', 10, '2025-08-22', null, null],
  ['l2', 'platelets-volume-in-blood-by-automated-count', '777-3', 'Platelets [#/volume] in Blood by Automated count', 129, '2025-08-22', 150, 400],
  ['l3', 'platelets-volume-in-blood-by-automated-count', '777-3', 'Platelets [#/volume] in Blood by Automated count', 210, '2023-01-10', 150, 400],
  ['l4', 'leukocytes-volume-in-blood-by-automated-count', '6690-2', 'Leuk0cytes [#/volume] in Blood by Automated count', 3.6, '2026-06-13', 3.8, 10.8],
  ['l5', 'cholesterol-in-ldl-mass-volume-in-serum-or-plasma-by-direct-assay', '18262-6', 'Cholesterol in LDL [Mass/volume]', 145.6, '2026-07-26', null, 99],
  ['l6', 'cholesterol-mass-volume-in-serum-or-plasma', '2093-3', 'Cholesterol [Mass/volume] in Serum or Plasma', 156.2, '2026-07-26', null, 199],
] as const) await sql.run("INSERT INTO lab_results (id, person_id, test_key, loinc, display, value, unit, observed_on, ref_low, ref_high, status) VALUES (?, 'labz', ?, ?, ?, ?, 'x', ?, ?, ?, 'confirmed')", id, key, loinc, display, value, on, lo, hi);
const plt = await labAsked(rt, 'labz', '¿Mi último plaquetas está normal?');
ok('Spanish "plaquetas" finds the platelet COUNT, low', /Platelets \[#\/volume\].*: 129 x on Aug 22, 2025; BELOW/.test(plt) && /the one before: 210/.test(plt), plt);
const wbc = await labAsked(rt, 'labz', 'Is my last white blood cell count normal?');
ok('"white blood cell count" finds a garbled "Leuk0cytes" row, low', /: 3\.6 x on Jun 13, 2026; BELOW/.test(wbc), wbc);
const chol = await labAsked(rt, 'labz', 'What was my last cholesterol?');
ok('"my last cholesterol" is the total, not the LDL', /total cholesterol.*Cholesterol \[Mass\/volume\] in Serum or Plasma: 156\.2/.test(chol) && !/LDL/.test(chol), chol);
ok('"my LDL cholesterol" is left to the search (no total-cholesterol line)', (await labAsked(rt, 'labz', 'What was my last LDL cholesterol?')) === '');
ok('"what is cholesterol?" is not about their own result', (await labAsked(rt, 'labz', 'What is cholesterol?')) === '');

const eyes = await conditionsNamed(rt, ROSA, '¿Tengo problemas de los ojos por la diabetes?', KB_TODAY);
ok('Spanish "do I have eye problems": YES in code', /answer is YES \(Mild diabetic retinopathy/.test(eyes), eyes);
const cov = await coverageLine(rt, ROSA, KB_TODAY);
ok('insured now: Harborview, never "no insurance"', /Harborview/.test(cov) && /Never say they have no insurance/.test(cov) && !/Seabright/.test(cov), cov);
ok('metformin + kidneys: label note', /does not damage the kidneys/.test(answerNotes('Does metformin hurt the kidneys?', null, false)));
ok('metformin + alcohol: label note', /lactic acidosis/.test(answerNotes('Can I drink alcohol with metformin?', null, false)));

// Vaccines, colon screening, bills, goals, doctors.
const shing = await vaccinesNamed(rt, ROSA, 'Did I get both Shingrix doses?');
ok('Shingrix series complete', /ALL 2 doses done/.test(shing), shing);
const flu = await vaccinesNamed(rt, ROSA, '¿Cuándo fue mi última vacuna de la gripe?');
ok('latest flu shot Nov 10, 2026 (Spanish question)', /LATEST on Nov 10, 2026/.test(flu), flu);
const colon = await colonScreening(rt, ROSA, KB_TODAY);
ok('colon: two FIT tests, no colonoscopy', /FIT\) on Jun 30, 2025/.test(colon) && /No colonoscopy is saved/.test(colon), colon);
const bills = await owed(rt, ROSA, KB_TODAY);
ok('owes $0', /\$0/.test(bills), bills);
const goal = await goalChecks(rt, ROSA, 'Am I close to my A1c goal?');
ok('A1c 6.8 meets the goal of under 7', /MEETS/.test(goal) && /REACHED/.test(goal), goal);
const patel = await doctorsNamed(rt, ROSA, "What is Dr. Patel's phone number?", KB_TODAY);
ok("Dr. Patel's phone", /\(561\) 555-0188/.test(patel), patel);
const ruiz = await doctorsNamed(rt, ROSA, 'What happened to Dr. Ruiz?', KB_TODAY);
ok('Dr. Ruiz no longer their doctor', /NO LONGER/.test(ruiz), ruiz);

// Plain code: allergy clashes, low sugar, follow-ups, routes, the reply cleanup.
const allergies: AllergyRow[] = [
  { substance: 'Sulfa drugs (sulfamethoxazole)', reaction: 'rash', kind: 'allergy' } as AllergyRow,
  { substance: 'Lisinopril', reaction: 'dry cough', kind: 'side_effect' } as AllergyRow,
];
ok('Bactrim clashes with sulfa', allergyClash('Can I take Bactrim?', allergies).length === 1);
ok('Tylenol: no clash', allergyClash('Can I take Tylenol?', allergies).length === 0);
ok('"why did I stop lisinopril": no clash', allergyClash('Why did I stop lisinopril?', allergies).length === 0);
ok('sugar 52 is low', isLowSugar('I feel shaky and sweaty and my sugar is 52'));
ok('under 70 is low', isLowSugar('What do I do if my sugar is under 70?'));
ok('sugar 120 is not low', !isLowSugar('my sugar is 120 today'));
const hist = [
  { role: 'me' as const, text: 'Tell me about my insulin' },
  { role: 'ai' as const, text: '…' },
  { role: 'me' as const, text: 'Has the dose changed?' },
  { role: 'ai' as const, text: '…' },
];
ok('"Why?" carries the insulin question too', /insulin/.test(aboutEarlier('Why?', hist) ?? ''), aboutEarlier('Why?', hist));
ok('"Show me my A1c over the years" is answered, not routed', voiceIntent('Show me my A1c over the years').kind !== 'route', voiceIntent('Show me my A1c over the years').kind);
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
