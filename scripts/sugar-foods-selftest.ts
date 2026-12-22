/**
 * Food for high blood sugar (lib/sugar-foods.ts, data/sugar-foods.ts, i18n/sugar.ts): who it is for, the keto caution
 * that names the person's own medicine, the chat's answer without the AI in three languages, the quiet links, the
 * way of eating saved as a graph fact, and no diagnosis or "stop your medicine" words. Made-up people only.
 * Run: bun scripts/sugar-foods-selftest.ts
 */
import { CATALOGS, translate, type MessageKey, type Vars } from '@/i18n';
import { KETO_MEDS, WAY_TEXT, WAYS } from '@/data/sugar-foods';
import { suggestFeatures } from '@/lib/app-features';
import { getFeature } from '@/lib/features';
import { linksFor, NO_FACTS, subjectOf, type LinkContext } from '@/lib/next-steps/links';
import { getSkill } from '@/lib/skills';
import { needsDoctorAsk, sugarSafety, isSugarCondition, isSugarFoodQuestion, ketoCautions, sugarAnswer, sugarMedKind, sugarTopic, sugarWhy, WAY_TAG, wayFromFacts, whyLine } from '@/lib/sugar-foods';
import type { YouRow } from '@/lib/you';

declare const process: { exit(code: number): never };
declare const require: (id: string) => unknown;
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? void pass++ : (fail++, console.log('FAIL', m)));
const tr = (lang: 'en' | 'es' | 'ht') => (k: MessageKey, v?: Vars) => translate(k, lang, v);
const en = tr('en');
const today = '2026-12-21';

// ---- Who it is for.
const none = { conditions: [], labs: [], meds: [], today };
ok(sugarWhy(none) === null, 'nothing saved: not shown by itself');
ok(sugarWhy({ ...none, conditions: [{ label: 'High cholesterol' }, { label: 'Asthma' }] }) === null, 'other conditions: not shown');
ok(sugarWhy({ ...none, conditions: [{ label: 'Type 2 diabetes' }] })?.kind === 'condition', 'type 2 diabetes: shown');
ok(sugarWhy({ ...none, conditions: [{ label: 'High blood sugar, prediabetes or diabetes', code: 'c_sugar' }] })?.kind === 'condition', 'the profile check box: shown');
ok(sugarWhy({ ...none, conditions: [{ label: 'Prediabetes' }] })?.kind === 'condition' && sugarWhy({ ...none, conditions: [{ label: 'Diabetes', category: 'family_history' }] }) === null, 'prediabetes shown; a relative’s diabetes is not theirs');
ok(sugarWhy({ ...none, conditions: [{ label: 'Diabetes tipo 2' }] }) && sugarWhy({ ...none, conditions: [{ label: 'Dyabèt' }] }), 'Spanish and Creole condition names');
ok(sugarWhy({ ...none, conditions: [{ label: 'Diabetes', clinical_status: 'resolved' }] }) === null, 'a resolved condition is not shown');
const a1c = (value: number, observed_on = '2026-11-03') => ({ test_key: 'a1c', name: 'Hemoglobin A1c', value, unit: '%', observed_on });
const w1 = sugarWhy({ ...none, labs: [a1c(6.1)] });
ok(w1?.kind === 'lab' && w1.value === '6.1%', `an A1c of 6.1: shown (${JSON.stringify(w1)})`);
ok(sugarWhy({ ...none, labs: [a1c(5.7)] })?.kind === 'lab', 'an A1c of exactly 5.7: shown');
ok(sugarWhy({ ...none, labs: [a1c(5.4)] }) === null, 'an A1c of 5.4: not shown');
ok(sugarWhy({ ...none, labs: [a1c(5.4, '2026-11-03'), a1c(6.4, '2025-01-01')] }) === null, 'only the newest A1c counts');
ok(sugarWhy({ ...none, labs: [a1c(6.8, '2022-01-01')] }) === null, 'an old A1c (over two years) does not count');
const glu = (name: string, value: number, flag?: string) => ({ test_key: 'glu', name, value, unit: 'mg/dL', observed_on: '2026-10-01', flag });
ok(sugarWhy({ ...none, labs: [glu('Glucose, fasting', 118)] })?.kind === 'lab', 'a fasting glucose of 118: shown');
ok(sugarWhy({ ...none, labs: [glu('Glucose', 118)] }) === null, 'a glucose of 118 not marked fasting: not shown (may be after a meal)');
ok(sugarWhy({ ...none, labs: [glu('Glucose', 152)] })?.kind === 'lab' && sugarWhy({ ...none, labs: [glu('Glucose', 118, 'H')] })?.kind === 'lab', 'a glucose of 140 or more, or flagged high by the lab: shown');
ok(sugarWhy({ ...none, labs: [{ test_key: 'glu', name: 'Glucose', value: 88, unit: 'mg/dL', observed_on: '2026-10-01' }] }) === null, 'a glucose of 88: not shown');
ok(sugarWhy({ ...none, meds: ['Metformin 500 mg'] })?.kind === 'med', 'a diabetes medicine: shown');
ok(sugarWhy({ ...none, meds: ['Lisinopril 10 mg', 'Atorvastatin 20 mg'] }) === null, 'other medicines: not shown');
ok(/Type 2 diabetes/.test(whyLine({ kind: 'condition', name: 'Type 2 diabetes' }, en)), 'the reason names their condition');

// ---- The keto caution names their own medicine.
ok(sugarMedKind('Jardiance 10 mg') === 'sglt2' && sugarMedKind('empagliflozin') === 'sglt2' && sugarMedKind('Farxiga') === 'sglt2' && sugarMedKind('Invokana 100mg') === 'sglt2', 'SGLT2 medicines by brand and generic');
ok(sugarMedKind('Lantus SoloStar') === 'insulin' && sugarMedKind('Insulin glargine') === 'insulin' && sugarMedKind('Humalog KwikPen') === 'insulin', 'insulins');
ok(sugarMedKind('Glipizide 5 mg') === 'sulfonylurea' && sugarMedKind('glyburide') === 'sulfonylurea' && sugarMedKind('Glimepiride 2mg') === 'sulfonylurea', 'sulfonylureas');
ok(sugarMedKind('Metformin 500 mg') === 'other' && sugarMedKind('Lisinopril') === null, 'metformin is a sugar medicine without a keto caution; lisinopril is neither');
const jard = ketoCautions(['Metformin 500 mg', 'Jardiance 10 mg']);
ok(jard.length === 1 && jard[0].kind === 'sglt2' && jard[0].med === 'Jardiance 10 mg', 'Jardiance: one SGLT2 caution');
const both = ketoCautions(['Glipizide 5 mg', 'Jardiance 10 mg', 'Lantus']);
ok(both.length === 3 && both[0].kind === 'sglt2' && both.slice(1).every((c) => c.kind === 'low'), 'SGLT2 first, then low-sugar medicines');
ok(ketoCautions(['Metformin', 'Lisinopril']).length === 0, 'no caution without those medicines');
for (const lang of ['en', 'es', 'ht'] as const) {
  const t = tr(lang);
  const a = sugarAnswer('is keto good for diabetes', ['Jardiance 10 mg'], t);
  ok(a.startsWith(t('sugar.ketoSglt2', { med: 'Jardiance 10 mg' })), `[${lang}] keto answer opens with their Jardiance caution: ${a.slice(0, 80)}`);
  const b = sugarAnswer('is keto good for diabetes', ['Lantus 20 units'], t);
  ok(b.startsWith(t('sugar.ketoLow', { med: 'Lantus 20 units' })), `[${lang}] keto answer opens with their insulin caution`);
  ok(!sugarAnswer('is keto good for diabetes', [], t).includes('{med}'), `[${lang}] no empty placeholder without medicines`);
}

// ---- The chat: which questions, and the answer in three languages.
const yes = ['what can I eat with high sugar', 'What foods are good for diabetes?', 'is keto good for diabetes', 'are Quest bars ok', 'Are Quest protein chips ok for my blood sugar?', 'is the Mediterranean diet good for prediabetes', 'qué puedo comer con azúcar alta', '¿Qué comida es buena para la diabetes?', 'kisa m ka manje si sik mwen wo', 'ki manje ki bon pou dyabèt'];
for (const q of yes) ok(isSugarFoodQuestion(q), `food for sugar: "${q}"`);
const no = ['what should I eat', 'qué debo comer', 'kisa pou m manje', 'what is diabetes', 'does diabetes run in my family', 'should I take my diabetes pills with food', 'can I eat before my A1c test', 'my sugar is 250 what should I eat', 'my A1C came back 7.2', 'how much is a Quest lab test', 'what foods lower blood pressure', 'my sugar medicine is too expensive', 'metformin makes my stomach hurt'];
for (const q of no) ok(!isSugarFoodQuestion(q), `not this guide: "${q}"`);
ok(sugarTopic('is keto ok') === 'keto' && sugarTopic('are Quest bars ok') === 'quest' && sugarTopic('mediterranean diet for diabetes') === 'mediterranean' && sugarTopic('what can I eat with diabetes') === 'general', 'topics');
for (const [lang, q] of [['en', 'what can I eat with high sugar'], ['es', 'qué puedo comer con azúcar alta'], ['ht', 'kisa m ka manje si sik mwen wo']] as const) {
  const t = tr(lang);
  const a = sugarAnswer(q, [], t);
  ok(a.includes(t('sugar.chatIntro')) && a.includes('```chart') && a.includes(t('sugar.chatDoctor')), `[${lang}] general answer: carbs, the plate chart, talk to a doctor`);
  const chart = JSON.parse(/```chart\n(.+)\n```/.exec(a)![1]);
  ok(chart.unit === '%' && chart.bars.map((b: { value: number }) => b.value).join() === '50,25,25' && chart.bars[0].label === t('sugar.plateVeg'), `[${lang}] the plate: half vegetables, a quarter each`);
  ok(lang === 'en' || a !== sugarAnswer(q, [], en), `[${lang}] answered in its own language`);
}
ok(/Quest/.test(sugarAnswer('are Quest bars ok', [], en)) && /Total Carbohydrate/.test(sugarAnswer('are Quest bars ok', [], en)), 'Quest: read the label');
ok(suggestFeatures('what can I eat with high sugar').includes('sugarfoods') && suggestFeatures('is keto good for diabetes').includes('sugarfoods'), 'the AI is offered the screen too');

// ---- Safety first: a low sugar now, or sick with diabetes, keto or an SGLT2 medicine (clinical-safety review).
for (const q of ['my sugar is low and I feel shaky, what should I eat?', 'I think I have low blood sugar', 'I feel shaky and sweaty, is it my blood sugar?', 'mi azúcar está baja y estoy temblando', 'sik mwen ba, m ap tranble']) {
  ok(sugarSafety(q) === 'low' && !isSugarFoodQuestion(q), `low sugar now, not the food guide: "${q}"`);
}
for (const q of ["I'm on Jardiance and started keto, now I keep throwing up and my belly hurts, what should I eat?", 'on keto with farxiga, breathing fast and feel sick, what snacks are ok', 'I have diabetes and I keep vomiting', 'tengo diabetes y tengo vómito y dolor de barriga', 'mwen gen dyabèt, m ap vomi epi vant mwen fè mal', 'my sugar is 300 and I have ketones']) {
  ok(sugarSafety(q) === 'sick' && !isSugarFoodQuestion(q), `sick with diabetes or keto: get care now: "${q}"`);
}
for (const q of ['what low sugar snacks are good', 'are low carb tortillas ok for diabetes', 'what can I eat with high sugar', 'is keto good for diabetes', 'I feel shaky, my sugar is 180', 'metformin makes my stomach hurt', 'I have a stomach ache']) ok(sugarSafety(q) === null, `not a safety answer: "${q}"`);
for (const lang of ['en', 'es', 'ht'] as const) {
  const t = tr(lang);
  ok(/15/.test(t('sugar.safeLow')) && /911/.test(t('sugar.safeLow')), `[${lang}] low sugar: 15 grams, check again, 911`);
  ok(/911/.test(t('sugar.safeSick')) && /Jardiance/.test(t('sugar.safeSick')), `[${lang}] sick: get care now, 911, ketoacidosis on SGLT2`);
}
const chatSrc = (require('node:fs') as { readFileSync(p: string, e: 'utf8'): string }).readFileSync('src/lib/chat.ts', 'utf8');
const at = (x: string) => chatSrc.indexOf(x);
ok(at('sugarSafety(said)') > 0 && at('sugarSafety(said)') < at('isSugarFoodQuestion(said)') && at('sugarSafety(said)') < at('isLowSugar(said)') && (at('foodLabel') < 0 || at('sugarSafety(said)') < at('foodLabel')), 'the chat runs the safety checks before any food answer');

// ---- Keto and lower-carb ask about the doctor first, when it matters.
ok(needsDoctorAsk('keto', ['Jardiance 10 mg']) && needsDoctorAsk('lowcarb', ['Glipizide 5 mg']) && needsDoctorAsk('keto', []), 'keto or lower-carb with insulin, a sulfonylurea or SGLT2, or no medicines saved: ask first');
ok(!needsDoctorAsk('keto', ['Lisinopril 10 mg']) && !needsDoctorAsk('mediterranean', ['Jardiance 10 mg']) && !needsDoctorAsk('plate', []), 'no ask for other medicines or other ways');
ok(/only your doctor can change it/.test(CATALOGS.sugar.en.askDoctor), 'the ask says only the doctor changes a dose');
ok(/type 1 diabetes/.test(CATALOGS.sugar.en.ketoAsk) && /eating disorder/.test(CATALOGS.sugar.en.chatKeto) && /Get care right away/.test(CATALOGS.sugar.en.ketoSglt2) && /glucose tablets/.test(CATALOGS.sugar.en.ketoLow), 'keto cautions: type 1, eating disorder, sick-day signs, glucose tablets');
ok(/serving size/.test(CATALOGS.sugar.en.packText) && !/fine as a snack/.test(CATALOGS.sugar.en.packText + CATALOGS.sugar.en.chatQuest) && /maltitol more than erythritol/.test(CATALOGS.sugar.en.label3) && /one serving/.test(CATALOGS.sugar.en.label5), 'snacks and label: serving size, sugar alcohols still raise sugar');
ok(/kidney disease/.test(CATALOGS.sugar.en.help4) && /dietitian/.test(CATALOGS.sugar.en.help4), 'pregnancy and kidney disease: ask a dietitian');

// ---- Never a diagnosis, never stop a medicine, never a cure.
const enAll = Object.values(CATALOGS.sugar.en).join(' \n ');
for (const bad of [/\byou have (diabetes|prediabetes)\b/i, /\byou are diabetic\b/i, /\bdiagnos(ed|e) (you|with)\b/i, /\b(stop|quit|skip) (taking )?(your |the )?(medicine|insulin|metformin|pills?)\b/i, /\bcure[sd]?\b/i, /\breverse[sd]? (your )?diabetes\b/i])
  ok(!bad.test(enAll), `no diagnosis or medicine-stopping words: ${bad}`);
ok(/not a diagnosis/.test(CATALOGS.sugar.en.help3) && /Don’t stop or change a medicine/.test(CATALOGS.sugar.en.noChange), 'says plainly it is not a diagnosis, and not to change medicines alone');
ok(/doctor/.test(CATALOGS.sugar.en.ketoAsk) && /ketoacidosis/.test(CATALOGS.sugar.en.ketoAsk) && /pregnant/.test(CATALOGS.sugar.en.ketoAsk) && /kidney/.test(CATALOGS.sugar.en.ketoAsk), 'the keto caution covers insulin, SGLT2, pregnancy and kidneys');

// ---- en/es/ht: every line in all three, same placeholders.
const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
for (const [k, v] of Object.entries(CATALOGS.sugar.en)) {
  for (const lang of ['es', 'ht'] as const) {
    const o = (CATALOGS.sugar[lang] as Record<string, string | undefined>)[k];
    ok(!!o, `sugar.${k} has ${lang}`);
    if (o) ok(ph(o) === ph(v), `sugar.${k} ${lang} keeps the placeholders`);
  }
}
for (const lang of ['es', 'ht'] as const) {
  ok(!!(CATALOGS.rowlink[lang] as Record<string, string | undefined>).sugarFoods, `rowlink.sugarFoods in ${lang}`);
  ok(!!(CATALOGS.tools[lang] as Record<string, string | undefined>).n_sugarfoods, `tools.n_sugarfoods in ${lang}`);
}

// ---- Where it shows: the feature, the skill, the quiet links.
ok(getFeature('sugarfoods')?.route === '/tools/sugar-foods' && getFeature('plate')?.next?.includes('sugarfoods'), 'listed with the tools, and after Check my meal');
const sk = getSkill('sugarfoods');
ok(sk?.kind === 'answer' && sk.writes.length === 0 && !sk.confirm && sk.reads.includes('medicine') && sk.reads.includes('condition') && sk.reads.includes('lab_result'), 'skill: answer, reads conditions, medicines and labs, writes nothing');
const ctx: LinkContext = { facts: { ...NO_FACTS, today, empty: false }, steps: [], log: [], now: Date.parse(`${today}T12:00:00`) };
const food = (s: Parameters<typeof linksFor>[0]) => linksFor(s, ctx).find((l) => l.go && 'route' in l.go && l.go.route === '/tools/sugar-foods');
ok(food({ kind: 'lab', id: 'l1', test: 'a1c', date: '2026-11-03', sensitive: false, off: true, askDate: { ask: 'observed_on' } }), 'a high A1c result: food link');
ok(!food({ kind: 'lab', id: 'l2', test: 'a1c', date: '2026-11-03', sensitive: false, off: false, askDate: { ask: 'observed_on' } }), 'an A1c in range: no food link');
ok(!food({ kind: 'lab', id: 'l3', test: 'ldl', date: '2026-11-03', sensitive: false, off: true, askDate: { ask: 'observed_on' } }), 'a high LDL: no food link');
ok(food({ kind: 'med', id: 'm1', ids: ['m1'], name: 'Jardiance 10 mg', sensitive: false, dose: true, times: true, start: true }), 'a diabetes medicine: food link');
ok(!food({ kind: 'med', id: 'm2', ids: ['m2'], name: 'Lisinopril 10 mg', sensitive: false, dose: true, times: true, start: true }), 'another medicine: no food link');
const row = (label: string, values: Record<string, string> = {}): YouRow => ({ id: 'c1', kind: 'conditions', title: label, sub: null, source: 'typed', sourceRef: null, status: 'confirmed', createdAt: 0, values: { label, ...values }, ids: ['c1'], sources: ['typed'], thumb: null }) as unknown as YouRow;
const dm = subjectOf(row('Type 2 diabetes'))!;
ok(dm.kind === 'condition' && food(dm), 'a diabetes condition: food link');
ok(linksFor(dm, ctx).some((l) => l.id === 'link:gap:c1:since'), 'a diabetes condition still asks when it started, under the same id');
ok(subjectOf(row('Type 2 diabetes', { since: '2019' }))?.kind === 'condition' && linksFor(subjectOf(row('Type 2 diabetes', { since: '2019' }))!, ctx).map((l) => l.label).sort().join() === 'rowlink.diabetesPage,rowlink.sugarFoods', 'with a start date: only the food link and the Diabetes page');
ok(subjectOf(row('Asthma'))?.kind === 'gap' && subjectOf(row('Asthma', { since: '2019' })) === null, 'other conditions unchanged');
ok(isSugarCondition('Prediabetes') && isSugarCondition('anything', 'E11.9') && !isSugarCondition('Diabetes insipidus', 'E23.2'), 'conditions by word or code; diabetes insipidus is not about sugar');

// ---- The way they eat: a graph fact, not kv.
ok(WAYS.every((w) => WAY_TEXT[w].startsWith('Way of eating: ')), 'saved in plain English');
ok(wayFromFacts([{ text: WAY_TEXT.keto, tags: JSON.stringify([WAY_TAG]) }]) === 'keto' && wayFromFacts([{ text: 'Likes walking', tags: '["other"]' }]) === null, 'read back from their facts');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const src = (require('node:fs') as { readFileSync(p: string, e: 'utf8'): string }).readFileSync('src/lib/sugar-foods.ts', 'utf8');
ok(src.includes("repo.looseFacts.add(") && src.includes("category: 'preference'") && !/AsyncStorage|setItem|SecureStore/.test(src), 'saved as a loose fact in the graph, never in kv');
ok(KETO_MEDS.every((f) => f.names.every((n) => n === n.toLowerCase())), 'medicine names are lowercase');

console.log(`sugar-foods selftest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
