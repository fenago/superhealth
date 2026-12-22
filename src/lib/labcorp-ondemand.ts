/**
 * Labcorp OnDemand: every test Labcorp sells straight to people, with its cash price and the why
 * (who it's for, what it checks, why it matters), shown on /tools/labcorp.
 *
 * - Made by scripts/update-labcorp.ts, which the Monday GitHub job runs (.github/workflows/prices.yml):
 *   it reads Labcorp's own public pages with plain fetch (no key needed) and writes
 *   public-data/labcorp-ondemand.json in the public repo. The prices and test details come from the
 *   pages; the "why" lines are ours, written in plain words in src/data/labcorp-why.ts.
 * - The phone downloads that whole file once a week on Wi-Fi, together with the price file
 *   (drug-refresh-run.ts). Nothing about the person is sent: it's the same file for everyone.
 * - The built-in copy is src/data/labcorp-ondemand.json (refresh it with
 *   `bun scripts/update-labcorp.ts --builtin`).
 * - No React Native imports here, so the script and the self-test can share this code.
 *
 * Jason Health stays the first pick for Quest tests (data/lab-tests.ts). This sits alongside it.
 */

export const LABCORP_URL = 'https://raw.githubusercontent.com/fenago/superhealth/main/public-data/labcorp-ondemand.json';
export const LABCORP_SITE = 'https://www.ondemand.labcorp.com';
export const LABCORP_ALL = `${LABCORP_SITE}/products/all-tests`;
/** The two tests the owner wants shown first. */
export const FEATURED = ['advanced-health-panel', 'marker-by-labcorp-genetic-health-panel'] as const;
/** Labcorp's shop categories. Other tags on its pages (partner offers, promotions) are left out. */
export const CATEGORIES = [
  'Allergy',
  'COVID-19',
  'Sexual Health',
  'Fertility',
  'Immunity & Infectious Disease',
  'Heart Health',
  'Hormones',
  'Nutrition & Vitamin Health',
  "Men's Health",
  "Women's Health",
  'Annual Wellness',
  'General Health',
  'Custom Tests',
] as const;

export type LabcorpTest = {
  /** The page name in https://www.ondemand.labcorp.com/lab-tests/<slug> (or …/at-home-test-kits/<slug> for a kit). */
  slug: string;
  /** A kit mailed to the person: they collect the sample at home and mail it back (Labcorp's at-home test kits). */
  kit?: boolean;
  sku: string;
  name: string;
  /** Cash price in USD, read from the test's own page. For a build-your-own test, the lowest price. */
  price: number;
  /** Build-your-own ("Custom") tests: you pick the parts, so the price runs from `price` up to this. */
  upTo?: number;
  /** Labcorp's shop categories (without "All Tests"). */
  categories: string[];
  sample?: string;
  /** How the sample is taken: at a Labcorp lab or a kit at home. */
  collection?: string;
  age?: string;
  results?: string;
  /** Fast before the test (no food or drink but water). Other preparation is on the test's page. */
  fasting?: boolean;
  /** How long to fast, like "12" or "12-14" (hours). */
  fastHours?: string;
  hsa?: boolean;
  /** The parts of the test, as Labcorp's "What's Tested" headings name them. */
  parts?: string[];
  /** Our own words (src/data/labcorp-why.ts): what it checks, in a few words. */
  checks?: string;
  /** Our own words: who it's for and why it matters. */
  why?: string;
};

export type LabcorpFile = {
  version: 1;
  /** YYYY-MM-DD the prices were read. */
  checked: string;
  tests: LabcorpTest[];
};

export const testUrl = (slug: string, kit?: boolean) =>
  kit ? `${LABCORP_SITE}/content/labcorp-ondemand/us/en/at-home-test-kits/${slug}` : `${LABCORP_SITE}/lab-tests/${slug}`;

/* ------------------------------ reading the pages ------------------------------ */

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', reg: '®', trade: '™' };
export const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENT[n.toLowerCase()] ?? m);
const clean = (s: string) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const money = (s: string | undefined) => {
  const n = Number(String(s ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : NaN;
};

export type ListingItem = { slug: string; sku: string; name: string; price: number; upTo?: number; kit?: boolean };

/** The "All tests" page: one card per test with its name, page and price. */
export function parseListing(html: string): ListingItem[] {
  const out: ListingItem[] = [];
  const seen = new Set<string>();
  for (const card of html.split(/class="productcollection__item"/).slice(1)) {
    const link = card.match(/href="[^"]*\/(lab-tests|at-home-test-kits)\/([A-Za-z0-9-]+)(?:\.html)?"/);
    const slug = link?.[2];
    const kit = link?.[1] === 'at-home-test-kits';
    const sku = card.match(/data-sku="([^"]+)"/)?.[1] ?? '';
    const name = card.match(/title="([^"]+)"/)?.[1];
    const price = money(card.match(/data-price="([^"]*)"/)?.[1] ?? card.match(/<span>\s*\$([\d,.]+)\s*<\/span>/)?.[1]);
    if (!slug || !name || seen.has(slug)) continue;
    seen.add(slug);
    // A bundle: the card's add-to-cart button carries the highest price you can build it up to.
    const max = /data-isbundleproduct="true"/.test(card) ? money(card.match(/data-finalPriceMax="([^"]*)"/)?.[1]) : NaN;
    out.push({ slug, sku, name: decode(name).trim(), price, ...(max > price ? { upTo: max } : {}), ...(kit ? { kit: true } : {}) });
  }
  return out;
}

const detail = (html: string, label: string) => {
  const m = html.match(new RegExp(`<span class="bold-text">\\s*${label}\\s*:?\\s*</span>\\s*<span[^>]*>([\\s\\S]*?)</span>`, 'i'));
  return m ? clean(m[1]) || undefined : undefined;
};

/** One test's page: price, categories, sample, results time, preparation and the parts tested. */
export function parseProduct(html: string): Omit<LabcorpTest, 'slug' | 'checks' | 'why'> | null {
  const box = html.match(/data-layer-productName="([^"]*)"\s+data-layer-productID="([^"]*)"\s+data-layer-price="([^"]*)"/);
  if (!box) return null;
  const price = money(box[3]);
  const cats = clean(html.match(/class="data-layer-primaryCategory[^"]*">([\s\S]*?)<\/div>/)?.[1] ?? '')
    .split(',')
    .map((s) => s.replace(/’/g, "'").trim())
    .filter((s) => (CATEGORIES as readonly string[]).includes(s));
  // Preparation: only whether to fast and for how long. The rest stays on Labcorp's page.
  const prepRaw = html.match(/<b>\s*Preparation:?\s*<\/b>([\s\S]*?)<\/p>/i)?.[1];
  const prep = prepRaw ? clean(prepRaw) : '';
  const fast = prep.match(/\bfast(?:ing)? for (\d+(?:\s*[-–]\s*\d+)?) hours/i);
  // "What's Tested": a package of smaller tests (their names), or one test's parts (accordion titles).
  // It ends where "Why Consider This Test" or the FAQ starts.
  const start = html.search(/productchemistry-title|cmp-package-container-header/);
  let parts: string[] = [];
  if (start >= 0) {
    const rest = html.slice(start);
    const end = rest.search(/drawer-header|cmp-card-container-header|accordion-header/);
    const sec = end > 0 ? rest.slice(0, end) : rest.slice(0, 60_000);
    const pkg = [...sec.matchAll(/class="cmp-package-container-title[^"]*">([\s\S]*?)<\//g)].map((m) => clean(m[1]));
    const acc = [...sec.matchAll(/class="cmp-accordion__title">([\s\S]*?)<\/span>/g)].map((m) => clean(m[1]));
    parts = [...new Set((pkg.length ? pkg : acc).filter((x) => x && !x.endsWith('?')))].slice(0, 20);
  }
  const hsa = detail(html, 'HSA/FSA');
  return {
    sku: box[2],
    name: clean(box[1]),
    price,
    categories: [...new Set(cats)],
    sample: detail(html, 'Sample Type'),
    collection: detail(html, 'Collection Method'),
    age: detail(html, 'Age'),
    // "2-5 days from when your sample arrives at our lab" → "2-5 days".
    results: detail(html, 'Results')?.replace(/\s*(from|after) (when|the time)[\s\S]*$/i, '').replace(/\.$/, '').trim() || undefined,
    fasting: prepRaw ? !!fast : undefined,
    ...(fast ? { fastHours: fast[1].replace(/\s*[–-]\s*/, '-') } : {}),
    hsa: hsa ? /accepted|yes/i.test(hsa) : undefined,
    parts: parts.length ? parts : undefined,
  };
}

/* ------------------------------ checking a file ------------------------------ */

const num = (n: unknown) => typeof n === 'number' && isFinite(n) && n > 0 && n <= 5000;
const str = (s: unknown, max = 400) => s === undefined || (typeof s === 'string' && s.length <= max);

/** Is this a Labcorp file we can trust the shape of? Anything odd and the phone keeps what it has. */
export function validLabcorpFile(x: any): x is LabcorpFile {
  if (!x || x.version !== 1 || typeof x.checked !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.checked)) return false;
  if (!Array.isArray(x.tests) || x.tests.length < 20) return false;
  const slugs = new Set<string>();
  for (const t of x.tests) {
    if (!t || typeof t.slug !== 'string' || !/^[A-Za-z0-9-]{2,90}$/.test(t.slug) || slugs.has(t.slug)) return false;
    slugs.add(t.slug);
    if (typeof t.name !== 'string' || !t.name || t.name.length > 120 || !num(t.price)) return false;
    if (t.upTo !== undefined && !(num(t.upTo) && t.upTo > t.price)) return false;
    if (t.kit !== undefined && typeof t.kit !== 'boolean') return false;
    if (!Array.isArray(t.categories) || !t.categories.every((c: unknown) => typeof c === 'string' && c.length < 60)) return false;
    for (const k of ['sample', 'collection', 'age', 'results', 'fastHours', 'checks', 'why', 'sku'] as const) if (!str(t[k])) return false;
    if (t.parts !== undefined && !(Array.isArray(t.parts) && t.parts.every((p: unknown) => typeof p === 'string' && p.length < 120))) return false;
  }
  return FEATURED.every((s) => slugs.has(s));
}

/** A newly read price within 40%–250% of last week's is a real change, not a misread. */
export const believable = (old: number, next: number) => next >= 1 && next <= 5000 && next >= old * 0.4 && next <= old * 2.5;

/* ------------------------------ what the app uses ------------------------------ */

let current: LabcorpFile = require('@/data/labcorp-ondemand.json') as LabcorpFile;

export const labcorpFile = () => current;
export const labcorpTests = () => current.tests;
export const labcorpTest = (slug: string) => current.tests.find((t) => t.slug === slug);

/** Use this file. Older than what's in use, or the wrong shape: ignored. */
export function applyLabcorp(f: unknown): boolean {
  if (!validLabcorpFile(f)) return false;
  if (f.checked < current.checked) return false;
  current = f;
  return true;
}

// A test sits under its most telling topic: Labcorp tags most tests "General Health" too, so the specific
// topics win. Yearly checkups come early so the everyday panels (CBC, CMP, cholesterol, A1C) stay together.
const GROUP_BY = ['Allergy', 'COVID-19', 'Sexual Health', 'Immunity & Infectious Disease', 'Annual Wellness', 'Fertility', 'Nutrition & Vitamin Health', 'Heart Health', 'Hormones', "Women's Health", "Men's Health", 'General Health', 'Custom Tests'];
// Groups in the order people look for them: everyday health first, then specific needs.
const GROUP_ORDER = ['Annual Wellness', 'General Health', 'Heart Health', 'Hormones', "Women's Health", "Men's Health", 'Nutrition & Vitamin Health', 'Fertility', 'Sexual Health', 'Immunity & Infectious Disease', 'Allergy', 'COVID-19', 'Custom Tests', 'Other'];
const order = (c: string) => (GROUP_ORDER.indexOf(c) + 1 || 99);

/** Featured first, then by category (a test sits under its first category), cheapest first in each. */
export function labcorpSections(tests = current.tests): { featured: LabcorpTest[]; groups: { category: string; tests: LabcorpTest[] }[] } {
  const featured = FEATURED.map((s) => tests.find((t) => t.slug === s)).filter((t): t is LabcorpTest => !!t);
  const by = new Map<string, LabcorpTest[]>();
  for (const t of tests) {
    if ((FEATURED as readonly string[]).includes(t.slug)) continue;
    const c = GROUP_BY.find((x) => t.categories.includes(x)) ?? 'Other';
    by.set(c, [...(by.get(c) ?? []), t]);
  }
  const groups = [...by.entries()]
    .map(([category, list]) => ({ category, tests: list.sort((a, b) => a.price - b.price || a.name.localeCompare(b.name)) }))
    .sort((a, b) => order(a.category) - order(b.category));
  return { featured, groups };
}

/** Lowest and highest price in the catalog. */
export function labcorpRange(tests = current.tests): [number, number] {
  const p = tests.map((t) => t.price);
  return [Math.min(...p), Math.max(...p)];
}

/* ------------------------------ on the phone ------------------------------ */

type Store = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
const KEY = 'labcorp-file-v1';
const CHECKED = 'labcorp-checked-v1';
const WEEK = 7 * 86_400_000;

/** Use the last downloaded file, without any network. */
export async function loadStoredLabcorp(store: Store): Promise<void> {
  try {
    const raw = await store.getItem(KEY);
    if (raw) applyLabcorp(JSON.parse(raw));
  } catch {}
}

/** Download the file if a week has passed (the caller checks for Wi-Fi). Never throws. */
export async function refreshLabcorp(store: Store, now = Date.now()): Promise<boolean> {
  const last = Number((await store.getItem(CHECKED).catch(() => null)) ?? 0);
  if (now - last < WEEK) return false;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    const res = await fetch(LABCORP_URL, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`labcorp ${res.status}`);
    const f = await res.json();
    await store.setItem(CHECKED, String(now));
    if (!applyLabcorp(f)) return false;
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
