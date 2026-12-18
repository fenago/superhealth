/**
 * Medicine names, pure (no database): used when a medicine is saved, when lists are shown, and by the
 * selftests. Three jobs:
 * - medKey: the generic name a row is about, for matching ("Crestor", "ROSUVASTATIN CA 10MG TAB" and
 *   "rosuvastatin" are one medicine). Exact after cleanup; never a fuzzy match of two different medicines.
 * - looksLikeMedicine: a guard so a question ("What's going on with my overall health"), a greeting or a
 *   sentence is never saved as a medicine. Unknown single words pass (new medicines come out all the time).
 * - tidyMedText / cleanMedName: take the person's own name ("ROSUVASTATIN LEE": pharmacy labels print it
 *   next to the drug) and label noise (Rx #, Qty, Refills, the pharmacy) off the name, and split
 *   "Name · 40mg · Take 1 tablet…" into the name with its strength and the directions.
 */
import { isGenericMed, niceMedName } from '@/lib/said-rules';
import { DRUG_GROUPS, SUPPLEMENTS } from '@/data/approved-links';

const plain = (t: unknown) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^possible:\s*/, '');
const words = (t: string) => t.replace(/[^a-z0-9.]+/g, ' ').trim();

/** Words dropped from a medicine name after the first word (salts and dosage forms, not release forms). */
const MED_DROP = new Set(
  (
    'calcium sodium potassium magnesium hydrochloride hcl hydrobromide hbr maleate succinate tartrate besylate mesylate ' +
    'fumarate sulfate citrate acetate phosphate bromide chloride monohydrate dihydrate trihydrate anhydrous ' +
    // Pharmacy-label short forms ("ROSUVASTATIN CA 10MG TAB", "LOSARTAN POT", "METOPROLOL SUCC").
    'ca calc na sod pot mag succ tart dihyd ' +
    'tablet tablets tab tabs capsule capsules cap caps pill pills oral pen pens injection injectable solution ' +
    'suspension syrup liquid drops cream ointment gel patch inhaler spray mg mcg ml units unit generic brand film coated fc'
  ).split(' '),
);
/** Words that can come before the name on a label or in speech ("Take rosuvastatin", "Rx: Lipitor"). */
const MED_LEAD = new Set('take taking rx generic brand tab tabs cap caps the my a an'.split(' '));

/**
 * Brand names people type or say, mapped to the generic (ingredient) name, so "Crestor" and
 * "rosuvastatin" are one medicine. Single-ingredient brands only: a combination brand
 * (Hyzaar = losartan + HCTZ) must never merge with one of its parts.
 */
const BRAND_TO_GENERIC: Record<string, string> = {
  crestor: 'rosuvastatin', lipitor: 'atorvastatin', zocor: 'simvastatin', pravachol: 'pravastatin', livalo: 'pitavastatin',
  mevacor: 'lovastatin', zetia: 'ezetimibe', tricor: 'fenofibrate', glucophage: 'metformin', zestril: 'lisinopril',
  prinivil: 'lisinopril', norvasc: 'amlodipine', synthroid: 'levothyroxine', levoxyl: 'levothyroxine', unithroid: 'levothyroxine',
  euthyrox: 'levothyroxine', lasix: 'furosemide', coumadin: 'warfarin', jantoven: 'warfarin', eliquis: 'apixaban',
  xarelto: 'rivaroxaban', plavix: 'clopidogrel', toprol: 'metoprolol', lopressor: 'metoprolol', tenormin: 'atenolol',
  coreg: 'carvedilol', cozaar: 'losartan', diovan: 'valsartan', benicar: 'olmesartan', avapro: 'irbesartan',
  microzide: 'hydrochlorothiazide', aldactone: 'spironolactone', prilosec: 'omeprazole', nexium: 'esomeprazole',
  protonix: 'pantoprazole', pepcid: 'famotidine', zoloft: 'sertraline', lexapro: 'escitalopram', celexa: 'citalopram',
  prozac: 'fluoxetine', paxil: 'paroxetine', wellbutrin: 'bupropion', desyrel: 'trazodone', cymbalta: 'duloxetine',
  effexor: 'venlafaxine', neurontin: 'gabapentin', lyrica: 'pregabalin', ultram: 'tramadol', motrin: 'ibuprofen',
  advil: 'ibuprofen', aleve: 'naproxen', naprosyn: 'naproxen', tylenol: 'acetaminophen', proventil: 'albuterol',
  ventolin: 'albuterol', proair: 'albuterol', singulair: 'montelukast', zyrtec: 'cetirizine', claritin: 'loratadine',
  allegra: 'fexofenadine', flonase: 'fluticasone', januvia: 'sitagliptin', jardiance: 'empagliflozin', farxiga: 'dapagliflozin',
  ozempic: 'semaglutide', wegovy: 'semaglutide', rybelsus: 'semaglutide', mounjaro: 'tirzepatide', zepbound: 'tirzepatide',
  trulicity: 'dulaglutide', victoza: 'liraglutide', glucotrol: 'glipizide', amaryl: 'glimepiride', lantus: 'insulin glargine',
  basaglar: 'insulin glargine', toujeo: 'insulin glargine', semglee: 'insulin glargine', humalog: 'insulin lispro',
  admelog: 'insulin lispro', novolog: 'insulin aspart', levemir: 'insulin detemir', tresiba: 'insulin degludec',
  flomax: 'tamsulosin', proscar: 'finasteride', viagra: 'sildenafil', cialis: 'tadalafil', xanax: 'alprazolam',
  ativan: 'lorazepam', klonopin: 'clonazepam', ambien: 'zolpidem', keppra: 'levetiracetam', lamictal: 'lamotrigine',
  depakote: 'divalproex', seroquel: 'quetiapine', abilify: 'aripiprazole', zyloprim: 'allopurinol', deltasone: 'prednisone',
  xyzal: 'levocetirizine', benadryl: 'diphenhydramine', imitrex: 'sumatriptan', valtrex: 'valacyclovir', bactrim: 'sulfamethoxazole',
  augmentin: 'amoxicillin clavulanate', amoxil: 'amoxicillin', zithromax: 'azithromycin', cipro: 'ciprofloxacin', keflex: 'cephalexin',
  diflucan: 'fluconazole', fosamax: 'alendronate', premarin: 'conjugated estrogens', estrace: 'estradiol', aricept: 'donepezil',
  namenda: 'memantine', requip: 'ropinirole', mirapex: 'pramipexole', flexeril: 'cyclobenzaprine', robaxin: 'methocarbamol',
  zanaflex: 'tizanidine', mobic: 'meloxicam', celebrex: 'celecoxib', colcrys: 'colchicine', uloric: 'febuxostat',
  entresto: 'sacubitril valsartan', brilinta: 'ticagrelor', pradaxa: 'dabigatran', lanoxin: 'digoxin', cordarone: 'amiodarone',
  pacerone: 'amiodarone', imdur: 'isosorbide mononitrate', nitrostat: 'nitroglycerin', catapres: 'clonidine', apresoline: 'hydralazine',
};

/** Release forms: "Metformin ER" and "Metformin" stay two rows. */
const RELEASE = /^(er|xr|xl|sr|dr|la|cr|ir|odt|cd|xt|ec)$/;

/**
 * The generic name a medicine row is about, for matching: lower case, strength and form removed,
 * brand turned into the generic. "Rosuvastatin Calcium 10 mg: take 1 daily", "ROSUVASTATIN CA 10MG TAB",
 * "Crestor (rosuvastatin)" and "rosuvastatin10mg" all give "rosuvastatin". Empty when there is no name.
 */
export function medKey(text: unknown): string {
  const head = plain(text)
    .replace(/^\s*(rx|med|medicine|medication)\s*[:#-]\s*/, '')
    .split(/[:(\[;,·•|]| - | — | – /)[0]
    // "rosuvastatin10mg" → "rosuvastatin 10mg"
    .replace(/([a-z])(\d)/g, '$1 $2');
  const raw = words(head).split(' ').filter(Boolean);
  while (raw.length > 1 && MED_LEAD.has(raw[0])) raw.shift();
  const out: string[] = [];
  for (const w of raw) {
    if (/^\d/.test(w)) break; // strength starts here
    out.push(w.replace(/\./g, ''));
  }
  const kept = out.filter((w, i) => w && (i === 0 || !MED_DROP.has(w)));
  return kept
    .map((w) => (RELEASE.test(w) ? w : BRAND_TO_GENERIC[w] ?? w))
    .join(' ')
    .trim();
}

/** What follows the name: "Rosuvastatin 10 mg: take 1 daily" → "10 mg: take 1 daily". */
export function medRest(text: unknown): string {
  const s = String(text ?? '').trim();
  const m = s.match(/(?:^|\s)(\d[\s\S]*)$/) ?? s.match(/:([\s\S]*)$/);
  return m ? m[1].replace(/^[:\s]+/, '').trim() : '';
}

/* ---------------- what counts as a medicine ---------------- */

/** Words that make text drug-like even without a known name ("water pill", "allergy drops"). */
const FORM_WORDS = new Set(
  'pill pills tablet tablets tab tabs capsule capsules cap caps inhaler injection shot pen pens patch cream ointment gel drops spray syrup vitamin vitamins supplement insulin softgel gummy gummies lozenge suppository'.split(' '),
);
/** Common drug-name endings (statins, ACE inhibitors, ARBs, beta blockers, GLP-1s…). */
const DRUG_END =
  /(statin|pril|sartan|olol|alol|dipine|formin|azole|cillin|mycin|micin|cycline|floxacin|tidine|prazole|gliptin|gliflozin|glutide|glinide|tide|mab|nib|vir|zepam|zolam|oxetine|pramine|triptan|semide|thiazide|sone|olone|parin|xaban|gatran|grel|tropium|terol|caine|profen|fenac|coxib|lukast|setron|zosin|codone|morphone|barbital|tadine|dronate|tretin|fibrate|lamide|zosin|vastatin|oxacin|mectin|parib|lisib|ciclib)$/;
/** Question starts in English, Spanish and Haitian Creole. */
const QUESTION =
  /^(what|what's|whats|how|why|when|where|who|which|should|can|could|would|will|is|are|am|do|does|did|was|were|tell me|explain|help|qu[eé]|c[oó]mo|por qu[eé]|cu[aá]l|cu[aá]ndo|d[oó]nde|deber[ií]a|puedo|kisa|kijan|poukisa|kil[eè]|kote|[eè]ske|eske|mwen ka)\b/i;
const GREETING = /^(hi|hello|hey|thanks?|thank you|ok|okay|yes|no|sure|good (morning|night|evening)|hola|gracias|buenos d[ií]as|bonjou|bonswa|m[eè]si|wi|non)[.!\s]*$/i;
/** Everyday words that are not medicine names: two of these (or one plus a pronoun) is a phrase, not a drug. */
const COMMON = new Set(
  (
    'i im me my mine you your we our they it this that the a an and or of on in at for with to from about going go feel feeling felt think want need ' +
    'worried because overall health healthy doctor today yesterday tomorrow help question pain blood pressure sugar heart weight sleep diet food water ' +
    'yo mi me mis tu su el la los las de que por para con mwen ou li nou yo m w ak pou sou nan ' +
    // label, price and plan words and a pill's look, never a medicine's name on their own ("Generic", "Preferred", "Blue")
    'generic brand preferred nonpreferred non tier formulary covered copay coinsurance specialty price cost cash ' +
    'blue white pink yellow orange green red purple brown round oval oblong capsule shaped scored'
  ).split(' '),
);

let vocabCache: Set<string> | null = null;
/**
 * Medicine words: the Cost Plus list (bundled), brand → generic names, approved drug groups and supplements.
 * Built on first use (never at startup: the price list is big).
 */
function vocab(): Set<string> {
  if (vocabCache) return vocabCache;
  const out = new Set<string>();
  const add = (s: string) => words(plain(s)).split(' ').forEach((w) => w.length >= 3 && !/^\d/.test(w) && out.add(w));
  try {
    const cp = require('@/data/costplus-prices.json') as { rows: unknown[][] };
    for (const r of cp.rows ?? []) add(String(r[0] ?? ''));
  } catch {}
  for (const [b, g] of Object.entries(BRAND_TO_GENERIC)) {
    add(b);
    add(g);
  }
  for (const g of [...DRUG_GROUPS, ...SUPPLEMENTS]) g.words.forEach(add);
  // List words from the drug list that are also everyday words never count as a medicine name.
  for (const w of ['and', 'the', 'for', 'with', 'bottle', 'solution', 'count', 'pack', 'box', 'kit']) out.delete(w);
  vocabCache = out;
  return out;
}

/** True when the word is a medicine word we know (Cost Plus list, brands, supplements). */
export const isDrugWord = (w: string): boolean => vocab().has(words(plain(w)));

/** The name part of a medicine text: before the strength, a colon, " · " or a dash. */
export function namePart(text: unknown): string {
  return String(text ?? '')
    .split(/\s+[·•|]\s+|:|;| - | — | – /)[0]
    .replace(/\s*\d[\s\S]*$/, '')
    .trim();
}

/**
 * Could this text be a medicine? No for questions ("?", "what/how/why/should…", "going on"), greetings,
 * list words ("medicines"), long sentences, and phrases with no drug-like word. Yes for anything with a
 * known medicine word, a drug-like ending, a form word ("pill") or a strength ("10 mg"), and for an unknown
 * single word (a new medicine).
 */
export function looksLikeMedicine(text: unknown): boolean {
  const t = String(text ?? '').trim();
  if (!t || t.length > 200) return false;
  if (isGenericMed(t)) return false;
  if (/[?¿]/.test(t) || QUESTION.test(t) || GREETING.test(t)) return false;
  if (/\bgoing on\b|\bqu[eé] (me )?pasa\b|\bk(i|ap) pase\b/i.test(t)) return false;
  const name = namePart(t) || t;
  const ws = words(plain(name)).split(' ').filter(Boolean);
  if (!ws.length) return false;
  if (ws.length === 1 && COMMON.has(ws[0])) return false; // "Blue", "Generic": a word on a label, not a medicine
  const strength = /\d\s*(mg|mcg|µg|g|ml|iu|units?|%)\b/i.test(t);
  const drugLike = ws.some((w) => vocab().has(w) || FORM_WORDS.has(w) || (w.length >= 5 && DRUG_END.test(w) && !COMMON.has(w)));
  const commons = ws.filter((w) => COMMON.has(w)).length;
  // A sentence: many words, or pronouns and everyday words around the name.
  if (ws.length > 6) return false;
  if (drugLike || strength) return commons < 2 || ws.length - commons >= 2;
  if (ws.length === 1) return !COMMON.has(ws[0]) && /[a-z]{2}/.test(ws[0]);
  // Two unknown words can be a new brand ("Leqembi Iqlik"); never with everyday words around them.
  return ws.length === 2 && commons === 0;
}

/* ---------------- the person's name and label noise ---------------- */

/** Label words that are never part of a medicine name (pharmacy chains, label fields). */
const LABEL_NOISE =
  /\b(rx|qty|quantity|refills?|refill|fill(ed)?|date|exp|expires|ndc|mfr|mfg|prescriber|pharmacy|cvs|walgreens?|walmart|publix|rite ?aid|kroger|costco|sam'?s|heb|h-e-b|safeway|target|albertsons|meijer|wegmans|winn ?dixie|express ?scripts|optum ?rx|caremark|amazon|cost ?plus|goodrx)\b\.?/gi;

const personWords = (personNames: string[]) =>
  new Set(personNames.flatMap((n) => plain(n).split(/[\s,]+/)).map((w) => w.replace(/[^a-z'-]/g, '')).filter((w) => w.length >= 2));

/**
 * The medicine's name without the person's own name and label noise. `guessTail` also takes off words
 * after a known medicine name that are not medicine words ("Rosuvastatin Lee" → "Rosuvastatin" even when
 * the profile has no last name): only for things the person sees and can change (the price box, a
 * "Fix the name?" question), never when saving silently. Never empties the name.
 */
export function cleanMedName(name: string, personNames: string[] = [], o: { guessTail?: boolean } = {}): string {
  const mine = personWords(personNames);
  const raw = String(name ?? '')
    .replace(/\b(rx|ndc)\s*#?\s*[\d-]+/gi, ' ')
    .replace(/#\s*\d+/g, ' ')
    .replace(/\b(qty|quantity|refills?)\s*:?\s*\d+/gi, ' ')
    .replace(LABEL_NOISE, ' ')
    .replace(/[,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let ws = raw.split(' ').filter(Boolean);
  const key = (w: string) => plain(w).replace(/[^a-z'-]/g, '');
  const kept = ws.filter((w) => !mine.has(key(w)));
  if (kept.length) ws = kept;
  if (o.guessTail && ws.length > 1 && isDrugWord(ws[0])) {
    const rest = ws.slice(1).filter((w) => {
      const k = key(w);
      if (k.length < 2 || /\d/.test(w)) return true; // "Vitamin D", "D3"
      return isDrugWord(k) || MED_DROP.has(k) || RELEASE.test(k) || !/^[a-z'-]+$/.test(k);
    });
    ws = [ws[0], ...rest];
  }
  return ws.join(' ').trim() || String(name ?? '').trim();
}

const STRENGTH = /(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+(?:[.,]\d+)?)?\s*(?:mg|mcg|µg|g|ml|iu|units?|%)(?:\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?(?:ml|actuation|dose|hr|24 ?hr))?)(?![a-z])/i;

/** "40mg" → "40 mg", "0.25MG" → "0.25 mg", "100 UNITS/ML" → "100 units/mL". */
export function niceStrength(s: string): string {
  return s
    .replace(/\s+/g, '')
    .replace(/(\d)([a-zµ%])/i, '$1 $2')
    .toLowerCase()
    .replace(/ml\b/g, 'mL')
    .replace(/\biu\b/g, 'IU');
}

/**
 * Split a saved medicine text into its parts. "Rosuvastatin Lee · 40mg · Take 1 tablet by mouth every day
 * at bedtime" → name "Rosuvastatin Lee", strength "40mg", directions "Take 1 tablet…".
 */
export function splitMedText(text: unknown): { name: string; strength: string; directions: string } {
  const s = String(text ?? '').trim();
  const [head, ...afterColon] = s.split(':');
  const parts = head.split(/\s+[·•|]\s+/).map((x) => x.trim()).filter(Boolean);
  let name = parts[0] ?? '';
  let strength = '';
  const dirs: string[] = [];
  const m = STRENGTH.exec(name);
  if (m && m.index > 0) {
    strength = m[1];
    const after = name.slice(m.index + m[0].length).trim();
    name = name.slice(0, m.index).trim();
    if (after && !/^(tab|tabs|tablets?|caps?|capsules?|er|xr|sr|dr|xl|odt|pen|pens|oral)\b/i.test(after)) dirs.push(after);
  }
  for (const p of parts.slice(1)) {
    const sm = STRENGTH.exec(p);
    if (!strength && sm && sm.index === 0 && p.split(/\s+/).length <= 4) strength = sm[1];
    else dirs.push(p);
  }
  const tail = afterColon.join(':').trim();
  if (tail) dirs.push(tail);
  return { name, strength, directions: dirs.join('; ') };
}

/**
 * A medicine text as it should be saved: the name without the person's own name or label noise, with its
 * strength, and the directions split off. `changed` is false when the text was fine as it was (then save it
 * exactly as given).
 */
export function tidyMedText(text: unknown, personNames: string[] = []): { raw_text: string; directions: string; changed: boolean } {
  const orig = String(text ?? '').trim();
  const p = splitMedText(orig);
  const name = cleanMedName(p.name, personNames);
  const removed = plain(name).replace(/\s+/g, ' ') !== plain(p.name).replace(/\s+/g, ' ');
  const split = /\s[·•|]\s/.test(orig.split(':')[0]);
  if (!removed && !split) return { raw_text: orig, directions: '', changed: false };
  const nice = niceMedName(name);
  const raw = [nice.charAt(0).toUpperCase() + nice.slice(1), p.strength].filter(Boolean).join(' ').slice(0, 200);
  return { raw_text: raw, directions: p.directions, changed: raw !== orig };
}

/* ---------------- the price box ---------------- */

export type MedLike = {
  raw_text?: string | null;
  display?: string | null;
  strength?: string | null;
  stopped_on?: string | null;
  taking?: string | null;
  status?: string | null;
};

/** Stopped, never started, or not the person's (turned down): not something they take now. */
export const takesNow = (m: MedLike) => !m.stopped_on && m.taking !== 'no' && m.taking !== 'never_started' && m.status !== 'rejected';

/** "Rosuvastatin 40 mg": the clean name and strength of one row (empty when it is not a medicine). */
export function medShortName(m: MedLike, personNames: string[] = []): { label: string; key: string } {
  const text = String(m.display || m.raw_text || '').trim();
  if (!looksLikeMedicine(text)) return { label: '', key: '' };
  const p = splitMedText(text);
  const name = cleanMedName(p.name, personNames, { guessTail: true });
  const nice = niceMedName(name);
  const strength = String(m.strength || p.strength || '').trim();
  const label = [nice.charAt(0).toUpperCase() + nice.slice(1), strength ? niceStrength(strength) : ''].filter(Boolean).join(' ');
  return { label, key: medKey(name) };
}

/**
 * The medicines to look up prices for: one clean name per drug ("Rosuvastatin 40 mg, Ozempic 0.25 mg,
 * Vitamin D"), no directions, no questions or other non-medicines, nothing stopped. Two rows of the same drug
 * (same medKey after cleanup) give one entry, the one with a strength.
 */
export function priceListNames(rows: readonly MedLike[], personNames: string[] = []): string[] {
  const out: { key: string; label: string; strong: boolean }[] = [];
  for (const m of rows) {
    if (!takesNow(m)) continue;
    const { label, key } = medShortName(m, personNames);
    if (!label) continue;
    const strong = /\d/.test(label);
    const k = key || label.toLowerCase();
    const at = out.findIndex((x) => x.key === k);
    if (at < 0) out.push({ key: k, label, strong });
    else if (strong && !out[at].strong) out[at] = { key: k, label, strong };
  }
  return out.map((x) => x.label);
}
