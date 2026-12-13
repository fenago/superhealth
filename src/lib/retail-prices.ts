/**
 * Real retail prices we are allowed to show, and links for the ones we aren't (B-021).
 * Research and terms: docs/medicine-price-sources.md.
 *
 * - Cost Plus Drugs: their official pricing API (no key, https://mccpdc-llc.github.io/pricing-api-documentation/).
 *   Called straight from the phone with only the medicine name. Shown only on an exact match
 *   (same RxNorm code, or same name, strength and pill form), never guessed.
 * - Store low-price generic list (Walmart, bundled below, with its effective date). "Check with the store".
 * - GoodRx, SingleCare, Amazon Pharmacy: no public price API without a signed agreement, so we only
 *   open their own search pages. We never show their prices as ours.
 */
import { costPlusItems, costPlusTable, parseMed, type CostPlusItem } from './drug-data';
import type { Product } from './rx';

const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ------------------------------ Cost Plus Drugs ------------------------------ */

const CPD_SEARCH = 'https://api.costplusdrugs.com/pricelist/cpd/search';
const TIMEOUT = 12_000;

export type CostPlusPrice = {
  name: string;
  /** "20mg". */
  strength: string;
  form: string;
  /** Their product page (from the API). */
  url: string;
  /** Present only for pills with a listed price. */
  perUnit?: number;
  fee: number;
  shipping: number;
  inStock: boolean;
};

type CpdItem = {
  medication_name?: string;
  brand_generic?: string;
  form?: string;
  strength?: string;
  unit?: string;
  rxnorm_id?: string;
  url?: string;
  cpd_channel?: { price_per_unit?: number | null; cash_dispensing_fee?: number; cash_shipping_cost?: number; in_stock?: boolean | null };
};

const mem = new Map<string, { at: number; items: CpdItem[] }>();

async function cpdSearch(term: string): Promise<CpdItem[]> {
  const key = term.toLowerCase();
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.items;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(`${CPD_SEARCH}?term=${encodeURIComponent(term)}`, { signal: ctl.signal });
    if (!res.ok) throw new Error(`Cost Plus ${res.status}`);
    const items = ((await res.json()) ?? []) as CpdItem[];
    mem.set(key, { at: Date.now(), items: Array.isArray(items) ? items : [] });
    return mem.get(key)!.items;
  } finally {
    clearTimeout(timer);
  }
}

const norm = (s?: string) => (s ?? '').toLowerCase().replace(/\s+/g, '');
const isPill = (s?: string) => /tablet|capsule/i.test(s ?? '');
/** Extended or delayed release: a different product from the plain pill, priced differently. */
const slow = (s?: string) => /extend|delay|release|\b(er|xl|sr|dr|xr|ec)\b/i.test(s ?? '');

/**
 * Cost Plus for one exact product. null when they don't list it (or we can't be sure it's the same one).
 * Reads the bundled whole list first (works offline, sends nothing); the live search is only the
 * fallback for medicines the bundled list can't place. Throws when offline and the list has no match.
 */
export async function costPlusPrice(ingredient: string, p?: Product): Promise<CostPlusPrice | null> {
  const local = bundledCostPlus(ingredient, p);
  if (local) return local;
  const items = await cpdSearch(ingredient);
  const name = ingredient.toLowerCase();
  // The API says "Generic" or "Branded".
  const generic = items.filter((x) => !/^brand/i.test(x.brand_generic ?? ''));
  let match: CpdItem | undefined;
  if (p) {
    match = generic.find((x) => x.rxnorm_id && x.rxnorm_id === p.rxcui) ?? items.find((x) => x.rxnorm_id && x.rxnorm_id === p.rxcui);
    if (!match && p.strength != null && isPill(p.form)) {
      const want = norm(`${p.strength}${p.unit ?? ''}`);
      match = generic.find((x) => norm(x.medication_name) === name && norm(x.strength) === want && isPill(x.form) === isPill(p.form) && /capsule/i.test(x.form ?? '') === /capsule/i.test(p.form) && slow(`${x.medication_name} ${x.form}`) === slow(p.form));
    }
  }
  // Without an exact product we still give them the right page, but no price.
  const page = match ?? generic.find((x) => norm(x.medication_name) === name) ?? null;
  if (!page?.url) return null;
  const ch = match?.cpd_channel;
  const priced = !!match && match.unit === 'ea' && isPill(match.form) && typeof ch?.price_per_unit === 'number' && ch.price_per_unit > 0;
  return {
    name: page.medication_name ?? ingredient,
    strength: page.strength ?? '',
    form: page.form ?? '',
    url: page.url,
    perUnit: priced ? ch!.price_per_unit! : undefined,
    fee: ch?.cash_dispensing_fee ?? 5,
    shipping: ch?.cash_shipping_cost ?? 5.25,
    inStock: ch?.in_stock !== false,
  };
}

/** The exact product from the bundled Cost Plus list (drug-data.ts), or null when it can't be sure. */
export function bundledCostPlus(ingredient: string, p?: Product): CostPlusPrice | null {
  if (!costPlusTable().rows.length) return null;
  const q = parseMed(ingredient);
  const all = costPlusItems({ name: q.name, slow: slow(p?.form) || q.slow });
  if (!all.length) return null;
  let match: CostPlusItem | undefined;
  if (p) {
    match = all.find((x) => x.rxcui && x.rxcui === p.rxcui && !x.brand);
    if (!match && p.strength != null && isPill(p.form)) {
      const want = norm(`${p.strength}${p.unit ?? ''}`);
      match = all.find((x) => !x.brand && norm(x.strength) === want && isPill(x.form) && /capsule/i.test(x.form) === /capsule/i.test(p.form));
    }
    if (!match) return null; // a product we can't place: let the live search try
  }
  const page = match ?? all.find((x) => !x.brand) ?? all[0];
  const priced = !!match && match.unit.toLowerCase() === 'ea' && isPill(match.form);
  return {
    name: page.name,
    strength: page.strength,
    form: page.form,
    url: page.url,
    perUnit: priced ? match!.perUnit : undefined,
    fee: page.fee,
    shipping: page.shipping,
    inStock: page.inStock,
  };
}

/** What Cost Plus charges for `qty` pills, mailed: drug + their pharmacy fee + standard shipping. */
export const costPlusTotal = (c: CostPlusPrice, qty: number) =>
  c.perUnit == null ? null : Math.round((c.perUnit * qty + c.fee + c.shipping) * 100) / 100;

/** Their search page, for medicines the API doesn't find. Format not confirmed by Cost Plus (see the doc). */
export const costPlusSearchUrl = (ingredient: string) => `https://www.costplusdrugs.com/medications/?query=${encodeURIComponent(ingredient)}`;

/* ------------------------------ outside coupon sites ------------------------------ */

export { goodRxUrl } from './prices';

/** SingleCare drug page (checked 2026-12-13). */
export const singleCareUrl = (ingredient: string) => `https://www.singlecare.com/prescription/${slug(ingredient)}`;

/** Amazon Pharmacy search (pharmacy.amazon.com/s redirects to Amazon's pharmacy search; checked 2026-12-13). */
export const amazonPharmacyUrl = (ingredient: string, p?: Product) =>
  `https://pharmacy.amazon.com/s?k=${encodeURIComponent([ingredient, p?.strength != null ? `${p.strength} ${p.unit ?? ''}` : ''].join(' ').trim())}`;

/**
 * Costco Pharmacy member pricing page (rx.costco.com/member-value-pricing, checked 2026-12-13). Costco has
 * no drug-search link we could verify, so this opens their pricing page and the person searches there.
 */
export const COSTCO_PHARMACY_URL = 'https://rx.costco.com/member-value-pricing';
export const costcoUrl = (_ingredient?: string) => COSTCO_PHARMACY_URL;

/** Amazon RxPass: a flat monthly fee for a list of generics (checked 2026-12-13, pharmacy.amazon.com/rxpass). */
export const RXPASS = { url: 'https://pharmacy.amazon.com/rxpass', perMonth: 5, checked: '2026-12-13' };

/* ------------------------------ store low-price lists ------------------------------ */

/**
 * Walmart Prescription Program drug list, "Effective 03/24/2025", read 2026-12-13 from
 * https://www.walmart.com/cp/4-prescriptions/1078664 (PDF linked there). Common single-ingredient
 * generics only. Prices can differ by state (Walmart names CA and MN) and the list changes:
 * review every quarter, and always tell people to check with the store.
 */
export const STORE_LIST = {
  store: 'Walmart',
  url: 'https://www.walmart.com/cp/4-prescriptions/1078664',
  effective: '2025-03-24',
  checked: '2026-12-13',
};

type ListRow = { price30: number; price90?: number; strengths: string[]; qty30?: number; note?: string };
const L4 = (strengths: string, qty30?: number): ListRow => ({ price30: 4, price90: 10, strengths: strengths.split(' '), qty30 });
const L9 = (strengths: string, qty30?: number): ListRow => ({ price30: 9, price90: 24, strengths: strengths.split(' '), qty30 });

/** ingredient (RxNorm name, lower case) → tier and covered strengths ("10mg"). */
export const STORE_GENERICS: Record<string, ListRow> = {
  // $4 for 30 days, $10 for 90 days
  atenolol: L4('25mg 50mg 100mg'),
  clonidine: L4('0.1mg 0.2mg 0.3mg', 60),
  furosemide: L4('20mg 40mg 80mg'),
  hydralazine: L4('10mg 25mg 50mg', 90),
  hydrochlorothiazide: L4('12.5mg 25mg 50mg'),
  indapamide: L4('1.25mg 2.5mg'),
  ramipril: L4('2.5mg 5mg 10mg'),
  warfarin: L4('1mg 2mg 2.5mg 3mg 4mg 5mg 6mg 7.5mg 10mg'),
  levothyroxine: L4('25mcg 50mcg 75mcg 88mcg 100mcg 112mcg 125mcg 137mcg 150mcg 175mcg 200mcg'),
  amitriptyline: L4('10mg 25mg 50mg 75mg'),
  nortriptyline: L4('10mg 25mg 50mg'),
  paroxetine: L4('20mg 30mg'),
  'folic acid': L4('1mg'),
  metoclopramide: L4('5mg 10mg', 90),
  // $9 for 30 days, $24 for 90 days
  metformin: L9('500mg 850mg 1000mg', 60),
  glipizide: L9('5mg 10mg', 60),
  glimepiride: L9('1mg 2mg 4mg'),
  simvastatin: L9('10mg 20mg 40mg'),
  fenofibrate: L9('145mg'),
  gemfibrozil: L9('600mg', 60),
  amlodipine: L9('2.5mg 5mg 10mg'),
  lisinopril: L9('2.5mg 5mg 10mg 20mg 30mg'),
  losartan: L9('25mg 50mg 100mg'),
  metoprolol: L9('25mg 50mg 100mg'),
  enalapril: L9('2.5mg 10mg 20mg'),
  benazepril: L9('20mg 40mg'),
  irbesartan: L9('150mg 300mg'),
  spironolactone: L9('50mg 100mg'),
  chlorthalidone: L9('25mg 50mg'),
  citalopram: L9('10mg 20mg 40mg'),
  sertraline: L9('25mg 100mg'),
  fluoxetine: L9('10mg 20mg 40mg'),
  trazodone: L9('50mg 100mg 150mg'),
  buspirone: L9('5mg 10mg', 60),
  mirtazapine: L9('15mg 30mg 45mg'),
  topiramate: L9('25mg 50mg 100mg 200mg', 60),
  donepezil: L9('5mg 10mg'),
  meclizine: L9('12.5mg 25mg'),
  tizanidine: L9('2mg 4mg'),
  // One inhaler, not 30 days.
  albuterol: { price30: 24, strengths: ['90mcg', '0.09mg'], note: 'inhaler' },
};

/**
 * Every store's low-price generic list we bundle. Only lists we could read on the store's own public
 * page go here, with the list's effective date; never invented. Checked 2026-12-13:
 * - Walmart: bundled above.
 * - Kroger, Publix, Meijer: no current public list we could open and verify (Publix ended its free
 *   program in 2022; Kroger's is reported ended; meijer.com refused our check). Left empty, ready.
 */
export type StoreList = { store: string; url: string; effective: string; checked: string; rows: Record<string, ListRow> };
export const STORE_LISTS: StoreList[] = [
  { ...STORE_LIST, rows: STORE_GENERICS },
  { store: 'Kroger', url: '', effective: '', checked: '2026-12-13', rows: {} },
  { store: 'Publix', url: '', effective: '', checked: '2026-12-13', rows: {} },
  { store: 'Meijer', url: '', effective: '', checked: '2026-12-13', rows: {} },
];

export type StoreMatch = {
  price30: number;
  price90?: number;
  qty30?: number;
  /** One inhaler instead of a 30-day supply. */
  perInhaler: boolean;
  /** True when we know their strength and it's one the list covers. */
  strengthListed: boolean;
};

/** Is this medicine on the bundled store list? null when not. */
export function storeListMatch(ingredient: string, p?: Product): StoreMatch | null {
  const row = STORE_GENERICS[ingredient.toLowerCase().trim()];
  if (!row) return null;
  // Albuterol is listed only as the HFA inhaler.
  if (row.note === 'inhaler' && p && !/inhal/i.test(p.form)) return null;
  // The bundled rows are plain (immediate-release) pills only.
  if (row.note !== 'inhaler' && p && slow(p.form)) return null;
  const mine = p?.strength != null ? norm(`${p.strength}${p.unit ?? ''}`) : '';
  return {
    price30: row.price30,
    price90: row.price90,
    qty30: row.qty30,
    perInhaler: row.note === 'inhaler',
    strengthListed: !!mine && row.strengths.includes(mine),
  };
}
