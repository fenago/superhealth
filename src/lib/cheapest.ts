import { costPlusPrice, costPlusSearchUrl, costPlusTotal, storeListMatch, STORE_LIST } from '@/lib/retail-prices';
import { normalize, type Product } from '@/lib/rx';

/**
 * The lowest real price we may show for one medicine and amount (medicine cabinet sweep, receipt
 * snap). Uses the same sources and rules as "Lower prices" (tools/cheaper.tsx): Cost Plus Drugs on an
 * exact product match only, and the bundled store $4/$9 list only for a strength and amount it
 * lists. Never a guess: when neither applies, `best` is null and the person gets the compare link.
 * Only the medicine name goes out (RxNorm and Cost Plus), never who is asking.
 */
export type Cheapest = {
  ingredient: string;
  product?: Product;
  qty: number;
  costPlus: number | null;
  costPlusUrl: string;
  store: number | null;
  best: { price: number; where: 'costplus' | 'store' } | null;
};

const pillForm = (p?: Product) => !!p && /tablet|capsule/i.test(p.form);

/** Store-list price for exactly `qty` pills (30-day or 90-day amounts only). */
function storeFor(ingredient: string, p: Product | undefined, qty: number): number | null {
  const m = storeListMatch(ingredient, p);
  if (!m || !m.strengthListed) return null;
  if (m.perInhaler) return pillForm(p) ? null : m.price30;
  if (!pillForm(p)) return null;
  const q30 = m.qty30 ?? 30;
  if (qty === q30) return m.price30;
  if (qty === q30 * 3 && m.price90) return m.price90;
  return null;
}

/** null when RxNorm can't place the medicine or we're offline. */
export async function cheapestFor(name: string, strength: string | undefined, qty = 30): Promise<Cheapest | null> {
  const r = await normalize([name, strength].filter(Boolean).join(' '));
  if (!r.ok) return null;
  const med = r.med;
  // Only an exact product: the one matching the printed strength. No strength → no price, only the link.
  const product = med.chosen;
  const cp = product ? await costPlusPrice(med.ingredient, product).catch(() => null) : null;
  const cpTotal = cp && pillForm(product) ? costPlusTotal(cp, qty) : null;
  const store = product ? storeFor(med.ingredient, product, qty) : null;
  const options = [
    cpTotal != null ? { price: cpTotal, where: 'costplus' as const } : null,
    store != null ? { price: store, where: 'store' as const } : null,
  ].filter((x): x is { price: number; where: 'costplus' | 'store' } => !!x);
  options.sort((a, b) => a.price - b.price);
  return {
    ingredient: med.ingredient,
    product,
    qty,
    costPlus: cpTotal,
    costPlusUrl: cp?.url ?? costPlusSearchUrl(med.ingredient),
    store,
    best: options[0] ?? null,
  };
}

export const STORE_NAME = STORE_LIST.store;
