// Self-test for src/lib/supplements.ts and src/data/supplement-facts.ts. Run: bun scripts/supplements-selftest.ts
import { LAB_TESTS } from '../src/data/lab-catalog';
import { SOURCES, SUPPLEMENT_FACTS, type Words } from '../src/data/supplement-facts';
import { matchSupplement, personTriggers, supplementCard, supplementInsights, type SupplementInsight, type SupplementPerson } from '../src/lib/supplements';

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

const TODAY = '2026-12-15';
const P = (o: Partial<SupplementPerson>): SupplementPerson => ({ age: 45, sex: 'M', conditions: [], medicines: [], supplements: [], labs: {}, ...o });
const find = (xs: SupplementInsight[], supp: string, kind: SupplementInsight['kind']) => xs.find((i) => i.supplement === supp && i.kind === kind);
const allWords = (w: Words) => [w.en, w.es, w.ht];

// ---------- data integrity ----------
const labIds = new Set(LAB_TESTS.map((t) => t.id));
const REQUIRED = ['vitamin-d', 'b12', 'folate', 'iron', 'magnesium', 'calcium', 'fish-oil', 'biotin', 'vitamin-c', 'zinc', 'potassium', 'multivitamin', 'vitamin-k2', 'creatine', 'melatonin', 'turmeric', 'ashwagandha', 'st-johns-wort', 'red-yeast-rice', 'berberine'];
for (const id of REQUIRED) ok(SUPPLEMENT_FACTS.some((f) => f.id === id), `fact present: ${id}`);
ok(new Set(SUPPLEMENT_FACTS.map((f) => f.id)).size === SUPPLEMENT_FACTS.length, 'fact ids unique');
for (const f of SUPPLEMENT_FACTS) {
  ok(f.addresses.length > 0, `${f.id}: addresses something`);
  ok(f.doesNot.length > 0, `${f.id}: says what it does NOT do`);
  ok(f.sources.length > 0 && f.sources.every((s) => s in SOURCES), `${f.id}: sources known`);
  ok(!f.test || labIds.has(f.test.lab), `${f.id}: test id ${f.test?.lab} in lab-catalog`);
  for (const li of f.labInterference ?? []) for (const l of li.labs) ok(labIds.has(l), `${f.id}: interference lab ${l} in lab-catalog`);
  const texts = [f.name, f.what, f.tooMuch, ...f.addresses.map((a) => a.what), ...f.doesNot.map((d) => d.what), ...f.runsLow.map((r) => r.why), ...f.safety.map((s) => s.why), ...(f.labInterference ?? []).map((l) => l.why)];
  for (const w of texts) {
    ok(allWords(w).every((s) => s.trim().length > 0), `${f.id}: en/es/ht all filled (${w.en.slice(0, 30)})`);
    ok(!/\byou have\b|\btake this\b/i.test(w.en), `${f.id}: no "you have"/"take this": ${w.en}`);
  }
}
for (const s of Object.values(SOURCES)) ok(/^https:\/\//.test(s.url) || s.url.startsWith('src/'), `source url ${s.url}`);

// ---------- matching ----------
ok(matchSupplement('Nature Made Vitamin D3 2000 IU').some((f) => f.id === 'vitamin-d'), 'label D3 → vitamin-d');
ok(matchSupplement('Vitamin D3 + K2').map((f) => f.id).sort().join() === 'vitamin-d,vitamin-k2', 'D3 + K2 combo → two facts');
ok(supplementCard("St. John's Wort 300mg")?.id === 'st-johns-wort', "St. John's wort card");
ok(supplementCard('aceite de pescado')?.id === 'fish-oil', 'Spanish fish oil card');
ok(matchSupplement('Vitamin C 1000 mg').every((f) => f.id !== 'vitamin-d'), 'vitamin C is not vitamin D');
ok(personTriggers(P({ medicines: ['Glucophage XR 500 mg'] })).has('metformin'), 'brand Glucophage → metformin trigger');
ok(personTriggers(P({ medicines: ['Prilosec'] })).has('acid-reducer'), 'brand Prilosec → acid reducer');
ok(personTriggers(P({ medicines: ['water pill'] })).has('loop-thiazide'), 'class word water pill → diuretic');
ok(personTriggers(P({ medicines: ['Coumadin 5 mg'] })).has('blood-thinner'), 'Coumadin → blood thinner');

// ---------- persona 1: metformin user → B12 may be low, with the B12 test ----------
{
  const xs = supplementInsights(P({ age: 58, medicines: ['metformin 1000 mg'], conditions: ['type 2 diabetes'] }), TODAY);
  const b12 = find(xs, 'b12', 'may-be-low');
  ok(b12, 'metformin: B12 may be low');
  ok(b12?.test?.lab === 'vitamin-b12' && b12?.test?.range === 'b12', 'metformin: offers the B12 test (lab id + range key)');
  ok(b12?.because.includes('metformin'), 'metformin: because metformin');
  ok(/ask your doctor/i.test(b12?.why.en ?? ''), 'metformin: ends with ask your doctor');
  ok(b12?.why.es && b12?.why.ht, 'metformin: es + ht present');
  ok(!find(xs, 'berberine', 'interaction'), 'metformin: no berberine line when not taking berberine');
  // A recent normal B12 answers it.
  const ys = supplementInsights(P({ age: 58, medicines: ['metformin'], labs: { b12: { value: 500, date: '2026-09-01' } } }), TODAY);
  ok(!find(ys, 'b12', 'may-be-low'), 'metformin + recent normal B12: no line');
  const zs = supplementInsights(P({ age: 58, medicines: ['metformin'], labs: { 'vitamin-b12': { value: 150, date: '2026-09-01' } } }), TODAY);
  ok(/below the usual range/.test(find(zs, 'b12', 'may-be-low')?.why.en ?? ''), 'metformin + recent low B12: says below usual range');
}

// ---------- persona 2: warfarin + fish oil → caution, ranked first ----------
{
  const xs = supplementInsights(P({ age: 70, medicines: ['warfarin 5 mg'], supplements: ['Fish Oil 1200 mg'] }), TODAY);
  const c = find(xs, 'fish-oil', 'caution');
  ok(c, 'warfarin + fish oil: caution');
  ok(xs[0]?.supplement === 'fish-oil' && xs[0]?.kind === 'caution', 'warfarin + fish oil: safety ranks first');
  ok(xs.filter((i) => i.supplement === 'fish-oil' && i.kind === 'caution').length === 1, 'warfarin + fish oil: one caution, not two');
  ok(find(xs, 'fish-oil', 'what-it-does'), 'warfarin + fish oil: also says what it does');
  ok(xs.findIndex((i) => i.kind === 'what-it-does') > xs.findIndex((i) => i.kind === 'caution'), 'what-it-does after caution');
  // K2 with warfarin is an interaction.
  const ks = supplementInsights(P({ medicines: ['Jantoven'], supplements: ['Vitamin D3 + K2'] }), TODAY);
  ok(find(ks, 'vitamin-k2', 'interaction'), 'warfarin + K2: interaction');
}

// ---------- persona 3: levothyroxine + calcium → spacing ----------
{
  const xs = supplementInsights(P({ age: 62, sex: 'F', medicines: ['Synthroid 75 mcg'], supplements: ['Caltrate 600 + D'] }), TODAY);
  const c = find(xs, 'calcium', 'interaction');
  ok(c, 'levothyroxine + calcium: interaction');
  ok(/4 hours apart/.test(c?.why.en ?? ''), 'levothyroxine + calcium: spacing words');
  ok(c?.rank === 0, 'levothyroxine + calcium: high level, top rank');
  const iron = supplementInsights(P({ medicines: ['levothyroxine'], supplements: ['ferrous sulfate 325'] }), TODAY);
  ok(find(iron, 'iron', 'interaction'), 'levothyroxine + iron: interaction');
}

// ---------- persona 4: 25-year-old woman planning pregnancy → folic acid, USPSTF A ----------
{
  const xs = supplementInsights(P({ age: 25, sex: 'F', pregnantOrPlanning: true }), TODAY);
  const fa = xs.find((i) => i.supplement === 'folate' && i.grade === 'USPSTF A');
  ok(fa, 'planning pregnancy: folic acid line');
  ok(/0\.4 to 0\.8 mg/.test(fa?.why.en ?? ''), 'planning pregnancy: 0.4 to 0.8 mg');
  ok(fa?.sources.some((s) => s.url.includes('folic-acid')), 'planning pregnancy: USPSTF source');
  ok(fa?.sensitive === true, 'planning pregnancy: marked sensitive (private)');
  ok(find(xs, 'iron', 'may-be-low')?.sensitive === true, 'planning pregnancy: iron line too, private');
  ok(xs[0]?.supplement === 'folate', 'planning pregnancy: folic acid first');
  const taking = supplementInsights(P({ age: 25, sex: 'F', pregnantOrPlanning: true, supplements: ['prenatal vitamin'] }), TODAY);
  ok(!taking.some((i) => i.grade === 'USPSTF A'), 'already on a prenatal: no folic acid nudge');
  const man = supplementInsights(P({ age: 25, sex: 'M' }), TODAY);
  ok(!man.some((i) => i.supplement === 'folate'), 'man: no folic acid line');
  const could = supplementInsights(P({ age: 30, sex: 'F' }), TODAY).find((i) => i.grade === 'USPSTF A');
  ok(could && could.sensitive === false, 'could become pregnant (not planning): line, not sensitive');
}

// ---------- persona 5: biotin before a thyroid test ----------
{
  const xs = supplementInsights(P({ age: 40, sex: 'F', supplements: ['Biotin 10,000 mcg hair skin nails'], plannedTests: ['thyroid'] }), TODAY);
  const t = xs.find((i) => i.supplement === 'biotin' && i.kind === 'lab-interference' && i.test?.lab === 'tsh');
  ok(t, 'biotin + thyroid test: interference line');
  ok(t?.rank === 0 && xs[0] === t, 'biotin + planned thyroid test: ranked first');
  ok(/test on your list/.test(t?.why.en ?? ''), 'biotin + planned test: says the planned test is affected');
  ok(xs.some((i) => i.supplement === 'biotin' && i.test?.lab === 'troponin'), 'biotin: troponin line');
  ok(find(xs, 'biotin', 'what-it-does')?.why.en.includes('does not help hair'), 'biotin: honest about hair');
  const none = supplementInsights(P({ supplements: ['biotin'] }), TODAY).find((i) => i.test?.lab === 'tsh');
  ok(none && none.rank > 0, 'biotin, no planned test: still listed, lower');
}

// ---------- persona 6: vitamin D taker, no level on file → check level ----------
{
  const xs = supplementInsights(P({ age: 50, supplements: ['Vitamin D3 2000 IU'] }), TODAY);
  const c = find(xs, 'vitamin-d', 'check-level');
  ok(c, 'vitamin D taker, no level: check level');
  ok(c?.test?.lab === 'vitamin-d-25-hydroxy' && c?.test?.range === 'vitd', 'vitamin D: 25-OH test with range key');
  ok(/no level on file/.test(c?.why.en ?? ''), 'vitamin D: says no level on file');
  const fresh = supplementInsights(P({ supplements: ['vitamin d'], labs: { vitd: { value: 42, date: '2026-06-01' } } }), TODAY);
  ok(!find(fresh, 'vitamin-d', 'check-level'), 'vitamin D with a recent normal level: no check line');
  const high = supplementInsights(P({ supplements: ['vitamin d'], labs: { vitd: { value: 140, date: '2026-06-01' } } }), TODAY);
  ok(find(high, 'vitamin-d', 'caution'), 'vitamin D with a high level: caution');
}

// ---------- more triggers ----------
{
  const ppi = supplementInsights(P({ medicines: ['omeprazole 20 mg'] }), TODAY);
  ok(find(ppi, 'b12', 'may-be-low') && find(ppi, 'magnesium', 'may-be-low')?.test?.lab === 'magnesium', 'PPI: B12 and magnesium, with magnesium test');
  const diu = supplementInsights(P({ medicines: ['furosemide 40'] }), TODAY);
  ok(find(diu, 'potassium', 'may-be-low')?.test?.range === 'k', 'diuretic: potassium with range key k');
  const vegan = supplementInsights(P({ diet: 'vegan' }), TODAY);
  ok(find(vegan, 'b12', 'may-be-low')?.because.includes('vegan'), 'vegan: B12');
  const periods = supplementInsights(P({ age: 35, sex: 'F', conditions: ['heavy periods'] }), TODAY);
  ok(find(periods, 'iron', 'may-be-low')?.test?.lab === 'ferritin', 'heavy periods: iron with ferritin test');
  const old = supplementInsights(P({ age: 72, darkSkin: true }), TODAY);
  const d = find(old, 'vitamin-d', 'may-be-low');
  ok(d && /Experts do not agree/.test(d.why.en), 'older + dark skin: vitamin D, with honest testing note');
  const bari = supplementInsights(P({ conditions: ['gastric bypass 2019'] }), TODAY);
  ok(['b12', 'vitamin-d', 'iron'].every((s) => find(bari, s, 'may-be-low')), 'bariatric: B12, D and iron');
  const sjw = supplementInsights(P({ sex: 'F', age: 30, medicines: ['sertraline', 'birth control pill'], supplements: ["St John's wort"] }), TODAY);
  ok(sjw.filter((i) => i.supplement === 'st-johns-wort' && i.kind === 'interaction').length === 2, "St. John's wort: SSRI + birth control");
  const ryr = supplementInsights(P({ medicines: ['Lipitor'], supplements: ['red yeast rice'] }), TODAY);
  ok(find(ryr, 'red-yeast-rice', 'interaction'), 'red yeast rice + statin: interaction');
  const ber = supplementInsights(P({ medicines: ['Ozempic'], supplements: ['berberine'] }), TODAY);
  ok(find(ber, 'berberine', 'interaction'), 'berberine + GLP-1: interaction');
  const kd = supplementInsights(P({ medicines: ['lisinopril'], conditions: ['chronic kidney disease'], supplements: ['Nu-Salt', 'creatine', 'magnesium glycinate'] }), TODAY);
  ok(find(kd, 'potassium', 'interaction') && find(kd, 'potassium', 'caution'), 'ACE + CKD + salt substitute: interaction and caution');
  ok(find(kd, 'creatine', 'lab-interference')?.test?.lab === 'creatinine', 'creatine: creatinine interference');
  ok(find(kd, 'magnesium', 'caution'), 'CKD + magnesium: caution');
  const nothing = supplementInsights(P({ age: 40, sex: 'M' }), TODAY);
  ok(nothing.length === 0, 'healthy 40-year-old man, nothing taken: no lines');
}

// ---------- global wording and shape ----------
{
  const all = supplementInsights(P({ age: 70, sex: 'F', diet: 'vegan', medicines: ['metformin', 'warfarin', 'omeprazole', 'levothyroxine', 'furosemide'], conditions: ['heavy periods'], supplements: ['fish oil', 'calcium', 'biotin', 'vitamin d', 'iron', 'turmeric'] }), TODAY);
  ok(all.length > 10, `big persona: many lines (${all.length})`);
  for (const i of all) {
    ok(!/\byou have\b|\btake this\b/i.test(i.why.en), `no "you have"/"take this": ${i.why.en}`);
    ok(/ask your doctor|pharmacist/i.test(i.why.en), `points to doctor/pharmacist: ${i.supplement} ${i.kind}`);
    ok(i.sources.length > 0, `has a source: ${i.supplement} ${i.kind}`);
  }
  const ranks = all.map((i) => i.rank);
  ok(ranks.every((r, k) => k === 0 || ranks[k - 1] <= r), 'sorted by rank');
  const firstLow = all.findIndex((i) => i.kind === 'may-be-low');
  const lastSafety = all.map((i) => i.kind === 'interaction' || i.kind === 'caution').lastIndexOf(true);
  ok(firstLow === -1 || lastSafety < firstLow || all[lastSafety].rank >= 40, 'safety lines before may-be-low');
}

const review = SUPPLEMENT_FACTS.filter((f) => f.review).map((f) => f.id);
const reviewLines = SUPPLEMENT_FACTS.flatMap((f) => [...f.safety, ...(f.labInterference ?? []), ...f.runsLow].filter((x) => x.review).map(() => f.id));
console.log(`facts: ${SUPPLEMENT_FACTS.length}, review entries: ${review.join(', ') || 'none'}, review lines in: ${[...new Set(reviewLines)].join(', ') || 'none'}`);
console.log(`${fail ? '✗' : '✓'} supplements: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
