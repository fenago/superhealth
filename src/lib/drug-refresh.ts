/**
 * Keeps the bundled medicine lists fresh (drug-data.ts) by downloading each WHOLE public list,
 * never one medicine at a time, so nothing about the person or their medicines leaves the phone:
 *
 * - Cost Plus Drugs price list: weekly (about 4 MB).
 * - NADAC, what pharmacies pay: weekly (CMS publishes a new week each Wednesday).
 * - FDA drug shortages: daily (current shortages only).
 *
 * Runs a little after the app opens (see src/app/_layout.tsx), on Wi-Fi only, and quietly keeps the
 * bundled or last good copy when anything fails. The build scripts (scripts/fetch-*.ts) use the same
 * download functions, so the bundled snapshot and a phone refresh match.
 */
import {
  adoptTable,
  compactCostPlus,
  compactNadac,
  compactShortages,
  costPlusTable,
  COSTPLUS_LIST_URL,
  nadacTable,
  shortageTable,
  SHORTAGES_URL,
  type CpdTable,
  type NadacTable,
  type ShortageTable,
} from '@/lib/drug-data';
import { NADAC_DATASET } from '@/lib/prices';

type Store = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };

const TIMEOUT = 60_000;
async function get(url: string, init?: RequestInit): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** The whole Cost Plus list, compacted. */
export async function downloadCostPlus(): Promise<CpdTable> {
  const items = await get(COSTPLUS_LIST_URL, { headers: { Accept: 'application/json' } });
  if (!Array.isArray(items) || items.length < 500) throw new Error('Cost Plus list looks wrong');
  return compactCostPlus(items);
}

const NADAC_QUERY = `https://data.medicaid.gov/api/1/datastore/query/${NADAC_DATASET}/0`;
const nadacPost = (body: object) => get(NADAC_QUERY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** The newest NADAC week, every product, compacted to one row per description. `since`: skip when that week is what we have. */
export async function downloadNadac(since?: string): Promise<NadacTable | null> {
  const d = await nadacPost({ limit: 1, properties: ['as_of_date'], sorts: [{ property: 'as_of_date', order: 'desc' }], count: false, schema: false });
  const asOf = String(d?.results?.[0]?.as_of_date ?? '');
  if (!asOf) throw new Error('NADAC: no date');
  if (since && asOf <= since) return null;
  const rows: any[] = [];
  for (let offset = 0; offset < 200_000; offset += 5000) {
    const p = await nadacPost({
      limit: 5000,
      offset,
      properties: ['ndc_description', 'nadac_per_unit', 'pricing_unit', 'classification_for_rate_setting'],
      conditions: [{ property: 'as_of_date', value: asOf, operator: '=' }],
      count: false,
      schema: false,
    });
    const page: any[] = p?.results ?? [];
    rows.push(...page);
    if (page.length < 5000) break;
  }
  return compactNadac(rows, asOf, `https://data.medicaid.gov/dataset/${NADAC_DATASET}`);
}

/** The FDA's current shortage list, compacted to one row per medicine. */
export async function downloadShortages(): Promise<ShortageTable> {
  const records: any[] = [];
  let lastUpdated = '';
  for (let skip = 0; skip < 25_000; skip += 1000) {
    const d = await get(`${SHORTAGES_URL}?search=status:%22Current%22&limit=1000&skip=${skip}`);
    lastUpdated = d?.meta?.last_updated ?? lastUpdated;
    const page: any[] = d?.results ?? [];
    records.push(...page);
    if (records.length >= (d?.meta?.results?.total ?? 0) || page.length < 1000) break;
  }
  return compactShortages(records, lastUpdated);
}

/* ------------------------------ on the phone ------------------------------ */

const KEYS = { costplus: 'drugdata-costplus-v1', nadac: 'drugdata-nadac-v1', shortages: 'drugdata-shortages-v1', checked: 'drugdata-checked-v1' };
const DAY = 86_400_000;
const EVERY = { costplus: 7 * DAY, nadac: 7 * DAY, shortages: DAY };
type Kind = keyof typeof EVERY;

/** Load the last downloaded lists from the phone (newer than the bundled ones), without any network. */
export async function loadStoredDrugData(store: Store): Promise<void> {
  for (const k of ['costplus', 'nadac', 'shortages'] as const) {
    try {
      const raw = await store.getItem(KEYS[k]);
      if (raw) adoptTable(k, JSON.parse(raw));
    } catch {}
  }
}

/**
 * Refresh whichever list is due (the caller checks for Wi-Fi first). Returns what was updated.
 * Never throws: a failed download keeps what the phone already has.
 */
export async function refreshDrugData(store: Store, now = Date.now()): Promise<Kind[]> {
  let checked: Partial<Record<Kind, number>> = {};
  try {
    checked = JSON.parse((await store.getItem(KEYS.checked)) ?? '{}') ?? {};
  } catch {}
  const updated: Kind[] = [];
  const jobs: Record<Kind, () => Promise<unknown>> = {
    costplus: downloadCostPlus,
    nadac: () => downloadNadac(nadacTable().asOf),
    shortages: downloadShortages,
  };
  for (const k of Object.keys(EVERY) as Kind[]) {
    if (now - (checked[k] ?? 0) < EVERY[k]) continue;
    try {
      const t = await jobs[k]();
      checked[k] = now;
      if (t && adoptTable(k, t)) {
        await store.setItem(KEYS[k], JSON.stringify(t));
        updated.push(k);
      }
    } catch {
      // Offline, the source is down or the list looked wrong: try again in 6 hours, not on every open.
      checked[k] = now - EVERY[k] + 6 * 3_600_000;
    }
  }
  await store.setItem(KEYS.checked, JSON.stringify(checked)).catch(() => {});
  return updated;
}

/** For "Prices checked Dec 13" lines: the dates of the lists in use. */
export const drugDataDates = () => ({ costPlus: costPlusTable().asOf, nadac: nadacTable().asOf, shortages: shortageTable().asOf });
