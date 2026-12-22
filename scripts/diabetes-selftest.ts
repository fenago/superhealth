// Self-test for the Diabetes page (src/lib/diabetes.ts, diabetes-words.ts, diabetes-plan.ts, data/diabetes-signs.ts,
// i18n/diabetes.ts, the Home step in next-steps/build.ts). Pure: no phone. Run: bun scripts/diabetes-selftest.ts
import { CATALOGS, translate, type MessageKey } from '@/i18n';
import { DIABETES_SIGNS } from '@/data/diabetes-signs';
import { carbGoalSaid, carbsToday, checkups, diabetesMed, hasDiabetes, isDiabetesPageAsk, lastWeeklyDue, medsWithoutReminder, needsSetup, planCautions, planNeedsAsk, planWords, REMIND_ROUTE, reminderWords, timeInRange, weeklyMissed, windowNow } from '@/lib/diabetes';
import { cleanPlan, inEatingWindow, planFact, planFromFacts, STYLE_DEFAULTS, type DiabetesPlan } from '@/lib/diabetes-plan';
import { buildSteps } from '@/lib/next-steps/build';
import { NO_FACTS, linksFor } from '@/lib/next-steps/links';
import type { StepFacts } from '@/lib/next-steps/types';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};
const tEn = (k: MessageKey, v?: Record<string, string | number>) => translate(k, 'en', v);

/* ---------- plan: save/load round trip, style defaults ---------- */
{
  const plans: DiabetesPlan[] = [
    { style: 'keto', perDay: 30, perMeal: 10, perSnack: 5, net: true },
    { style: 'standard', perDay: 150, perMeal: 45, perSnack: 15 },
    { style: 'custom', perDay: 80, windowStart: '12:00', windowEnd: '20:00' },
    { style: 'lowcarb', perDay: 100, windowStart: '20:00', windowEnd: '04:00' },
  ];
  for (const p of plans) {
    const f = planFact(p);
    const back = planFromFacts([{ text: f.text, tags: JSON.stringify(f.tags), created_at: 1 }]);
    ok(JSON.stringify(back) === JSON.stringify(cleanPlan(p)), `round trip ${p.style}: ${JSON.stringify(back)}`);
    ok(/Diabetes eating plan/.test(f.text), 'plan text says what it is');
  }
  // Newest wins.
  const a = planFact({ style: 'standard', perDay: 150 });
  const b = planFact({ style: 'keto', perDay: 25 });
  ok(planFromFacts([{ text: a.text, tags: JSON.stringify(a.tags), created_at: 1 }, { text: b.text, tags: JSON.stringify(b.tags), created_at: 2 }])?.perDay === 25, 'newest plan wins');
  ok(planFromFacts([{ text: 'hello', tags: '["food:ate"]', created_at: 1 }]) === null, 'no plan without the tag');
  ok(STYLE_DEFAULTS.keto.perDay === 30 && STYLE_DEFAULTS.keto.net === true, 'keto defaults 30 g net');
  ok(STYLE_DEFAULTS.standard.perDay === 150 && STYLE_DEFAULTS.lowcarb.perDay === 100, 'standard 150, low carb 100');
  ok(Object.keys(STYLE_DEFAULTS.custom).length === 0, 'my own numbers starts empty');
  ok(cleanPlan({ style: 'custom', perDay: 9999 }).perDay === undefined, 'silly numbers dropped');
  ok(cleanPlan({ style: 'custom', windowStart: '12:00' }).windowStart === undefined, 'one time alone is dropped');
  ok(planWords({ perDay: 30, perMeal: 10 }, tEn) === '30 g carbs a day, 10 g carbs a meal', `plan words: ${planWords({ perDay: 30, perMeal: 10 }, tEn)}`);
  ok(planWords({ perDay: 30, net: true }, tEn) === '30 g net carbs a day', 'net plan words');
}

/* ---------- eating window, including across midnight ---------- */
{
  const at = (h: number, m = 0) => new Date(2026, 11, 22, h, m);
  const day: DiabetesPlan = { style: 'custom', windowStart: '12:00', windowEnd: '20:00' };
  ok(inEatingWindow(day, at(13)) === true && windowNow(day, at(13))?.next === '20:00', 'inside a day window, closes at 20:00');
  ok(inEatingWindow(day, at(8)) === false && windowNow(day, at(8))?.next === '12:00', 'before the window, opens at 12:00');
  ok(inEatingWindow(day, at(20)) === false, 'the end time is outside');
  ok(inEatingWindow(day, at(12)) === true, 'the start time is inside');
  const night: DiabetesPlan = { style: 'custom', windowStart: '20:00', windowEnd: '04:00' };
  ok(inEatingWindow(night, at(23)) === true && inEatingWindow(night, at(2)) === true, 'a window crossing midnight: late and early inside');
  ok(inEatingWindow(night, at(12)) === false && windowNow(night, at(12))?.next === '20:00', 'a window crossing midnight: noon outside, opens 20:00');
  ok(windowNow(night, at(2, 30))?.next === '04:00', 'inside after midnight, closes at 04:00');
  ok(windowNow({ style: 'standard' }, at(9)) === null && inEatingWindow(null, at(9)) === null, 'no hours, no window');
}

/* ---------- cautions ---------- */
{
  const keto: Partial<DiabetesPlan> = { style: 'keto', perDay: 30 };
  const fast: Partial<DiabetesPlan> = { style: 'standard', perDay: 150, windowStart: '12:00', windowEnd: '20:00' };
  const plain: Partial<DiabetesPlan> = { style: 'standard', perDay: 150 };
  const kinds = (p: Partial<DiabetesPlan>, meds: string[]) => planCautions(p, meds).map((c) => c.kind).join(',');
  ok(kinds(fast, ['Lantus 20 units']) === 'low', 'insulin + eating hours: low caution');
  ok(kinds(keto, ['glipizide 5 mg']) === 'low', 'sulfonylurea + very low carb: low caution');
  ok(kinds({ style: 'custom', perDay: 50 }, ['Glimepiride']) === 'low', '50 g a day counts as very low');
  ok(kinds({ style: 'custom', perDay: 51 }, ['Glimepiride']) === '', '51 g a day does not');
  ok(kinds(plain, ['Lantus', 'glyburide']) === '', 'insulin with a standard plan and no hours: no caution');
  ok(kinds(keto, ['Jardiance 10 mg']) === 'dka', 'SGLT2 + keto: DKA caution');
  ok(kinds({ style: 'lowcarb', perDay: 40 }, ['Farxiga']) === 'dka', 'SGLT2 + very low carb: DKA caution');
  ok(kinds(fast, ['Jardiance']) === '', 'SGLT2 + eating hours alone: no DKA caution');
  ok(kinds({ style: 'standard', perDay: 150, windowStart: '14:00', windowEnd: '19:00' }, ['Jardiance']) === 'dka', 'SGLT2 + a long daily fast (5 h eating window): DKA caution');
  ok(kinds({ style: 'standard', perDay: 150, windowStart: '18:00', windowEnd: '00:00' }, ['Farxiga']) === 'dka', 'SGLT2 + a 6 h window across midnight: DKA caution');
  for (const m of ['Synjardy', 'Xigduo XR', 'Invokamet', 'Glyxambi', 'Trijardy XR', 'Qtern', 'Qternmet', 'Steglujan', 'Segluromet']) ok(kinds(keto, [m]) === 'dka', `${m} (combo) is SGLT2`);
  for (const m of ['Amaryl 2 mg', 'Glucotrol XL', 'glyburide-metformin', 'Glucovance', 'Duetact', 'Metaglip', 'repaglinide', 'Prandimet']) ok(kinds(keto, [m]) === 'low', `${m} can cause lows`);
  for (const m of ['Humalog', 'NovoLog', 'Lantus', 'Tresiba', 'Toujeo', 'Basaglar', 'Semglee', 'Humulin R', 'Novolin N', 'Fiasp', 'Lyumjev', 'Admelog', 'Soliqua', 'Xultophy', 'insulin glargine']) ok(kinds(keto, [m]) === 'low', `${m} is insulin`);
  ok(planNeedsAsk(keto) && planNeedsAsk(fast) && planNeedsAsk({ style: 'custom', perDay: 40 }) && !planNeedsAsk(plain) && !planNeedsAsk(null), 'keto, very low carb or eating hours: pregnancy, children, kidney ask first');
  for (const lang of ['en', 'es', 'ht'] as const) ok(/18/.test(translate('diabetes.cautionWho', lang)), `[${lang}] ask-first line names under 18`);
  for (const m of ['empagliflozin', 'dapagliflozin', 'canagliflozin', 'Invokana', 'ertugliflozin', 'Steglatro', 'bexagliflozin', 'sotagliflozin']) ok(kinds(keto, [m]) === 'dka', `${m} is SGLT2`);
  ok(kinds(keto, ['metformin 500 mg', 'Ozempic 0.5 mg', 'lisinopril']) === '', 'metformin, a GLP-1 and others: no caution');
  ok(kinds({ style: 'keto', perDay: 20, windowStart: '12:00', windowEnd: '18:00' }, ['Lantus', 'Jardiance']) === 'dka,low', 'both, DKA first');
  ok(planCautions(keto, ['Lantus']).every((c) => c.med === 'Lantus'), 'names their own medicine');
  ok(planCautions(null, ['Lantus']).length === 0, 'no plan, no caution');
  const words = [tEn('diabetes.cautionLow', { med: 'X' }), tEn('diabetes.cautionDka', { med: 'X' }), tEn('diabetes.noChange')].join(' ');
  ok(/15 grams/.test(tEn('diabetes.cautionLow', { med: 'X' })) && /15 minutes/.test(tEn('diabetes.cautionLow', { med: 'X' })), 'low caution says how to treat a low');
  ok(/911/.test(tEn('diabetes.cautionDka', { med: 'X' })) && /normal/.test(tEn('diabetes.cautionDka', { med: 'X' })), 'DKA caution: even with normal sugar, 911');
  for (const lang of ['en', 'es', 'ht'] as const) {
    const all = Object.values(CATALOGS.diabetes[lang] as Record<string, string>).join(' ');
    ok(!/\b(stop taking|switch (to|your)|deje de tomar|cambie a|sispann pran)\b/i.test(all.replace(/Don’t stop or change|No deje ni cambie|Pa sispann ni chanje/g, '')), `${lang}: never says stop or switch a medicine`);
  }
  ok(/doctor/i.test(words), 'cautions send them to their doctor');
}

/* ---------- medicines ---------- */
{
  const fam = (n: string) => diabetesMed(n);
  ok(fam('Ozempic 0.5 mg')?.family === 'glp1' && fam('Ozempic 0.5 mg')?.weekly === true, 'Ozempic weekly GLP-1');
  for (const n of ['Wegovy', 'Mounjaro 5 mg', 'Zepbound', 'Trulicity 1.5 mg', 'tirzepatide', 'dulaglutide']) ok(fam(n)?.family === 'glp1' && fam(n)?.weekly, `${n} weekly`);
  for (const n of ['Rybelsus 7 mg', 'Victoza', 'liraglutide', 'semaglutide 7 mg tablet']) ok(fam(n)?.family === 'glp1' && !fam(n)?.weekly, `${n} daily`);
  ok(fam('Wegovy 25 mg pill')?.weekly === false && fam('Bydureon BCise (exenatide)')?.weekly === true, 'Wegovy pill daily; Bydureon (exenatide) weekly');
  ok(fam('Metformin ER 500 mg')?.family === 'metformin', 'metformin');
  ok(fam('Januvia')?.family === 'dpp4' && fam('Janumet')?.family === 'dpp4', 'DPP-4 and its combination');
  ok(fam('Lantus')?.family === 'insulin' && fam('glipizide')?.family === 'sulfonylurea' && fam('Jardiance')?.family === 'sglt2', 'insulin, sulfonylurea, SGLT2');
  ok(fam('lisinopril') === null && fam('Vitamin D') === null, 'not diabetes medicines');
}

/* ---------- reminders never name the medicine ---------- */
{
  const names = ['ozempic', 'insulin', 'metformin', 'jardiance', 'mounjaro', 'diabet', 'sugar', 'glp', 'trulicity', 'lantus', 'azúcar', 'insulina', 'dyabèt', 'ensilin', 'sik'];
  for (const lang of ['en', 'es', 'ht'] as const) {
    const w = reminderWords((k, v) => translate(k, lang, v));
    const text = `${w.title} ${w.body}`.toLowerCase();
    ok(w.title && w.body, `${lang}: reminder words exist`);
    ok(!names.some((n) => new RegExp(`\\b${n}`).test(text)), `${lang}: reminder text has no medicine or health words: ${text}`);
  }
  ok(REMIND_ROUTE('abc') === '/tools/diabetes?took=abc', 'a tap on the alert opens the page for that medicine (by id)');
  // Which diabetes medicines still need a reminder.
  const meds = [{ id: 'm1', name: 'Ozempic 0.5 mg' }, { id: 'm2', name: 'Metformin 500 mg' }, { id: 'm3', name: 'Lisinopril' }];
  ok(medsWithoutReminder(meds, []).map((m) => m.id).join() === 'm1,m2', 'two diabetes medicines without reminders, not lisinopril');
  ok(medsWithoutReminder(meds, [{ title: 'Time for your medicine', ref: 'med:m1' }]).map((m) => m.id).join() === 'm2', 'a linked reminder counts');
  ok(medsWithoutReminder(meds, [{ title: 'Take Metformin 500 mg' }, { title: 'x', ref: 'med:m1' }]).length === 0, 'an old pill-scan reminder named for it counts too');
}

/* ---------- weekly missed dose ---------- */
{
  // 2026-12-22 is a Tuesday (weekday 3). A Monday 9:00 reminder (weekday 2).
  const now = new Date(2026, 11, 22, 10, 0);
  const due = lastWeeklyDue(2, 9, 0, now);
  ok(due.getDate() === 21 && due.getHours() === 9, `last Monday 9:00 (${due.toString()})`);
  ok(lastWeeklyDue(3, 9, 0, now).getDate() === 22, 'today 9:00 has passed');
  ok(lastWeeklyDue(3, 11, 0, now).getDate() === 15, 'today 11:00 not yet: last week');
  ok(weeklyMissed({ weekday: 2, hour: 9, minute: 0 }, [], new Date(2026, 11, 22, 10, 0)), 'more than a day since Monday with no dose: missed');
  ok(!weeklyMissed({ weekday: 2, hour: 9, minute: 0 }, [], new Date(2026, 11, 21, 20, 0)), 'same evening: not missed yet');
  ok(!weeklyMissed({ weekday: 2, hour: 9, minute: 0 }, [{ t: new Date(2026, 11, 21, 8, 0).getTime() }], now), 'taken an hour early: not missed');
  ok(/label|pharmacist/.test(tEn('diabetes.missed')) && !/\d/.test(tEn('diabetes.missed')), 'missed dose: label or pharmacist, no dosing rules');
}

/* ---------- today, time in range ---------- */
{
  const ate = (t: number, carb: number, net?: number) => ({ text: 'ate', tags: JSON.stringify(['food:ate', `t=${t}`, `carb=${carb}`, ...(net != null ? [`net=${net}`] : [])]), created_at: t });
  const d = new Date(2026, 11, 22, 8).getTime();
  const facts = [ate(d, 30, 20), ate(d + 3_600_000 * 5, 45), ate(d - 86_400_000, 60)];
  const x = carbsToday(facts, '2026-12-22', { style: 'custom', perDay: 100 });
  ok(x.eaten === 75 && x.left === 25 && x.meals === 2 && x.goal === 100, `today total: ${JSON.stringify(x)}`);
  const n = carbsToday(facts, '2026-12-22', { style: 'keto', perDay: 30, net: true });
  ok(n.eaten === 65 && n.left === -35, `today net (falls back to total): ${JSON.stringify(n)}`);
  ok(carbsToday([], '2026-12-22', null).goal === null, 'no plan, no goal');
  const now = Date.now();
  const r = (mgdl: number, daysAgo = 1) => ({ t: now - daysAgo * 86_400_000, kind: 'glucose', mgdl });
  ok(timeInRange([r(100), r(110), r(120), r(130)], now) === null, 'four readings: no time in range');
  ok(timeInRange([r(100), r(110), r(120), r(130), r(140, 20)], now) === null, 'old readings do not count');
  const tir = timeInRange([r(60), r(100), r(150), r(200), r(170)], now);
  ok(tir?.n === 5 && tir.low === 20 && tir.high === 20 && tir.inRange === 60, `time in range: ${JSON.stringify(tir)}`);
}

/* ---------- checkups ---------- */
{
  const today = '2026-12-22';
  const list = checkups({
    labs: [
      { test_key: 'a1c', value: 6.4, observed_on: '2026-09-01' },
      { test_key: 'egfr', observed_on: '2026-03-01' },
      { test_key: 'x:uacr', name: 'Albumin/Creatinine Ratio, Urine', observed_on: '2025-06-01' },
      { test_key: 'ldl', observed_on: '2026-03-01' },
    ],
    procedures: [{ name: 'Dilated eye exam', done_on: '2025-05-01' }],
    vaccines: [{ name: 'Influenza vaccine', given_on: '2026-10-05' }, { name: 'Hepatitis B', given_on: '2010-01-01' }],
    today,
  });
  const by = (id: string) => list.find((c) => c.id === id)!;
  ok(by('a1c').status === 'done' && by('a1c').last === '2026-09-01', 'A1c 4 months ago (6.4): done');
  ok(checkups({ labs: [{ test_key: 'a1c', value: 8.1, observed_on: '2026-09-01' }], procedures: [], vaccines: [], today }).find((c) => c.id === 'a1c')?.status === 'due', 'A1c 8.1, 4 months ago: due (every 3 months)');
  ok(by('kidney').status === 'due', 'urine albumin more than a year ago: kidney tests may be due');
  ok(by('eye').status === 'due' && by('eye').last === '2025-05-01', 'eye exam over a year ago: due');
  ok(by('foot').status === 'none', 'no foot exam saved');
  ok(by('cholesterol').status === 'done', 'cholesterol this year: done');
  ok(by('flu').status === 'done' && by('flu').last === '2026-10-05', 'flu shot this season: done');
  ok(by('pneumonia').status === 'none', 'no pneumonia shot saved');
  ok(by('hepb').status === 'done', 'hepatitis B given: done');
  ok(by('a1c').route === '/tools/lab-tests?test=a1c' && by('kidney').promise === 'labs' && by('eye').route === '/need/doctor', 'labs go to lab prices, exams to a doctor');
  ok(list.length === 8, '8 checkups');
  ok(checkups({ labs: [], procedures: [], vaccines: [], eyeLast: '2026-06-01', today }).find((c) => c.id === 'eye')?.status === 'done', 'an eye visit from teeth and eyes counts');
}

/* ---------- who it is for, and the Home step ---------- */
{
  const today = '2026-12-22';
  ok(hasDiabetes({ conditions: [{ label: 'Type 2 diabetes' }], labs: [], meds: [], today }), 'a diabetes condition');
  ok(hasDiabetes({ conditions: [], labs: [{ test_key: 'a1c', value: 5.8, observed_on: '2026-06-01' }], meds: [], today }), 'an A1c of 5.8');
  ok(!hasDiabetes({ conditions: [], labs: [{ test_key: 'a1c', value: 5.4, observed_on: '2026-06-01' }], meds: [], today }), 'an A1c of 5.4 is not');
  ok(hasDiabetes({ conditions: [], labs: [], meds: [], said: ['I have type 2 diabetes'], today }), 'said so');
  ok(!hasDiabetes({ conditions: [{ label: 'Asthma' }], labs: [], meds: ['albuterol'], today }), 'asthma alone is not');
  ok(needsSetup({ has: true, planSaved: false, medsNoReminder: 0 }) && needsSetup({ has: true, planSaved: true, medsNoReminder: 1 }), 'shows with no plan, or a medicine with no reminder');
  ok(!needsSetup({ has: true, planSaved: true, medsNoReminder: 0 }) && !needsSetup({ has: false, planSaved: false, medsNoReminder: 2 }), 'hides once filled, and for people without diabetes');

  const base: StepFacts = { ...NO_FACTS, today, empty: false, doctors: [{ id: 'd1', name: 'Dr A', isPrimary: true }], lastVisitOn: '2026-11-01', lastBp: '2026-12-01', hasWeight: true, hasHeight: true, age: 50 };
  const step = (f: StepFacts) => buildSteps(f).find((s) => s.id === 'care:diabetes');
  const s1 = step({ ...base, diabetes: { has: true, planSaved: false, medsNoReminder: 0 } });
  ok(!!s1 && s1.route === '/tools/diabetes' && s1.title === 'diabetes.step_t' && s1.cooldownDays === 14, 'Home step: set up the diabetes page, Not now rests 2 weeks');
  ok(s1?.sig === 'setup', 'Not for me stops it for good (a sig that never changes)');
  ok(!step({ ...base, diabetes: { has: true, planSaved: true, medsNoReminder: 0 } }), 'no step once filled in');
  ok(!step({ ...base, diabetes: { has: false, planSaved: false, medsNoReminder: 0 } }), 'no step without diabetes');
  ok(!step(base), 'no step without the facts');
  ok(/carb goal/.test(tEn('diabetes.step_t')) && /reminder/.test(tEn('diabetes.step_t')), 'the step names carb goal and reminders');

  // Quiet links on the condition, an A1c, a sugar reading and a diabetes medicine.
  const ctx = { facts: base, steps: [], log: [], now: Date.now() };
  const has = (xs: { label: string; go: unknown }[]) => xs.some((l) => l.label === 'rowlink.diabetesPage' && JSON.stringify(l.go) === '{"route":"/tools/diabetes"}');
  ok(has(linksFor({ kind: 'condition', id: 'c1', name: 'Type 2 diabetes', since: true }, ctx)), 'link on the diabetes condition');
  ok(has(linksFor({ kind: 'lab', id: 'l1', test: 'a1c', date: '2026-06-01', sensitive: false, askDate: { ask: 'observed_on' } }, ctx)), 'link on an A1c');
  ok(has(linksFor({ kind: 'reading', id: 'r1', name: 'Blood sugar', value: '120', date: '2026-12-20', newest: true }, ctx)), 'link on a blood sugar reading');
  ok(has(linksFor({ kind: 'med', id: 'm1', ids: ['m1'], name: 'Ozempic 0.5 mg', sensitive: false, dose: true, times: true, start: true }, ctx)), 'link on a diabetes medicine');
  ok(!has(linksFor({ kind: 'med', id: 'm2', ids: ['m2'], name: 'Lisinopril 10 mg', sensitive: false, dose: true, times: true, start: true }, ctx)), 'no link on lisinopril');
  ok(!has(linksFor({ kind: 'reading', id: 'r2', name: 'Blood pressure', value: '120/80', date: '2026-12-20', newest: true }, ctx)), 'no link on a blood pressure reading');
}

/* ---------- the chat ---------- */
{
  const g = (s: string) => JSON.stringify(carbGoalSaid(s));
  ok(g('set my carb goal to 30 g a day') === '{"perDay":30}', `carb goal a day: ${g('set my carb goal to 30 g a day')}`);
  ok(g('I want 45 carbs per meal and 15 per snack') === '{"perMeal":45,"perSnack":15}', `per meal and snack: ${g('I want 45 carbs per meal and 15 per snack')}`);
  ok(g('keep my net carbs under 20 grams a day') === '{"perDay":20,"net":true}', `net: ${g('keep my net carbs under 20 grams a day')}`);
  ok(g('mi meta de carbohidratos es 100 gramos al día') === '{"perDay":100}', `es: ${g('mi meta de carbohidratos es 100 gramos al día')}`);
  ok(g('mete objektif kabonidrat mwen a 60 g pa jou') === '{"perDay":60}', `ht: ${g('mete objektif kabonidrat mwen a 60 g pa jou')}`);
  ok(carbGoalSaid('how many carbs in a banana?') === null, 'a carb question is not a goal');
  ok(carbGoalSaid('I ate 30 carbs today') === null, 'what they ate is not a goal');
  ok(carbGoalSaid('set my carb goal to 900 g a day') === null, 'silly numbers are not saved');
  for (const s of ['open my diabetes page', 'diabetes page', 'my diabetes', 'what is my carb goal', 'set my carbs', 'remind me to take my insulin', 'remind me to take my Ozempic', 'página de diabetes', 'paj dyabèt mwen']) ok(isDiabetesPageAsk(s), `opens the page: ${s}`);
  for (const s of ['what can I eat with diabetes', 'does my diabetes affect my kidneys?', 'is keto ok', 'remind me to call my doctor']) ok(!isDiabetesPageAsk(s), `not the page: ${s}`);
}

/* ---------- signs: complete in 3 languages, each with an urgency ---------- */
{
  const URG = ['911', 'now', 'today', 'week', 'visit'];
  const ids = new Set<string>();
  for (const s of DIABETES_SIGNS) {
    ok(!ids.has(s.id), `${s.id}: one of each`);
    ids.add(s.id);
    ok(URG.includes(s.urgency), `${s.id}: has an urgency`);
    ok(translate(`diabetes.urg_${s.urgency}` as MessageKey, 'es') !== translate(`diabetes.urg_${s.urgency}` as MessageKey, 'en'), `${s.id}: urgency words in Spanish`);
    for (const lang of ['en', 'es', 'ht'] as const) {
      const w = s.words[lang];
      ok(w && w.title.trim() && w.means.trim() && w.todo.trim(), `${s.id} ${lang}: title, meaning and what to do`);
      ok(!!s.words.en.alarm === !!w.alarm, `${s.id} ${lang}: the emergency line in every language`);
      ok(!/\byou have\b|\busted tiene (diabetes|neuropat)|\bou gen (nwopati)\b/i.test(w.means), `${s.id} ${lang}: never a diagnosis`);
    }
  }
  for (const id of ['night_pee', 'blurry', 'watery_eyes', 'numb', 'foot_pain', 'swollen', 'foot_sore', 'low', 'dka', 'slow_heal']) ok(ids.has(id), `sign ${id} is there`);
  const dka = DIABETES_SIGNS.find((s) => s.id === 'dka')!;
  ok(dka.urgency === '911' && /911/.test(dka.words.en.todo), 'DKA: call 911');
  ok(/911/.test(DIABETES_SIGNS.find((s) => s.id === 'low')!.words.en.alarm ?? ''), 'a low you cannot swallow with: 911');
  ok(/911/.test(DIABETES_SIGNS.find((s) => s.id === 'swollen')!.words.en.alarm ?? '') && /clot/.test(DIABETES_SIGNS.find((s) => s.id === 'swollen')!.words.en.alarm ?? ''), 'swelling: 911 with chest pain, a clot for one hot leg');
  ok(/911|ER/.test(DIABETES_SIGNS.find((s) => s.id === 'blurry')!.words.en.alarm ?? ''), 'sudden vision loss: 911 or ER');
  ok(/prostate|bladder/.test(DIABETES_SIGNS.find((s) => s.id === 'night_pee')!.words.en.means), 'peeing at night: other causes named');
}

/* ---------- words: es and ht complete ---------- */
{
  const en = Object.keys(CATALOGS.diabetes.en);
  for (const lang of ['es', 'ht'] as const) {
    const xs = CATALOGS.diabetes[lang] as Record<string, string | undefined>;
    const missing = en.filter((k) => !xs[k]);
    ok(!missing.length, `${lang}: every diabetes line (${missing.join(', ')})`);
    for (const k of en) {
      const want = ((CATALOGS.diabetes.en as Record<string, string>)[k].match(/\{\w+\}/g) ?? []).sort().join();
      const got = ((xs[k] ?? '').match(/\{\w+\}/g) ?? []).sort().join();
      ok(want === got, `${lang}.${k}: same {placeholders}`);
    }
  }
  ok(/erythritol/.test(tEn('diabetes.fastLabel')) && /2023/.test(tEn('diabetes.fastLabel')), 'fasting: monk fruit blends and erythritol');
  ok(/insulin/.test(tEn('diabetes.fastWho')) && /SGLT2/.test(tEn('diabetes.fastWho')) && /pregnant/.test(tEn('diabetes.fastWho')) && /18/.test(tEn('diabetes.fastWho')), 'who should not fast without the doctor');
  ok(/70/.test(tEn('diabetes.fastBreakIt')), 'break the fast under 70');
  // Signs: urgency and the alarms that matter (clinical safety review).
  const sign = (id: string) => DIABETES_SIGNS.find((x) => x.id === id)!;
  ok(sign('dka').urgency === '911', 'DKA signs: 911');
  for (const lang of ['en', 'es', 'ht'] as const) {
    ok(/911/.test(sign('blurry').words[lang].alarm ?? '') && /911/.test(sign('watery_eyes').words[lang].alarm ?? ''), `[${lang}] sudden vision loss: 911`);
    ok(/911/.test(sign('swollen').words[lang].alarm ?? ''), `[${lang}] swelling with short breath or chest pain: 911`);
    ok(/911/.test(sign('low').words[lang].alarm ?? '') && /70/.test(sign('low').words[lang].alarm ?? ''), `[${lang}] a low that won't come up or can't swallow: 911`);
    ok(/911/.test(sign('night_pee').words[lang].alarm ?? '') && /300/.test(sign('night_pee').words[lang].alarm ?? ''), `[${lang}] very high sugar with symptoms: 911`);
    ok(/15/.test(sign('low').words[lang].todo) && /70/.test(sign('low').words[lang].todo), `[${lang}] 15-15 rule`);
  }
  ok(/today/.test(sign('foot_sore').words.en.todo) && /today/.test(sign('foot_sore').words.en.alarm ?? ''), 'foot sore: seen today');
}

console.log(`diabetes selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

/* ---------- review lows: own diabetes only, Act now for lows ---------- */
{
  const { saysOwnDiabetes } = await import('../src/lib/diabetes');
  const { DIABETES_SIGNS } = await import('../src/data/diabetes-signs');
  const yes = ['I have type 2 diabetes', 'Diagnosed with prediabetes in 2024', 'Tengo diabetes', 'Mwen gen dyabèt'];
  const no = ["I don't have diabetes", 'My mom has diabetes', 'No family history of diabetes', 'Mi madre tiene diabetes', 'Never had diabetes'];
  for (const s of yes) if (!saysOwnDiabetes(s)) throw new Error(`own diabetes missed: ${s}`);
  for (const s of no) if (saysOwnDiabetes(s)) throw new Error(`not their diabetes: ${s}`);
  const low = (DIABETES_SIGNS as { id: string; urgency: string }[]).find((x) => x.id === 'low');
  if (low?.urgency !== 'now') throw new Error('low sugar: Act now');
  console.log('review lows: ok');
}
