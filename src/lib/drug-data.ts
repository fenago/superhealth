/**
 * Bundled medicine price and supply data (build 30, rows 1, 4 and 5 of docs/build-30-api-plan.md).
 *
 * Three whole public lists ship inside the app and are matched on the phone, so a price or a
 * shortage check works offline and sends nothing about the person or their medicines:
 *
 * - Cost Plus Drugs price list (`GET https://api.costplusdrugs.com/pricelist/cpd`, official, no key).
 * - NADAC, what US pharmacies pay (CMS, data.medicaid.gov), one row per product description.
 * - FDA drug shortages (openFDA `drug/shortages`), current shortages only.
 *
 * The phone refreshes each list as a whole (Cost Plus and NADAC weekly, shortages daily; see
 * drug-refresh.ts). The same `compact*` functions are used by the build scripts in scripts/fetch-*.ts,
 * so the bundled snapshot and a phone refresh always have the same shape.
 *
 * Pure TypeScript (no React Native), so `bun scripts/build30-prices-selftest.ts` can test it.
 */
import costplusBundled from '@/data/costplus-prices.json';
import nadacBundled from '@/data/nadac-prices.json';
import shortagesBundled from '@/data/drug-shortages.json';
import { fairRange, FAIR_RULE } from '@/lib/prices';

/* ------------------------------ shared shapes ------------------------------ */

/** Every table carries where it came from and when, so the app and the AI can cite it. */
export type Source = {
  /** "Cost Plus Drugs", "NADAC (CMS)", "FDA drug shortages". */
  source: string;
  /** Where the list was downloaded from. */
  url: string;
  /** The date the source says the data is for (YYYY-MM-DD), or the download date when it has none. */
  asOf: string;
  /** When the list was downloaded (YYYY-MM-DD). */
  fetched: string;
};

/**
 * Cost Plus row: [name, strength, form, unit, rxcui, perUnit, packLabel, packPrice, flags, slug, fee, shipping].
 * flags: 1 = in stock, 2 = brand. slug is the product page path under costplusdrugs.com/medications/.
 */
export type CpdRow = [string, string, string, string, string, number, string, number, number, string, number, number];
export type CpdTable = Source & { rows: CpdRow[] };

/** NADAC row: [description, perUnit, unit ("EA" | "ML" | "GM"), kind ("G" generic | "B" brand)]. */
export type NadacRow = [string, number, string, string];
export type NadacTable = Source & { rows: NadacRow[] };

/** Shortage row: [name, ingredients (lower case, "|" separated), availability, updated (YYYY-MM-DD), forms]. */
export type ShortageRow = [string, string, string, string, string];
export type ShortageTable = Source & { rows: ShortageRow[] };

export const COSTPLUS_LIST_URL = 'https://api.costplusdrugs.com/pricelist/cpd';
export const SHORTAGES_URL = 'https://api.fda.gov/drug/shortages.json';
export const SHORTAGES_PAGE = 'https://dps.fda.gov/drugshortages';

/* ------------------------------ tables in use ------------------------------ */

// The bundled snapshots; a newer whole-list download (drug-refresh.ts) replaces them in memory.
let cpd = costplusBundled as unknown as CpdTable;
let nadac = nadacBundled as unknown as NadacTable;
let shortages = shortagesBundled as unknown as ShortageTable;

export const costPlusTable = () => cpd;
export const nadacTable = () => nadac;
export const shortageTable = () => shortages;

const newer = (a: Source, b: Source) => a.asOf > b.asOf || (a.asOf === b.asOf && a.fetched >= b.fetched);

/** Use a refreshed table, but only when it's valid and not older than what we have. Returns true when used. */
export function adoptTable(kind: 'costplus' | 'nadac' | 'shortages', t: unknown): boolean {
  const ok = !!t && typeof t === 'object' && Array.isArray((t as any).rows) && typeof (t as any).asOf === 'string';
  if (!ok) return false;
  const table = t as Source & { rows: unknown[] };
  // A list that suddenly lost most of its rows is a bad download, not a real change.
  const min = { costplus: 500, nadac: 2000, shortages: 20 }[kind];
  if (table.rows.length < min) return false;
  if (kind === 'costplus' && newer(table, cpd)) return (cpd = table as CpdTable), true;
  if (kind === 'nadac' && newer(table, nadac)) return (nadac = table as NadacTable), true;
  if (kind === 'shortages' && newer(table, shortages)) return (shortages = table as ShortageTable), true;
  return false;
}

const today = () => new Date().toISOString().slice(0, 10);

/* ------------------------------ reading a typed medicine ------------------------------ */

export type MedQuery = {
  /** Lower-case name without the strength: "metformin". */
  name: string;
  /** Normalized strength, "500mg", "12.5mg", "90mcg". */
  strength?: string;
  /** Extended or delayed release. */
  slow: boolean;
  /** "tablet" | "capsule" | undefined. */
  pill?: 'tablet' | 'capsule';
};

const SLOW = /\b(er|xl|sr|dr|xr|ec|cr|la|24 ?hr?|12 ?hr?)\b|extended|delayed|release/i;
/** The plain number+unit form we compare on: "500 MG" → "500mg", "0.1 mg" → "0.1mg", "90 MCG" → "90mcg". */
export const normStrength = (s: string) =>
  s
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/\s+/g, '')
    .replace(/(\d)\.0+(?=[a-z])/g, '$1')
    .replace(/^0+(?=\d)/, '');

/** "Metformin ER 500 mg twice a day" → { name: "metformin", strength: "500mg", slow: true }. */
export function parseMed(raw: string, strength?: string): MedQuery {
  const s = ` ${raw.toLowerCase().replace(/[()]/g, ' ').replace(/(\d),(\d{3})/g, '$1$2')} `;
  const m = /(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|units?|%)\b/.exec(strength ? ` ${strength.toLowerCase().replace(/(\d),(\d{3})/g, '$1$2')} ` : s);
  const pill = /capsule|\bcap\b/.test(s) ? 'capsule' : /tablet|\btab\b/.test(s) ? 'tablet' : undefined;
  const name = s
    .replace(/\d.*$/, '')
    .replace(SLOW, ' ')
    .replace(/\b(tablets?|capsules?|tabs?|caps?|hcl|hydrochloride|sodium|potassium|calcium)\b/g, ' ')
    .replace(/[^a-z\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { name, strength: m ? normStrength(`${m[1]}${m[2]}`) : undefined, slow: SLOW.test(s), pill };
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9.\s-]/g, ' ').split(/\s+/).filter(Boolean);
/** Salt and filler words that don't change which medicine it is. */
const SALT = new Set(['hcl', 'hydrochloride', 'sodium', 'potassium', 'calcium', 'magnesium', 'besylate', 'maleate', 'mesylate', 'succinate', 'tartrate', 'citrate', 'sulfate', 'phosphate', 'acetate', 'bromide', 'fumarate', 'hyclate', 'monohydrate', 'dihydrate', 'trihydrate', 'disodium', 'propionate', 'hbr', 'dr', 'er', 'v']);
const core = (s: string) => words(s).filter((w) => !SALT.has(w) && !/^\d/.test(w)).join(' ');

/* ------------------------------ 1. Cost Plus Drugs ------------------------------ */

/** Turn the full Cost Plus API list into the compact table we bundle and store. */
export function compactCostPlus(items: any[], fetched = today()): CpdTable {
  const rows: CpdRow[] = [];
  for (const i of items) {
    const ch = i?.cpd_channel ?? {};
    const per = Number(ch.price_per_unit);
    const url = String(i?.url ?? '');
    const slug = /\/medications\/([^?#]+?)\/?(?:[?#]|$)/.exec(url)?.[1] ?? '';
    if (!i?.medication_name || !Number.isFinite(per) || per <= 0 || !slug) continue;
    const flags = (ch.in_stock === false ? 0 : 1) | (/^brand/i.test(String(i.brand_generic ?? '')) ? 2 : 0);
    rows.push([
      String(i.medication_name),
      String(i.strength ?? ''),
      String(i.form ?? ''),
      String(i.unit ?? ''),
      String(i.rxnorm_id ?? ''),
      Math.round(per * 100000) / 100000,
      String(i.sample_volume ?? ch.sample_pack_size ?? ''),
      Number(ch.sample_pack_price) || 0,
      flags,
      slug,
      Number(ch.cash_dispensing_fee ?? 5),
      Number(ch.cash_shipping_cost ?? 5.25),
    ]);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  return { source: 'Cost Plus Drugs', url: COSTPLUS_LIST_URL, asOf: fetched, fetched, rows };
}

export type CostPlusItem = {
  name: string;
  strength: string;
  form: string;
  unit: string;
  rxcui: string;
  perUnit: number;
  packLabel: string;
  packPrice: number;
  inStock: boolean;
  brand: boolean;
  url: string;
  fee: number;
  shipping: number;
};

const item = (r: CpdRow): CostPlusItem => ({
  name: r[0],
  strength: r[1],
  form: r[2],
  unit: r[3],
  rxcui: r[4],
  perUnit: r[5],
  packLabel: r[6],
  packPrice: r[7],
  inStock: (r[8] & 1) === 1,
  brand: (r[8] & 2) === 2,
  url: `https://www.costplusdrugs.com/medications/${r[9]}/?utm_source=api&utm_content=pricing-api`,
  fee: r[10],
  shipping: r[11],
});

const isPillForm = (form: string) => /tablet|capsule/i.test(form);

/** Every Cost Plus item for a medicine name (generic first), optionally one strength. */
export function costPlusItems(q: MedQuery): CostPlusItem[] {
  const want = core(q.name);
  if (!want) return [];
  const combo = /[/-]/.test(q.name);
  const out = cpd.rows
    .filter((r) => {
      // "Lisinopril / HCTZ" is a different medicine from lisinopril.
      if (!combo && /\//.test(r[0])) return false;
      const c = core(r[0]);
      return c === want || c.startsWith(`${want} `);
    })
    .map(item);
  return out
    .filter((x) => !q.strength || normStrength(x.strength) === q.strength)
    .filter((x) => SLOW.test(`${x.name} ${x.form}`) === q.slow)
    .filter((x) => !q.pill || !isPillForm(x.form) || new RegExp(q.pill, 'i').test(x.form))
    .sort((a, b) => Number(a.brand) - Number(b.brand) || Number(b.inStock) - Number(a.inStock) || a.perUnit - b.perUnit);
}

export type CostPlusQuote = {
  item: CostPlusItem;
  /** Pills priced for `qty`; other forms priced for one pack (packLabel). */
  qty: number | null;
  drug: number;
  total: number;
};

/** What Cost Plus charges, mailed: drug + their pharmacy fee + standard shipping. Pills for `qty`, else one pack. */
export function costPlusQuote(x: CostPlusItem, qty = 30): CostPlusQuote | null {
  const pill = x.unit.toLowerCase() === 'ea' && isPillForm(x.form);
  const drug = pill ? x.perUnit * qty : x.packPrice;
  if (!(drug > 0)) return null;
  return { item: x, qty: pill ? qty : null, drug: Math.round(drug * 100) / 100, total: Math.round((drug + x.fee + x.shipping) * 100) / 100 };
}

/* ------------------------------ 4. NADAC fair price ------------------------------ */

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** One week of NADAC rows (one per package code) → one row per product description, median price. */
export function compactNadac(rows: any[], asOf: string, url: string, fetched = today()): NadacTable {
  const by = new Map<string, { vals: number[]; unit: string; kind: string }>();
  for (const r of rows) {
    const d = String(r?.ndc_description ?? '').trim().replace(/\s+/g, ' ');
    const v = Number(r?.nadac_per_unit);
    if (!d || !Number.isFinite(v) || v <= 0) continue;
    const key = `${d}|${r.pricing_unit}`;
    const g = by.get(key) ?? { vals: [], unit: String(r.pricing_unit ?? ''), kind: String(r.classification_for_rate_setting ?? '').slice(0, 1) };
    g.vals.push(v);
    by.set(key, g);
  }
  const out: NadacRow[] = [];
  for (const [key, g] of by) out.push([key.split('|')[0], Math.round(median(g.vals) * 100000) / 100000, g.unit, g.kind]);
  out.sort((a, b) => a[0].localeCompare(b[0]));
  return { source: 'NADAC (CMS)', url, asOf, fetched, rows: out };
}

/** NADAC writes pill forms many ways: TABLET, TAB, OSM-TAB, GASTR-TB, CAPSULE, CAP, DR CAP. */
const PILL_DESC = /(TAB|\bTB\b|-TB\b|CAP)/i;

export type NadacMatch = { description: string; perUnit: number; unit: string; generic: boolean };

/** NADAC for a medicine and strength, generic first. Needs a strength: without one we can't be fair about it. */
export function nadacFor(q: MedQuery): NadacMatch | null {
  const want = core(q.name);
  if (!want || !q.strength) return null;
  const num = /^([\d.]+)([a-z%]+)/.exec(q.strength);
  if (!num) return null;
  const strengthRe = new RegExp(`(^|[\\s/-])${num[1].replace('.', '\\.')} ?${num[2]}\\b`, 'i');
  const hits = nadac.rows.filter((r) => {
    const d = r[0].replace(/(\d),(\d{3})/g, '$1$2'); // "1,000 MG" → "1000 MG"
    // Pills only: a "2.5 MG" vial or syrup isn't priced per pill.
    if (!PILL_DESC.test(d)) return false;
    // The name, without salt words, must be what the description starts with ("LOSARTAN-HCTZ" is another medicine).
    const c = core(d);
    if (!(c === want || c.startsWith(`${want} `))) return false;
    if (!strengthRe.test(d)) return false;
    if (SLOW.test(d) !== q.slow) return false;
    if (q.pill === 'capsule') return /\bCAP/i.test(d);
    if (q.pill === 'tablet') return !/\bCAP/i.test(d);
    return true;
  });
  if (!hits.length) return null;
  hits.sort((a, b) => (a[3] === 'G' ? 0 : 1) - (b[3] === 'G' ? 0 : 1) || a[1] - b[1]);
  const h = hits[0];
  return { description: h[0], perUnit: h[1], unit: h[2], generic: h[3] === 'G' };
}

export type FairPrice = {
  description: string;
  /** What pharmacies pay for `qty` (pills), or per unit when it's not a pill. */
  pharmacyPays: number;
  qty: number;
  unit: string;
  fair: { low: number; high: number };
  charged?: number;
  /** How the charged price compares with the fair range. */
  verdict?: 'fair' | 'low' | 'high' | 'very_high';
  /** charged ÷ fair high, rounded to one decimal, when charged is above the range. */
  timesFair?: number;
  rule: typeof FAIR_RULE;
} & Pick<Source, 'source' | 'asOf' | 'url'>;

/** The `fair_price` check: what pharmacies pay, the fair cash range, and whether a charged price is fair. */
export function fairPrice(name: string, strength?: string, qty = 30, charged?: number): FairPrice | null {
  const q = parseMed(name, strength);
  const m = nadacFor(q);
  if (!m || m.unit !== 'EA') return null; // per-pill only: mL and grams need the pack size, which a receipt rarely has
  const pays = Math.round(m.perUnit * qty * 100) / 100;
  const fair = fairRange(pays);
  const out: FairPrice = { description: m.description, pharmacyPays: pays, qty, unit: m.unit, fair, rule: FAIR_RULE, source: nadac.source, asOf: nadac.asOf, url: nadac.url };
  if (typeof charged === 'number' && charged > 0) {
    out.charged = charged;
    out.verdict = charged < pays ? 'low' : charged <= fair.high ? 'fair' : charged <= fair.high * 2 ? 'high' : 'very_high';
    if (charged > fair.high) out.timesFair = Math.round((charged / Math.max(fair.high, 1)) * 10) / 10;
  }
  return out;
}

/* ------------------------------ 5. FDA drug shortages ------------------------------ */

const usDate = (s: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s ?? '');
  return m ? `${m[3]}-${m[1]}-${m[2]}` : '';
};
const WORST = ['Unavailable', 'Limited Availability', 'Available'];
const rank = (a: string) => {
  const i = WORST.findIndex((w) => a.startsWith(w));
  return i < 0 ? WORST.length : i;
};

/** openFDA shortage records (one per package) → one row per medicine, current shortages only. */
export function compactShortages(records: any[], lastUpdated: string, fetched = today()): ShortageTable {
  const by = new Map<string, { name: string; ing: Set<string>; avail: string; updated: string; forms: Set<string> }>();
  for (const r of records) {
    if (r?.status !== 'Current') continue;
    const name = String(r.generic_name ?? '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const g = by.get(key) ?? { name, ing: new Set<string>(), avail: '', updated: '', forms: new Set<string>() };
    // Single ingredients only; long "a, b, and c" mixes never match one medicine anyway.
    for (const s of [...(r.openfda?.substance_name ?? []), ...(r.openfda?.generic_name ?? [])]) if (!/,| and /.test(String(s))) g.ing.add(String(s).toLowerCase());
    if (!g.ing.size) g.ing.add(core(name.split(/\s\d/)[0]));
    const a = String(r.availability ?? '');
    if (a && (!g.avail || rank(a) < rank(g.avail))) g.avail = a;
    const u = usDate(r.update_date);
    if (u > g.updated) g.updated = u;
    if (r.dosage_form) g.forms.add(String(r.dosage_form));
    by.set(key, g);
  }
  const rows: ShortageRow[] = [...by.values()].map((g) => [g.name, [...g.ing].join('|'), g.avail, g.updated, [...g.forms].join(', ')]);
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  return { source: 'FDA drug shortages', url: SHORTAGES_URL, asOf: lastUpdated || fetched, fetched, rows };
}

export type Shortage = {
  name: string;
  /** "Unavailable", "Limited Availability", "Available" (some versions still available) or "". */
  availability: string;
  /** Some of it is hard to get (not just listed). */
  limited: boolean;
  updated: string;
  forms: string;
};

const INJECTABLE = /inject|irrigant|kit|powder, for solution|concentrate/i;

/**
 * Is this medicine on the FDA's current shortage list? Matched on the phone by name. Combination
 * products ("Quinapril/Hydrochlorothiazide") only match a combination, and hospital-only forms
 * (injections) don't warn someone whose medicine is a pill, unless they said it's a shot or pen.
 */
export function shortageFor(raw: string): Shortage[] {
  const q = parseMed(raw);
  const want = core(q.name);
  if (!want || want.length < 3) return [];
  const combo = /[/,]|-/.test(want);
  const pillish = !!q.pill || (!!q.strength && /(mg|mcg)$/.test(q.strength) && !/\bml\b|solution|liquid|syrup|patch|cream|inhal/i.test(raw));
  const shot = /inject|\bpen\b|vial|\bshot\b|syringe/i.test(raw);
  // Sold as a pill or inhaler too? Then a shortage of the injection isn't about them.
  const notShot = (x: CostPlusItem) => !/inject|\bpen|vial|syringe|auto-?injector/i.test(`${x.form} ${x.unit} ${x.name}`);
  const hasOther = [...costPlusItems({ name: q.name, slow: q.slow }), ...costPlusItems({ name: q.name, slow: !q.slow })].some(notShot);
  const hits = shortages.rows.filter((r) => {
    if (/[/,]/.test(r[0]) !== combo) return false;
    const n = core(r[0]);
    if (!(n === want || n.startsWith(`${want} `))) return false;
    if (INJECTABLE.test(r[4]) && !shot && hasOther) return false;
    // A pill-taker isn't affected by a shortage of the liquid or the patch, and the other way round.
    if (pillish && !/tablet|capsule/i.test(r[4])) return false;
    return true;
  });
  return hits.map((r) => ({ name: r[0], availability: r[2], limited: /unavailable|limited/i.test(r[2]), updated: r[3], forms: r[4] }));
}

/* ------------------------------ AI tool results ------------------------------ */

/** "Cost Plus Drugs, list of 2026-12-13": the citation that rides on every tool result. */
export const cite = (s: Pick<Source, 'source' | 'asOf'>) => `${s.source}, ${s.asOf}`;
