/**
 * Food for high blood sugar (tools/sugar-foods.tsx, lib/sugar-foods.ts). The guide's structure: which lines show in
 * which part, cheapest first, and the medicine families that change the keto advice. The words are in
 * i18n/sugar.ts (en/es/ht).
 *
 * Sources: American Diabetes Association Standards of Care 2025, section 5 (eating patterns: Mediterranean,
 * lower-carb and others can all help; the plate method); FDA safety notice on SGLT2 inhibitors and ketoacidosis
 * (2015, 2020: risk even with normal blood sugar, more with very low carb eating); FDA nutrition label (Total
 * Carbohydrate, Added Sugars). General education only: never a diagnosis, never "stop" or "change" a medicine.
 */

/** The plate method, ADA: half non-starchy vegetables, a quarter protein, a quarter carbs. Percent of the plate. */
export const PLATE = [
  { key: 'plateVeg', pct: 50 },
  { key: 'plateProtein', pct: 25 },
  { key: 'plateCarbs', pct: 25 },
] as const;

/** The ways of eating the person can pick (saved as a graph fact, eat:way). */
export type Way = 'mediterranean' | 'plate' | 'lowcarb' | 'keto';
export const WAYS: Way[] = ['mediterranean', 'plate', 'lowcarb', 'keto'];
/** How each way is saved in the graph (plain English, the graph's language). */
export const WAY_TEXT: Record<Way, string> = {
  mediterranean: 'Way of eating: trying Mediterranean eating',
  plate: 'Way of eating: trying the plate method',
  lowcarb: 'Way of eating: trying lower-carb eating',
  keto: 'Way of eating: trying keto (very low carb)',
};

/** Swaps and ideas, cheapest first (the app's promise is affordability). `cost` 1 = cheap, 3 = costs more. */
export const SWAPS = [
  { key: 'swapDrink', cost: 1 },
  { key: 'swapRice', cost: 1 },
  { key: 'swapCereal', cost: 1 },
  { key: 'swapSide', cost: 1 },
  { key: 'swapSnack', cost: 2 },
] as const;

export const CHEAP = ['cheapBeans', 'cheapEggs', 'cheapFrozen', 'cheapOats', 'cheapFish', 'cheapGreens', 'cheapPeanut'] as const;

export const SNACKS = [
  { key: 'snackNuts', cost: 1 },
  { key: 'snackEgg', cost: 1 },
  { key: 'snackVeg', cost: 1 },
  { key: 'snackCheese', cost: 2 },
  { key: 'snackYogurt', cost: 2 },
  { key: 'snackBerries', cost: 2 },
] as const;

export const LABEL = ['label1', 'label2', 'label5', 'label3', 'label4'] as const;
export const CULTURE = ['culture1', 'culture2', 'culture3', 'culture4', 'culture5'] as const;
export const CARBS = ['carbs1', 'carbs2', 'carbs3', 'carbs4'] as const;

/**
 * Medicines that change the keto advice. `low`: can make sugar drop too low with very few carbs (insulin, the
 * sulfonylureas, and the meglitinides that work the same way). `sglt2`: ketoacidosis, even with normal sugar.
 * Generic and brand names, lowercase; combination pills are listed by brand.
 */
export const KETO_MEDS: { family: 'insulin' | 'sulfonylurea' | 'sglt2'; names: string[] }[] = [
  {
    family: 'insulin',
    names: [
      'insulin', 'glargine', 'detemir', 'degludec', 'lispro', 'aspart', 'glulisine', 'nph', 'lantus', 'basaglar', 'toujeo', 'semglee', 'rezvoglar',
      'levemir', 'tresiba', 'humalog', 'admelog', 'lyumjev', 'novolog', 'fiasp', 'apidra', 'humulin', 'novolin', 'afrezza', 'xultophy', 'soliqua',
      'myxredlin', 'kirsty', 'merilog', 'icodec', 'awiqli',
    ],
  },
  {
    family: 'sulfonylurea',
    names: ['glipizide', 'glyburide', 'glimepiride', 'gliclazide', 'glucotrol', 'amaryl', 'diabeta', 'glynase', 'micronase', 'glucovance', 'metaglip', 'duetact', 'repaglinide', 'nateglinide', 'prandin', 'prandimet', 'starlix'],
  },
  {
    family: 'sglt2',
    names: [
      'empagliflozin', 'dapagliflozin', 'canagliflozin', 'ertugliflozin', 'bexagliflozin', 'sotagliflozin', 'jardiance', 'farxiga', 'invokana', 'steglatro',
      'brenzavvy', 'inpefa', 'synjardy', 'xigduo', 'invokamet', 'glyxambi', 'trijardy', 'qtern', 'qternmet', 'steglujan', 'segluromet',
    ],
  },
];

/** Other diabetes medicines: a quiet "Food for your blood sugar" link on them too. */
export const OTHER_SUGAR_MEDS = [
  'metformin', 'glucophage', 'glumetza', 'fortamet', 'riomet', 'janumet', 'jentadueto', 'kazano', 'kombiglyze',
  'semaglutide', 'ozempic', 'rybelsus', 'liraglutide', 'victoza', 'dulaglutide', 'trulicity', 'exenatide', 'byetta', 'bydureon', 'tirzepatide', 'mounjaro',
  'sitagliptin', 'januvia', 'linagliptin', 'tradjenta', 'saxagliptin', 'onglyza', 'alogliptin', 'nesina', 'pioglitazone', 'actos', 'acarbose', 'precose',
];
