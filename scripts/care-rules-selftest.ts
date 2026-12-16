/**
 * Self-test for the "what is due" care rules: data integrity (every id points at a real test, every rule is
 * sourced, educated and translated) and realistic synthetic people across the life course, all without
 * insurance (every item shows a cash price or a free/low-cost place to go).
 *
 *   bun scripts/care-rules-selftest.ts
 */
import { CARE_RULES, COST_NOTES, RANGE_CATALOG, SCORES, TEST_EDU, eduFor, reasonText, type CareFact, type CareRule } from '@/data/care-rules';
import { LAB_TESTS as CATALOG } from '@/data/lab-catalog';
import { HOME_TESTS } from '@/data/home-tests';
import { LAB_TESTS } from '@/data/lab-tests';
import { labcorpTests } from '@/lib/labcorp-ondemand';
import { actionable, addMonths, dueRules, evaluate, forPublicSurfaces, oneDraw, worthKnowing, type CarePerson, type CareResult } from '@/lib/care-rules';

const TODAY = '2026-12-15';
// ranges.ts imports the app store (React Native), so read its RangeKey type from the source text.
const { readFileSync } = require('node:fs') as { readFileSync: (f: string, e: string) => string };
const RANGE_KEYS = (readFileSync('src/data/ranges.ts', 'utf8').match(/export type RangeKey = ([^;]+);/)?.[1] ?? '').split('|').map((x: string) => x.trim().replace(/'/g, '')).filter(Boolean);
let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) pass++;
  else {
    fail++;
    console.log(`✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra));
  }
};
const ago = (months: number) => addMonths(TODAY, -months);
const ids = (r: CareResult, which: 'all' | 'act' = 'act') => (which === 'act' ? actionable(r) : r.items).map((i) => i.rule.id);
const item = (r: CareResult, id: string) => r.items.find((i) => i.rule.id === id);
const hasAll = (name: string, r: CareResult, want: string[]) => {
  const got = ids(r);
  ok(`${name}: has ${want.join(', ')}`, want.every((w) => got.includes(w)), { missing: want.filter((w) => !got.includes(w)), got });
};
const hasNone = (name: string, r: CareResult, bad: string[]) => {
  const got = ids(r, 'all');
  ok(`${name}: none of ${bad.join(', ')}`, bad.every((b) => !got.includes(b)), { found: bad.filter((b) => got.includes(b)) });
};
/** No insurance: every actionable item has a cash price or a free/low-cost place to go. */
const priced = (name: string, r: CareResult) => {
  const bad = actionable(r).filter((i) => !i.cash.length && !i.costNote);
  ok(`${name}: every due item has a cash price or a place to go`, bad.length === 0, bad.map((i) => i.rule.id));
};

/* ==================== data integrity ==================== */

const catalogIds = new Set(CATALOG.map((t) => t.id));
const labTestIds = new Set(LAB_TESTS.map((t) => t.id as string));
const labcorpSlugs = new Set(labcorpTests().map((t) => t.slug));
const homeIds = new Set(HOME_TESTS.map((t) => t.id as string));
const VISIT_FACTS = new Set(['colorectal_screen', 'cervical_screen', 'mammogram', 'lung_ldct', 'bmd_tscore', 'aaa_us', 'cac_score', 'retina_exam', 'foot_exam', 'brca_risk', 'genetic_panel']);
const OTHER_FACTS = new Set(['sbp', 'dbp', 'bmi', 'lithium-level', 'tb-igra']);
const validFact = (f: string) => (RANGE_KEYS as string[]).includes(f) || catalogIds.has(f) || VISIT_FACTS.has(f) || OTHER_FACTS.has(f);
const tri = (x: { en: string; es: string; ht: string } | undefined) => !!x && !!x.en.trim() && !!x.es.trim() && !!x.ht.trim();

ok('rule ids are unique', new Set(CARE_RULES.map((r) => r.id)).size === CARE_RULES.length);
ok('range keys match ranges.ts', Object.keys(RANGE_CATALOG).sort().join() === [...RANGE_KEYS].sort().join());
for (const k of Object.values(RANGE_CATALOG)) ok(`range catalog id ${k} exists`, catalogIds.has(k));
for (const s of SCORES) for (const f of [...s.needs, ...s.better]) ok(`score ${s.id} fact ${f} is valid`, validFact(f));

for (const r of CARE_RULES) {
  const R = `rule ${r.id}`;
  ok(`${R}: has sources with https URLs`, r.sources.length > 0 && r.sources.every((s) => /^https:\/\//.test(s.url) && s.year >= 2012));
  ok(`${R}: why in en/es/ht`, tri(r.why));
  ok(`${R}: why is short (6th grade: under 30 words a sentence)`, r.why.en.split(/[.!?]\s/).every((s) => s.split(/\s+/).length <= 30));
  ok(`${R}: review notes exist when review is set`, !r.review || !!r.reviewNote);
  ok(`${R}: has at least one test`, r.tests.length > 0);
  for (const f of r.feeds) ok(`${R}: feed ${f} uses a labKeyOf key`, validFact(f));
  for (const u of r.unlocks) ok(`${R}: unlock ${u} is a known score`, SCORES.some((s) => s.id === u));
  if (r.kind === 'genetic') ok(`${R}: genetic is sensitive`, !!r.sensitive);
  if (/hiv|hep-|syphilis|chlamydia|pregnancy|genetic|brca|lithium|carrier|pgx/.test(r.id)) ok(`${R}: is sensitive`, !!r.sensitive);
  for (const t of r.tests) {
    const T = `${R} test ${t.key}`;
    for (const c of t.catalog ?? []) ok(`${T}: catalog id ${c} exists`, catalogIds.has(c));
    for (const l of t.labTest ?? []) ok(`${T}: lab test ${l} exists`, labTestIds.has(l));
    for (const s of t.labcorp ?? []) ok(`${T}: Labcorp slug ${s} exists`, labcorpSlugs.has(s));
    for (const h of t.homeTest ?? []) ok(`${T}: home test ${h} exists`, homeIds.has(h));
    for (const f of t.doneBy ?? []) ok(`${T}: doneBy ${f} is valid`, validFact(f));
    ok(`${T}: once XOR interval`, !!t.once !== (t.intervalMonths !== undefined) || (r.afterStart !== undefined && t.intervalMonths === 0) || !!r.intervalBy);
    if (t.how === 'lab') ok(`${T}: orderable (Jason/Quest/Labcorp) or the gap is flagged`, !!t.labTest?.length || !!t.labcorp?.length || !!t.gap);
    if (!t.labTest?.length && !t.labcorp?.length) ok(`${T}: no cash price, so a cost note says where to go`, !!t.cost || !!t.homeTest?.length || r.requestOnly === true, t.cost);
    const e = eduFor(t);
    ok(`${T}: education (what + tells) in en/es/ht`, !!e && tri(e.what) && tri(e.tells));
    if (e?.prep) ok(`${T}: prep in en/es/ht`, tri(e.prep));
  }
}
ok('every education entry is used', Object.keys(TEST_EDU).every((k) => CARE_RULES.some((r) => r.tests.some((t) => (t.edu ?? t.key) === k))), Object.keys(TEST_EDU).filter((k) => !CARE_RULES.some((r) => r.tests.some((t) => (t.edu ?? t.key) === k))));
ok('cost notes in en/es/ht', Object.values(COST_NOTES).every((c) => tri(c.text)));
ok('UACR gap is flagged', CARE_RULES.some((r) => r.tests.some((t) => t.catalog?.includes('u-urine-albumin-creatinine-ratio') && /UACR/.test(t.gap ?? ''))));

/* ==================== people ==================== */

// 53-year-old man, nothing on file, no insurance.
{
  const p: CarePerson = { age: 53, sex: 'male' };
  const r = evaluate(p, TODAY);
  hasAll('53M empty', r, ['lipids-statin-risk', 'prevent-inputs', 'colorectal-50', 'hep-c-once', 'hiv-once', 'bp-screen-40', 'baseline-panel', 'lpa-once', 'diabetes-screen']);
  hasNone('53M empty', r, ['breast-40', 'cervical-30', 'osteoporosis-65', 'aaa-men', 'lung-ldct', 'dm-a1c', 'cac-borderline', 'psa-talk', 'genetic-panel-request']);
  ok('53M: diabetes screen is unsure about BMI (ask weight)', item(r, 'diabetes-screen')?.unsure.includes('bmi') === true);
  ok('53M: HIV is sensitive and kept off Home', item(r, 'hiv-once')?.sensitive === true && !forPublicSurfaces(r.items).some((i) => i.rule.id === 'hiv-once'));
  ok('53M: hep C is sensitive', item(r, 'hep-c-once')?.sensitive === true);
  const d = oneDraw(r.items);
  ok('53M: one draw has lipid, CMP and A1c', ['lipid', 'cmp', 'a1c'].every((x) => d.labTest.includes(x as never)), d.labTest);
  ok('53M: one draw fills the PREVENT inputs (chol, hdl, egfr, a1c)', ['chol', 'hdl', 'egfr', 'a1c'].every((f) => d.feeds.includes(f as CareFact)), d.feeds);
  ok('53M: one draw leaves out sensitive tests', !d.rules.includes('hiv-once') && !d.rules.includes('hep-c-once'));
  ok('53M: colon cancer (priority 2) ranks above the baseline (5)', ids(r).indexOf('colorectal-50') < ids(r).indexOf('baseline-panel'));
  ok('53M: PREVENT not ready yet', r.scores.find((s) => s.id === 'prevent-10y')?.ready === false);
  ok('53M: lipids show Jason Health first-pick price', item(r, 'lipids-statin-risk')?.cash[0]?.seller === 'jason', item(r, 'lipids-statin-risk')?.cash);
  ok('53M: reason says his age', item(r, 'colorectal-50')?.reasons.some((x) => x.kind === 'age' && x.age === 53) === true);
  priced('53M', r);
}

// Diabetic on metformin, A1c 4 months ago, not at goal → A1c overdue (every 3 months).
{
  const p: CarePerson = { age: 58, sex: 'female', conditions: ['type 2 diabetes'], medicines: ['Metformin ER 500 mg'], facts: { a1c: { value: 7.8, date: ago(4) } } };
  const r = evaluate(p, TODAY);
  ok('diabetic A1c 7.8 four months ago: overdue', item(r, 'dm-a1c')?.status === 'overdue', item(r, 'dm-a1c')?.status);
  hasAll('diabetic', r, ['dm-a1c', 'dm-kidney', 'dm-eye', 'dm-foot', 'dm-lipids', 'metformin-b12', 'metformin-kidney', 'prevent-inputs']);
  hasNone('diabetic', r, ['diabetes-screen', 'baseline-panel']);
  ok('diabetic: reasons name the condition and the medicine', item(r, 'dm-a1c')?.reasons.some((x) => x.kind === 'condition' && x.id === 'diabetes') === true && item(r, 'metformin-b12')?.reasons.some((x) => x.kind === 'medicine' && x.id === 'metformin') === true);
  ok('diabetic: kidney check shows a Labcorp cash price for UACR', item(r, 'dm-kidney')?.cash.some((c) => c.for === 'albumin-creatinine-ratio-acr-test') === true, item(r, 'dm-kidney')?.cash);
  ok('diabetic: kidney check fills UACR (missing)', item(r, 'dm-kidney')?.missingFacts.includes('u-urine-albumin-creatinine-ratio') === true);
  ok('diabetic: eye exam goes to the Doctor promise', item(r, 'dm-eye')?.promise === 'Doctor');
  priced('diabetic', r);
  const atGoal = evaluate({ ...p, facts: { a1c: { value: 6.5, date: ago(5) } } }, TODAY);
  ok('diabetic A1c 6.5 five months ago: soon (every 6 months at goal)', item(atGoal, 'dm-a1c')?.status === 'soon', item(atGoal, 'dm-a1c'));
  const recent = evaluate({ ...p, facts: { a1c: { value: 6.5, date: ago(1) } } }, TODAY);
  ok('diabetic A1c 1 month ago: ok', item(recent, 'dm-a1c')?.status === 'ok');
  ok('diabetic: "ok" items sort after due ones', ids(recent, 'all').indexOf('dm-a1c') > ids(recent, 'all').indexOf('dm-kidney'));
}

// 30-year-old healthy woman.
{
  const r = evaluate({ age: 30, sex: 'female' }, TODAY);
  hasAll('30F', r, ['cervical-30', 'baseline-panel', 'hiv-once', 'hep-c-once', 'bp-screen-18']);
  hasNone('30F', r, ['breast-40', 'colorectal-45', 'colorectal-50', 'lipids-statin-risk', 'prevent-inputs', 'diabetes-screen', 'osteoporosis-65']);
  ok('30F: baseline says it is not a USPSTF rule', /not a USPSTF rule/.test(item(r, 'baseline-panel')!.rule.title) && item(r, 'baseline-panel')!.rule.kind === 'baseline');
  ok('30F: cervical shows the free-screening program (no insurance)', !!item(r, 'cervical-30')?.costNote?.url?.includes('breast-cervical-cancer-screening'));
  const hyst = evaluate({ age: 30, sex: 'female', conditions: ['hysterectomy'] }, TODAY);
  hasNone('30F after hysterectomy', hyst, ['cervical-30']);
  priced('30F', r);
}

// 67-year-old woman: bone density and mammogram (until 74).
{
  const r = evaluate({ age: 67, sex: 'female' }, TODAY);
  hasAll('67F', r, ['osteoporosis-65', 'breast-40', 'colorectal-50', 'bp-screen-40', 'lipids-statin-risk']);
  hasNone('67F', r, ['cervical-30', 'hiv-once', 'aaa-men']);
  hasNone('75F', evaluate({ age: 75, sex: 'female' }, TODAY), ['breast-40']);
  hasAll('74F', evaluate({ age: 74, sex: 'female' }, TODAY), ['breast-40']);
  const done = evaluate({ age: 67, sex: 'female', lastDone: { mammogram: ago(10) } }, TODAY);
  ok('67F mammogram 10 months ago: ok, next in 14 months', item(done, 'breast-40')?.status === 'ok' && item(done, 'breast-40')?.nextDate === addMonths(ago(10), 24));
  const fit = evaluate({ age: 67, sex: 'female', lastDone: { colonoscopy: ago(36) } }, TODAY);
  ok('67F colonoscopy 3 years ago covers colon screening', item(fit, 'colorectal-50')?.status === 'ok' && item(fit, 'colorectal-50')?.via.key === 'colonoscopy');
  priced('67F', r);
}

// Man on lisinopril + spironolactone → potassium.
{
  const p: CarePerson = { age: 62, sex: 'male', conditions: ['high blood pressure'], medicines: ['lisinopril 20 mg', 'Aldactone 25'] };
  const r = evaluate(p, TODAY);
  hasAll('lisinopril + spironolactone', r, ['mra-potassium', 'acearb-yearly', 'htn-labs']);
  ok('mra-potassium feeds potassium (k)', item(r, 'mra-potassium')?.feeds.includes('k') === true);
  ok('medicine safety (priority 1) ranks first', actionable(r)[0]?.rule.priority === 1, actionable(r)[0]?.rule.id);
  const k = evaluate({ ...p, facts: { k: { value: 4.6, date: ago(5) }, egfr: { value: 70, date: ago(5) } } }, TODAY);
  ok('K 5 months ago on spironolactone (every 4 months): overdue', item(k, 'mra-potassium')?.status === 'overdue');
  ok('K 5 months ago is fine for the yearly ACE check', item(k, 'acearb-yearly')?.status === 'ok');
  const start = evaluate({ ...p, medStarts: { spironolactone: addMonths(TODAY, 0).slice(0, 8) + '10' } }, TODAY);
  ok('spironolactone started 5 days ago: potassium check soon', item(start, 'mra-start')?.status === 'soon', item(start, 'mra-start'));
}

// Statin started 6 weeks ago, no lipids since → due; 2 weeks ago → soon.
{
  const six = evaluate({ age: 50, sex: 'male', medicines: ['atorvastatin'], medStarts: { atorvastatin: '2026-11-03' } }, TODAY);
  ok('statin started 6 weeks ago: lipid check due', item(six, 'statin-start')?.status === 'due', item(six, 'statin-start'));
  const two = evaluate({ age: 50, sex: 'male', medicines: ['atorvastatin'], medStarts: { statin: '2026-12-01' } }, TODAY);
  ok('statin started 2 weeks ago: soon', item(two, 'statin-start')?.status === 'soon');
  const doneAfter = evaluate({ age: 50, sex: 'male', medicines: ['atorvastatin'], medStarts: { statin: '2026-09-01' }, facts: { chol: { value: 180, date: '2026-11-01' }, hdl: { value: 50, date: '2026-11-01' } } }, TODAY);
  ok('statin: lipids after start → ok', item(doneAfter, 'statin-start')?.status === 'ok');
  const old = evaluate({ age: 50, sex: 'male', medicines: ['atorvastatin'], medStarts: { statin: '2024-01-01' } }, TODAY);
  ok('statin started years ago: start rule gives way to the yearly one', !item(old, 'statin-start') && !!item(old, 'statin-yearly'));
}

// Thyroid, warfarin, lithium, amiodarone.
{
  const r = evaluate({ age: 45, sex: 'female', medicines: ['Synthroid', 'Coumadin', 'lithium carbonate', 'amiodarone'] }, TODAY);
  hasAll('medicine monitoring', r, ['levothyroxine-tsh', 'warfarin-inr', 'lithium-monitor', 'amiodarone-monitor']);
  ok('lithium is sensitive', item(r, 'lithium-monitor')?.sensitive === true);
  ok('warfarin INR is monthly', item(r, 'warfarin-inr')?.via.intervalMonths === 1);
}

// Under 18: no adult screenings at all.
{
  for (const age of [0, 12, 16, 17]) {
    const r = evaluate({ age, sex: 'female', conditions: ['diabetes'], medicines: ['metformin'], risks: ['sexually-active'] }, TODAY);
    ok(`age ${age}: no adult items (minor)`, r.minor && r.items.length === 0);
  }
  ok('age 18: adult items start', evaluate({ age: 18, sex: 'male' }, TODAY).items.length > 0);
  ok('age unknown: no age-based screenings', !ids(evaluate({ sex: 'male' }, TODAY), 'all').some((i) => /colorectal|hep-c|hiv-once|lipids/.test(i)));
}

// Smoking: lung CT and AAA.
{
  hasAll('60M smoker 30 pack-years', evaluate({ age: 60, sex: 'male', smoker: 'current', packYears: 30 }, TODAY), ['lung-ldct']);
  hasNone('60M quit 20 years ago', evaluate({ age: 60, sex: 'male', smoker: 'former', packYears: 30, quitYearsAgo: 20 }, TODAY), ['lung-ldct']);
  hasNone('60M 10 pack-years', evaluate({ age: 60, sex: 'male', smoker: 'current', packYears: 10 }, TODAY), ['lung-ldct']);
  hasAll('70M ever smoked', evaluate({ age: 70, sex: 'male', smoker: 'former' }, TODAY), ['aaa-men']);
  hasNone('70M never smoked', evaluate({ age: 70, sex: 'male', smoker: 'never' }, TODAY), ['aaa-men']);
  hasNone('70F ever smoked', evaluate({ age: 70, sex: 'female', smoker: 'former' }, TODAY), ['aaa-men']);
}

// Pregnancy.
{
  const r = evaluate({ age: 28, sex: 'female', pregnant: true }, TODAY);
  hasAll('pregnant', r, ['pregnancy-infections']);
  hasNone('pregnant', r, ['lpa-once']);
  ok('pregnancy tests are sensitive and off Home', !forPublicSurfaces(r.items).some((i) => i.rule.id === 'pregnancy-infections'));
  ok('pregnant: carrier screening is worth knowing', item(r, 'carrier-screening')?.status === 'worth-knowing');
}

// Heart: PREVENT then coronary calcium when borderline/intermediate.
{
  const facts = { chol: { value: 210, date: ago(2) }, hdl: { value: 45, date: ago(2) }, egfr: { value: 85, date: ago(2) }, sbp: { value: 132, date: ago(1) }, bmi: { value: 28, date: ago(1) } };
  const ready = evaluate({ age: 55, sex: 'male', facts }, TODAY);
  ok('PREVENT ready with chol, hdl, egfr, sbp, bmi', ready.scores.find((s) => s.id === 'prevent-10y')?.ready === true);
  ok('no CAC before a PREVENT score exists', !item(ready, 'cac-borderline'));
  hasAll('55M PREVENT 6% (intermediate)', evaluate({ age: 55, sex: 'male', facts, scores: { 'prevent-10y': 6 } }, TODAY), ['cac-borderline']);
  hasAll('55M PREVENT 3.5% (borderline)', evaluate({ age: 55, sex: 'male', facts, scores: { 'prevent-10y': 3.5 } }, TODAY), ['cac-borderline']);
  hasNone('55M PREVENT 12% (high)', evaluate({ age: 55, sex: 'male', facts, scores: { 'prevent-10y': 12 } }, TODAY), ['cac-borderline']);
  hasNone('55M PREVENT 2% (low)', evaluate({ age: 55, sex: 'male', facts, scores: { 'prevent-10y': 2 } }, TODAY), ['cac-borderline']);
  hasNone('42F PREVENT 6% (women from 45)', evaluate({ age: 42, sex: 'female', scores: { 'prevent-10y': 6 } }, TODAY), ['cac-borderline']);
  hasAll('46F PREVENT 6%', evaluate({ age: 46, sex: 'female', scores: { 'prevent-10y': 6 } }, TODAY), ['cac-borderline']);
  const half = evaluate({ age: 55, sex: 'male', facts: { chol: facts.chol, hdl: facts.hdl, sbp: facts.sbp, bmi: facts.bmi } }, TODAY);
  ok('missing only eGFR: the PREVENT labs complete the score', item(half, 'prevent-inputs')?.completes.includes('prevent-10y') === true, item(half, 'prevent-inputs'));
  ok('the item that completes PREVENT outranks Lp(a) in data value', ids(half).indexOf('prevent-inputs') < ids(half).indexOf('lpa-once'));
}

// Genetic: worth knowing, never due, never on Home.
{
  const fh = evaluate({ age: 35, sex: 'male', facts: { ldl: { value: 205, date: ago(1) } } }, TODAY);
  ok('LDL 205: FH genetic test is worth knowing', item(fh, 'fh-genetic')?.status === 'worth-knowing');
  ok('genetic items are not "actionable"', !ids(fh).includes('fh-genetic') && worthKnowing(fh).some((i) => i.rule.id === 'fh-genetic'));
  ok('genetic items never on Home or notifications', !forPublicSurfaces(fh.items).some((i) => i.rule.kind === 'genetic'));
  ok('FH reason cites the LDL', item(fh, 'fh-genetic')?.reasons.some((x) => x.kind === 'score' && x.fact === 'ldl') === true);
  hasNone('LDL 150, no family history', evaluate({ age: 35, sex: 'male', facts: { ldl: { value: 150, date: ago(1) } } }, TODAY), ['fh-genetic']);
  ok('early heart disease in the family: FH worth knowing', item(evaluate({ age: 35, sex: 'male', family: ['heart-early'] }, TODAY), 'fh-genetic')?.status === 'worth-knowing');
  ok('breast cancer in the family: BRCA questions worth knowing', item(evaluate({ age: 40, sex: 'female', family: ['breast'] }, TODAY), 'brca-risk-tool')?.status === 'worth-knowing');
  hasNone('no family history', evaluate({ age: 40, sex: 'female' }, TODAY), ['brca-risk-tool', 'fh-genetic', 'carrier-screening', 'pgx-optional']);
  ok('clopidogrel: pharmacogenomics worth knowing', item(evaluate({ age: 60, sex: 'male', medicines: ['Plavix'] }, TODAY), 'pgx-optional')?.status === 'worth-knowing');
  ok('planning a pregnancy: carrier screening', !!item(evaluate({ age: 30, sex: 'male', risks: ['planning-pregnancy'] }, TODAY), 'carrier-screening'));
  hasNone('genetic panel not asked', evaluate({ age: 30, sex: 'male' }, TODAY), ['genetic-panel-request']);
  ok('genetic panel when asked', item(evaluate({ age: 30, sex: 'male', requested: ['genetic-panel-request'] }, TODAY), 'genetic-panel-request')?.status === 'worth-knowing');
  ok('genetic tells you to talk to a counselor', /genetic counselor/.test(item(fh, 'fh-genetic')?.edu?.tells.en ?? ''));
}

/* ==================== life course, no insurance ==================== */

const LIFE: { name: string; p: CarePerson; want: string[]; not: string[] }[] = [
  { name: '25M healthy', p: { age: 25, sex: 'male' }, want: ['baseline-panel', 'hiv-once', 'hep-c-once', 'bp-screen-18'], not: ['cervical-21', 'cervical-30', 'lipids-statin-risk', 'diabetes-screen', 'colorectal-45', 'prevent-inputs'] },
  { name: '25F healthy', p: { age: 25, sex: 'female' }, want: ['baseline-panel', 'hiv-once', 'hep-c-once', 'bp-screen-18', 'cervical-21'], not: ['cervical-30', 'breast-40', 'lipids-statin-risk', 'colorectal-45'] },
  { name: '25F sexually active', p: { age: 23, sex: 'female', risks: ['sexually-active'] }, want: ['chlamydia-gonorrhea', 'cervical-21'], not: [] },
  { name: '40F BMI 29', p: { age: 40, sex: 'female', facts: { bmi: { value: 29, date: ago(1) } } }, want: ['diabetes-screen', 'lipids-statin-risk', 'prevent-inputs', 'bp-screen-40', 'breast-40', 'cervical-30', 'lpa-once'], not: ['colorectal-45', 'colorectal-50'] },
  { name: '40M BMI 22', p: { age: 40, sex: 'male', facts: { bmi: { value: 22, date: ago(1) } } }, want: ['lipids-statin-risk', 'prevent-inputs', 'bp-screen-40'], not: ['diabetes-screen', 'colorectal-45'] },
  { name: '45M', p: { age: 45, sex: 'male' }, want: ['colorectal-45', 'lipids-statin-risk', 'diabetes-screen', 'prevent-inputs'], not: ['colorectal-50', 'aaa-men'] },
  { name: '50F', p: { age: 50, sex: 'female' }, want: ['colorectal-50', 'breast-40', 'cervical-30', 'lipids-statin-risk', 'prevent-inputs'], not: ['colorectal-45', 'osteoporosis-65'] },
  { name: '55M no diabetes', p: { age: 55, sex: 'male' }, want: ['colorectal-50', 'lipids-statin-risk', 'prevent-inputs', 'diabetes-screen', 'hep-c-once'], not: ['dm-a1c', 'dm-eye'] },
  { name: '55M with diabetes', p: { age: 55, sex: 'male', conditions: ['diabetes'] }, want: ['dm-a1c', 'dm-kidney', 'dm-eye', 'dm-foot', 'dm-lipids', 'dm-liver-fib4', 'prevent-inputs', 'colorectal-50'], not: ['diabetes-screen'] },
  { name: '35F with diabetes (any age: heart inputs)', p: { age: 35, sex: 'female', conditions: ['diabetes'] }, want: ['prevent-inputs', 'dm-kidney', 'dm-eye', 'dm-foot'], not: ['lipids-statin-risk', 'diabetes-screen'] },
  { name: '66M ever smoked', p: { age: 66, sex: 'male', smoker: 'former' }, want: ['aaa-men', 'colorectal-50', 'lipids-statin-risk', 'bp-screen-40', 'hep-c-once'], not: ['hiv-once', 'osteoporosis-65'] },
  { name: '70F', p: { age: 70, sex: 'female' }, want: ['osteoporosis-65', 'breast-40', 'colorectal-50', 'lipids-statin-risk'], not: ['cervical-30', 'aaa-men'] },
  { name: '80M', p: { age: 80, sex: 'male' }, want: ['bp-screen-40'], not: ['colorectal-50', 'lipids-statin-risk', 'hep-c-once', 'prevent-inputs'] },
];
for (const L of LIFE) {
  const r = evaluate(L.p, TODAY);
  hasAll(L.name, r, L.want);
  if (L.not.length) hasNone(L.name, r, L.not);
  priced(L.name, r);
  ok(`${L.name}: every item has education`, r.items.every((i) => !!i.edu));
  ok(`${L.name}: every item has a reason`, r.items.every((i) => i.reasons.length > 0), r.items.filter((i) => !i.reasons.length).map((i) => i.rule.id));
}
{
  const r = evaluate({ age: 25, sex: 'female' }, TODAY);
  const b = item(r, 'baseline-panel')!;
  ok('25F baseline: cash for CBC, CMP, lipids and A1c', ['cbc', 'cmp', 'lipid', 'a1c'].every((x) => b.cash.some((c) => c.for === x)), b.cash);
  ok('25F baseline: Jason Health is used when it is cheapest', b.cash.every((c) => {
    const lt = LAB_TESTS.find((t) => t.id === c.for);
    return !lt || c.price === Math.min(...lt.offers.map((o) => o.price));
  }));
  ok('25F baseline: fasting prep is shown', /8 to 12 hours/.test(b.edu?.prep?.en ?? ''));
  ok('reasons render in en/es/ht', ['en', 'es', 'ht'].every((lang) => b.reasons.every((x) => reasonText(x, lang as 'en').length > 5)));
}

ok('55M: PSA is a talk-first choice, never due', item(evaluate({ age: 55, sex: 'male' }, TODAY), 'psa-talk')?.status === 'worth-knowing');
hasNone('50M: no PSA talk before 55', evaluate({ age: 50, sex: 'male' }, TODAY), ['psa-talk']);

/* ==================== engine adapter ==================== */
{
  const due = dueRules(
    {
      person: { birthDate: '1971-06-01', sex: 'male' },
      conditions: [{ name: 'Hypertension' }],
      meds: [{ name: 'losartan', groups: ['ace-arb'], startedOn: '2026-12-08' }],
      labs: { chol: { last: ago(3), value: 190 }, hdl: { last: ago(3), value: 48 }, k: { last: ago(14), value: 4.2 }, egfr: { last: ago(14), value: 80 } },
      vitals: { sbp: { v: 138, on: ago(0) }, bmi: { v: 27, on: ago(2) } },
      smoker: false,
    },
    TODAY,
  );
  const get = (id: string) => due.find((d) => d.rule.id === id);
  ok('dueRules: age from birth date (55)', !!get('colorectal-50'));
  ok('dueRules: lipids done 3 months ago → ok', get('lipids-statin-risk')?.state === 'ok', get('lipids-statin-risk'));
  ok('dueRules: potassium 14 months ago → overdue', get('acearb-yearly')?.state === 'overdue', get('acearb-yearly'));
  ok('dueRules: losartan started a week ago → check due', get('acearb-start')?.state === 'due', get('acearb-start'));
  ok('dueRules: includeNotApplicable returns every rule', dueRules({ person: { age: 40 } }, TODAY, { includeNotApplicable: true }).length === CARE_RULES.length);
}

/* ==================== report ==================== */
const byKind = CARE_RULES.reduce<Record<string, number>>((a, r: CareRule) => ((a[r.kind] = (a[r.kind] ?? 0) + 1), a), {});
console.log(`  ${CARE_RULES.length} rules: ${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(', ')}; review ${CARE_RULES.filter((r) => r.review).length}`);
console.log(`${fail ? '✗' : '✓'} care rules: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
