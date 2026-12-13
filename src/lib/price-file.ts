/**
 * The weekly price file: lab test prices, video-visit prices and typical care costs, in one JSON file
 * the phone downloads, so prices change (and new tests appear) without a new build.
 *
 * - Made by scripts/update-prices.ts, which a GitHub job runs every Monday: it reads each seller's own
 *   page (Jason Health, Quest, Labcorp, Circle Medical, Amazon One Medical, Sesame) and writes
 *   public-data/prices.json in the public repo.
 * - The phone downloads that whole file once a week on Wi-Fi (like the medicine lists in drug-refresh.ts).
 *   Nothing about the person is sent: it's the same file for everyone.
 * - The app's own tables (data/lab-tests.ts, lib/care-costs.ts) are the built-in copy. A downloaded file
 *   replaces them in place, so every screen that reads them sees the new prices.
 * - No React Native imports here, so the script can share this code.
 */
import { LAB_TESTS, type LabTest } from '@/data/lab-tests';
import { CARE_COSTS, setPricesChecked, TELE, type CareId, type TelePrices } from '@/lib/care-costs';

export const PRICES_URL = 'https://raw.githubusercontent.com/fenago/superhealth/main/public-data/prices.json';

export type PriceFile = {
  version: 1;
  /** YYYY-MM-DD the file was made. */
  updated: string;
  labs: LabTest[];
  tele: TelePrices;
  care: Record<CareId, { low: number; high: number }>;
};

/** The prices the app is using now, as a price file. */
export function currentPrices(updated = new Date().toISOString().slice(0, 10)): PriceFile {
  return {
    version: 1,
    updated,
    labs: JSON.parse(JSON.stringify(LAB_TESTS)),
    tele: { ...TELE },
    care: Object.fromEntries(Object.values(CARE_COSTS).map((c) => [c.id, { low: c.low, high: c.high }])) as PriceFile['care'],
  };
}

const num = (n: unknown, max = 20_000) => typeof n === 'number' && isFinite(n) && n >= 0 && n <= max;
const https = (u: unknown) => typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u);
const LABS = new Set(['jason', 'quest', 'labcorp']);

/** Is this a price file we can trust the shape of? Anything odd and the phone keeps what it has. */
export function validPriceFile(x: any): x is PriceFile {
  if (!x || x.version !== 1 || typeof x.updated !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.updated)) return false;
  if (!Array.isArray(x.labs) || x.labs.length < 5) return false;
  for (const t of x.labs) {
    if (!t || typeof t.id !== 'string' || !/^[a-z0-9-]{2,30}$/.test(t.id) || !Array.isArray(t.offers) || !t.offers.length) return false;
    if (!Array.isArray(t.results)) return false;
    for (const o of t.offers) if (!o || !LABS.has(o.lab) || typeof o.name !== 'string' || !num(o.price, 5000) || !https(o.url)) return false;
  }
  if (!x.tele || !Object.keys(TELE).every((k) => num(x.tele[k], 2000))) return false;
  if (!x.care || !Object.keys(CARE_COSTS).every((k) => x.care[k] && num(x.care[k].low) && num(x.care[k].high))) return false;
  return true;
}

/** The weekly check's guard: a newly read price within 40%–250% of the last one is a real change, not a misread. */
export const believable = (old: number, next: number) => next >= 1 && next <= 5000 && next >= old * 0.4 && next <= old * 2.5;

let inUse = '';
/** The date of the price file in use ('' = the built-in prices). */
export const pricesDate = () => inUse;

/** Use this file's prices everywhere. Older than what's in use, or the wrong shape: ignored. */
export function applyPrices(f: unknown): boolean {
  if (!validPriceFile(f)) return false;
  if (inUse && f.updated < inUse) return false;
  LAB_TESTS.splice(0, LAB_TESTS.length, ...f.labs);
  Object.assign(TELE, f.tele);
  for (const id of Object.keys(CARE_COSTS) as CareId[]) Object.assign(CARE_COSTS[id], { low: f.care[id].low, high: f.care[id].high });
  inUse = f.updated;
  setPricesChecked(f.updated);
  return true;
}

/* ------------------------------ on the phone ------------------------------ */

type Store = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
const KEY = 'prices-file-v1';
const CHECKED = 'prices-checked-v1';
const WEEK = 7 * 86_400_000;

/** Use the last downloaded file, without any network. */
export async function loadStoredPrices(store: Store): Promise<void> {
  try {
    const raw = await store.getItem(KEY);
    if (raw) applyPrices(JSON.parse(raw));
  } catch {}
}

/** Download the file if a week has passed (the caller checks for Wi-Fi). Never throws. */
export async function refreshPrices(store: Store, now = Date.now()): Promise<boolean> {
  const last = Number((await store.getItem(CHECKED).catch(() => null)) ?? 0);
  if (now - last < WEEK) return false;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    const res = await fetch(PRICES_URL, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`prices ${res.status}`);
    const f = await res.json();
    await store.setItem(CHECKED, String(now));
    if (!applyPrices(f)) return false;
    await store.setItem(KEY, JSON.stringify(f));
    return true;
  } catch {
    // Offline or the file is down: try again in 6 hours.
    await store.setItem(CHECKED, String(now - WEEK + 6 * 3_600_000)).catch(() => {});
    return false;
  } finally {
    clearTimeout(timer);
  }
}
