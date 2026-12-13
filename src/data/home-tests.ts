/**
 * NEEDS CLINICIAN REVIEW before launch (the "Then what?" wording lives in src/i18n/hometests.ts).
 *
 * Over-the-counter home tests you can buy at the drugstore (Labs promise): what each one costs,
 * what it can and can't tell you, and what to do next. Shown on /tools/home-tests.
 *
 * - Prices are cash shelf prices for one box, as a range, with the store, the box size and the date
 *   checked. They were read on 2026-12-13 from the stores' product listings as shown in the Google
 *   Shopping feed (each with the store's own product URL in `seen`). The stores' own pages block
 *   automated reading, so a person should spot-check them. A store with no verified price is left out:
 *   never invent a price. No verified price at all → `prices: []` and the screen says so.
 * - RE-CHECK PRICES EVERY QUARTER (next: 2027-03). Update `checked` when you do.
 * - Store buttons open a store SEARCH for `product`, never a product page that may die. Only the
 *   product name goes in the link: nothing about the person, ever (scripts/home-tests-selftest.ts).
 * - `sensitive` (HIV, pregnancy, ovulation, drug screens): calm and private. No notifications, no Home
 *   card, never sent to a cloud AI. Saved results take the catalog's own sensitive flag (lab-catalog.ts).
 * - `catalog`: lab-catalog.ts ids a home result can be saved under (lab-store.ts saveLabReport with
 *   source 'typed' + source_detail 'home_test').
 */

export type Store = 'cvs' | 'walgreens' | 'walmart';
export type HomeTestId = 'covid' | 'covidflu' | 'pregnancy' | 'ovulation' | 'uti' | 'hiv' | 'a1c' | 'cholesterol' | 'fit' | 'glucose' | 'drugs';
/** Free or low-cost ways to get the same test. */
export type FreeOption = 'takemehome' | 'cdcTesting' | 'chc';

export type HomePrice = {
  store: Store;
  /** Cash price in dollars for the box in `item`. */
  low: number;
  high?: number;
  /** Brand(s), as listed. */
  item: string;
  /** Tests in the box, when one size was priced. */
  count?: number;
  /** The store's listing where the price was seen (for re-checking, not shown as a button). */
  seen?: string;
};

export type HomeTest = {
  id: HomeTestId;
  /** Words sent to the store search. The product name only. */
  product: string;
  brands: string[];
  prices: HomePrice[];
  /** YYYY-MM-DD the prices and status were checked. */
  checked: string;
  /** Where the FDA status comes from. */
  fda: string;
  /** Where the price came from, in one line. */
  source: string;
  sensitive?: boolean;
  /** Emergency signs exist for this test: show the 911 button with "Then what?". */
  emergency?: boolean;
  /** lab-catalog.ts ids a home result can be saved under. */
  catalog?: string[];
  free?: FreeOption[];
};

export const HOME_TESTS_CHECKED = '2026-12-13';
export const RECHECK_EVERY = 'quarter';

const FEED = 'Store listing price via Google Shopping feed, 2026-12-13';

export const HOME_TESTS: HomeTest[] = [
  {
    id: 'covidflu',
    product: 'covid flu home test',
    brands: ['BinaxNOW COVID-19/Flu A&B', 'Flowflex Plus COVID-19 and Flu A/B', 'iHealth COVID-19/Flu A&B'],
    prices: [
      { store: 'cvs', low: 12.99, high: 21.99, item: 'Flowflex Plus, BinaxNOW, iHealth', seen: 'https://www.cvs.com/shop/binaxnow-covid-19-flu-a-b-combo-self-test-2-ct-prodid-668672' },
      { store: 'walgreens', low: 19.99, high: 24.99, item: 'Walgreens brand, BinaxNOW', seen: 'https://www.walgreens.com/store/c/binaxnow-covid-19/flu-ab-combo-self-test,-with-15-minute-results/ID=300476013-product' },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA 510(k) cleared: Flowflex Plus K250377 (2025). FDA De Novo for the first home COVID + flu combo test (Healgen). Other brands say FDA cleared or authorized.',
    source: FEED,
    emergency: true,
  },
  {
    id: 'covid',
    product: 'covid-19 antigen home test',
    brands: ['iHealth COVID-19 Antigen', 'BinaxNOW COVID-19'],
    prices: [{ store: 'cvs', low: 18.99, item: 'iHealth', count: 2, seen: 'https://www.cvs.com/shop/ihealth-covid-19-antigen-rapid-test-2-ct-prodid-432457' }],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA cleared or authorized (maker’s label). Free federal tests (COVIDtests.gov) stopped in 2025.',
    source: FEED,
    emergency: true,
  },
  {
    id: 'pregnancy',
    product: 'pregnancy test',
    brands: ['First Response Early Result', 'Clearblue'],
    prices: [
      { store: 'walmart', low: 12.98, item: 'First Response Early Result', count: 3, seen: 'https://www.walmart.com/ip/First-Response-Early-Result-Pregnancy-Test-3-count/10719898' },
      { store: 'cvs', low: 23.49, item: 'First Response Early Result', count: 3, seen: 'https://www.cvs.com/shop/first-response-early-result-pregnancy-test-3-count-prodid-555693' },
      { store: 'walgreens', low: 26.99, item: 'First Response Early Result', count: 3, seen: 'https://www.walgreens.com/store/c/first-response-early-result-pregnancy-tests/ID=300477728-product' },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA-cleared over-the-counter hCG test (device class). Product clearance numbers not checked.',
    source: FEED,
    sensitive: true,
    emergency: true,
    catalog: ['u-urine-pregnancy-test'],
    free: ['chc'],
  },
  {
    id: 'ovulation',
    product: 'ovulation test',
    brands: ['Clearblue Digital Ovulation'],
    prices: [
      { store: 'walgreens', low: 29.99, item: 'Clearblue Digital', count: 10, seen: 'https://www.walgreens.com/store/c/clearblue-digital-ovulation-test/ID=300465561-product' },
      { store: 'cvs', low: 33.79, item: 'Clearblue Digital', count: 10, seen: 'https://www.cvs.com/shop/clearblue-digital-ovulation-predictor-kit-prodid-1012810' },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA-cleared over-the-counter LH test (device class). Product clearance numbers not checked.',
    source: FEED,
    sensitive: true,
  },
  {
    id: 'uti',
    product: 'uti test strips',
    brands: ['AZO Test Strips', 'store brand UTI test strips'],
    prices: [],
    checked: HOME_TESTS_CHECKED,
    fda: 'Over-the-counter urine strips for nitrite and leukocytes are FDA cleared as a class (for example K251800). AZO’s own clearance not checked.',
    source: 'No CVS, Walgreens or Walmart price could be verified on 2026-12-13.',
    free: ['chc'],
  },
  {
    id: 'hiv',
    product: 'oraquick hiv test',
    brands: ['OraQuick In-Home HIV Test'],
    prices: [{ store: 'walgreens', low: 44.99, item: 'OraQuick', count: 1, seen: 'https://www.walgreens.com/store/c/oraquick-hiv-self-test/ID=300465425-product' }],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA approved (PMA BP120001, July 2012).',
    source: FEED,
    sensitive: true,
    free: ['takemehome', 'cdcTesting'],
  },
  {
    id: 'a1c',
    product: 'a1c home test',
    brands: ['ReliOn A1C Self Test', 'A1CNow Self Check'],
    prices: [{ store: 'walmart', low: 36.86, item: 'ReliOn A1C', count: 2, seen: 'https://www.walmart.com/ip/ReliOn-A1C-Self-Test-System/651908906' }],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA 510(k) cleared (A1CNow line, K090413). Not for diagnosing diabetes.',
    source: FEED,
    catalog: ['hemoglobin-a1c'],
    free: ['chc'],
  },
  {
    id: 'cholesterol',
    product: 'cholesterol home test',
    brands: ['CardioChek Home', 'store brand cholesterol test'],
    prices: [],
    checked: HOME_TESTS_CHECKED,
    fda: 'Home cholesterol meters are FDA cleared as a class. CardioChek Home’s own clearance not checked.',
    source: 'No CVS, Walgreens or Walmart price could be verified on 2026-12-13. A lab lipid panel is often cheaper (Get lab tests).',
    catalog: ['total-cholesterol', 'hdl-cholesterol', 'triglycerides'],
    free: ['chc'],
  },
  {
    id: 'fit',
    product: 'fit colon test',
    brands: ['Second Generation FIT (Pinnacle BioLabs)'],
    prices: [{ store: 'cvs', low: 34.99, item: 'Second Generation FIT', count: 2, seen: 'https://www.cvs.com/shop/second-generation-fit-home-colon-cancer-test-prodid-2450242' }],
    checked: HOME_TESTS_CHECKED,
    fda: 'Cleared over the counter for hidden blood in stool. In 2024 the FDA warned the maker that selling it for colon cancer screening needs approval. A FIT kit from a clinic is the guideline choice.',
    source: FEED,
    free: ['chc'],
  },
  {
    id: 'glucose',
    product: 'blood glucose meter',
    brands: ['ReliOn', 'Contour', 'OneTouch'],
    prices: [{ store: 'walmart', low: 9, high: 19.98, item: 'ReliOn meter (strips extra: 50 for $14.23)' }],
    checked: HOME_TESTS_CHECKED,
    fda: 'Blood glucose meters are FDA 510(k) cleared devices.',
    source: FEED,
    emergency: true,
    catalog: ['glucose'],
  },
  {
    id: 'drugs',
    product: 'home drug test',
    brands: ['Walgreens At-Home Drug Test', 'Easy@Home'],
    prices: [
      { store: 'walmart', low: 9.99, item: 'Easy@Home (marketplace seller)', count: 5 },
      { store: 'walgreens', low: 29.99, item: 'Walgreens At-Home Panel Drug Test' },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'Over-the-counter drug screens are FDA 510(k) cleared as a class. Product clearance numbers not checked.',
    source: FEED,
    sensitive: true,
  },
];

export const STORE_NAMES: Record<Store, string> = { cvs: 'CVS', walgreens: 'Walgreens', walmart: 'Walmart' };
export const STORES: Store[] = ['cvs', 'walgreens', 'walmart'];

/** A store's search page for the product name. Nothing else goes in the link. */
export function storeSearch(store: Store, product: string): string {
  const q = encodeURIComponent(product.trim());
  if (store === 'cvs') return `https://www.cvs.com/search?searchTerm=${q}`;
  if (store === 'walgreens') return `https://www.walgreens.com/search/results.jsp?Ntt=${q}`;
  return `https://www.walmart.com/search?q=${q}`;
}

/** Lowest and highest verified price across stores, or null when none was verified. */
export function homePriceRange(t: HomeTest): [number, number] | null {
  if (!t.prices.length) return null;
  const lows = t.prices.map((p) => p.low);
  const highs = t.prices.map((p) => p.high ?? p.low);
  return [Math.min(...lows), Math.max(...highs)];
}

export const getHomeTest = (id: string | null | undefined) => HOME_TESTS.find((t) => t.id === id);

/** Free and low-cost places. Public programs only. */
export const FREE_LINKS: Record<FreeOption, string> = {
  // Free HIV self-tests by mail, every 90 days, age 17+ (active as of 2026-12-13).
  takemehome: 'https://together.takemehome.org',
  // CDC finder: free and low-cost HIV and STI testing near you.
  cdcTesting: 'https://gettested.cdc.gov',
  // HRSA community health center finder: sliding-scale tests, often free FIT kits.
  chc: 'https://findahealthcenter.hrsa.gov',
};
