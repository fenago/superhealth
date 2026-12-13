/**
 * "Cheaper medicines in the same family to ask your doctor about" (build 30, row 7).
 *
 * RxClass (US National Library of Medicine) names the medicine's family (its ATC level-4 class,
 * e.g. "ACE inhibitors, plain") and the other medicines in it. We join that with the bundled Cost Plus
 * list (drug-data.ts) to show which ones cost less. Always framed as a question for the doctor, never
 * "switch": medicines in one family are not always interchangeable.
 *
 * Only the medicine name goes to RxClass, nothing about the person. Answers are cached on the phone.
 */
import { costPlusItems, costPlusQuote, costPlusTable, parseMed } from '@/lib/drug-data';

const BASE = 'https://rxnav.nlm.nih.gov/REST/rxclass';
const TIMEOUT = 12_000;
const MONTH = 30 * 86_400_000;

type Store = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
let store: Store | null = null;
export function setRxClassStore(s: Store) {
  store = s;
}

export type Family = { classId: string; className: string; members: string[]; fetchedAt: number };
const CACHE = 'rxclass-v1';
let mem: Record<string, Family | null> | null = null;

async function cache() {
  if (mem) return mem;
  try {
    mem = JSON.parse((await store?.getItem(CACHE)) ?? '{}') ?? {};
  } catch {
    mem = {};
  }
  return mem!;
}

async function get(url: string): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`RxClass ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** The medicine's family from RxClass (ATC level 4), or null when it has none. Throws when offline with nothing cached. */
export async function familyOf(name: string): Promise<Family | null> {
  const key = parseMed(name).name;
  if (!key) return null;
  const c = await cache();
  const hit = c[key];
  if (hit !== undefined && (hit === null || Date.now() - hit.fetchedAt < MONTH)) return hit;
  const d = await get(`${BASE}/class/byDrugName.json?drugName=${encodeURIComponent(key)}&relaSource=ATC`);
  const infos: any[] = d?.rxclassDrugInfoList?.rxclassDrugInfo ?? [];
  // Prefer the family of the plain ingredient (tty IN), not a combination product's.
  const info = infos.find((i) => i?.minConcept?.tty === 'IN' && i?.rxclassMinConceptItem?.classType === 'ATC1-4') ?? infos.find((i) => i?.rxclassMinConceptItem?.classType === 'ATC1-4');
  let fam: Family | null = null;
  if (info) {
    const { classId, className } = info.rxclassMinConceptItem;
    const m = await get(`${BASE}/classMembers.json?classId=${encodeURIComponent(classId)}&relaSource=ATC&ttys=IN`);
    const members: string[] = [...new Set<string>((m?.drugMemberGroup?.drugMember ?? []).map((x: any) => String(x?.minConcept?.name ?? '').toLowerCase()).filter(Boolean))];
    fam = { classId, className, members, fetchedAt: Date.now() };
  }
  c[key] = fam;
  store?.setItem(CACHE, JSON.stringify(c)).catch(() => {});
  return fam;
}

export type FamilyOption = { name: string; strength: string; total: number; url: string; cheaper: boolean; current: boolean };

/** Cheapest plain pill at Cost Plus for one ingredient, for `qty` pills. */
function cheapestPill(ingredient: string, qty: number) {
  const quotes = costPlusItems({ name: ingredient, slow: false })
    .filter((x) => !x.brand && x.inStock)
    .map((x) => costPlusQuote(x, qty))
    .filter((q): q is NonNullable<typeof q> => !!q && q.qty != null)
    .sort((a, b) => a.total - b.total);
  return quotes[0] ?? null;
}

/**
 * The family, with each member's lowest Cost Plus price (cheapest first). `cheaper`: costs less than the
 * person's own medicine's lowest Cost Plus price. Members Cost Plus doesn't sell are left out.
 */
export async function familyPrices(name: string, qty = 30): Promise<{ family: Family; options: FamilyOption[]; checked: string } | null> {
  const fam = await familyOf(name);
  if (!fam) return null;
  const mine = parseMed(name).name;
  const minePrice = cheapestPill(mine, qty)?.total;
  const options: FamilyOption[] = [];
  for (const m of fam.members) {
    const q = cheapestPill(m, qty);
    if (!q) continue;
    const current = m === mine;
    options.push({ name: m, strength: q.item.strength, total: q.total, url: q.item.url, current, cheaper: !current && minePrice != null && q.total < minePrice - 0.5 });
  }
  options.sort((a, b) => a.total - b.total);
  return { family: fam, options, checked: costPlusTable().asOf };
}
