/**
 * Food label check (Magic Snap "food label", the chat; lib/food-label.ts). The numbers and word lists the code checks a
 * Nutrition Facts panel and its ingredients against. Words are in i18n/food.ts (en/es/ht).
 *
 * Sources:
 * - FDA Daily Values for the Nutrition Facts label (21 CFR 101.9): sodium 2,300 mg, total carbohydrate 275 g, fiber 28 g,
 *   added sugars 50 g, saturated fat 20 g, cholesterol 300 mg, potassium 4,700 mg, phosphorus 1,250 mg, protein 50 g.
 *   "5% DV or less is low, 20% DV or more is high" (FDA, How to Understand and Use the Nutrition Facts Label).
 * - Sodium 1,500 mg a day for high blood pressure (American Heart Association; also used for heart failure and kidney
 *   disease in plain-language guides). Added sugars: AHA, about 25 g a day for women and 36 g for men.
 * - Saturated fat for high cholesterol or heart disease: AHA, about 6% of calories, 13 g on 2,000 calories.
 * - Fish and mercury: FDA/EPA Advice about Eating Fish (2021 update): light canned tuna (skipjack) a "best choice",
 *   2–3 servings a week; albacore (white) tuna and yellowfin a "good choice", 1 a week; bigeye tuna, swordfish, king
 *   mackerel, shark, tilefish (Gulf of Mexico), marlin and orange roughy "choices to avoid" for people who are or may
 *   become pregnant, who breastfeed, and for children.
 * - Food–medicine: grapefruit (FDA consumer update "Grapefruit juice and some drugs don't mix"); vitamin K and warfarin
 *   (keep it steady, NIH ODS); tyramine and MAO inhibitors and linezolid (labels); licorice (glycyrrhizin) and blood
 *   pressure, potassium and heart medicines (FDA consumer update); alcohol with metronidazole, tinidazole and disulfiram
 *   (labels); potassium salt substitutes with ACE inhibitors, ARBs and potassium-sparing diuretics and kidney disease.
 * - Additives: IARC Monographs vol. 114 (processed meat, group 1); NTP Report on Carcinogens (BHA "reasonably
 *   anticipated"); FDA (benzene in drinks with benzoate and vitamin C, 2006; sulfites labeling; BVO ban 2024; Red 3
 *   authorization revoked January 2025, out of food by January 2027; Yellow 5 labeling); EFSA (titanium dioxide, EU ban
 *   2022); California Food Safety Act AB 418 (potassium bromate, 2027); AHA science advisory on omega-6 oils (2009) and
 *   the 2017 Presidential Advisory on dietary fats (seed oils lower LDL compared with butter or lard).
 * General education only: never a diagnosis, never "stop" or "change" a medicine.
 */

/** FDA Daily Values (adults and children 4+). */
export const DV = { sodium: 2300, carbs: 275, fiber: 28, addedSugars: 50, satFat: 20, cholesterol: 300, potassium: 4700, phosphorus: 1250, protein: 50 } as const;
/** Sodium for high blood pressure, heart failure or kidney disease (AHA). */
export const SODIUM_LOW_LIMIT = 1500;
/** AHA added sugars a day. */
export const ADDED_SUGAR_AHA = { F: 25, M: 36 } as const;
/** AHA saturated fat for high cholesterol or heart disease: 6% of 2,000 calories. */
export const SAT_FAT_HEART = 13;
/** Keto's carb range a day (net carbs). */
export const KETO_CARBS = [20, 50] as const;
/** "Low" and "high" per serving, as a share of the daily value (FDA 5/20 rule). */
export const LOW_PCT = 5;
export const HIGH_PCT = 20;
/** Numbers no real serving has: the photo was probably misread. */
export const IMPOSSIBLE = { sodium: 6000, carbs: 200, satFat: 80, calories: 2500, protein: 150, potassium: 6000, addedSugars: 150, phosphorus: 3000 } as const;

/* ---------------- conditions, in the person's words (en/es/ht) ---------------- */

export const COND = {
  bp: /\b(high blood pressure|hypertension|htn|blood pressure|presion alta|hipertension|presion arterial alta|tansyon|tansyon wo|hbp)\b/,
  hf: /\b(heart failure|chf|hfref|hfpef|insuficiencia cardiaca|ensifizans kadyak|ke feb)\b/,
  kidney: /\b(kidney|renal|ckd|dialysis|nephropathy|rinon|rinones|insuficiencia renal|ren|maladi ren)\b/,
  chol: /\b(cholesterol|hyperlipid\w*|dyslipid\w*|hypercholesterol\w*|triglycerid\w*|high ldl|colesterol|kolestewol)\b/,
  heart: /\b(heart disease|coronary|cad|heart attack|myocardial|stroke|angina|stent|bypass|enfermedad del corazon|maladi ke|atak ke)\b/,
  celiac: /\b(celiac|coeliac|gluten|celiaca|seliyak)\b/,
  preg: /\b(pregnan\w*|breastfeed\w*|breast feeding|nursing|trying to (get pregnant|conceive)|embarazada|embarazo|lactancia|amamantando|ansent|bay tete)\b/,
  asthma: /\b(asthma|asma|opresyon)\b/,
  gut: /\b(ibs|irritable bowel|ibd|crohn\w*|colitis|ulcerative|colon irritable|crohn)\b/,
  adhd: /\b(adhd|add|attention deficit|tdah|deficit de atencion)\b/,
  pku: /\b(pku|phenylketonuria|fenilcetonuria)\b/,
} as const;
/** Profile check-box codes. */
export const COND_CODE: Partial<Record<keyof typeof COND, RegExp>> = { bp: /^c_bp$/, kidney: /^c_kidney$/, chol: /^c_chol$/, heart: /^c_heart$/, preg: /^s_preg$/, gut: /^c_ibs$/ };

/* ---------------- medicines (brand and generic, lower case) ---------------- */

export const MEDS = {
  /** Raise potassium: ACE inhibitors, ARBs, ARNI, aldosterone blockers, potassium-sparing diuretics. */
  potassiumUp:
    /\b(lisinopril|prinivil|zestril|zestoretic|enalapril|vasotec|ramipril|altace|benazepril|lotensin|lotrel|captopril|quinapril|accupril|fosinopril|perindopril|trandolapril|moexipril|losartan|cozaar|hyzaar|valsartan|diovan|exforge|irbesartan|avapro|olmesartan|benicar|telmisartan|micardis|candesartan|atacand|azilsartan|edarbi|sacubitril|entresto|spironolactone|aldactone|eplerenone|inspra|finerenone|kerendia|amiloride|triamterene|dyazide|maxzide)\b/,
  /** Grapefruit raises the level of these. */
  grapefruit: /\b(simvastatin|zocor|atorvastatin|lipitor|lovastatin|mevacor|altoprev|felodipine|plendil|nifedipine|procardia|adalat|nisoldipine|sular|amiodarone|pacerone|buspirone|buspar|cyclosporine|neoral|sandimmune|tacrolimus|prograf|sildenafil|ticagrelor|brilinta|quetiapine|seroquel)\b/,
  warfarin: /\b(warfarin|coumadin|jantoven)\b/,
  /** MAO inhibitors and linezolid: tyramine. */
  maoi: /\b(phenelzine|nardil|tranylcypromine|parnate|isocarboxazid|marplan|selegiline|emsam|zelapar|rasagiline|azilect|linezolid|zyvox)\b/,
  /** Blood pressure, heart and water pills: licorice. */
  licorice:
    /\b(lisinopril|enalapril|ramipril|benazepril|losartan|valsartan|irbesartan|olmesartan|telmisartan|amlodipine|norvasc|metoprolol|toprol|lopressor|carvedilol|coreg|atenolol|digoxin|lanoxin|furosemide|lasix|bumetanide|torsemide|hydrochlorothiazide|hctz|chlorthalidone|spironolactone|warfarin|coumadin)\b/,
  /** Never with alcohol. */
  alcoholNo: /\b(metronidazole|flagyl|tinidazole|tindamax|disulfiram|antabuse)\b/,
  /** Alcohol adds to their effect (drowsy, low sugar). */
  alcoholCare: /\b(alprazolam|xanax|lorazepam|ativan|diazepam|valium|clonazepam|klonopin|zolpidem|ambien|oxycodone|hydrocodone|percocet|norco|vicodin|tramadol|morphine|gabapentin|pregabalin|insulin|glipizide|glyburide|glimepiride|metformin)\b/,
  statin: /\b(atorvastatin|lipitor|simvastatin|zocor|rosuvastatin|crestor|pravastatin|lovastatin|pitavastatin|livalo|ezetimibe|zetia)\b/,
} as const;

/* ---------------- allergens (FDA's nine major allergens, plus gluten) ---------------- */

export type Allergen = 'milk' | 'egg' | 'fish' | 'shellfish' | 'treenuts' | 'peanuts' | 'wheat' | 'soy' | 'sesame' | 'gluten';
/** In a label's ingredients or "Contains" line (en, es). */
export const ALLERGEN_IN_LABEL: Record<Allergen, RegExp> = {
  milk: /\b(milk|dairy|cheese|butter|cream|whey|casein\w*|lactose|yogurt|ghee|leche|lacteos?|queso|mantequilla|suero de leche|nata)\b/,
  egg: /\b(eggs?|albumin|mayonnaise|huevos?|clara de huevo)\b/,
  fish: /\b(fish|tuna|salmon|cod|tilapia|pollock|anchov\w*|sardines?|mackerel|halibut|trout|catfish|swordfish|pescado|atun|bacalao|sardinas?)\b/,
  shellfish: /\b(shellfish|shrimp|crab|lobster|crawfish|crayfish|prawns?|scallops?|clams?|oysters?|mussels?|mariscos?|camarones?|cangrejo|langosta)\b/,
  treenuts: /\b(tree nuts?|almonds?|cashews?|walnuts?|pecans?|pistachios?|hazelnuts?|macadamia|brazil nuts?|pine nuts?|coconut|almendras?|nueces|anacardos?|pistachos?|avellanas?|coco)\b/,
  peanuts: /\b(peanuts?|peanut butter|groundnuts?|arachis|cacahuates?|cacahuetes?|mani|pistach)\b/,
  wheat: /\b(wheat|flour|semolina|durum|spelt|farina|couscous|bulgur|seitan|trigo|harina)\b/,
  soy: /\b(soy|soya|soybeans?|tofu|edamame|miso|tempeh|soja)\b/,
  sesame: /\b(sesame|tahini|benne|ajonjoli|sesamo)\b/,
  gluten: /\b(wheat|barley|rye|malt|triticale|spelt|semolina|durum|farina|couscous|bulgur|seitan|brewer'?s yeast|trigo|cebada|centeno|malta)\b/,
};
/** A saved allergy (their words) → the allergens it means. */
export const ALLERGY_SAVED: { re: RegExp; is: Allergen[] }[] = [
  { re: /\b(milk|dairy|lactose|casein|whey|cheese|leche|lacteos?|let)\b/, is: ['milk'] },
  { re: /\b(eggs?|huevos?|ze)\b/, is: ['egg'] },
  { re: /\b(fish|seafood|tuna|salmon|cod|pescado|mariscos|pwason)\b/, is: ['fish'] },
  { re: /\b(shellfish|seafood|shrimp|crab|lobster|crustacean\w*|mariscos|camarones?|kribich|oma)\b/, is: ['shellfish'] },
  { re: /\b(tree ?nuts?|nuts|almonds?|cashews?|walnuts?|pecans?|pistachios?|hazelnuts?|nueces|almendras?|nwa)\b/, is: ['treenuts'] },
  { re: /\b(peanuts?|groundnuts?|mani|cacahuates?|pistach)\b/, is: ['peanuts'] },
  { re: /\b(wheat|trigo|ble)\b/, is: ['wheat'] },
  { re: /\b(gluten|celiac|coeliac)\b/, is: ['gluten', 'wheat'] },
  { re: /\b(soy|soya|soja)\b/, is: ['soy'] },
  { re: /\b(sesame|ajonjoli|sesamo|wowoli)\b/, is: ['sesame'] },
];

/* ---------------- fish and mercury (FDA/EPA) ---------------- */

export const FISH = {
  avoid: /\b(bigeye|swordfish|king mackerel|shark|tilefish|marlin|orange roughy|pez espada|tiburon|caballa gigante)\b/,
  good: /\b(albacore|white tuna|solid white|chunk white|yellowfin|ahi|atun blanco)\b/,
  best: /\b(light tuna|chunk light|skipjack|tongol|atun claro|salmon|sardines?|tilapia|cod|pollock|catfish|shrimp|anchov\w*|herring|trout|sardinas?|bacalao)\b/,
  tuna: /\b(tuna|atun)\b/,
  fishy: /\b(tuna|salmon|sardines?|mackerel|anchov\w*|herring|trout|atun|sardinas?)\b/,
} as const;

/* ---------------- ingredients ---------------- */

/** Added sugar under another name (en, es). */
export const ADDED_SUGAR_NAMES =
  /\b(cane sugar|brown sugar|powdered sugar|sugar|corn syrup( solids)?|high fructose corn syrup|dextrose|maltodextrin|sucrose|fructose|glucose syrup|glucose|honey|agave|molasses|rice syrup|brown rice syrup|evaporated cane juice|cane juice|malt syrup|barley malt|maltose|invert sugar|fruit juice concentrate|syrup|caramel|azucar|azucar de cana|jarabe de maiz|jarabe|miel|melaza|dextrosa|maltodextrina|fructosa)\b/g;
/** Salt hiding under other names. */
export const HIDDEN_SODIUM = /\b(salt|sea salt|monosodium glutamate|msg|sodium phosphates?|disodium \w+|trisodium \w+|sodium \w+|broth|bouillon|soy sauce|baking soda|brine|sal|caldo|glutamato monosodico|salsa de soya)\b/g;
export const PHOSPHATE = /\b(phosphates?|phosphoric acid|polyphosphate|pyrophosphate|hexametaphosphate|fosfatos?|acido fosforico)\b/g;
export const CAFFEINE = /\b(caffeine|coffee|espresso|guarana|yerba mate|green tea extract|cafeina|cafe)\b/;
export const SWEETENERS = /\b(sucralose|splenda|acesulfame( potassium| k)?|ace-?k|saccharin|stevia|steviol|rebaudioside|reb a|monk fruit|luo han guo|neotame|advantame|sucralosa|acesulfamo)\b/g;
export const SUGAR_ALCOHOLS = /\b(erythritol|xylitol|sorbitol|maltitol|mannitol|isomalt|lactitol|eritritol|xilitol|sorbitol|maltitol)\b/g;
export const POTASSIUM_SALT = /\b(potassium chloride|lite salt|nu-?salt|nosalt|no salt original|salt substitute|cloruro de potasio|sustituto de sal)\b/;
export const GRAPEFRUIT = /\b(grapefruit|pomelo|seville orange|sour orange|toronja|naranja agria|chadek|zoranj si)\b/;
export const VITAMIN_K = /\b(kale|spinach|collards?|collard greens|turnip greens|mustard greens|swiss chard|chard|broccoli|brussels sprouts|parsley|green tea|matcha|natto|espinacas?|col rizada|berza|brocoli|perejil)\b/;
export const TYRAMINE = /\b(aged cheese|cheddar|parmesan|parmigiano|romano|blue cheese|gorgonzola|roquefort|stilton|swiss cheese|gouda|salami|pepperoni|soppressata|prosciutto|chorizo|summer sausage|soy sauce|teriyaki|fish sauce|miso|sauerkraut|kimchi|fermented|yeast extract|marmite|vegemite|tap beer|fava|queso anejo|salsa de soya)\b/;
export const LICORICE = /\b(licorice root|licorice extract|liquorice|glycyrrhiz\w*|real licorice|black licorice|regaliz|orozuz)\b/;
/** Alcohol in the product ("sugar alcohol" and "alcohol-free" are not). */
export const ALCOHOL = /\b(contains alcohol|alcohol by volume|abv|wine|beer|ale|lager|rum|vodka|whiskey|whisky|bourbon|tequila|liqueur|spirits|vino|cerveza|ron)\b/;
export const TRANS = /\b(partially hydrogenated|hydrogenated|parcialmente hidrogenad\w*|hidrogenad\w*)\b/;

/* ---------------- seed oils and additives (owner, Dec 2026) ---------------- */

/** Seed oils: which ones, by name (en, es). "Vegetable oil" is usually soybean. */
export const SEED_OILS: { key: string; re: RegExp }[] = [
  { key: 'soybean', re: /\b(soybean oil|soy oil|soya oil|aceite de soya|aceite de soja)\b/ },
  { key: 'canola', re: /\b(canola oil|rapeseed oil|aceite de canola|aceite de colza)\b/ },
  { key: 'corn', re: /\b(corn oil|aceite de maiz)\b/ },
  { key: 'cottonseed', re: /\b(cottonseed oil|aceite de semilla de algodon)\b/ },
  { key: 'sunflower', re: /\b(sunflower oil|high oleic sunflower oil|aceite de girasol)\b/ },
  { key: 'safflower', re: /\b(safflower oil|aceite de cartamo)\b/ },
  { key: 'grapeseed', re: /\b(grapeseed oil|grape seed oil|aceite de semilla de uva)\b/ },
  { key: 'ricebran', re: /\b(rice bran oil|aceite de salvado de arroz)\b/ },
  { key: 'vegetable', re: /\b(vegetable oils?|aceite vegetal|aceites vegetales)\b/ },
];
export const BETTER_OILS = /\b(olive oil|extra virgin|avocado oil|aceite de oliva|aceite de aguacate)\b/;

/**
 * Additives the person may want to know about: each with its words on a label (en, es) and the fact (i18n
 * food.add_<id>). `who` names the saved condition, allergy or age that makes it personal.
 */
export type AdditiveId =
  | 'nitrite' | 'bha' | 'bht' | 'tbhq' | 'benzoate' | 'sulfite' | 'bromate' | 'red3' | 'red40' | 'yellow5' | 'yellow6' | 'bvo' | 'tio2' | 'carrageenan' | 'paraben' | 'aspartame' | 'msg' | 'hfcs' | 'hydrogenated' | 'sweetener' | 'sugaralcohol';
export const ADDITIVES: { id: AdditiveId; re: RegExp }[] = [
  { id: 'nitrite', re: /\b(sodium nitrite|sodium nitrate|potassium nitrite|potassium nitrate|nitrito de sodio|nitrato de sodio|celery powder|celery juice powder)\b/ },
  { id: 'bha', re: /\b(bha|butylated hydroxyanisole|butilhidroxianisol)\b/ },
  { id: 'bht', re: /\b(bht|butylated hydroxytoluene|butilhidroxitolueno)\b/ },
  { id: 'tbhq', re: /\b(tbhq|tertiary butylhydroquinone|tert-?butylhydroquinone|terbutilhidroquinona)\b/ },
  { id: 'benzoate', re: /\b(sodium benzoate|potassium benzoate|benzoato de sodio|benzoato de potasio)\b/ },
  { id: 'sulfite', re: /\b(sulfites?|sulphites?|sodium bisulfite|sodium metabisulfite|potassium metabisulfite|sodium sulfite|sulfur dioxide|sulphur dioxide|sulfitos?|metabisulfito|bisulfito|dioxido de azufre)\b/ },
  { id: 'bromate', re: /\b(potassium bromate|bromated flour|bromato de potasio)\b/ },
  { id: 'red3', re: /\b(red ?(no\.? ?)?3|fd&c red ?(no\.? ?)?3|erythrosine|eritrosina|rojo ?3)\b/ },
  { id: 'red40', re: /\b(red ?(no\.? ?)?40|fd&c red ?(no\.? ?)?40|allura red|rojo ?40|rojo allura)\b/ },
  { id: 'yellow5', re: /\b(yellow ?(no\.? ?)?5|fd&c yellow ?(no\.? ?)?5|tartrazine|tartrazina|amarillo ?5)\b/ },
  { id: 'yellow6', re: /\b(yellow ?(no\.? ?)?6|fd&c yellow ?(no\.? ?)?6|sunset yellow|amarillo ?6|amarillo ocaso)\b/ },
  { id: 'bvo', re: /\b(brominated vegetable oil|bvo|aceite vegetal bromado)\b/ },
  { id: 'tio2', re: /\b(titanium dioxide|dioxido de titanio)\b/ },
  { id: 'carrageenan', re: /\b(carrageenan|carragenina|carragenano)\b/ },
  { id: 'paraben', re: /\b(propylparaben|propyl paraben|propilparabeno)\b/ },
  { id: 'aspartame', re: /\b(aspartame|aspartamo|phenylketonurics|contains phenylalanine|fenilalanina)\b/ },
  { id: 'msg', re: /\b(monosodium glutamate|msg|glutamato monosodico)\b/ },
  { id: 'hfcs', re: /\b(high fructose corn syrup|hfcs|jarabe de maiz de alta fructosa)\b/ },
  { id: 'hydrogenated', re: /\b(partially hydrogenated|hydrogenated \w+ oil|hydrogenated oil|parcialmente hidrogenad\w*|aceite hidrogenado)\b/ },
  { id: 'sweetener', re: /\b(sucralose|acesulfame( potassium| k)?|ace-?k|saccharin|sucralosa|acesulfamo)\b/ },
  { id: 'sugaralcohol', re: /\b(erythritol|xylitol|sorbitol|maltitol|mannitol|isomalt|lactitol|eritritol|xilitol)\b/ },
];
/** Vitamin C in a drink with benzoate: benzene can form (FDA, 2006). */
export const VITAMIN_C = /\b(ascorbic acid|vitamin c|acido ascorbico|vitamina c)\b/;
/** A saved allergy or sensitivity that makes an additive personal. */
export const ADDITIVE_ALLERGY: Partial<Record<AdditiveId, RegExp>> = {
  sulfite: /\b(sulfite|sulphite|sulfito|wine)\b/,
  yellow5: /\b(aspirin|tartrazine|yellow 5|nsaid|aspirina)\b/,
  msg: /\b(msg|glutamate|glutamato)\b/,
  aspartame: /\b(aspartame|aspartamo|phenylalanine)\b/,
};

/** The seed-oil choice saved in the graph (loose fact, category preference, tag eat:noseedoil). */
export const NO_SEED_OIL_TAG = 'eat:noseedoil';
export const NO_SEED_OIL_TEXT = 'Food preference: I avoid seed oils';
