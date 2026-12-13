/**
 * Everything we can honestly say about one medicine's price, answered on the phone from bundled lists
 * (drug-data.ts, retail-prices.ts). This backs the AI tools `price_lookup` and `fair_price` and the
 * medicine-list price lines. Nothing is sent anywhere: no medicine name, nothing about the person.
 *
 * Every number carries its source and date so the AI can cite it ("Cost Plus, checked Dec 13").
 * Coupon sites (GoodRx, SingleCare, Amazon Pharmacy, Costco) are links only, never our prices.
 */
import {
  cite,
  costPlusItems,
  costPlusQuote,
  costPlusTable,
  fairPrice,
  parseMed,
  shortageFor,
  shortageTable,
  type CostPlusQuote,
  type FairPrice,
  type Shortage,
} from '@/lib/drug-data';
import { amazonPharmacyUrl, costcoUrl, costPlusSearchUrl, goodRxUrl, singleCareUrl, STORE_LISTS } from '@/lib/retail-prices';

export type StoreQuote = { store: string; price30: number; price90?: number; qty30: number; strengths: string[]; strengthListed: boolean; effective: string; url: string; inhaler: boolean };

export type CompareLink = { site: 'goodrx' | 'singlecare' | 'amazon' | 'costco'; name: string; url: string };

export type PriceLookup = {
  medicine: string;
  strength?: string;
  qty: number;
  costPlus: (CostPlusQuote & { source: string; checked: string }) | null;
  /** When no strength was given: Cost Plus prices for each strength (pills, for qty). */
  costPlusStrengths: { strength: string; form: string; total: number }[];
  stores: StoreQuote[];
  fair: FairPrice | null;
  shortage: Shortage[];
  links: CompareLink[];
};

/** "metformin" + "500mg" → the links each site opens; only the medicine name goes in them, and only when tapped. */
export function compareLinks(name: string): CompareLink[] {
  const n = parseMed(name).name || name.trim().toLowerCase();
  return [
    { site: 'goodrx', name: 'GoodRx', url: goodRxUrl(n) },
    { site: 'singlecare', name: 'SingleCare', url: singleCareUrl(n) },
    { site: 'amazon', name: 'Amazon Pharmacy', url: amazonPharmacyUrl(n) },
    { site: 'costco', name: 'Costco Pharmacy', url: costcoUrl(n) },
  ];
}

/** Store low-price list rows for this medicine (every bundled store list). */
export function storeQuotes(name: string, strength?: string): StoreQuote[] {
  const q = parseMed(name, strength);
  if (q.slow) return []; // the lists cover plain pills only
  const out: StoreQuote[] = [];
  for (const list of STORE_LISTS) {
    const row = list.rows[q.name];
    if (!row) continue;
    out.push({
      store: list.store,
      price30: row.price30,
      price90: row.price90,
      qty30: row.qty30 ?? 30,
      strengths: row.strengths,
      strengthListed: !!q.strength && row.strengths.includes(q.strength),
      effective: list.effective,
      url: list.url,
      inhaler: row.note === 'inhaler',
    });
  }
  return out;
}

/** The full on-phone answer for one medicine. */
export function lookupPrice(name: string, strength?: string, qty = 30): PriceLookup {
  const q = parseMed(name, strength);
  const items = costPlusItems(q);
  const best = items.map((x) => costPlusQuote(x, qty)).find((x): x is CostPlusQuote => !!x && x.item.inStock) ?? items.map((x) => costPlusQuote(x, qty)).find((x): x is CostPlusQuote => !!x) ?? null;
  const t = costPlusTable();
  const strengths = q.strength
    ? []
    : costPlusItems({ ...q, strength: undefined })
        .filter((x) => !x.brand)
        .map((x) => ({ x, quote: costPlusQuote(x, qty) }))
        .filter((r) => r.quote?.qty)
        .slice(0, 6)
        .map((r) => ({ strength: r.x.strength, form: r.x.form, total: r.quote!.total }));
  return {
    medicine: q.name,
    strength: q.strength,
    qty,
    // Without a strength we only name a price when there's exactly one product.
    costPlus: best && (q.strength || items.length === 1) ? { ...best, source: t.source, checked: t.asOf } : null,
    costPlusStrengths: strengths,
    stores: storeQuotes(name, strength),
    fair: fairPrice(name, strength, qty),
    shortage: shortageFor(name),
    links: compareLinks(name),
  };
}

/* ------------------------------ the maker's own cash price (brands) ------------------------------ */

/**
 * Self-pay prices the makers publish for big brand medicines that aren't on Cost Plus or the store
 * lists. So "I need Ozempic" gets Ozempic's own price first, not a cousin. Checked by hand against
 * the maker's page; update `checked` with the prices. Facts only, in English (the AI translates).
 */
export type MakerPrice = { brand: string; maker: string; where: string; url: string; checked: string; low: number; high: number; lines: string[] };

export const MAKER_PRICES: Record<string, MakerPrice> = {
  ozempic: {
    brand: 'Ozempic',
    maker: 'Novo Nordisk',
    where: 'NovoCare Pharmacy (mailed) or a local pharmacy with the savings offer',
    url: 'https://www.novocare.com/delivery/ozempic.html',
    checked: '2026-12-13',
    low: 149,
    high: 499,
    lines: [
      'Pen, new self-pay patients: $199 a month for the first 2 fills of 0.25 mg or 0.5 mg (offer through Dec 31, 2026).',
      'Pen, after that: $349 a month for 0.25, 0.5 or 1 mg; $499 a month for 2 mg.',
      'Pill: $149 a month for 1.5 mg, $199 for 4 mg, $299 for 9 mg.',
      'With commercial insurance: as little as $25 a month with the Ozempic savings offer.',
    ],
  },
  wegovy: {
    brand: 'Wegovy',
    maker: 'Novo Nordisk',
    where: 'NovoCare Pharmacy (mailed) or a local pharmacy with the savings offer',
    url: 'https://www.novocare.com/delivery/wegovy.html',
    checked: '2026-12-13',
    low: 149,
    high: 399,
    lines: [
      'Pen, new self-pay patients: $199 a month for the first 2 fills (offer through Dec 31, 2026).',
      'Pen, after that: $349 a month for 0.25 to 2.4 mg; $399 a month for the 7.2 mg (HD) pen.',
      'Pill: $149 a month for 1.5 mg, $199 for 4 mg, $299 for 9 mg or 25 mg.',
    ],
  },
  zepbound: {
    brand: 'Zepbound',
    maker: 'Eli Lilly',
    where: 'LillyDirect (mailed), Self Pay Journey Program',
    url: 'https://www.lilly.com/lillydirect/zepbound',
    checked: '2026-12-13',
    low: 299,
    high: 449,
    lines: ['$299 a month for 2.5 mg, $399 for 5 mg, $449 for 7.5 to 15 mg, when refilled on time (within 45 days).'],
  },
};

/** The maker's price for exactly this brand ("Ozempic 1 mg pen" → Ozempic), or null. Never a cousin. */
export function makerPriceFor(name: string): MakerPrice | null {
  const words = name.toLowerCase().match(/[a-z]+/g) ?? [];
  for (const w of words) if (MAKER_PRICES[w]) return MAKER_PRICES[w];
  // A dropped last letter ("ozempi") still counts; never a short guess.
  for (const w of words) if (w.length >= 6) for (const k of Object.keys(MAKER_PRICES)) if (k.length - w.length === 1 && k.startsWith(w)) return MAKER_PRICES[k];
  return null;
}

/* ------------------------------ for the AI ------------------------------ */

const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : n.toFixed(n % 1 ? 2 : 0)}`;

/**
 * The `price_lookup` tool result: plain facts with source and date, a ready `compare` block when there
 * are two or more prices to show, and the compare links (to suggest, never to quote).
 */
export function priceLookupForAI(name: string, strength?: string, qty = 30) {
  const r = lookupPrice(name, strength, qty);
  const cp = r.costPlus;
  const maker = makerPriceFor(name);
  const items: { label: string; low: number; note?: string; estimate?: boolean }[] = [];
  if (cp) items.push({ label: 'Cost Plus Drugs (mailed)', low: cp.total, note: `drug ${usd(cp.drug)} + fee ${usd(cp.item.fee)} + shipping ${usd(cp.item.shipping)}` });
  for (const s of r.stores) if (s.strengthListed && !s.inhaler && qty === s.qty30) items.push({ label: `${s.store} low-price list`, low: s.price30, note: 'check with the store' });
  if (r.fair) items.push({ label: 'Fair cash price (from what pharmacies pay)', low: r.fair.fair.low, note: `high end ${usd(r.fair.fair.high)}`, estimate: true });
  return {
    medicine: r.medicine,
    answerFirst: `Give the price of ${maker?.brand ?? r.medicine} itself first: the medicine the person named. Mention other medicines only after that, as "ask your doctor".`,
    makerCashPrice: maker
      ? { brand: maker.brand, where: maker.where, prices: maker.lines, link: maker.url, source: `${maker.maker} self-pay prices, checked ${maker.checked}` }
      : undefined,
    strength: r.strength ?? 'not given: ask which strength, or show the strengths below',
    quantity: qty,
    costPlus: cp
      ? {
          product: `${cp.item.name} ${cp.item.strength} ${cp.item.form}`,
          price: usd(cp.total),
          forAmount: cp.qty ? `${cp.qty} pills` : cp.item.packLabel,
          inStock: cp.item.inStock,
          link: cp.item.url,
          source: `Cost Plus Drugs price list, checked ${cp.checked}`,
        }
      : r.costPlusStrengths.length
        ? { byStrength: r.costPlusStrengths.map((s) => `${s.strength} ${s.form}: ${usd(s.total)} for ${qty}`), source: `Cost Plus Drugs price list, checked ${costPlusTable().asOf}` }
        : { result: 'Not on the Cost Plus list (or not this exact product).', search: costPlusSearchUrl(r.medicine) },
    storeLists: r.stores.map((s) => ({
      store: s.store,
      price: s.inhaler ? `${usd(s.price30)} per inhaler` : `${usd(s.price30)} for ${s.qty30} pills${s.price90 ? `, ${usd(s.price90)} for ${s.qty30 * 3}` : ''}`,
      strengthsListed: s.strengths.join(', '),
      thisStrengthListed: s.strengthListed,
      source: `${s.store} prescription program list, effective ${s.effective}`,
      say: 'Check with the store: prices can differ by state.',
    })),
    fairPrice: r.fair ? { pharmaciesPay: usd(r.fair.pharmacyPays), fairCashRange: `${usd(r.fair.fair.low)}–${usd(r.fair.fair.high)}`, source: `${cite(r.fair)} (what pharmacies pay)` } : undefined,
    shortage: r.shortage.length ? { listed: r.shortage.map((s) => `${s.name}: ${s.availability || 'listed'} (updated ${s.updated})`), source: cite(shortageTable()), say: 'Ask the pharmacist early about refills or another maker.' } : undefined,
    compareMore: { links: r.links.map((l) => `${l.name}: ${l.url}`), say: 'These sites set their own prices. Suggest checking them; never quote their prices.' },
    visual:
      items.length >= 2
        ? { howTo: 'Show this in a ```compare block exactly as given.', compare: { title: `${r.medicine}${r.strength ? ` ${r.strength}` : ''}, ${qty} pills`, unit: '$', items } }
        : undefined,
    privacy: 'Answered on the phone from bundled price lists. Nothing was sent.',
  };
}

/** The `fair_price` tool result (also used by receipt snap): is this price fair, with the numbers. */
export function fairPriceForAI(name: string, strength?: string, qty = 30, charged?: number) {
  const f = fairPrice(name, strength, qty, charged);
  if (!f) return { result: 'No pharmacy cost on file for this exact pill and strength. Ask for the strength from the label.', compareMore: compareLinks(name).map((l) => `${l.name}: ${l.url}`) };
  const cp = lookupPrice(name, strength, qty).costPlus;
  const items = [
    ...(f.charged ? [{ label: 'You were charged', low: f.charged }] : []),
    { label: 'Fair cash price', low: f.fair.low, high: f.fair.high, estimate: true },
    { label: 'What pharmacies pay', low: f.pharmacyPays },
    ...(cp ? [{ label: 'Cost Plus Drugs (mailed)', low: cp.total }] : []),
  ];
  return {
    product: f.description,
    quantity: qty,
    pharmaciesPay: usd(f.pharmacyPays),
    fairCashRange: `${usd(f.fair.low)}–${usd(f.fair.high)}`,
    charged: f.charged != null ? usd(f.charged) : undefined,
    verdict: f.verdict,
    timesFair: f.timesFair,
    rule: 'Fair range = what pharmacies pay + 15% + $5 fee, up to + 50% + $12 fee.',
    source: `${cite(f)}: what US pharmacies pay (CMS NADAC)`,
    costPlus: cp ? { price: usd(cp.total), source: `Cost Plus Drugs price list, checked ${cp.checked}` } : undefined,
    visual: { howTo: 'Show this in a ```compare block exactly as given.', compare: { title: `${f.description}, ${qty}`, unit: '$', items, showSavings: !!f.charged } },
    say: f.verdict === 'high' || f.verdict === 'very_high' ? 'Say plainly the price looks high, and suggest Cost Plus, the store list or the compare sites. Never say they were cheated.' : undefined,
  };
}
