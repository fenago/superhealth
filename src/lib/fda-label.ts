/**
 * Official FDA drug labels (openFDA drug/label). Only medicine names are sent, nothing about the person.
 * Used for the interaction checker and the cheaper-medicine finder.
 */
import { normalize, parseMed } from './rx';

const BASE = 'https://api.fda.gov/drug';

export type Label = {
  query: string;
  /** RxNorm ingredient, lower case ("atorvastatin"). */
  ingredient: string;
  generic: string;
  brand: string;
  classes: string[]; // e.g. "hmg-coa reductase inhibitor"
  text: string; // interactions + contraindications + warnings, lowercased
  raw: string; // same text, original case, for quotes
};

const q = (s: string) => encodeURIComponent(`"${s.replace(/"/g, '')}"`);

async function search(query: string): Promise<any | null> {
  const res = await fetch(`${BASE}/label.json?search=${query}&limit=1`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('offline');
  return (await res.json()).results?.[0] ?? null;
}

/**
 * The FDA label for a medicine as people type it ("lisinopril 10 mg", "Lipitor").
 * The name is first matched to RxNorm, so doses and forms don't break the search, and the label
 * is found by the single-ingredient products' RxNorm codes (lisinopril alone, not lisinopril/HCTZ).
 * Returns null when there's no label; throws when the FDA or RxNav can't be reached.
 */
export async function getLabel(name: string): Promise<Label | null> {
  const typed = name.trim();
  if (!typed) return null;
  const norm = await normalize(typed);
  if (!norm.ok && norm.reason === 'offline') throw new Error('offline');
  const ingredient = norm.ok ? norm.med.ingredient : parseMed(typed).name;
  if (!ingredient) return null;
  let r: any = null;
  if (norm.ok && norm.med.products.length) {
    const ids = norm.med.products.slice(0, 20).map((p) => `"${p.rxcui}"`).join(' ');
    r = await search(`openfda.rxcui:(${encodeURIComponent(ids)})`);
  }
  if (!r) r = await search(`openfda.generic_name:${q(ingredient)}`);
  if (!r) r = await search(`openfda.substance_name:${q(ingredient)}`);
  if (!r) return null;
  const raw = [r.boxed_warning, r.contraindications, r.drug_interactions, r.warnings_and_cautions, r.warnings].flat().filter(Boolean).join('\n');
  return {
    query: typed,
    ingredient,
    generic: (r.openfda?.generic_name?.[0] ?? ingredient).toLowerCase(),
    brand: r.openfda?.brand_name?.[0] ?? '',
    classes: (r.openfda?.pharm_class_epc ?? []).map((c: string) => c.replace(/\s*\[EPC\]/, '').toLowerCase()),
    text: raw.toLowerCase(),
    raw,
  };
}

/** Words to look for when another label mentions this medicine. */
function needles(l: Label) {
  const words = l.generic.split(/[^a-z-]+/).filter((w) => w.length > 4 && !['hydrochloride', 'sodium', 'potassium', 'calcium', 'acetate', 'tablets', 'extended', 'release'].includes(w));
  const cls = l.classes.flatMap((c) => [c, c.replace(/s$/, '') + 's']).filter((c) => c.length > 6);
  return [...new Set([...words, ...cls])];
}

/** The sentence around the first mention, so people can read it themselves. */
function quote(raw: string, word: string) {
  const i = raw.toLowerCase().indexOf(word);
  if (i < 0) return '';
  const start = Math.max(raw.lastIndexOf('.', i) + 1, i - 220);
  const endDot = raw.indexOf('.', i + word.length);
  const end = endDot < 0 ? Math.min(raw.length, i + 260) : Math.min(endDot + 1, i + 320);
  return raw.slice(start, end).replace(/\s+/g, ' ').trim();
}

export type Hit = { a: string; b: string; word: string; quote: string; serious: boolean };

const SERIOUS = /contraindicat|do not (use|take|coadminister)|avoid|fatal|life-threatening|serious|boxed/;

/** Pairs where one medicine's FDA label mentions the other (by name or drug class). */
export function findInteractions(labels: Label[]): Hit[] {
  const hits: Hit[] = [];
  for (const a of labels)
    for (const b of labels) {
      if (a === b) continue;
      const w = needles(b).find((x) => a.text.includes(x));
      if (!w) continue;
      if (hits.some((h) => (h.a === b.query && h.b === a.query) || (h.a === a.query && h.b === b.query))) continue;
      const qt = quote(a.raw, w);
      hits.push({ a: a.query, b: b.query, word: w, quote: qt, serious: SERIOUS.test(qt.toLowerCase()) });
    }
  return hits.sort((x, y) => Number(y.serious) - Number(x.serious));
}

/** Food and drink warnings from the label. */
export function foodWarnings(l: Label) {
  return [
    ['grapefruit', 'Grapefruit'],
    ['alcohol', 'Alcohol'],
    ['potassium', 'Potassium (salt substitutes, bananas in large amounts)'],
    ['vitamin k', 'Vitamin K (leafy greens): keep it steady'],
    ['st. john', 'St. John’s wort (herbal supplement)'],
  ]
    .filter(([k]) => l.text.includes(k))
    .map(([k, v]) => ({ what: v, quote: quote(l.raw, k) }));
}

/* --------------------------- class-level checks --------------------------- */

/**
 * Medicine groups for high-risk pairs that a label text search misses (clinical.md, Medicine).
 * NEEDS PHARMACIST REVIEW before each release. Matching is by ingredient name.
 */
export const GROUPS = {
  opioid: ['oxycodone', 'hydrocodone', 'morphine', 'codeine', 'tramadol', 'tapentadol', 'fentanyl', 'hydromorphone', 'oxymorphone', 'methadone', 'buprenorphine', 'meperidine'],
  benzo: ['alprazolam', 'lorazepam', 'clonazepam', 'diazepam', 'temazepam', 'chlordiazepoxide', 'triazolam', 'midazolam', 'clorazepate', 'oxazepam'],
  gabapentinoid: ['gabapentin', 'pregabalin'],
  sedative: ['zolpidem', 'eszopiclone', 'zaleplon', 'carisoprodol', 'cyclobenzaprine', 'methocarbamol', 'baclofen', 'tizanidine', 'promethazine', 'hydroxyzine'],
  warfarin: ['warfarin'],
  nsaid: ['ibuprofen', 'naproxen', 'diclofenac', 'meloxicam', 'celecoxib', 'aspirin', 'ketorolac', 'indomethacin', 'etodolac', 'nabumetone', 'piroxicam'],
  ssri: ['sertraline', 'fluoxetine', 'paroxetine', 'citalopram', 'escitalopram', 'fluvoxamine', 'venlafaxine', 'desvenlafaxine', 'duloxetine', 'levomilnacipran', 'vilazodone', 'vortioxetine'],
  serotonin: ['tramadol', 'sumatriptan', 'rizatriptan', 'zolmitriptan', 'eletriptan', 'naratriptan', 'almotriptan', 'frovatriptan', 'linezolid', 'methylene blue', 'phenelzine', 'tranylcypromine', 'selegiline', 'isocarboxazid'],
  nitrate: ['nitroglycerin', 'isosorbide'],
  pde5: ['sildenafil', 'tadalafil', 'vardenafil', 'avanafil'],
  statin3a4: ['simvastatin', 'lovastatin'],
  strong3a4: ['clarithromycin', 'erythromycin', 'itraconazole', 'ketoconazole', 'posaconazole', 'voriconazole', 'ritonavir', 'cobicistat', 'nefazodone'],
  methotrexate: ['methotrexate'],
  trimethoprim: ['trimethoprim'],
} as const;

export type Group = keyof typeof GROUPS;

/** High-risk pairs, by group. `id` names the plain-language explanation in src/i18n/medicine.ts (pair_<id>). */
export const PAIRS: { id: 'opioidSedative' | 'bleeding' | 'serotonin' | 'nitrate' | 'statin' | 'methotrexate'; a: Group[]; b: Group[] }[] = [
  { id: 'opioidSedative', a: ['opioid'], b: ['benzo', 'gabapentinoid', 'sedative'] },
  { id: 'bleeding', a: ['warfarin'], b: ['nsaid'] },
  { id: 'serotonin', a: ['ssri'], b: ['serotonin'] },
  { id: 'nitrate', a: ['nitrate'], b: ['pde5'] },
  { id: 'statin', a: ['statin3a4'], b: ['strong3a4'] },
  { id: 'methotrexate', a: ['methotrexate'], b: ['trimethoprim'] },
];

export type ClassHit = { a: string; b: string; id: (typeof PAIRS)[number]['id'] };

const inGroup = (ingredient: string, g: Group) => (GROUPS[g] as readonly string[]).some((n) => ingredient.toLowerCase().includes(n));

/** High-risk pairs among these medicines. Each item is { name shown, ingredient }. */
export function findClassRisks(meds: { name: string; ingredient: string }[]): ClassHit[] {
  const out: ClassHit[] = [];
  for (const pair of PAIRS)
    for (const x of meds)
      for (const y of meds) {
        if (x === y) continue;
        if (!pair.a.some((g) => inGroup(x.ingredient, g)) || !pair.b.some((g) => inGroup(y.ingredient, g))) continue;
        if (out.some((h) => h.id === pair.id && ((h.a === x.name && h.b === y.name) || (h.a === y.name && h.b === x.name)))) continue;
        out.push({ a: x.name, b: y.name, id: pair.id });
      }
  return out;
}

/** True when any of these is an opioid or a sedative, so we add "no alcohol". */
export const hasSedating = (ingredients: string[]) => ingredients.some((i) => (['opioid', 'benzo', 'gabapentinoid', 'sedative'] as Group[]).some((g) => inGroup(i, g)));
