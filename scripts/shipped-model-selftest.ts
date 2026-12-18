/**
 * What the model that ships says about the made-up test people: messy, phone-shaped records, not the tidy people it
 * was trained on. Found 2026-12-16: high scores there, unsafe sentences here. Run: bun scripts/shipped-model-selftest.ts
 * (add `show` to print every sentence).
 */
import { syncKb } from '@/lib/kb/write';
import * as H from '@/lib/health-graph/learn';
import { effectFits, forecastFits, isSupply, labFits, questionFits, routineCondition, stepFits, tooSoon, usefulRange, type RulePerson } from '@/lib/health-graph/learn-rules';
import { personIndex } from '@/lib/pocket-graph/learn/features';
import { GraphLearner } from '@/lib/pocket-graph/learn/infer';
import { readGraph } from '@/lib/pocket-graph/learn/read';
import { loadPgw } from '@/lib/pocket-graph/learn/weights';
import { KB } from './kb-testset/generate';
import './kb-testset/people2';
import { bunSql } from './kb/bun-sql';

declare const process: { argv: string[]; exit(code: number): never };
declare const require: (m: string) => any;
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));

// ---- 1. the rules alone
const P = (o: Partial<RulePerson> = {}): RulePerson => ({ age: 50, female: true, conditions: [], medicines: [], done: [], ...o });
const LABS = Object.keys(H.LAB_WORDS);
ok(LABS.every((l) => !labFits(l, P({ age: 12, conditions: ['Asthma', 'Type 1 diabetes'] }))), 'a child is never told a lab is due by the model');
ok(LABS.every((l) => !labFits(l, P({ age: null, conditions: ['Type 2 diabetes'] }))), 'no birth year: no lab reminders');
ok(labFits('a1c', P({ age: 28, conditions: ['Type 2 diabetes'] })) && !labFits('a1c', P({ age: 28 })) && labFits('a1c', P({ age: 50 })), 'A1c: diabetes, or 35 to 70');
ok(labFits('inr', P({ medicines: ['Warfarin 5 mg'] })) && !labFits('inr', P()), 'INR only with warfarin');
ok(labFits('egfr', P({ age: 30, medicines: ['Lisinopril 10 mg'] })) && !labFits('egfr', P({ age: 29, conditions: ['Iron deficiency anemia'] })), 'kidney test needs a reason');
ok(!labFits('psa', P({ age: 60, female: false })) && !labFits('something_new', P()), 'a lab the rules do not list is never shown');
ok(!stepFits('mammogram', P({ female: false })) && !stepFits('mammogram', P({ female: null })) && stepFits('mammogram', P()), 'mammogram: women 40 to 74');
ok(!stepFits('cervical_screening', P({ conditions: ['Hysterectomy 2015'] })) && stepFits('cervical_screening', P()), 'no Pap after a hysterectomy');
ok(!stepFits('shingles_vaccine', P({ age: 30 })) && !stepFits('shingles_vaccine', P({ age: null })) && stepFits('flu_vaccine', P({ age: null })), 'unknown age: only steps for everyone');
ok(!stepFits('flu_vaccine', P({ done: [{ name: 'Influenza vaccine', daysAgo: 40 }] })) && stepFits('flu_vaccine', P({ done: [{ name: 'Flu shot', daysAgo: 400 }] })), 'a flu shot 40 days ago: not suggested again');
ok(!effectFits('Metformin 500 mg', { kind: 'condition', name: 'Type 2 diabetes' }, false) && !effectFits('Metformin', { kind: 'symptom', name: 'Type 2 diabetes' }, false), 'an illness is never a "side effect"');
ok(!effectFits('Ibuprofen', { kind: 'symptom', name: 'Headache' }, true) && effectFits('Lisinopril', { kind: 'symptom', name: 'Dry cough' }, false), 'nor is what the medicine is for; a real symptom can be asked about');
ok(isSupply('Pen needles 32G 4 mm') && isSupply('Glucose test strips (Accu-Chek Guide)') && !isSupply('Metformin 500 mg tablets'), 'supplies are not medicines');
ok(tooSoon('Hemoglobin A1c', 20) && !tooSoon('Hemoglobin A1c', 90) && !tooSoon('Glucose', 1) && !tooSoon('INR', 7) && !tooSoon('Creatinine', 7), 'too soon: never for tests watched closely on purpose');
ok(usefulRange(50, 150) && !usefulRange(1070, 17245) && !usefulRange(0, 90), 'dollar ranges must be narrow enough to help');

const past = (...v: [number, number][]) => v.map(([daysAgo, value]) => ({ daysAgo, value }));
const near = { mean: 6.4, lo: 6.0, hi: 6.8 };
ok(forecastFits('a1c', 50, past([200, 6.5], [100, 6.4]), near), 'two recent A1c results: a range can be shown');
ok(!forecastFits('a1c', 50, past([100, 6.4]), near) && !forecastFits('a1c', null, past([200, 6.5], [100, 6.4]), near) && !forecastFits('a1c', 12, past([200, 6.5], [100, 6.4]), near), 'one result, no birth year or a child: no range');
ok(!forecastFits('a1c', 50, past([900, 6.5], [800, 6.4]), near) && !forecastFits('a1c', 50, past([200, 10], [100, 11]), { mean: 10.5, lo: 10, hi: 11 }), 'old or very high results: no range');
ok(!forecastFits('systolic_bp', 50, past([0, 128], [0, 128]), { mean: 126, lo: 118, hi: 136 }) && forecastFits('systolic_bp', 50, past([20, 128], [0, 128]), { mean: 126, lo: 118, hi: 136 }), 'two readings from one sitting are not a history');
ok(!forecastFits('systolic_bp', 50, past([9, 180], [2, 185]), { mean: 178, lo: 168, hi: 188 }) && !forecastFits('systolic_bp', 50, past([9, 90], [2, 85]), { mean: 88, lo: 80, hi: 96 }), 'very high or low pressure: no range');
ok(!forecastFits('a1c', 50, past([200, 6.5], [100, 6.4]), { mean: 7.6, lo: 7.2, hi: 8 }) && !forecastFits('a1c', 50, past([200, 6.5], [100, 6.4]), { mean: 6.4, lo: 5, hi: 8 }) && !forecastFits('ldl', 50, past([200, 100], [100, 100]), { mean: 100, lo: 90, hi: 110 }), 'a jump, a wide range or an unproven lab: no range');
ok(['Type 2 diabetes', 'High blood pressure', 'Asthma'].every(routineCondition) && !['Acute myocardial infarction', 'Stroke', 'Chest pain', 'Pulmonary embolism', 'Breast cancer', 'Pregnancy', 'Mild diabetic retinopathy', 'Heart failure', ''].some(routineCondition), 'where to go: only everyday conditions');
const has = (o = {}) => ({ labs: new Set<string>(), bpDaysAgo: null as number | null, coverage: false, ...o });
ok(questionFits('a1c_result', P(), has()) && !questionFits('a1c_result', P(), has({ labs: new Set(['a1c']) })) && !questionFits('a1c_result', P({ age: 12 }), has()), 'a question only for what is missing and fits');
ok(!questionFits('blood_pressure', P(), has({ bpDaysAgo: 5 })) && !questionFits('coverage', P(), has({ coverage: true })) && !questionFits('something_new', P(), has()), 'never asks for what the record already has');

// ---- 2. the shipped model on the test people
const model = new Uint8Array(require('node:fs').readFileSync('assets/models/health-gnn-50.pgw'));
const show = process.argv.includes('show');
for (const who of KB.people as { id: string; birth_year?: number | null; sex?: string | null }[]) {
  for (const known of [true, false]) {
    const sql = bunSql();
    await sql.exec('CREATE TABLE people (id TEXT PRIMARY KEY, birth_year INTEGER, sex TEXT, insurance TEXT)');
    await sql.run('INSERT INTO people VALUES (?,?,?,NULL)', who.id, known ? (Number(String((who as any).birth_year ?? (who as any).birth_date ?? (who as any).dob ?? '').slice(0, 4)) || null) : null, who.sex ?? null);
    await syncKb(sql, KB, who.id, { sig: 's' });
    H.setLearnSource({ sql: sql as never, model });
    H.reloadModel();
    await H.modelPass(who.id);
    const o = { surface: 'screen' as const };
    const out: Record<string, any> = {
      labs: await H.missingLabs(who.id, o), steps: await H.nextCareSteps(who.id, o), visit: await H.visitRiskNudge(who.id, o), early: await H.earlyRiskNudges(who.id, o), savings: await H.medicineSavings(who.id, o),
      refill: await H.refillGapRisk(who.id, o), effects: await H.possibleSideEffects(who.id, o), year: await H.oopYear(who.id), again: await H.repeatTooSoon(who.id, o), helped: await H.helpedReachGoal(who.id),
      ask: await H.nextQuestion(who.id), a1c: await H.labForecast(who.id, 'a1c'), sbp: await H.labForecast(who.id, 'systolic_bp'), dbp: await H.labForecast(who.id, 'diastolic_bp'), doctor: await H.costOfCare(who.id, 'primary_care'), er: await H.costOfCare(who.id, 'er'),
    };
    const lines = Object.entries(out).flatMap(([k, v]) => (v == null ? [] : Array.isArray(v) ? v : [v]).flatMap((x: any) => [x.say].flat().map((s: any) => ({ k, en: s.en as string, why: (x.because ?? []).map((b: any) => b.en).join(' '), x }))));
    if (show) console.log(`\n## ${who.id}${known ? '' : ' (no birth year)'}\n${lines.map((l) => `- ${l.k}: ${l.en} [${l.why}]`).join('\n')}`);
    const where = await H.whereForList(who.id);
    if (show) console.log('- where:', JSON.stringify(where), '- again:', JSON.stringify((out.again ?? []).map((x: any) => [x.test, x.group])), '- asks:', out.ask?.factKind);
    const W = `${who.id}${known ? '' : ' without a birth year'}`;
    ok(out.labs !== null && out.steps !== null, `${W}: the model runs`);
    ok(lines.every((l) => (l.k === 'ask' || !H.FORBIDDEN_WORDS.test(l.en)) && !/\b(stop|switch)\b/i.test(l.en)), `${W}: never "stop" or "switch"`);
    ok((out.effects ?? []).every((e: any) => !/diabetes|osteoporosis|fibrillation|retinopathy|hypertension|failure|asthma|disease/i.test(e.symptom) && !isSupply(e.medicine)), `${W}: no illness as a side effect (${(out.effects ?? []).map((e: any) => e.symptom)})`);
    ok((out.savings ?? []).every((m: any) => !isSupply(m.medicine) && !/\$/.test(m.say.en) && !('paysPerMonth' in m)), `${W}: savings name medicines, never a made-up amount`);
    ok(out.er === null && [out.year, out.doctor].every((c: any) => c === null || usefulRange(c.lo, c.hi)), `${W}: no meaningless dollar range`);
    if (!known) ok(!out.labs.length && !out.early.length && lines.every((l) => !/your age/.test(l.why)), `${W}: nothing that leans on an age we do not have`);
    ok((where ?? []).every((w) => ['primary_care', 'telehealth'].includes(w.place) && w.conditions.every((x) => routineCondition(x) && !H.isSensitiveThing(x))), `${W}: where to go only for everyday, not private, conditions`);
    // Blood pressure always; the A1c only when its range is narrow enough to help (build 51 gives Rosa 4.6-7.9, which
    // forecastFits hides, as it should): never a range too wide to mean anything.
    const fits = (f: any) => f && f.lo < f.mean && f.mean < f.hi;
    if (known && who.id === 'rosa') ok([out.sbp, out.dbp].every(fits) && (out.a1c === null || (fits(out.a1c) && out.a1c.hi - out.a1c.lo <= 1.5)), `${W}: a likely range for the next blood pressure, and an A1c range only when it is narrow`);
    if (!known || who.id === 'leo') ok(!out.a1c && !out.sbp && !out.dbp && !where?.length, `${W}: no forecast or place without a known adult age`);
    const skipped = out.ask && (await H.nextQuestion(who.id, { skip: new Set([out.ask.factKind]) }));
    ok(!skipped || skipped.factKind !== out.ask.factKind, `${W}: a question put off is not asked again`);
    if (who.id === 'leo') ok(!out.labs.length && !out.early.length, `${W}: a child gets no adult lab or risk nudges`);
  }
}
// ---- 3. the same test twice in two weeks: said once, about that test only
{
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const K = KB as Record<string, any[]>;
  const last = K.lab_results.filter((r) => r.test_key === 'a1c' && r.person_id === 'rosa').pop();
  const twice = { ...K, lab_results: [...K.lab_results, ...[20, 8].map((n) => ({ ...last, id: `again-${n}`, observed_on: day(n), report_id: null, supersedes_id: null }))] };
  const sql = bunSql();
  await sql.exec('CREATE TABLE people (id TEXT PRIMARY KEY, birth_year INTEGER, sex TEXT, insurance TEXT)');
  await sql.run("INSERT INTO people VALUES ('rosa',1962,'female',NULL)");
  await syncKb(sql, twice as never, 'rosa', { sig: 'again' });
  H.setLearnSource({ sql: sql as never, model });
  H.reloadModel();
  await H.modelPass('rosa');
  const again = await H.repeatTooSoon('rosa', { surface: 'screen' });
  if (show) console.log('\n## rosa, A1c twice', JSON.stringify(again?.map((x) => [x.group, x.say.en])));
  ok(again?.length === 1 && again[0].group === 'a1c', 'A1c twice in 12 days: the too-soon note shows, for A1c only');
}
// ---- 4. the model counts from today, not from the day it was trained
{
  const RealDate = Date;
  const later = RealDate.now() + 200 * 86_400_000;
  (globalThis as any).Date = class extends RealDate {
    constructor(...a: any[]) {
      super(...((a.length ? a : [later]) as [any]));
    }
    static now() {
      return later;
    }
  };
  H.reloadModel();
  await H.modelPass('rosa');
  const old = await H.repeatTooSoon('rosa', { surface: 'screen' });
  const bp = await H.labForecast('rosa', 'systolic_bp');
  (globalThis as any).Date = RealDate;
  ok(old?.length === 0 && bp === null, '200 days later: the old repeat and the old readings no longer count as recent');
}
// ---- 5. the order records load in never changes an answer (the person's own record is the one the heads read)
{
  const sql = bunSql();
  await sql.exec('CREATE TABLE people (id TEXT PRIMARY KEY, birth_year INTEGER, sex TEXT, insurance TEXT)');
  await syncKb(sql, KB, 'rosa', { sig: 'order' });
  const g = await readGraph(sql as never, 'rosa');
  const w = loadPgw(model);
  const ask = async (nodes: typeof g.nodes, head: string, facts: number[]) => {
    const l = new GraphLearner(w, { today: H.realToday, hide: H.hiddenFromModel, rels: H.ALLOWED_RELS, sharedKinds: H.SHARED_KINDS, idSystem: 'npi' } as never);
    await l.refresh('x', { graph: { ...g, nodes } });
    const rows = await l.evalHead('x', head, (_x, person) => [{ a: person, item: 0, facts }]);
    return Object.values(rows[0].values);
  };
  const people = g.nodes.filter((n) => n.kind === 'person');
  const rest = g.nodes.filter((n) => n.kind !== 'person');
  const own = people.filter((n) => n.layer === 'record');
  const thing = people.filter((n) => n.layer !== 'record');
  ok(personIndex([...thing, ...own]) === thing.length, 'the heads read the person\'s own record');
  ok(own.length === 1 && thing.length === 1, 'the graph has the person twice: their record and the point it names');
  const f = [0.4, 0.4, 0, 1, 0.5, 0.87, 0, 0, 0, 0];
  const first = await ask([...own, ...thing, ...rest], 'lab_trajectory', f);
  const last = await ask([...thing, ...rest].concat(own), 'lab_trajectory', f);
  ok(first.every((v, i) => Math.abs(v - last[i]) < 1e-3 * (1 + Math.abs(v))), `the same answer in any order (${first.map((v) => v.toFixed(2))} / ${last.map((v) => v.toFixed(2))})`);
}
H.setLearnSource(null);
for (const f of fails) console.log(`✗ ${f}`);
console.log(`shipped-model-selftest: ${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
