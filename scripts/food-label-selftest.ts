/**
 * Food label check (lib/food-label.ts, data/food-label.ts, i18n/food.ts): reading a Nutrition Facts panel from messy
 * phone text, the chat's typed numbers, and the check made for each person (allergies and medicines first, the
 * verdict, sodium, the deep diabetes view, kidney, heart, fish and mercury, seed oils and additives, the meal→sugar
 * pattern). Made-up people only. Run: bun scripts/food-label-selftest.ts   (--show prints the tuna answers)
 */
import { CATALOGS, translate, type MessageKey, type Vars } from '@/i18n';
import {
  amountCarbs, amountsFor, analyzeFood, dayTotals, foodAnswer, isLabelQuestion, labelFromAI, labelFromWords, looksLikePanel, mealPattern, mealsFromFacts, mergeLabel, netCarbs, NO_ONE,
  pairMeals, parseLabelText, plateTop, portionServings, productType, savedCarbRatio, splitAiTop, worseTop, type FoodLabel, type FoodPerson,
} from '@/lib/food-label';
import { planFact, type DiabetesPlan } from '@/lib/diabetes-plan';
import { getSkill } from '@/lib/skills';
import { WAY_TEXT } from '@/data/sugar-foods';

declare const process: { exit(code: number): never; argv: string[] };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? void pass++ : (fail++, console.log('FAIL', m)));
const tr = (lang: 'en' | 'es' | 'ht') => (k: MessageKey, v?: Vars) => translate(k, lang, v);
const en = tr('en');
const today = '2026-12-21';
const NOW = Date.parse('2026-12-21T12:00:00');
const P = (x: Partial<FoodPerson>): FoodPerson => ({ ...NO_ONE(today, NOW), ...x });
const all = (a: ReturnType<typeof analyzeFood>) => [a.top?.head ?? '', a.top?.why ?? '', a.top?.doThis ?? '', ...a.alerts, a.verdict, ...a.diabetes, ...a.details, ...a.inside, ...a.better].join('\n');

// ---------------- the parser, on messy phone text ----------------
const ocrTuna = `Nutrition Facts
Servings Per Container about 2
Serving size 2 oz drained (56g)
Amount per serving
Calories 60
Total Fat 0.5g 1%
Saturated Fat 0g 0%
Trans Fat 0g
Cholesterol 25mg 8%
Sodium 230mg 10%
Total Carbohydrate 7g 3%
Dietary Fiber 0g 0%
Total Sugars 2g
Incl. 2g Added Sugars 4%
Protein 13g
Vit. D 0mcg 0% Calcium 10mg 0% Iron 0.3mg 2% Potas. 180mg 4%
INGREDIENTS: LIGHT TUNA, WATER, VEGETABLE BROTH (CONTAINS SOY), SALT, PYROPHOSPHATE.
CONTAINS: FISH, SOY.`;
const tuna = parseLabelText(ocrTuna);
ok(tuna.sodium === 230, `sodium 230 (${tuna.sodium})`);
ok(tuna.carbs === 7, `carbs 7 (${tuna.carbs})`);
ok(tuna.addedSugars === 2, `Incl. 2g Added Sugars (${tuna.addedSugars})`);
ok(tuna.sugars === 2, `total sugars 2 (${tuna.sugars})`);
ok(tuna.servings === 2 && tuna.servingsAbout === true, `Servings Per Container about 2 (${tuna.servings}, ${tuna.servingsAbout})`);
ok(tuna.fat === 0.5 && tuna.satFat === 0 && tuna.transFat === 0, `fats read apart (${tuna.fat}/${tuna.satFat}/${tuna.transFat})`);
ok(tuna.protein === 13 && tuna.cholesterol === 25 && tuna.calories === 60 && tuna.fiber === 0, 'protein, cholesterol, calories, fiber');
ok(tuna.servingG === 56, `serving 56 g (${tuna.servingG})`);
ok(/light tuna/.test(tuna.ingredients ?? '') && !/contains: fish/.test(tuna.ingredients ?? ''), `ingredients (${tuna.ingredients})`);
ok(/fish/.test(tuna.contains ?? ''), `contains line (${tuna.contains})`);
ok(looksLikePanel(ocrTuna), 'looks like a panel');
const messy = parseLabelText('Sodium 230mg 10%  Total Carbohydrate 7g 3% Incl. 2g Added Sugars 4% Servings Per Container about 2 Total Fat 8g Saturated Fat 1.5g Protein Og');
ok(messy.sodium === 230 && messy.carbs === 7 && messy.addedSugars === 2 && messy.servings === 2 && messy.fat === 8 && messy.satFat === 1.5 && messy.protein === 0, `one-line OCR, "Og" read as 0 (${JSON.stringify(messy)})`);
const old = parseLabelText('Calories 110 Calories from Fat 10 Total Carb. 23g Sugars 12g Sodium 5 mg 3 servings per container');
ok(old.calories === 110 && old.carbs === 23 && old.sugars === 12 && old.sodium === 5 && old.servings === 3, `old-style label (${JSON.stringify(old)})`);
const lt = parseLabelText('Trans Fat 0g Cholesterol less than 5mg Sodium <5mg Dietary Fiber less than 1g');
ok(lt.cholesterol === 0.5 && lt.sodium === 0.5 && lt.fiber === 0.5, '"less than" and "<" counted as 0.5');
const es = parseLabelText('Información Nutricional 2 porciones por envase Sodio 450 mg Carbohidratos totales 30 g Fibra dietética 3 g Azúcares totales 9 g Incluye 6 g de azúcares añadidos Proteínas 4 g Ingredientes: harina de trigo, azúcar, aceite de soya. Contiene: trigo, soya.');
ok(es.sodium === 450 && es.carbs === 30 && es.fiber === 3 && es.sugars === 9 && es.addedSugars === 6 && es.protein === 4 && es.servings === 2, `Spanish label (${JSON.stringify(es)})`);
ok(!looksLikePanel('StarKist Chunk Light Tuna in Water 5 oz'), 'front of the can is not a panel');
const ai = labelFromAI({ name: 'Chunk Light Tuna', sodium: '230 mg', carbs: 7, protein: '13g', servings: '2', claims: ['No Salt Added'] });
ok(ai.sodium === 230 && ai.protein === 13 && ai.servings === 2 && ai.claims?.[0] === 'no salt added', 'AI JSON cleaned');
const merged = mergeLabel({ sodium: 230, carbs: 7 }, { name: 'Tuna', sodium: 2300, protein: 13 });
ok(merged.sodium === 230 && merged.name === 'Tuna' && merged.protein === 13, 'the code’s numbers win, the AI fills gaps');

// ---------------- the chat's typed numbers ----------------
const said = labelFromWords('tuna, sodium 230 mg, carbs 7 g, is this ok for me?');
ok(said?.sodium === 230 && said?.carbs === 7 && said?.name === 'tuna', `typed tuna (${JSON.stringify(said)})`);
ok(isLabelQuestion('tuna, sodium 230 mg, carbs 7 g, is this ok for me?'), 'typed tuna is a label question');
ok(isLabelQuestion('atún, sodio 230 mg, carbohidratos 7 g, ¿está bien para mí?'), 'Spanish typed label');
ok(!isLabelQuestion('my potassium is 5.2, is that bad?') && !isLabelQuestion('sodium 135 mmol/L on my labs') && !isLabelQuestion('my sugar was 180 mg/dL after lunch'), 'lab values are not food');
ok(!isLabelQuestion('what can I eat with high sugar?'), 'no numbers: not a label');

// ---------------- the owner's tuna, three people ----------------
const tunaWords: FoodLabel = { name: 'Tuna', sodium: 230, carbs: 7 };
const tunaCan: FoodLabel = { ...tunaWords, name: 'Chunk light tuna', servings: 2, protein: 13, fiber: 0, ingredients: 'light tuna, water, vegetable broth, salt' };
const bpLis = P({ conditions: [{ label: 'High blood pressure', code: 'c_bp' }], meds: ['Lisinopril 10 mg'] });
const t2d = P({ conditions: [{ label: 'Type 2 diabetes' }], meds: ['Metformin 500 mg'] });
const nobody = P({});
const aBp = analyzeFood(tunaCan, bpLis, en);
ok(/high blood pressure: one serving is 15% of your 1,500 mg sodium limit; the whole container \(2 servings\) is 31%/.test(aBp.verdict), `BP verdict: ${aBp.verdict}`);
ok(aBp.bars[0].value === 15 && aBp.bars[1].value === 31, 'BP bars: 15% and 31% of 1,500 mg');
ok(!aBp.alerts.length && !aBp.invite, 'BP: no alerts, no invite');
const aT2 = analyzeFood(tunaCan, t2d, en);
ok(/type 2 diabetes: 7 g carbs per serving, 14 g for the whole container\. A low-carb choice/.test(aT2.verdict), `T2D verdict: ${aT2.verdict}`);
ok(aT2.diabetes.some((d) => /14 g carbs/.test(d)) && aT2.carbBar?.bars[0].value === 16, `T2D: whole container and the meal bar (${aT2.carbBar?.bars[0].value})`);
const aNo = analyzeFood(tunaCan, nobody, en);
ok(/sodium 230 mg \(10% of the 2,300 mg daily limit\)/.test(aNo.verdict) && !!aNo.invite, `nobody: plain numbers and the invite: ${aNo.verdict}`);
ok(/protein/.test(all(aNo)) && /omega-3/.test(all(aNo)), 'fish: the good part with their numbers');
const aWords = analyzeFood(tunaWords, bpLis, en);
ok(/15% of your 1,500 mg/.test(aWords.verdict) && !/whole container/.test(aWords.verdict), 'typed tuna without servings: one serving only');

// ---------------- soup, cereal ----------------
const soup = analyzeFood({ name: 'Chicken noodle soup', sodium: 820, carbs: 12, servings: 2.5, ingredients: 'chicken broth, enriched pasta, chicken, salt, monosodium glutamate, soybean oil' }, bpLis, en);
ok(/55% of your 1,500 mg/.test(soup.verdict) && /a lot of salt/.test(soup.verdict), `soup for BP: ${soup.verdict}`);
ok(soup.better.some((b) => /no salt added/.test(b)), 'soup: no-salt-added first');
ok(/monosodium glutamate/.test(all(soup)) && /soybean oil/.test(all(soup)), 'soup: hidden sodium and seed oil named');
const cereal: FoodLabel = { name: 'Frosted cereal', carbs: 37, fiber: 1, sugars: 15, addedSugars: 15, sodium: 190, servings: 11, ingredients: 'milled corn, sugar, corn syrup, malt flavor, salt, BHT for freshness' };
const cer = analyzeFood(cereal, t2d, en);
ok(/36 g/.test(cer.diabetes.join(' ')) && /a lot of carbs/i.test(cer.verdict), `cereal for diabetes: ${cer.verdict}`);
ok(/corn syrup/.test(cer.diabetes.join(' ')) && /BHT/.test(cer.inside.join(' ')), 'cereal: sugar names and BHT');
ok(cer.links.some((l) => l.route === '/tools/sugar-foods'), 'cereal: links the sugar guide');
ok(/60% of the 25 g/.test(analyzeFood(cereal, nobody, en).details.join(' ')), 'added sugar vs the AHA 25 g');

// ---------------- allergies and medicines first ----------------
const nutAllergy = P({ allergies: ['Peanuts'] });
const snack = analyzeFood({ name: 'Trail mix', carbs: 15, sodium: 90, ingredients: 'peanuts, raisins, almonds, M&M candies (milk chocolate)', contains: 'peanuts, tree nuts, milk' }, nutAllergy, en);
ok(/contains peanuts, which is on your allergy list/.test(snack.alerts[0] ?? '') && /^Not for you/.test(snack.verdict), `peanut allergy at the top: ${snack.alerts[0]}`);
ok(!analyzeFood({ name: 'Granola', carbs: 20, ingredients: 'oats, honey', contains: '' }, nutAllergy, en).alerts.length, 'no peanuts, no alert');
ok(/may contain peanuts/.test(analyzeFood({ name: 'Cookies', carbs: 20, ingredients: 'wheat flour, sugar. May contain peanuts.' }, nutAllergy, en).alerts[0] ?? ''), 'may contain');
ok(!analyzeFood({ name: 'Peanut butter crackers', carbs: 20, ingredients: 'wheat flour, peanut butter' }, P({ allergies: ['milk'] }), en).alerts.length, 'peanut butter is not milk');
const gf = analyzeFood({ name: 'Bread', carbs: 20, ingredients: 'wheat flour, water, yeast' }, P({ conditions: [{ label: 'Celiac disease' }] }), en);
ok(/gluten/.test(gf.alerts[0] ?? ''), 'celiac: gluten');
const statin = P({ meds: ['Atorvastatin 40 mg'] });
const gj = analyzeFood({ name: 'Grapefruit juice', carbs: 22, sugars: 20, servingMl: 240, ingredients: '100% grapefruit juice' }, statin, en);
ok(/grapefruit, and you take Atorvastatin 40 mg/.test(gj.alerts[0] ?? '') && !/stop/i.test(gj.alerts[0]) && gj.links.some((l) => l.route === '/tools/interactions'), `grapefruit and atorvastatin: ${gj.alerts[0]}`);
const cheese = analyzeFood({ name: 'Aged cheddar', carbs: 0, sodium: 180, satFat: 6, ingredients: 'pasteurized milk, salt, cultures, enzymes. aged cheddar' }, P({ meds: ['Phenelzine 15 mg'] }), en);
ok(/tyramine.*Phenelzine/.test(cheese.alerts.join(' ')), 'aged cheese and phenelzine');
const lite = analyzeFood({ name: 'Lite Salt', sodium: 290, potassium: 350, ingredients: 'salt, potassium chloride' }, P({ conditions: [{ label: 'Chronic kidney disease' }], meds: ['Lisinopril 20 mg'] }), en);
ok(/potassium chloride, and you take Lisinopril 20 mg/.test(lite.alerts.join(' ')), `Lite Salt with lisinopril: ${lite.alerts.join(' | ')}`);
ok(/potassium/i.test(lite.details.join(' ')), 'kidney: potassium shown');
const warf = analyzeFood({ name: 'Frozen spinach', carbs: 3, ingredients: 'spinach' }, P({ meds: ['Warfarin 5 mg'] }), en);
ok(/keep the amount you eat about the same/.test(warf.alerts[0] ?? '') && !/avoid it:/.test(warf.alerts[0].replace("don’t have to avoid it", '')), 'warfarin: steady, not avoid');
ok(/very sick/.test(analyzeFood({ name: 'Red wine', carbs: 4, ingredients: 'wine, contains sulfites' }, P({ meds: ['Metronidazole 500 mg'] }), en).alerts.join(' ')), 'wine and metronidazole');
ok(!analyzeFood({ name: 'Keto bar', carbs: 20, sugarAlcohols: 10, ingredients: 'erythritol, almonds' }, P({ meds: ['Metronidazole 500 mg'] }), en).alerts.length, 'sugar alcohol is not alcohol');

// ---------------- fish and mercury ----------------
const preg = P({ conditions: [{ label: 'Pregnant', code: 's_preg' }] });
const alba = analyzeFood({ name: 'Solid white albacore tuna', sodium: 180, carbs: 0, protein: 20, servings: 2, ingredients: 'white tuna, water, salt' }, preg, en);
ok(/about once a week/.test(alba.verdict) && alba.better.some((b) => /Light canned tuna/.test(b)), `albacore when pregnant: ${alba.verdict}`);
ok(/once a week|1 serving a week/.test(all(alba)), 'albacore: 1 a week');
ok(/high in mercury/.test(analyzeFood({ name: 'Swordfish steak', protein: 20, sodium: 100 }, preg, en).alerts.join(' ')), 'swordfish when pregnant: at the top');
ok(!/mercury/.test(all(analyzeFood(tunaCan, nobody, en))), 'light tuna, not pregnant: no mercury note');

// ---------------- impossible numbers, front of the package ----------------
const mis = analyzeFood({ name: 'Tuna', sodium: 23000, carbs: 7 }, bpLis, en);
ok(mis.status === 'misread' && /misread/.test(mis.verdict) && /23,000/.test(mis.verdict), `misread: ${mis.verdict}`);
const front = analyzeFood({ name: 'Chunk light tuna', frontOnly: true }, bpLis, en);
ok(front.status === 'front' && /Turn it over/.test(front.verdict), 'front only: turn it over');

// ---------------- diabetes, deepest ----------------
const granola: FoodLabel = { name: 'Granola bar', carbs: 28, fiber: 2, sugars: 9, addedSugars: 0, protein: 3, fat: 5, servings: 6, claims: ['no sugar added'], ingredients: 'whole grain oats, maltodextrin, rice flour, dried apples, canola oil, salt' };
const gr = analyzeFood(granola, t2d, en);
ok(gr.diabetes.some((d) => /no sugar added.*28 g carbs/.test(d)), `no sugar added but 28 g: ${gr.diabetes.join(' | ')}`);
ok(gr.diabetes.some((d) => /maltodextrin \(#2 of 6\)/.test(d) && /rice flour \(#3 of 6\)/.test(d)), 'maltodextrin and rice flour by position');
ok(gr.diabetes.some((d) => /6 servings\): 168 g carbs/.test(d)), 'the whole box');
const keto: FoodLabel = { name: 'Keto bar', carbs: 22, fiber: 9, sugarAlcohols: 10, sugars: 1, protein: 20, fat: 9, claims: ['keto'], ingredients: 'protein blend, almonds, soluble corn fiber, erythritol, maltitol, natural flavors, sucralose' };
const kb = analyzeFood(keto, P({ ...t2d, facts: [{ text: WAY_TEXT.keto, tags: '["eat:way"]' }] }), en);
ok(netCarbs(keto) === 8, `net carbs with erythritol + maltitol: half the sugar alcohols (${netCarbs(keto)})`);
ok(netCarbs({ carbs: 22, fiber: 9, sugarAlcohols: 10, ingredients: 'erythritol' }) === 3, 'erythritol only: none counted');
ok(kb.diabetes.some((d) => /maltitol more than erythritol/.test(d)) && kb.diabetes.some((d) => /20–50 g/.test(d)), 'keto bar: sugar alcohols and the keto day');
ok(/strict keto day/.test(kb.carbBar?.title ?? ''), 'keto: the bar is against a keto day');
const juice: FoodLabel = { name: 'Apple juice', carbs: 28, sugars: 26, servingMl: 240, servings: 8, ingredients: 'apple juice from concentrate, ascorbic acid' };
const ins = P({ conditions: [{ label: 'Type 1 diabetes' }], meds: ['Lantus SoloStar', 'Humalog KwikPen'] });
const ju = analyzeFood(juice, ins, en);
ok(ju.diabetes.some((d) => /this can be your fix: about 140 ml/.test(d) && /Eat or drink 15 grams of fast sugar now: half a cup of juice or regular soda, or 4 glucose tablets\. Check again in 15 minutes\. If someone passes out, has a seizure or can’t swallow, call 911\. Don’t put food or drink in their mouth\./.test(d)), `juice as the low fix: ${ju.diabetes.join(' | ')}`);
ok(ju.diabetes.some((d) => /liquid sugar/.test(d)), 'juice: liquid sugar fastest');
ok(!ju.diabetes.some((d) => /units/.test(d)), 'no saved ratio: no dose');
const withRatio = analyzeFood(granola, P({ ...ins, facts: [{ text: 'Insulin to carb ratio 1:10' }] }), en);
ok(withRatio.diabetes.some((d) => /Your saved ratio \(1 unit for every 10 g\) says about 2\.5 units for 26 g\. Check it with your care team’s plan\./.test(d)), `ratio 1:10: ${withRatio.diabetes.find((d) => /ratio/.test(d))}`);
ok(savedCarbRatio(['1 unit per 12 g carbs, insulin']) === 12 && savedCarbRatio(['Take 1 tablet daily']) === null, 'ratio read only when saved');
ok(analyzeFood(granola, ins, en).diabetes.some((d) => /carbs to count: about 26 g/.test(d)), 'insulin: the carbs to count');
const sglt = analyzeFood(granola, P({ conditions: [{ label: 'Type 2 diabetes' }], meds: ['Jardiance 10 mg'] }), en);
ok(sglt.diabetes.some((d) => /Jardiance 10 mg.*ketoacidosis.*Throwing up, belly pain, hard breathing or very tired\? Get care right away\./.test(d)), 'SGLT2: ketoacidosis with the warning signs');
const glip = analyzeFood(tunaCan, P({ conditions: [{ label: 'Diabetes' }], meds: ['Glipizide 5 mg'] }), en);
ok(glip.diabetes.some((d) => /Glipizide 5 mg\. Skipping carbs/.test(d) && /call 911/.test(d)), 'sulfonylurea: low risk and the 15-gram rule');
ok(all(gr).match(/stop|change/gi)?.every(() => /Don’t stop or change a medicine on your own/.test(all(gr))) ?? true, 'never tells them to stop');
const a1cPerson = P({ ...t2d, labs: [{ test_key: 'a1c', name: 'A1c', value: 7.4, observed_on: '2026-11-01' }, { test_key: 'a1c', name: 'A1c', value: 8.1, observed_on: '2026-05-01' }], readings: [{ t: NOW - 86_400_000, kind: 'glucose', mgdl: 65 }, { t: NOW - 2 * 86_400_000, kind: 'glucose', mgdl: 210 }] });
const ad = analyzeFood(tunaCan, a1cPerson, en);
ok(ad.diabetes.some((d) => /A1c: 7\.4% on 2026-11-01, down from 8\.1%/.test(d)), 'A1c and its trend');
ok(ad.diabetes.some((d) => /last 7 days: 2, from 65 to 210/.test(d)) && ad.diabetes.some((d) => /1 of them were low/.test(d)), 'the week’s readings, lows named');
ok(ad.diabetes.some((d) => /ask your doctor or dietitian/.test(d)), 'their number is personal');
const goal = analyzeFood(granola, P({ ...t2d, facts: [{ text: 'Carb goal 45 g per meal' }] }), en);
ok(/saved goal of 45 g/.test(goal.carbBar?.title ?? ''), 'their saved carb goal is the budget');
const kid = analyzeFood({ name: 'Ramen', sodium: 1600, carbs: 52, ingredients: 'wheat flour, palm oil, salt, sodium phosphate, potassium carbonate' }, P({ ...t2d, conditions: [{ label: 'Type 2 diabetes' }, { label: 'CKD stage 3' }] }), en);
ok(/1,500 mg/.test(kid.verdict) && /carbs/.test(kid.verdict) && /phosphate/.test(all(kid)), 'diabetes + kidney: carbs, sodium and phosphate together');

// ---------------- meals and blood sugar: the pattern ----------------
const H = 3_600_000;
const day = (n: number) => NOW - n * 86_400_000;
const facts = [0, 1, 2].map((n) => ({ id: `m${n}`, text: 'Ate 1 serving of Granola bar', tags: JSON.stringify(['food:ate', `t=${day(n + 1)}`, 'name=Granola bar', 'carb=28', 'net=27', 'na=80']) }));
const readings = [0, 1, 2].flatMap((n) => [
  { id: `b${n}`, t: day(n + 1) - 0.5 * H, kind: 'glucose' as const, mgdl: 110 },
  { id: `a${n}`, t: day(n + 1) + 1.5 * H, kind: 'glucose' as const, mgdl: 150 + n * 5 },
]);
const meals = mealsFromFacts(facts);
const pairs = pairMeals(meals, readings);
ok(pairs.length === 3 && pairs.every((p) => p.rise != null && p.minutes === 90), `3 pairs, 90 minutes after (${pairs.map((p) => p.rise).join(',')})`);
const pat = mealPattern(pairs, { name: 'Granola bar', net: 27 });
ok(pat?.n === 3 && pat.rise === 45 && pat.same, `pattern after 3: up about 45 (${JSON.stringify(pat)})`);
ok(mealPattern(pairs.slice(0, 2), { name: 'Granola bar' }) === null, 'two pairs: no pattern yet');
ok(pairMeals(meals, [{ t: day(1) + 4 * H, kind: 'glucose', mgdl: 200 }]).length === 0, 'a reading 4 hours later is not paired');
const withPat = analyzeFood(granola, P({ ...t2d, facts, readings }), en);
ok(withPat.diabetes.some((d) => /after this food, your sugar went up about 45 mg\/dL \(3 times\)\. That is a pattern, not a rule\./.test(d)), 'the pattern in the answer');
ok(dayTotals(facts, new Date(day(1)).toISOString().slice(0, 10)).carbs === 28, 'day totals');

// ---------------- seed oils and additives ----------------
const chips = analyzeFood({ name: 'Crackers', carbs: 19, sodium: 230, ingredients: 'enriched flour, soybean oil, salt, TBHQ (for freshness)' }, nobody, en);
ok(/Seed oils: soybean oil/.test(chips.inside.join(' ')) && /TBHQ/.test(chips.inside.join(' ')) && !/toxic/i.test(chips.inside.join(' ')), 'soybean oil and TBHQ, plain');
const seedPref = analyzeFood({ name: 'Crackers', carbs: 19, ingredients: 'enriched flour, canola oil, salt' }, P({ facts: [{ text: 'Food preference: I avoid seed oils', tags: '["eat:noseedoil"]' }] }), en);
ok(/^For you: You saved that you avoid seed oils\. This has: canola/.test(seedPref.inside[0] ?? '') && seedPref.better.some((b) => /olive or avocado/.test(b)), 'saved "I avoid seed oils": personal, first');
const soda = analyzeFood({ name: 'Orange soda', carbs: 44, sugars: 44, addedSugars: 44, servingMl: 355, ingredients: 'carbonated water, high fructose corn syrup, citric acid, sodium benzoate, ascorbic acid, yellow 6, red 40' }, P({ age: 8 }), en);
ok(/benzene/.test(soda.inside.join(' ')), 'benzoate + vitamin C');
ok(soda.inside.some((x) => /^For you:.*Red 40.*this is for a child/.test(x)), 'dyes: personal for a child');
const hot = analyzeFood({ name: 'Hot dogs', sodium: 480, satFat: 5, carbs: 2, ingredients: 'pork, water, salt, corn syrup, sodium phosphate, sodium nitrite' }, nobody, en);
ok(/processed meat/.test(hot.inside.join(' ')), 'hot dog: sodium nitrite fact');
const candy = analyzeFood({ name: 'Candy', carbs: 30, sugars: 25, ingredients: 'sugar, corn syrup, red 3, red 40' }, nobody, en);
ok(/January 2025/.test(candy.inside.join(' ')) && /Red 40/.test(candy.inside.join(' ')), 'Red 3 and Red 40');
const diet = analyzeFood({ name: 'Diet cola', carbs: 0, sodium: 40, ingredients: 'carbonated water, caramel color, aspartame, phosphoric acid. Phenylketonurics: contains phenylalanine' }, P({ conditions: [{ label: 'PKU' }] }), en);
ok(/aspartame.*PKU/.test(diet.alerts[0] ?? ''), 'aspartame with PKU: at the top');
const wine = analyzeFood({ name: 'White wine', carbs: 4, ingredients: 'wine. contains sulfites' }, P({ conditions: [{ label: 'Asthma' }] }), en);
ok(/sulfites, and asthma is on your list/.test(wine.alerts.join(' ')), 'sulfites with asthma: at the top');

// ---------------- no fear words, no diagnosis ----------------
for (const a of [aBp, aT2, aNo, soup, cer, snack, gj, cheese, lite, alba, gr, kb, ju, chips, soda, hot, candy, diet, wine]) {
  const s = all(a);
  ok(!/\b(toxic|poison|deadly|kill|cure|unsafe|safe to eat|dangerous food)\b/i.test(s), `no fear or cure words: ${s.slice(0, 60)}`);
  ok(!/\byou have (diabetes|kidney|high blood)\b/i.test(s), 'no diagnosis');
}

// ---------------- three languages, the skill ----------------
for (const lang of ['es', 'ht'] as const) {
  const t = tr(lang);
  const a = analyzeFood(tunaCan, bpLis, t);
  ok(a.verdict && a.verdict !== aBp.verdict && /15%/.test(a.verdict), `[${lang}] tuna verdict translated: ${a.verdict}`);
  ok(foodAnswer(a, t).includes('```chart'), `[${lang}] answer has the bars`);
}
const cat = CATALOGS.food as { en: Record<string, string>; es: Record<string, string | undefined>; ht: Record<string, string | undefined> };
for (const k of Object.keys(cat.en)) {
  ok(!!cat.es[k], `es has food.${k}`);
  ok(!!cat.ht[k], `ht has food.${k}`);
}
const skill = getSkill('foodlabel');
ok(skill && skill.reads.includes('allergy') && skill.reads.includes('medicine') && skill.writes?.includes('fact'), 'skill entry: reads and writes');

// ---------------- the bottom line first, the saved eating plan, amounts people think in ----------------
const planF = (x: DiabetesPlan, at = NOW - 86_400_000) => {
  const f = planFact(x);
  return { id: 'plan', text: f.text, tags: JSON.stringify(f.tags), created_at: at };
};
const t2dPlan = (x: DiabetesPlan, more: Partial<FoodPerson> = {}) => P({ ...t2d, ...more, facts: [planF(x), ...(more.facts ?? [])] });
// The owner's tuna: 230 mg sodium, 7 g carbs, a 30 g meal plan.
const tunaPlan = analyzeFood(tunaCan, t2dPlan({ style: 'lowcarb', perMeal: 30, perSnack: 10, perDay: 100 }), en);
ok(tunaPlan.top?.level === 'good', `tuna, diabetes, 30 g meal plan: not Skip (${tunaPlan.top?.level})`);
ok(tunaPlan.top?.head === 'Good choice', 'head: Good choice');
ok(/^7 g carbs fits your 30 g meal goal, but the whole can is 20% of your daily salt\.$/.test(tunaPlan.top?.why ?? ''), `why with their numbers: ${tunaPlan.top?.why}`);
ok(/half the can/.test(tunaPlan.top?.doThis ?? '') && /no-salt-added/.test(tunaPlan.top?.doThis ?? ''), `do this: ${tunaPlan.top?.doThis}`);
ok(/your plan of 30 g carbs a meal/.test(tunaPlan.carbBar?.title ?? '') && tunaPlan.carbBar?.bars[0].value === 23, `plan bar (${tunaPlan.carbBar?.title}, ${tunaPlan.carbBar?.bars[0].value})`);
ok(tunaPlan.diabetes.some((d) => /Your plan is 30 g carbs a meal\. One serving is 7 g, 23% of it\./.test(d)), 'plan frame in the diabetes view');
ok(tunaPlan.diabetes.some((d) => /One serving is 7 g of your 100 g day\. 93 g left today after this \(0 g eaten so far\)\./.test(d)), `day line: ${tunaPlan.diabetes.find((d) => /day/.test(d))}`);
ok(!tunaPlan.diabetes.some((d) => /ask your doctor or dietitian for yours/.test(d)), 'a saved plan: no "ask for your number"');
ok(/Bottom line the app showed first: Good choice/.test(tunaPlan.facts), 'the AI is told the bottom line');
// The plan wins over an older "carb goal" sentence.
const both = analyzeFood(tunaCan, t2dPlan({ style: 'custom', perMeal: 30 }, { facts: [{ text: 'Carb goal 45 g per meal' }] }), en);
ok(/your plan of 30 g/.test(both.carbBar?.title ?? '') && /30 g meal goal/.test(both.top?.why ?? ''), `plan preferred over savedCarbGoal (${both.carbBar?.title})`);
ok(/saved goal of 45 g/.test(analyzeFood(tunaCan, P({ ...t2d, facts: [{ text: 'Carb goal 45 g per meal' }] }), en).carbBar?.title ?? ''), 'no plan: the old saved goal still works');
// Net carbs when the plan says net.
const bar: FoodLabel = { name: 'Protein bar', carbs: 24, fiber: 12, protein: 20, servings: 1 };
const netPlan = analyzeFood(bar, t2dPlan({ style: 'custom', perMeal: 30, perSnack: 15, net: true }), en);
ok(/12 g net carbs/.test(netPlan.top?.why ?? '') && /15 g snack goal/.test(netPlan.top?.why ?? ''), `net carbs, judged as a snack: ${netPlan.top?.why}`);
const totPlan = analyzeFood(bar, t2dPlan({ style: 'custom', perMeal: 30, perSnack: 15 }), en);
ok(/^24 g carbs is more than your 15 g snack goal/.test(totPlan.top?.why ?? '') && totPlan.top?.level === 'skip', `total carbs when the plan says total: ${totPlan.top?.why}`);
// A chip bag on keto.
const chipBag: FoodLabel = { name: 'Potato chips', serving: '1 oz (28g/about 15 chips)', carbs: 35, fiber: 1, sodium: 170, servings: 1, ingredients: 'potatoes, sunflower oil, salt' };
const ketoChips = analyzeFood(chipBag, t2dPlan({ style: 'keto', perDay: 30, perMeal: 10, perSnack: 5, net: true }), en);
ok(ketoChips.top?.level === 'skip' && ketoChips.top.head === 'Skip this one', `35 g chip bag on keto: Skip (${ketoChips.top?.level})`);
ok(/34 g net carbs in one serving is a lot for keto/.test(ketoChips.top?.why ?? '') && /under 10 g net carbs/.test(ketoChips.top?.doThis ?? ''), `keto why/do: ${ketoChips.top?.why} / ${ketoChips.top?.doThis}`);
ok(analyzeFood(chipBag, P({ ...t2d, facts: [{ text: WAY_TEXT.keto, tags: '["eat:way"]' }] }), en).top?.level === 'skip', 'keto saved as a way of eating (no plan): Skip too');
// An allergy is always Skip, at the top.
ok(snack.top?.level === 'skip' && /peanuts, which is on your allergy list/.test(snack.top.why) && /without peanuts/.test(snack.top.doThis), `allergen: Skip (${snack.top?.why})`);
const frontNut = analyzeFood({ name: 'Peanut bar', ingredients: 'peanuts, honey', frontOnly: true }, nutAllergy, en);
ok(frontNut.status !== 'ok' && frontNut.top?.level === 'skip', 'allergy with no numbers: still Skip');
ok(analyzeFood({ name: 'Cookies', carbs: 20, ingredients: 'wheat flour, sugar. May contain peanuts.' }, nutAllergy, en).top?.level === 'skip', '"may contain" their allergen: Skip');
ok(gj.top?.level === 'skip' && /Ask your pharmacist/.test(gj.top.doThis), 'grapefruit with a statin: Skip, ask the pharmacist');
ok(warf.top?.level === 'small' && /about the same each week/.test(warf.top.doThis), 'warfarin and spinach: a small amount, keep it steady');
ok(soup.top?.level === 'skip' && /55% of your 1,500 mg salt limit/.test(soup.top.why), `soup for high blood pressure: Skip (${soup.top?.why})`);
ok(aBp.top?.level === 'good' && /^One serving is fine, but the whole can is 31% of your 1,500 mg salt limit\.$/.test(aBp.top.why), `tuna for high blood pressure: ${aBp.top?.why}`);
ok(/^Nothing on this label stands out\. One serving: sodium 230 mg/.test(analyzeFood(tunaWords, nobody, en).top?.why ?? ''), 'nothing saved: plain numbers');
ok(candy.top?.level === 'skip' || candy.top?.level === 'small' || candy.top?.level === 'good', 'candy has a bottom line');
for (const a of [aBp, aT2, aNo, soup, cer, snack, gj, gr, kb, ju, chips, soda, hot, candy, tunaPlan, ketoChips]) ok(a.top && a.top.why.length > 10 && a.top.doThis.length > 10, `why and do this exist: ${a.title}`);
for (const a of [tunaPlan, ketoChips, soup, cer, totPlan]) ok(/\d/.test(a.top!.why), `the why has their numbers: ${a.top!.why}`);
// Fasting hours.
const fastPerson = (h: string, x: Partial<FoodPerson> = {}) => ({ ...t2dPlan({ style: 'lowcarb', perMeal: 30, windowStart: '11:00', windowEnd: '19:00' }, x), now: Date.parse(`${today}T${h}:00`) });
const fastTuna = analyzeFood(tunaCan, fastPerson('08:00'), en);
ok(fastTuna.top?.level === 'skip' && /outside your eating hours \(11 AM–7 PM\), and this would break your fast/.test(fastTuna.top.why) && /from 11 AM/.test(fastTuna.top.doThis), `fasting: ${fastTuna.top?.why} / ${fastTuna.top?.doThis}`);
ok(fastTuna.diabetes[0] && /This has 7 g carbs, so it would break your fast\. Plain water, black coffee and plain tea don’t\./.test(fastTuna.diabetes[0]), `fasting line first: ${fastTuna.diabetes[0]}`);
const tea = analyzeFood({ name: 'Green tea', calories: 0, carbs: 0, sodium: 0 }, fastPerson('08:00'), en);
ok(tea.top?.level !== 'skip' && tea.diabetes.some((d) => /should not break your fast/.test(d)), 'plain tea while fasting: fine');
ok(analyzeFood(tunaCan, fastPerson('12:00'), en).top?.level === 'good', 'inside the eating hours: no fasting note');
ok(analyzeFood(tunaCan, { ...t2dPlan({ style: 'lowcarb', perMeal: 30, windowStart: '20:00', windowEnd: '04:00' }), now: Date.parse(`${today}T02:00:00`) }, en).top?.level === 'good', 'a window across midnight');
// What is left of the day.
const ateToday = (carb: number) => ({ id: 'ate1', text: 'Ate lunch', tags: JSON.stringify(['food:ate', `t=${NOW - 3_600_000}`, 'sv=1', 'name=Lunch', `carb=${carb}`]) });
const dayOver = analyzeFood(tunaCan, t2dPlan({ style: 'lowcarb', perMeal: 30, perDay: 100 }, { facts: [ateToday(97)] }), en);
ok(dayOver.top?.level === 'small' && /4 g over your 100 g day/.test(dayOver.top.why), `day nearly used: ${dayOver.top?.why}`);
ok(dayOver.diabetes.some((d) => /0 g left today after this \(97 g eaten so far\)/.test(d)), 'day line with what was eaten');
ok(analyzeFood(tunaCan, t2dPlan({ style: 'lowcarb', perMeal: 30, perDay: 100 }, { facts: [ateToday(100)] }), en).top?.level === 'skip', 'day used up: Skip');
// Amounts people think in.
const ids = (l: FoodLabel, k?: Parameters<typeof amountsFor>[1]) => amountsFor(l, k).map((x) => x.id).join(',');
ok(productType(chipBag) === 'bag' && productType(tunaCan) === 'container' && productType({ name: 'Mystery' }) === 'unknown' && productType({}, true) === 'plate', 'kind of package');
ok(productType({ serving: '1 oz (28g/about 15 chips)' }) === 'bag' && productType({ name: 'Orange juice', servingMl: 240 }) === 'container', 'kind from the serving line and ml');
ok(ids({ ...chipBag, servings: 3 }) === 'few,handful,halfbag,all', `bag of 3 servings: ${ids({ ...chipBag, servings: 3 })}`);
ok(ids(chipBag) === 'few,all', `one-serving bag: no "Half the bag", no double (${ids(chipBag)})`);
ok(ids({ ...chipBag, servings: undefined }) === 'few,handful', 'bag, servings unknown');
ok(ids(tunaCan) === 'little,half,all' && ids({ name: 'Soup can' }) === 'little,all', `can: ${ids(tunaCan)}`);
ok(ids({}, 'plate') === 'bites,half,all' && ids({ name: 'Thing', servings: 4 }) === 'little,one,all', 'plate and unknown');
const bag3 = amountsFor({ ...chipBag, carbs: 15, servings: 3 });
ok(bag3.map((x) => x.servings).join(',') === '0.5,1,1.5,3', `bag servings: ${bag3.map((x) => x.servings)}`);
ok(amountCarbs({ ...chipBag, carbs: 15 }, 0.5).carbs === 8 && amountCarbs({ carbs: 24, fiber: 12 }, 1.5).net === 18, 'carbs on each button');
ok(en('food.amtBtn', { amt: en('food.amtHandful'), g: 15 }) === 'A handful · 15 g carbs', 'button words');
ok(portionServings(0.5, 3) === 0.5 && portionServings('all', 3) === 3 && portionServings('all') === 1 && portionServings(2) === 2, 'fractional servings saved as is');
const mixed = mealsFromFacts([
  { id: 'x1', text: 'Ate a few', tags: JSON.stringify(['food:ate', 't=1000', 'sv=0.5', 'carb=7.5']) },
  { id: 'x2', text: 'Ate 2 servings', tags: JSON.stringify(['food:ate', 't=2000', 'sv=2', 'carb=30']) },
  { id: 'x3', text: 'Old record', tags: JSON.stringify(['food:ate', 't=3000', 'carb=10']) },
]);
ok(mixed.map((m) => m.servings).join(',') === '0.5,2,1', `fractional and old records read (${mixed.map((m) => m.servings)})`);
// The chat answer starts with the bottom line.
const chatT = foodAnswer(tunaPlan, en);
ok(chatT.startsWith('✅ **Good choice**\n\n7 g carbs fits your 30 g meal goal'), `chat starts with the verdict: ${chatT.slice(0, 80)}`);
ok(chatT.indexOf('**Do this:**') < chatT.indexOf('```chart') && chatT.indexOf('**Do this:**') < chatT.indexOf('For you, with'), 'chat: do this before the details');
ok(foodAnswer(snack, en).startsWith('⛔ **Skip this one**') && foodAnswer(snack, en).indexOf('⚠️') < foodAnswer(snack, en).indexOf('**See the details**'), 'chat: the allergy warning stays above the details');
// A plate photo.
const ai1 = splitAiTop('VERDICT: small\nWHY: about 80 g carbs, mostly rice\nDO: Eat the chicken first and leave half the rice.\n\nGreat plate with lots of color.', en);
ok(ai1.top?.level === 'small' && ai1.top.head === 'OK in a small amount' && ai1.top.why === 'About 80 g carbs, mostly rice.' && ai1.rest.startsWith('Great plate'), `AI plate top: ${JSON.stringify(ai1)}`);
ok(!splitAiTop('VERD', en).rest && !splitAiTop('No lines here.', en).top, 'streaming half line hidden; no lines, no top');
ok(splitAiTop('**VERDICT:** skip\n**WHY:** lots of fried food\n**DO:** Swap the fries for a salad.', en).top?.level === 'skip', 'bold labels read too');
const pl = plateTop('Rice and chicken plate', 80, t2dPlan({ style: 'lowcarb', perMeal: 30 }), en);
ok(pl?.level === 'skip' && /80 g carbs is more than your 30 g meal goal/.test(pl.why), `plate in code, against a meal: ${pl?.why}`);
ok(plateTop('Salad plate', 12, t2dPlan({ style: 'lowcarb', perMeal: 30 }), en)?.level === 'good', 'a light plate: Good choice');
ok(plateTop('Plate', 60, nobody, en) === null, 'carbs don’t matter for them: the AI’s verdict is used');
ok(plateTop('Plate', undefined, fastPerson('08:00'), en)?.level === 'skip', 'a plate while fasting: Skip for now');
for (const lang of ['es', 'ht'] as const) {
  const t = tr(lang);
  const a = analyzeFood(tunaCan, t2dPlan({ style: 'lowcarb', perMeal: 30 }), t);
  ok(a.top && a.top.head !== 'Good choice' && /30 g/.test(a.top.why) && a.top.doThis && !/[{}]/.test(a.top.why + a.top.doThis), `[${lang}] bottom line: ${a.top?.head} — ${a.top?.why} — ${a.top?.doThis}`);
}

// Clinical safety review (Dec 2026): a "Skip" never blocks treating a low; medicine mixes count with no numbers; high
// potassium with kidney disease is never a plain "Good choice"; a plate's carbs can't hide the AI's allergen "Skip".
const juiceBox: FoodLabel = { name: 'Apple juice', carbs: 28, sugars: 26, calories: 110, servings: 1 };
const fastJuice = analyzeFood(juiceBox, fastPerson('08:00'), en);
ok(fastJuice.top?.level === 'skip' && /under 70\? Treat the low first with 15 g of fast sugar/.test(fastJuice.top.doThis), `fasting skip says treat a low first: ${fastJuice.top?.doThis}`);
ok(/Treat the low first/.test(ketoChips.top?.doThis ?? '') && /Treat the low first/.test(totPlan.top?.doThis ?? ''), 'carb skips say treat a low first');
ok(!/Treat the low first/.test(snack.top?.doThis ?? '') && !/Treat the low first/.test(soup.top?.doThis ?? ''), 'allergy and salt skips do not');
for (const lang of ['es', 'ht'] as const) ok(/70/.test(analyzeFood(juiceBox, fastPerson('08:00'), tr(lang)).top?.doThis ?? ''), `[${lang}] treat a low first`);
const frontGj = analyzeFood({ name: 'Grapefruit juice', ingredients: '100% grapefruit juice', frontOnly: true }, statin, en);
ok(frontGj.top?.level === 'skip', `grapefruit + statin from a front-only photo: Skip (${frontGj.top?.level})`);
const banana: FoodLabel = { name: 'Banana chips', carbs: 8, fiber: 2, potassium: 1000, servings: 1 };
const ckdDm = P({ conditions: [{ label: 'Type 2 diabetes' }, { label: 'Chronic kidney disease' }], meds: ['Metformin 500 mg'] });
ok(analyzeFood(banana, ckdDm, en).top?.level !== 'good', `high potassium with kidney disease: never a plain Good choice (${analyzeFood(banana, ckdDm, en).top?.level})`);
ok(analyzeFood(banana, P({ meds: ['Spironolactone 25 mg'] }), en).top?.level !== 'good', 'high potassium with spironolactone: not Good choice');
const goodTop = plateTop('Shrimp salad', 12, t2dPlan({ style: 'lowcarb', perMeal: 30 }), en);
const aiSkip = splitAiTop('VERDICT: skip\nWHY: shrimp is on your allergy list\nDO: Pick the chicken salad instead.', en).top;
ok(goodTop?.level === 'good' && worseTop(goodTop, aiSkip)?.level === 'skip', 'plate: the AI\'s allergen Skip wins over the code\'s Good choice');
ok(worseTop(pl, splitAiTop('VERDICT: good\nWHY: x\nDO: y', en).top)?.level === 'skip' && worseTop(null, aiSkip)?.level === 'skip' && worseTop(goodTop, undefined)?.level === 'good', 'worseTop: worst wins either way');

if (process.argv.includes('--show')) {
  for (const [who, a] of [['(top) type 2 diabetes, 30 g meal plan', tunaPlan], ['(a) high blood pressure + lisinopril', aBp], ['(b) type 2 diabetes', aT2], ['(c) nothing saved', aNo], ['(d) keto, a bag of chips', ketoChips]] as const) console.log(`\n==== ${who}\n${foodAnswer(a, en)}`);
}
console.log(`food-label: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
