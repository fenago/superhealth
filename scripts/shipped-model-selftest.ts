/**
 * What the model that ships says about the made-up test people: messy, phone-shaped records, not the tidy people it
 * was trained on. Found 2026-12-16: high scores there, unsafe sentences here. Run: bun scripts/shipped-model-selftest.ts
 * (add `show` to print every sentence).
 */
import { syncKb } from '@/lib/kb/write';
import * as H from '@/lib/health-graph/learn';
import { effectFits, isSupply, labFits, stepFits, tooSoon, usefulRange, type RulePerson } from '@/lib/health-graph/learn-rules';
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
      ask: await H.nextQuestion(who.id), a1c: await H.labForecast(who.id, 'a1c'), doctor: await H.costOfCare(who.id, 'primary_care'), er: await H.costOfCare(who.id, 'er'),
    };
    const lines = Object.entries(out).flatMap(([k, v]) => (v == null ? [] : Array.isArray(v) ? v : [v]).flatMap((x: any) => [x.say].flat().map((s: any) => ({ k, en: s.en as string, why: (x.because ?? []).map((b: any) => b.en).join(' '), x }))));
    if (show) console.log(`\n## ${who.id}${known ? '' : ' (no birth year)'}\n${lines.map((l) => `- ${l.k}: ${l.en} [${l.why}]`).join('\n')}`);
    const W = `${who.id}${known ? '' : ' without a birth year'}`;
    ok(out.labs !== null && out.steps !== null, `${W}: the model runs`);
    ok(lines.every((l) => (l.k === 'ask' || !H.FORBIDDEN_WORDS.test(l.en)) && !/\b(stop|switch)\b/i.test(l.en)), `${W}: never "stop" or "switch"`);
    ok((out.effects ?? []).every((e: any) => !/diabetes|osteoporosis|fibrillation|retinopathy|hypertension|failure|asthma|disease/i.test(e.symptom) && !isSupply(e.medicine)), `${W}: no illness as a side effect (${(out.effects ?? []).map((e: any) => e.symptom)})`);
    ok((out.savings ?? []).every((m: any) => !isSupply(m.medicine) && !/\$/.test(m.say.en) && !('paysPerMonth' in m)), `${W}: savings name medicines, never a made-up amount`);
    ok(out.er === null && [out.year, out.doctor].every((c: any) => c === null || usefulRange(c.lo, c.hi)), `${W}: no meaningless dollar range`);
    if (!known) ok(!out.labs.length && !out.early.length && lines.every((l) => !/your age/.test(l.why)), `${W}: nothing that leans on an age we do not have`);
    if (who.id === 'leo') ok(!out.labs.length && !out.early.length, `${W}: a child gets no adult lab or risk nudges`);
  }
}
H.setLearnSource(null);
for (const f of fails) console.log(`✗ ${f}`);
console.log(`shipped-model-selftest: ${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
