/**
 * The resource library (docs/v2-plan.md Phase 4; graph-core.md §5): public, checked resources the super
 * brain can link to a person's records. A maker's own cash price links to their brand medicine; a lab's
 * price links to their A1c recheck; the health-center finder links to someone without insurance.
 *
 * Source: a GitHub repository. `public-data/library.json` and `public-data/approved-links.json` in
 * fenago/superhealth, downloaded over HTTPS once a week on Wi-Fi; the phone keeps the last good copy and
 * falls back to the copy built into the app. The weekly job rebuilds library.json from the app's checked
 * data (scripts/build-library.ts); approved-links.json changes only by pull request, after a clinician
 * reviews it. Nothing about the person is ever sent: it is the same file for everyone.
 *
 * Rules every item must pass (validLibrary, scripts/library-selftest.ts): an https link, a checked date,
 * plain words, no medical advice. Never invent an item: each one comes from data already checked by hand.
 * No React Native imports here, so the build script can share it.
 */
import { APPROVED_LINKS, type ApprovedLink } from '@/data/approved-links';
import { FREE_LINKS } from '@/data/home-tests';
import { LAB_TESTS as CATALOG } from '@/data/lab-catalog';
import { LAB_NAMES, LAB_TESTS as PRICED } from '@/data/lab-tests';
import { TELE } from '@/lib/care-costs';
import { MAKER_PRICES } from '@/lib/price-lookup';

export const LIBRARY_URL = 'https://raw.githubusercontent.com/fenago/superhealth/main/public-data/library.json';
export const APPROVED_URL = 'https://raw.githubusercontent.com/fenago/superhealth/main/public-data/approved-links.json';

export type LibraryKind = 'maker_price' | 'lab_offer' | 'free_program' | 'telehealth' | 'clinic_finder';
export type LibraryItem = {
  id: string;
  kind: LibraryKind;
  name: string;
  /** One or two plain sentences: what it is and what it costs. No advice. */
  what: string;
  url: string;
  /** YYYY-MM-DD the facts were checked. */
  checked: string;
  /** Approved points it is about (lab:…, drug:…, topic:…). */
  about: string[];
  /** Medicine names it applies to (a maker's price for its own brand). */
  names?: string[];
  /** Who it is for, when it is for some people only. */
  for?: 'uninsured';
  price?: { low: number; high?: number; per: string };
};
export type LibraryFile = { version: 1; updated: string; items: LibraryItem[] };

const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const range = (lo: number, hi?: number) => (hi != null && hi > lo ? `${usd(lo)}–${usd(hi)}` : usd(lo));

/** The library made from the app's own checked data (the weekly job writes this to public-data). */
export function buildLibrary(): LibraryItem[] {
  const items: LibraryItem[] = [];

  // Makers' own self-pay prices for big brands.
  for (const [key, m] of Object.entries(MAKER_PRICES))
    items.push({
      id: `maker-${key}`,
      kind: 'maker_price',
      name: `${m.brand} from ${m.maker}, self-pay`,
      what: `${m.brand} costs ${range(m.low, m.high)} a month when paying cash through ${m.where}. ${m.lines[0] ?? ''}`.trim(),
      url: m.url,
      checked: m.checked,
      about: [],
      names: [m.brand.toLowerCase(), key],
      price: { low: m.low, high: m.high, per: 'month' },
    });

  // Cash lab tests, no doctor's order needed: the cheapest checked offer per test.
  for (const t of PRICED) {
    const o = [...t.offers].sort((a, b) => a.price - b.price)[0];
    if (!o) continue;
    const keys = new Set<string>([t.id, ...(t.results as string[])]);
    const about = CATALOG.filter((c) => c.engine && keys.has(c.engine)).map((c) => `lab:${c.id}`);
    if (!about.length) continue;
    items.push({
      id: `lab-${t.id}`,
      kind: 'lab_offer',
      name: `${o.name} at ${LAB_NAMES[o.lab]}`,
      what: `${o.name}: ${usd(o.price)} cash at ${LAB_NAMES[o.lab]}${t.noDoctorOrder ? ', no doctor’s order needed' : ''}. ${t.offers.length > 1 ? `Other labs: ${t.offers
        .filter((x) => x !== o)
        .map((x) => `${LAB_NAMES[x.lab]} ${usd(x.price)}`)
        .join(', ')}.` : ''}`.trim(),
      url: o.url,
      checked: t.checked,
      about,
      price: { low: o.price, high: Math.max(...t.offers.map((x) => x.price)), per: 'test' },
    });
  }

  // Video visits (prices read by the weekly job from each service's own page).
  const tele: [string, string, number, string][] = [
    ['circle', 'Circle Medical video visit', TELE.circleSelf, 'https://www.circlemedical.com/'],
    ['sesame', 'Sesame video visit', TELE.sesame, 'https://sesamecare.com/complaint/online-urgent-care'],
    ['mdlive', 'MDLIVE urgent care video visit', TELE.mdlive, 'https://www.mdlive.com/urgent-care'],
  ];
  const teleChecked = PRICED[0]?.checked ?? '2026-12-13';
  for (const [id, name, price, url] of tele)
    items.push({ id: `tele-${id}`, kind: 'telehealth', name, what: `${name}: about ${usd(price)} without insurance.`, url, checked: teleChecked, about: [], for: 'uninsured', price: { low: price, per: 'visit' } });

  // Free and low-cost public programs.
  items.push({
    id: 'chc-finder',
    kind: 'clinic_finder',
    name: 'Community health centers (HRSA finder)',
    what: 'Health centers charge by income on a sliding fee, with or without insurance. Visits often cost $20–$50.',
    url: FREE_LINKS.chc,
    checked: '2026-12-13',
    about: [],
    for: 'uninsured',
  });
  items.push({
    id: 'cdc-testing',
    kind: 'free_program',
    name: 'Free and low-cost testing (CDC finder)',
    what: 'Find free or low-cost HIV and STI testing near you.',
    url: FREE_LINKS.cdcTesting,
    checked: '2026-12-13',
    about: CATALOG.filter((c) => c.sensitive && /hiv|syphilis|chlamydia|gonorrhea|hepatitis/i.test(c.id)).map((c) => `lab:${c.id}`),
  });
  return items;
}

// ---------- rules ----------

const ADVICE = /\b(you should (take|stop|start)|stop taking|start taking|cures?|treats?|guarantee|dose of|diagnos)/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REF = /^(lab|drug|topic|supp):[a-z0-9-]+$/;

/** Why an item breaks the rules ('' when it passes). */
export function itemProblem(x: any): string {
  if (!x || typeof x !== 'object') return 'not an object';
  if (typeof x.id !== 'string' || !/^[a-z0-9-]{2,40}$/.test(x.id)) return 'bad id';
  if (!['maker_price', 'lab_offer', 'free_program', 'telehealth', 'clinic_finder'].includes(x.kind)) return `${x.id}: bad kind`;
  if (typeof x.name !== 'string' || !x.name.trim() || x.name.length > 90) return `${x.id}: name`;
  if (typeof x.what !== 'string' || !x.what.trim() || x.what.length > 320) return `${x.id}: what is missing or too long`;
  if (ADVICE.test(x.what) || ADVICE.test(x.name)) return `${x.id}: reads as medical advice`;
  if (typeof x.url !== 'string' || !/^https:\/\/[^\s]+$/.test(x.url)) return `${x.id}: link must be https`;
  if (typeof x.checked !== 'string' || !DATE.test(x.checked)) return `${x.id}: checked date`;
  if (!Array.isArray(x.about) || !x.about.every((r: unknown) => typeof r === 'string' && REF.test(r))) return `${x.id}: about refs`;
  if (x.names != null && (!Array.isArray(x.names) || !x.names.every((n: unknown) => typeof n === 'string' && n.length >= 3))) return `${x.id}: names`;
  if (x.price != null && !(typeof x.price.low === 'number' && x.price.low >= 0 && x.price.low < 20_000)) return `${x.id}: price`;
  return '';
}
export const validLibrary = (f: any): f is LibraryFile => !!f && f.version === 1 && typeof f.updated === 'string' && DATE.test(f.updated) && Array.isArray(f.items) && f.items.length >= 3 && f.items.every((x: any) => !itemProblem(x));

const RELS = new Set(['monitors', 'can affect test', 'interacts with', 'matters for']);
export function linkProblem(l: any): string {
  if (!l || !REF.test(l.a) || !REF.test(l.b)) return `bad refs ${l?.a} ${l?.b}`;
  if (!RELS.has(l.rel)) return `${l.a} ${l.rel}: not an approved kind of link`;
  if (typeof l.note !== 'string' || !l.note.trim() || typeof l.source !== 'string' || !l.source.trim()) return `${l.a} ${l.rel} ${l.b}: needs a note and a source`;
  return '';
}
export const validApproved = (f: any): f is { version: 1; updated: string; links: ApprovedLink[] } =>
  !!f && f.version === 1 && typeof f.updated === 'string' && Array.isArray(f.links) && f.links.length >= 5 && f.links.every((l: any) => !linkProblem(l));

// ---------- in use ----------

/** The library in use: the built-in copy until a downloaded file replaces it. */
export const LIBRARY: LibraryItem[] = buildLibrary();
let libDate = '';
let linksDate = '';

export function applyLibrary(f: unknown): boolean {
  if (!validLibrary(f) || (libDate && f.updated < libDate)) return false;
  LIBRARY.splice(0, LIBRARY.length, ...f.items);
  libDate = f.updated;
  return true;
}
export function applyApproved(f: unknown): boolean {
  if (!validApproved(f) || (linksDate && f.updated < linksDate)) return false;
  APPROVED_LINKS.splice(0, APPROVED_LINKS.length, ...f.links);
  linksDate = f.updated;
  return true;
}

/* ------------------------------ on the phone ------------------------------ */

type Store = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
const FILES: [string, string, (f: unknown) => boolean][] = [
  ['library-file-v1', LIBRARY_URL, applyLibrary],
  ['approved-links-file-v1', APPROVED_URL, applyApproved],
];
const CHECKED = 'library-checked-v1';
const WEEK = 7 * 86_400_000;

/** Rebuild the built-in copy from the prices in use (after the weekly price file is applied). */
export function rebuildLibrary(): void {
  if (!libDate) LIBRARY.splice(0, LIBRARY.length, ...buildLibrary());
}

/** Use the last downloaded files, without any network. */
export async function loadStoredLibrary(store: Store): Promise<void> {
  rebuildLibrary();
  for (const [key, , apply] of FILES) {
    try {
      const raw = await store.getItem(key);
      if (raw) apply(JSON.parse(raw));
    } catch {}
  }
}

/** Download the files if a week has passed (the caller checks for Wi-Fi). Never throws. */
export async function refreshLibrary(store: Store, now = Date.now()): Promise<number> {
  const last = Number((await store.getItem(CHECKED).catch(() => null)) ?? 0);
  if (now - last < WEEK) return 0;
  let n = 0;
  for (const [key, url, apply] of FILES) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20_000);
    try {
      const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) continue;
      const f = await res.json();
      if (apply(f)) {
        await store.setItem(key, JSON.stringify(f));
        n++;
      }
    } catch {
      // Offline or the file isn't there yet: keep what we have.
    } finally {
      clearTimeout(timer);
    }
  }
  await store.setItem(CHECKED, String(now)).catch(() => {});
  return n;
}
