/**
 * An honest "fair price" anchor for a medicine, from NADAC: what US pharmacies pay to buy it
 * (CMS National Average Drug Acquisition Cost, public, updated weekly on data.medicaid.gov).
 *
 * It is not a quote. We show "Pharmacies pay about $X; a fair cash price is about $Y–$Z",
 * using the rule in FAIR_RULE, and link to outside sites for real quotes.
 * Only package codes (NDCs) are sent, nothing about the person. Results are cached on the phone with their date.
 */
import { ndcs, type Product } from './rx';
import { fmtMoney } from '@/lib/format';

/** NADAC 2026 dataset on data.medicaid.gov (checked live 2026-12-12; last modified 2026-12-07). */
export const NADAC_DATASET = 'fbb83258-11c7-47f5-8b18-5f8e79f7e704';
const QUERY = `https://data.medicaid.gov/api/1/datastore/query/${NADAC_DATASET}/0`;
const TIMEOUT = 15_000;

/**
 * Fair cash price rule, written so people (and reviewers) can check it:
 * low  = what pharmacies pay + 15% + a $5 pharmacy fee (close to Cost Plus Drugs' public formula),
 * high = what pharmacies pay + 50% + a $12 pharmacy fee (a generous retail margin).
 * Conservative on purpose: a price inside this range is fair, not a rip-off.
 */
export const FAIR_RULE = { lowMarkup: 0.15, lowFee: 5, highMarkup: 0.5, highFee: 12 };

export const fairRange = (cost: number) => ({
  low: Math.round(cost * (1 + FAIR_RULE.lowMarkup) + FAIR_RULE.lowFee),
  high: Math.round(cost * (1 + FAIR_RULE.highMarkup) + FAIR_RULE.highFee),
});

export type UnitPrice = {
  /** Median NADAC per unit across the product's package codes. */
  perUnit: number;
  /** "EA" (each pill), "ML" or "GM". */
  unit: string;
  /** NADAC's own description, e.g. "ATORVASTATIN 20 MG TABLET". */
  description: string;
  /** "G" generic or "B" brand, as NADAC classifies it. */
  kind: string;
  /** The NADAC week these prices are from (YYYY-MM-DD). */
  asOf: string;
  /** When this phone fetched it (ms). */
  fetchedAt: number;
};

async function post(body: object): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(QUERY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!res.ok) throw new Error(`NADAC ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

let latestWeek: { date: string; at: number } | null = null;

/** The newest NADAC week in the dataset. */
export async function latestAsOf(): Promise<string> {
  if (latestWeek && Date.now() - latestWeek.at < 6 * 3_600_000) return latestWeek.date;
  const d = await post({ limit: 1, properties: ['as_of_date'], sorts: [{ property: 'as_of_date', order: 'desc' }], count: false, schema: false });
  const date = String(d?.results?.[0]?.as_of_date ?? '');
  if (!date) throw new Error('NADAC: no date');
  latestWeek = { date, at: Date.now() };
  return date;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** NADAC for one exact product (SCD or SBD rxcui). null when NADAC has no price for it. Throws when offline. */
export async function fetchUnitPrice(rxcui: string): Promise<UnitPrice | null> {
  const codes = (await ndcs(rxcui)).slice(0, 500);
  if (!codes.length) return null;
  const asOf = await latestAsOf();
  const d = await post({
    limit: 500,
    properties: ['ndc', 'ndc_description', 'nadac_per_unit', 'pricing_unit', 'classification_for_rate_setting'],
    conditions: [
      { property: 'ndc', value: codes, operator: 'in' },
      { property: 'as_of_date', value: asOf, operator: '=' },
    ],
    count: false,
    schema: false,
  });
  const rows: any[] = d?.results ?? [];
  if (!rows.length) return null;
  // Use the most common pricing unit, then the median price, so one odd package can't skew it.
  const units = rows.reduce<Record<string, number>>((a, r) => ((a[r.pricing_unit] = (a[r.pricing_unit] ?? 0) + 1), a), {});
  const unit = Object.keys(units).sort((a, b) => units[b] - units[a])[0];
  const same = rows.filter((r) => r.pricing_unit === unit);
  const vals = same.map((r) => Number(r.nadac_per_unit)).filter((n) => Number.isFinite(n) && n > 0);
  if (!vals.length) return null;
  return {
    perUnit: median(vals),
    unit,
    description: String(same[0].ndc_description ?? ''),
    kind: String(same[0].classification_for_rate_setting ?? ''),
    asOf,
    fetchedAt: Date.now(),
  };
}

/* ---------------------------- the price card data --------------------------- */

export type PriceCard = {
  product: Product;
  qty: number;
  generic?: UnitPrice | null;
  brand?: UnitPrice | null;
  /** Pharmacy cost for `qty` units, and the fair cash range, when priced per pill. */
  genericCost?: number;
  genericFair?: { low: number; high: number };
  brandCost?: number;
  brandFair?: { low: number; high: number };
  /** True when NADAC prices this by mL or gram (inhalers, insulin, liquids): no "30 pills" math. */
  perVolume: boolean;
  /** True for one whole item (an inhaler, a pen) instead of pills: the numbers are for one. */
  perPack: boolean;
  asOf?: string;
};

/** Optional phone cache (AsyncStorage-like). Set by the app; plain Node runs without it. */
type Store = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
let store: Store | null = null;
export function setPriceStore(s: Store) {
  store = s;
}

const CACHE = 'hsl-nadac-v1';
const WEEK = 7 * 86_400_000;
let mem: Record<string, UnitPrice | null> | null = null;

async function cacheRead(): Promise<Record<string, UnitPrice | null>> {
  if (mem) return mem;
  try {
    mem = JSON.parse((await store?.getItem(CACHE)) ?? '{}') ?? {};
  } catch {
    mem = {};
  }
  return mem!;
}

/** NADAC for a product, from the phone cache when it's under a week old. */
export async function unitPrice(rxcui: string): Promise<UnitPrice | null> {
  const c = await cacheRead();
  const hit = c[rxcui];
  if (hit && Date.now() - hit.fetchedAt < WEEK) return hit;
  try {
    const fresh = await fetchUnitPrice(rxcui);
    c[rxcui] = fresh;
    store?.setItem(CACHE, JSON.stringify(c)).catch(() => {});
    return fresh;
  } catch (e) {
    if (hit) return hit; // offline: an older dated price is better than none (the date is shown)
    throw e;
  }
}

/** Prices for one product (and its brand twin), for `qty` pills. Throws only when offline with nothing cached. */
export async function priceCard(product: Product, qty = 30): Promise<PriceCard> {
  // Try the product, then the same strength in other pack sizes, until NADAC has a price.
  const firstPrice = async () => {
    for (const id of [product.rxcui, ...(product.siblings ?? [])].slice(0, 6)) {
      const p = await unitPrice(id);
      if (p) return p;
    }
    return null;
  };
  const [generic, brand] = await Promise.all([firstPrice(), product.brand ? unitPrice(product.brand.rxcui).catch(() => null) : Promise.resolve(null)]);
  const pill = /tablet|capsule/i.test(product.form);
  const n = pill ? qty : 1; // "each" for an inhaler or pen means one whole item
  // Units in one thing we can price: pills (EA), or the mL in one pen or vial when RxNorm names it.
  const units = (u: UnitPrice) => (u.unit === 'EA' ? n : u.unit === 'ML' && !pill && product.packMl ? product.packMl : 0);
  const perVolume = !!generic && !units(generic);
  const card: PriceCard = { product, qty: n, generic, brand, perVolume, perPack: !pill, asOf: generic?.asOf ?? brand?.asOf };
  if (generic && units(generic)) {
    card.genericCost = generic.perUnit * units(generic);
    card.genericFair = fairRange(card.genericCost);
  }
  if (brand && units(brand)) {
    card.brandCost = brand.perUnit * units(brand);
    card.brandFair = fairRange(card.brandCost);
  }
  return card;
}

/* ------------------------------ outside sites ------------------------------ */

const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** GoodRx page for the drug, with strength and quantity when we know them (format checked 2026-12). */
export function goodRxUrl(ingredient: string, p?: Product, qty = 30) {
  const base = `https://www.goodrx.com/${slug(ingredient)}`;
  const form = p ? (/capsule/i.test(p.form) ? 'capsule' : /tablet/i.test(p.form) ? 'tablet' : '') : '';
  // Only pills get dosage and quantity; GoodRx picks its own default for inhalers, pens and liquids.
  if (!p?.strength || !p.unit || !form) return base;
  return `${base}?dosage=${encodeURIComponent(`${p.strength}${p.unit}`)}&form=${form}&quantity=${qty}`;
}

/** Cost Plus Drugs search for the drug. */
export const costPlusUrl = (ingredient: string) => `https://costplusdrugs.com/medications/?query=${encodeURIComponent(ingredient)}`;

/** "$0.85", "$6", "$663". Cents only under $10 and only when there are some. */
/** Dollars in the app's language ("$4.50", "$1,200"; "1 200 $US" in French). See format.ts. */
export const money = (n: number) => fmtMoney(n);
