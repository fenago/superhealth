/**
 * Medicine names, the way people type them, turned into exact RxNorm concepts.
 *
 * "atorvastatin 20 mg", "Lipitor", "albuterol inhaler", "Metformin 500 mg tw" and small typos all
 * go through the public NLM RxNav API (no key). Only the medicine text is sent, nothing about the person.
 * See docs/audits/2026-12-12/architecture.md §4.
 *
 * This file has no app imports, so it also runs in plain Node for live checks.
 */
const RXNAV = 'https://rxnav.nlm.nih.gov/REST';
const FDA = 'https://api.fda.gov/drug';
const TIMEOUT = 12_000;

/** A failed network call. Callers turn this into "we couldn't check", never into "no". */
export class LookupError extends Error {}

async function getJson(url: string): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new LookupError(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    throw e instanceof LookupError ? e : new LookupError(String((e as Error)?.message ?? e));
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ local cleanup ------------------------------ */

const FREQ =
  /\b(q\.?d|b\.?i\.?d|t\.?i\.?d|q\.?i\.?d|q\.?h\.?s|p\.?r\.?n|tw|od|once|twice|three times|four times|daily|a day|per day|every\s+\w+|at bedtime|in the morning|at night|as needed|weekly|take|tabs?\b|pills?\b|by mouth|po)\b/gi;

/** Split a box of medicines into single entries ("a, b; c and d" → 4). */
export function splitMeds(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(/[,;\n]|\s+and\s+|\s+&\s+/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => {
      const k = s.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

export type Parsed = {
  /** What the person typed, kept for display. */
  raw: string;
  /** Text sent to RxNav: name + strength + form, frequency words removed. */
  term: string;
  /** The name alone, no dose or form ("atorvastatin"). */
  name: string;
  strength?: number;
  unit?: string;
  form?: FormHint;
  /** Extended or delayed release ("ER", "XL", "24 hr"). */
  slow?: boolean;
};

export type FormHint = 'tablet' | 'capsule' | 'inhaler' | 'solution' | 'injection' | 'cream' | 'patch' | 'drops';

const FORMS: [RegExp, FormHint][] = [
  [/\b(inhal\w*|puffer|hfa|mdi)\b/i, 'inhaler'],
  [/\b(tab|tabs|tablets?|pills?)\b/i, 'tablet'],
  [/\b(caps?|capsules?)\b/i, 'capsule'],
  [/\b(pens?|injections?|injectable|vials?|shots?|syringes?|kwikpen|solostar|flexpen)\b/i, 'injection'],
  [/\b(liquid|solution|syrup|suspension|oral solution)\b/i, 'solution'],
  [/\b(cream|ointment|gel|lotion)\b/i, 'cream'],
  [/\b(patch|patches)\b/i, 'patch'],
  [/\b(drops?|eye drops?)\b/i, 'drops'],
];

const FORM_ANY = new RegExp(FORMS.map(([re]) => re.source).join('|'), 'gi');

/** "Metformin 500 mg tw" → { name: "metformin", strength: 500, unit: "mg", term: "metformin 500 mg" }. */
export function parseMed(raw: string): Parsed {
  let s = raw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  let form: FormHint | undefined;
  for (const [re, f] of FORMS) if (re.test(s)) form = form ?? f;
  const m = s.match(/(\d+(?:\.\d+)?)\s*(mg|mcg|µg|g|ml|units?|unt|iu|%)\b/i);
  const slow = /\b(er|xr|xl|sr|cr|la|dr|ec|extended|delayed|24\s*-?\s*hr?)\b/i.test(s);
  const strength = m ? Number(m[1]) : undefined;
  const unit = m ? m[2].toLowerCase().replace('µg', 'mcg').replace(/^units?$|^iu$/, 'unt') : undefined;
  s = s.replace(FREQ, ' ');
  const name = s
    .replace(/(\d+(?:\.\d+)?)\s*(mg|mcg|µg|g|ml|units?|unt|iu|%)(\s*\/\s*\d*\s*(ml|actuat|actuation|puff))?\b/gi, ' ')
    .replace(/\b\d+(\.\d+)?\b/g, ' ')
    .replace(/\b(hcl|hydrochloride|er|xr|xl|sr|cr|la|dr|ec|extended|delayed|release|24\s*-?\s*hr?)\b/gi, ' ')
    .replace(FORM_ANY, ' ')
    .replace(/[^a-z0-9\- ]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const term = [name, strength != null ? `${strength} ${unit === 'unt' ? 'unit' : unit}` : ''].filter(Boolean).join(' ');
  return { raw: raw.trim(), term: term || name, name, strength, unit, form, slow };
}

/* ------------------------------ RxNav lookups ------------------------------ */

export type Concept = { rxcui: string; name: string; tty: string };

export type Candidate = { rxcui: string; name: string; score: number };

/** Best guesses for a typed term (handles typos). Returns [] when nothing is close. */
export async function approximate(term: string, max = 5): Promise<Candidate[]> {
  if (!term.trim()) return [];
  const d = await getJson(`${RXNAV}/approximateTerm.json?term=${encodeURIComponent(term)}&maxEntries=${max}`);
  const seen = new Set<string>();
  return (d?.approximateGroup?.candidate ?? [])
    .filter((c: any) => c.rxcui && c.name && c.source === 'RXNORM')
    .map((c: any) => ({ rxcui: String(c.rxcui), name: String(c.name), score: Number(c.score) || 0 }))
    .filter((c: Candidate) => (seen.has(c.rxcui) ? false : (seen.add(c.rxcui), true)));
}

export async function properties(rxcui: string): Promise<Concept | null> {
  const d = await getJson(`${RXNAV}/rxcui/${rxcui}/properties.json`);
  const p = d?.properties;
  return p ? { rxcui: String(p.rxcui), name: String(p.name), tty: String(p.tty) } : null;
}

/** Related concepts of the given term types (IN, BN, SCD, SBD, ...), grouped by type. */
export async function related(rxcui: string, ttys: string[]): Promise<Record<string, Concept[]>> {
  const d = await getJson(`${RXNAV}/rxcui/${rxcui}/related.json?tty=${ttys.join('+')}`);
  const out: Record<string, Concept[]> = {};
  for (const g of d?.relatedGroup?.conceptGroup ?? [])
    out[g.tty] = (g.conceptProperties ?? []).map((p: any) => ({ rxcui: String(p.rxcui), name: String(p.name), tty: String(p.tty) }));
  return out;
}

/** National Drug Codes (package codes) for one SCD or SBD. */
export async function ndcs(rxcui: string): Promise<string[]> {
  const d = await getJson(`${RXNAV}/rxcui/${rxcui}/ndcs.json`);
  return d?.ndcGroup?.ndcList?.ndc ?? [];
}

/* --------------------------------- results --------------------------------- */

/** One exact product the person can pick: "atorvastatin 20 MG Oral Tablet". */
export type Product = {
  rxcui: string;
  name: string;
  /** "20 mg tablet": short, for chips. */
  short: string;
  strength?: number;
  unit?: string;
  form: string;
  /** mL in one pen or vial, when RxNorm names it ("3 ML ... Pen Injector"). */
  packMl?: number;
  /** Other RxNorm codes for the same strength and form (different pack sizes), tried for prices. */
  siblings: string[];
  /** The matching brand product at the same strength, when one exists. */
  brand?: { rxcui: string; name: string; brand: string };
};

export type GenericStatus = 'yes' | 'no' | 'unknown';

export type Med = {
  raw: string;
  /** The ingredient (generic) name, lower case: "atorvastatin". */
  ingredient: string;
  ingredientRxcui: string;
  /** Brand names RxNorm knows for this ingredient. */
  brands: string[];
  /** The brand the person typed, if they typed one ("Lipitor"). */
  typedBrand?: string;
  /** True when what they typed is already the generic name. */
  typedGeneric: boolean;
  /** Single-ingredient products, best match first. */
  products: Product[];
  /** The product that matches what was typed, when it's clear (strength and form). */
  chosen?: Product;
  /** Every single-ingredient generic product code, for the generic check. */
  allProducts: string[];
};

export type Normalized = { ok: true; med: Med } | { ok: false; reason: 'not-found'; suggestions: string[] } | { ok: false; reason: 'offline' };

const FORM_WORDS: Record<FormHint, RegExp> = {
  tablet: /tablet/i,
  capsule: /capsule/i,
  inhaler: /inhaler/i,
  solution: /oral (solution|suspension)|syrup/i,
  injection: /inject|pen|cartridge|prefilled/i,
  cream: /topical|cream|ointment|gel/i,
  patch: /transdermal|patch/i,
  drops: /ophthalmic|otic|drops/i,
};

/** "atorvastatin 20 MG Oral Tablet" → { strength: 20, unit: "mg", form: "Oral Tablet" }. */
export function splitSCD(name: string) {
  // Drop the brand tag and a leading pack size ("200 ACTUAT", "3 ML") before reading the strength.
  const clean = name.replace(/\s*\[[^\]]+\]\s*$/, '').replace(/^\d+(?:\.\d+)?\s*(ACTUAT|ML|HR|DAY)\s+/i, '');
  const m = clean.match(/(\d+(?:\.\d+)?)\s*(MG|MCG|UNT|ML|%|MEQ)(?:\/(\w+))?\s+([A-Za-z ]+)$/i);
  if (!m) return { strength: undefined, unit: undefined, per: undefined, form: clean };
  return { strength: Number(m[1]), unit: m[2].toLowerCase(), per: m[3]?.toLowerCase(), form: m[4].trim() };
}

const shortName = (name: string) => {
  const s = splitSCD(name);
  const form = s.form
    .replace(/\b(Oral|Topical|Ophthalmic|Inhalant|Injectable)\s+/gi, '')
    .replace(/Extended Release/i, 'ER')
    .replace(/Delayed Release/i, 'DR')
    .replace(/Metered Dose Inhaler/i, 'inhaler')
    .replace(/Dry Powder Inhaler/i, 'powder inhaler')
    .toLowerCase();
  if (s.strength == null) return form;
  const per = s.per ? `/${s.per === 'actuat' ? 'puff' : s.per}` : '';
  return `${s.strength} ${s.unit === 'unt' ? 'units' : s.unit}${per} ${form}`.trim();
};

/** Commonest forms first, so chips start with the likely one. */
const formRank = (name: string) =>
  (/extended|delayed|24 HR|12 HR/i.test(name) ? 0.5 : 0) +
  (/oral tablet$/i.test(name) ? 0 : /oral capsule$/i.test(name) ? 1 : /tablet|capsule/i.test(name) ? 2 : /metered dose inhaler/i.test(name) ? 3 : /inhal/i.test(name) ? 4 : /inject|pen/i.test(name) ? 5 : 6);

const singleIngredient = (c: Concept) => !/\s\/\s/.test(c.name.replace(/\[[^\]]+\]/, '')) && !/\{/.test(c.name);

const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};
/**
 * Is this candidate really what was typed? RxNav always offers something: "what is my health situation" came
 * back as the brand "My Way" (levonorgestrel), matched on the word "my". A real match shares a main word
 * (4+ letters, a typo or two allowed), or the typed text is a short name on its own ("HCTZ", "ASA").
 */
export function nameMatches(typed: string, candidate: string): boolean {
  const ws = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const a = ws(typed).filter((w) => !/^\d/.test(w));
  const b = ws(candidate);
  if (!a.length) return false;
  if (a.length === 1 && a[0].length <= 5) return true;
  if (b.join(' ').startsWith(a.join(' '))) return true;
  const near = (x: string, y: string) => x === y || (x.length >= 5 && y.length >= 5 && (editDistance(x, y) <= Math.max(1, Math.floor(Math.max(x.length, y.length) / 4)) || (x.length >= 6 && y.startsWith(x))));
  return a.some((x) => x.length >= 4 && b.some((y) => y.length >= 4 && near(x, y)));
}

/**
 * Turn what the person typed into an ingredient, its brands and its exact products.
 * Never throws: a network failure is `{ ok: false, reason: 'offline' }`.
 */
export async function normalize(raw: string): Promise<Normalized> {
  const p = parseMed(raw);
  if (!p.name) return { ok: false, reason: 'not-found', suggestions: [] };
  try {
    const real = (cs: Candidate[]) => cs.filter((c) => nameMatches(p.name, c.name));
    let cands = real(await approximate(p.term));
    if (!cands.length && p.term !== p.name) cands = real(await approximate(p.name));
    if (!cands.length) return { ok: false, reason: 'not-found', suggestions: [] };

    // Some candidates are retired concepts with no properties; take the first live one.
    let concept: Concept | null = null;
    for (const c of cands.slice(0, 4)) if ((concept = await properties(c.rxcui))) break;
    if (!concept) return { ok: false, reason: 'not-found', suggestions: [] };

    // Ingredient: the concept itself, or its related IN (combination products give several; keep the first).
    let ing: Concept | undefined = concept.tty === 'IN' ? concept : undefined;
    let typedBrand: string | undefined;
    if (!ing) {
      const rel = await related(concept.rxcui, ['IN', 'BN']);
      const ins = rel.IN ?? [];
      ing = ins.length === 1 ? ins[0] : ins.find((i) => p.name.includes(i.name.toLowerCase())) ?? ins[0];
      if (concept.tty === 'BN') typedBrand = concept.name;
      else if (/^(SBD|SBDC|SBDF|SBDG)$/.test(concept.tty)) typedBrand = rel.BN?.[0]?.name;
    }
    if (!ing) return { ok: false, reason: 'not-found', suggestions: cands.slice(0, 3).map((c) => c.name) };

    const rel = await related(ing.rxcui, ['BN', 'SCD', 'SBD']);
    const scds = (rel.SCD ?? []).filter(singleIngredient);
    const sbds = (rel.SBD ?? []).filter(singleIngredient);
    const products: Product[] = scds
      .map((c) => {
        const s = splitSCD(c.name);
        // Brand product at the same strength and form ("... Oral Tablet [Lipitor]"), preferring the typed brand.
        const brandsHere = sbds.filter((b) => b.name.replace(/\s*\[[^\]]+\]\s*$/, '').toLowerCase() === c.name.toLowerCase());
        const b = brandsHere.find((x) => typedBrand && x.name.toLowerCase().includes(`[${typedBrand.toLowerCase()}]`)) ?? brandsHere[0];
        return {
          rxcui: c.rxcui,
          siblings: [] as string[],
          name: c.name,
          short: shortName(c.name),
          strength: s.strength,
          unit: s.unit,
          form: s.form,
          packMl: Number(c.name.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*ML\s+(?!.*\d+(?:\.\d+)?\s*ML\s)/i)?.[1]) || undefined,
          brand: b ? { rxcui: b.rxcui, name: b.name, brand: b.name.match(/\[([^\]]+)\]/)?.[1] ?? '' } : undefined,
        };
      })
      .sort((a, b) => formRank(a.name) - formRank(b.name) || (a.strength ?? 0) - (b.strength ?? 0) || a.name.length - b.name.length)
      // One chip per strength and form ("0.09 mg/puff inhaler" has several pack sizes); the rest become siblings.
      .filter((x, i, all) => {
        const first = all.findIndex((y) => y.short === x.short);
        if (first !== i) all[first].siblings.push(x.rxcui);
        return first === i;
      });

    // Pick the product that matches the typed strength and form, when only one does.
    let fits = products;
    if (p.form) fits = fits.filter((x) => FORM_WORDS[p.form!].test(x.name));
    if (p.strength != null) fits = fits.filter((x) => x.strength === p.strength);
    if (p.form === 'inhaler' && fits.some((x) => /metered dose/i.test(x.name))) fits = fits.filter((x) => /metered dose/i.test(x.name));
    if (p.slow) fits = fits.filter((x) => /extended|delayed|24 hr|12 hr/i.test(x.name));
    else if (p.strength != null) {
      const quick = fits.filter((x) => !/extended|delayed|24 hr|12 hr/i.test(x.name));
      if (quick.length) fits = quick;
    }
    if (p.strength != null && !p.form && fits.length > 1) {
      const oral = fits.filter((x) => /^oral (tablet|capsule)$/i.test(x.form));
      if (oral.length) fits = oral;
    }
    const narrowed = p.strength != null || p.form || p.slow;
    const chosen = narrowed && fits.length === 1 ? fits[0] : p.strength != null && fits.length ? fits[0] : undefined;
    // With only a form ("albuterol inhaler"), show the matching products first.
    const ordered = narrowed && fits.length ? [...fits, ...products.filter((x) => !fits.includes(x))] : products;

    const ingredient = ing.name.toLowerCase();
    return {
      ok: true,
      med: {
        raw: p.raw,
        ingredient,
        ingredientRxcui: ing.rxcui,
        brands: (rel.BN ?? []).map((b) => b.name),
        typedBrand,
        typedGeneric: !typedBrand && p.name.includes(ingredient),
        products: ordered,
        chosen,
        allProducts: scds.map((x) => x.rxcui),
      },
    };
  } catch (e) {
    if (e instanceof LookupError) return { ok: false, reason: 'offline' };
    return { ok: false, reason: 'offline' };
  }
}

/* ------------------------------ generic status ----------------------------- */

export type Generic = {
  status: GenericStatus;
  /** True for biologics like insulin: no ordinary generics, but biosimilars may exist. */
  biologic?: boolean;
};

/**
 * Is a generic sold for this medicine (any strength)? Pass `Med.allProducts`. Three answers, never a guess:
 * - 'yes': openFDA lists an ANDA (generic) or authorized generic for one of the products.
 * - 'no': both lookups worked and only brand (NDA) listings came back.
 * - 'unknown': anything else (offline, rate limit, no listings).
 */
export async function genericStatus(rxcuis: string[]): Promise<Generic> {
  const ids = rxcuis.slice(0, 40).map((id) => `"${id}"`);
  if (!ids.length) return { status: 'unknown' };
  const url = `${FDA}/ndc.json?search=openfda.rxcui:(${encodeURIComponent(ids.join(' '))})&count=marketing_category`;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT);
    const res = await fetch(url, { signal: ctl.signal }).finally(() => clearTimeout(timer));
    if (res.status === 404) return { status: 'unknown' }; // no listings at all: we can't say
    if (!res.ok) return { status: 'unknown' };
    const terms: string[] = ((await res.json())?.results ?? []).map((r: any) => String(r.term).toUpperCase());
    if (terms.some((t) => t === 'ANDA' || t.includes('AUTHORIZED') )) return { status: 'yes' };
    if (terms.some((t) => t === 'BLA')) return { status: 'unknown', biologic: true };
    if (terms.length && terms.every((t) => t === 'NDA')) return { status: 'no' };
    return { status: 'unknown' };
  } catch {
    return { status: 'unknown' };
  }
}

/** Narrow-therapeutic-index medicines: switching makers may need a blood test (clinical.md). */
export const NTI = ['levothyroxine', 'warfarin', 'phenytoin', 'lithium', 'tacrolimus', 'carbamazepine', 'digoxin', 'cyclosporine', 'valproic acid'];
export const isNTI = (ingredient: string) => NTI.some((n) => ingredient.toLowerCase().includes(n));
