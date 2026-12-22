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
 * - Walgreens shelf prices (`source: SHELF`) were read by a person from a photo of the store shelf on
 *   2026-12-21: a store-visit price, verified for that day. A price tag that could not be read clearly
 *   (the 7 panel drug test) is left out.
 * - `sensitive` (HIV, pregnancy, ovulation, drug screens, fentanyl, paternity, product checks): calm and
 *   private. No notifications, no Home card, never sent to a cloud AI. Saved results are marked sensitive.
 * - Every test saves into the person's health graph (lib/home-test-save.ts):
 *   `catalog`: lab-catalog.ts ids a body result is saved under (lab-store.ts saveLabReport with source
 *   'typed' + source_detail 'home_test'), one row per thing measured.
 *   `fact`: a test of something other than the body (tap water, a product) or not a medical test
 *   (ancestry, paternity): saved as a loose_facts record the person owns, source_detail 'home_test'.
 */

export type Store = 'cvs' | 'walgreens' | 'walmart';
export type HomeTestId =
  | 'covid'
  | 'covidflu'
  | 'rsvcombo'
  | 'pregnancy'
  | 'ovulation'
  | 'uti'
  | 'hiv'
  | 'a1c'
  | 'cholesterol'
  | 'fit'
  | 'glucose'
  | 'drugs'
  | 'fentanyl'
  | 'alcohol'
  | 'water'
  | 'ancestry'
  | 'paternity'
  | 'productcheck'
  | 'syphilis'
  | 'stipanel'
  | 'fertility'
  | 'vaginalph'
  | 'menopause'
  | 'ketones'
  | 'radon'
  | 'earlygender'
  | 'bpmonitor'
  | 'pulseox'
  | 'peakflow'
  | 'thermometer';
/** The words a home test's result window uses. Invalid (a line didn't show) is its own answer, never negative. */
export type ResultWord = 'Positive' | 'Negative' | 'Reactive' | 'Invalid' | 'Normal' | 'Low' | 'Elevated' | 'Trace' | 'Small' | 'Moderate' | 'Large';
export const RESULT_WORDS: ResultWord[] = ['Positive', 'Negative', 'Reactive', 'Invalid', 'Normal', 'Low', 'Elevated', 'Trace', 'Small', 'Moderate', 'Large'];
/** A home test that is not a result about the person's body: saved as a fact record, not a lab result. */
export type FactKind = 'water' | 'ancestry' | 'paternity' | 'product' | 'radon' | 'gender';
/** A home device whose number is saved as a reading (vitals), not a test result. */
export type DeviceReading = 'bp' | 'oxygen' | 'peakflow' | 'temp';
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
  /** Where this price came from, when not the test's own `source` (a shelf photo). */
  source?: string;
  /** YYYY-MM-DD this price was read, when not the test's `checked`. */
  on?: string;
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
  /** lab-catalog.ts ids a body result is saved under, one row each. */
  catalog?: string[];
  /** The words on the box for a positive/negative result (default Positive, Negative, Invalid). */
  words?: ResultWord[];
  /** Not a body result: saved as a fact record (lib/home-test-save.ts). */
  fact?: FactKind;
  /** Not a medical test (ancestry, paternity): no health advice. */
  notMedical?: boolean;
  /** Mailed to a lab: the result comes later, from the company. */
  mailIn?: boolean;
  /** Another way to take the same test, with its own rows (saliva instead of a urine cup). */
  alt?: { key: 'saliva'; catalog: string[] };
  /** A device (blood pressure monitor, oximeter, peak flow meter, thermometer): its number saves as a reading. */
  reading?: DeviceReading;
  free?: FreeOption[];
};

export const HOME_TESTS_CHECKED = '2026-12-13';
export const RECHECK_EVERY = 'quarter';

const FEED = 'Store listing price via Google Shopping feed, 2026-12-13';
export const SHELF_DATE = '2026-12-21';
export const SHELF = 'Walgreens shelf photo, 2026-12-21';
const shelf = { source: SHELF, on: SHELF_DATE } as const;
/** Prices read on the stores' own pages on 2026-12-21 (the listing in `seen`). */
export const PAGE = 'Store page, 2026-12-21';
const page = (seen?: string) => ({ source: PAGE, on: SHELF_DATE, ...(seen ? { seen } : {}) });
const CVS_DRUG = 'https://www.cvs.com/shop/health-medicine/home-tests/alcohol-drug-tests';
const WAG_SCREEN = 'https://www.walgreens.com/q/home+screening+tests';

/** Urine drug screen rows, the 14-panel common list (lab-catalog.ts u-drug-*), plus "another drug" on the cup. */
export const DRUG_ROWS = [
  'u-drug-thc',
  'u-drug-cocaine',
  'u-drug-opiates',
  'u-drug-amphetamine',
  'u-drug-methamphetamine',
  'u-drug-benzodiazepines',
  'u-drug-oxycodone',
  'u-drug-mdma',
  'u-drug-pcp',
  'u-drug-barbiturates',
  'u-drug-methadone',
  'u-drug-buprenorphine',
  'u-drug-tricyclics',
  'u-drug-propoxyphene',
  'u-urine-drug-screen',
];
/** Saliva (mouth swab) drug screen rows. */
export const SALIVA_ROWS = ['o-drug-thc', 'o-drug-cocaine', 'o-drug-opiates', 'o-drug-amphetamine', 'o-drug-methamphetamine', 'o-drug-benzodiazepines', 'o-drug-screen'];
/** A home STI kit's report, typed in: one row per infection. */
export const STI_ROWS = ['u-chlamydia-home', 'u-gonorrhea-home', 'u-trichomonas', 'syphilis', 'hiv-1-2-antigen-antibody'];

export const HOME_TESTS: HomeTest[] = [
  {
    id: 'covidflu',
    product: 'covid flu home test',
    brands: ['BinaxNOW COVID-19/Flu A&B', 'Flowflex Plus COVID-19 and Flu A/B', 'iHealth COVID-19/Flu A&B', 'Walgreens COVID-19 & Flu A+B', '2san 3-in-1 COVID-19 + Flu A&B'],
    prices: [
      { store: 'cvs', low: 12.99, high: 21.99, item: 'Flowflex Plus, BinaxNOW, iHealth', seen: 'https://www.cvs.com/shop/binaxnow-covid-19-flu-a-b-combo-self-test-2-ct-prodid-668672' },
      { store: 'walgreens', low: 22.99, item: 'Walgreens brand (2 tests; sale 2 boxes for $40), 2san 3-in-1, BinaxNOW', ...shelf },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA 510(k) cleared: Flowflex Plus K250377 (2025). FDA De Novo for the first home COVID + flu combo test (Healgen). Other brands say FDA cleared or authorized.',
    source: `${FEED}; ${SHELF}`,
    emergency: true,
    catalog: ['sw-covid-19', 'sw-influenza-a-antigen', 'sw-influenza-b-antigen'],
  },
  {
    id: 'rsvcombo',
    product: 'rsv flu covid home test',
    brands: ['Walgreens RSV + Flu A/B + COVID', 'Flowflex Plus RSV + Flu A/B + COVID'],
    prices: [{ store: 'walgreens', low: 23.99, high: 27.99, item: 'Walgreens brand $23.99, Flowflex Plus $27.99', count: 2, ...shelf }],
    checked: SHELF_DATE,
    fda: 'Sold as an FDA-authorized or cleared home test (maker’s label). Clearance numbers not checked.',
    source: SHELF,
    emergency: true,
    catalog: ['sw-covid-19', 'sw-influenza-a-antigen', 'sw-influenza-b-antigen', 'sw-rsv'],
  },
  {
    id: 'covid',
    product: 'covid-19 antigen home test',
    brands: ['iHealth COVID-19 Antigen', 'BinaxNOW COVID-19', 'Walgreens At-Home COVID-19', 'Flowflex COVID-19 Antigen', 'FaStep COVID-19 Antigen Pen'],
    prices: [
      { store: 'cvs', low: 18.99, item: 'iHealth', count: 2, seen: 'https://www.cvs.com/shop/ihealth-covid-19-antigen-rapid-test-2-ct-prodid-432457' },
      { store: 'walgreens', low: 16.99, high: 19.99, item: 'Walgreens brand $16.99 (2 tests), FaStep pen $17.99, Flowflex $19.99 (2 tests)', ...shelf },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA cleared or authorized (maker’s label). Free federal tests (COVIDtests.gov) stopped in 2025.',
    source: `${FEED}; ${SHELF}`,
    emergency: true,
    catalog: ['sw-covid-19'],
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
    catalog: ['lh'],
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
    catalog: ['u-nitrite', 'u-leukocyte-esterase'],
    words: ['Positive', 'Negative'],
  },
  {
    id: 'hiv',
    product: 'oraquick hiv test',
    brands: ['OraQuick In-Home HIV Test'],
    prices: [{ store: 'walgreens', low: 44.99, item: 'OraQuick', count: 1, seen: 'https://www.walgreens.com/store/c/oraquick-hiv-self-test/ID=300465425-product', ...shelf }],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA approved (PMA BP120001, July 2012).',
    source: `${FEED}; ${SHELF}`,
    sensitive: true,
    free: ['takemehome', 'cdcTesting'],
    catalog: ['hiv-1-2-oral-antibody'],
    words: ['Reactive', 'Negative', 'Invalid'],
  },
  {
    id: 'a1c',
    product: 'a1c home test',
    brands: ['ReliOn A1C Self Test', 'A1CNow Self Check'],
    prices: [
      { store: 'walmart', low: 36.86, item: 'ReliOn A1C', count: 2, seen: 'https://www.walmart.com/ip/ReliOn-A1C-Self-Test-System/651908906' },
      { store: 'cvs', low: 52.79, item: 'CVS At Home A1C', ...page('https://www.cvs.com/shop/cvs-at-home-a1c-test-kit-prodid-496010') },
      { store: 'walgreens', low: 49.99, item: 'A1C home test', ...page(WAG_SCREEN) },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'FDA 510(k) cleared (A1CNow line, K090413). Not for diagnosing diabetes.',
    source: `${FEED}; ${PAGE}`,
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
    brands: ['Second Generation FIT (Pinnacle BioLabs)', '2san Colorectal Health Test', "Reese's ColoTest"],
    prices: [
      { store: 'cvs', low: 19.99, high: 34.99, item: "Reese's ColoTest $19.99 (store page), Second Generation FIT $34.99", seen: 'https://www.cvs.com/shop/second-generation-fit-home-colon-cancer-test-prodid-2450242' },
      { store: 'walgreens', low: 12.99, item: '2san Colorectal Health Test', ...shelf },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'Cleared over the counter for hidden blood in stool. In 2024 the FDA warned the maker of Second Generation FIT that selling it for colon cancer screening needs approval. 2san’s clearance not checked. A FIT kit from a clinic is the guideline choice.',
    source: `${FEED}; ${SHELF}; ${PAGE}`,
    free: ['chc'],
    catalog: ['st-fit'],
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
    brands: ['Walgreens THC', 'Walgreens Cocaine', 'Walgreens 4 Panel', 'Walgreens 7 Panel', 'Walgreens 14 Panel', 'CVS drug test cups', 'CVS 6-drug saliva test', 'Easy@Home'],
    prices: [
      { store: 'walmart', low: 9.99, item: 'Easy@Home (marketplace seller)', count: 5 },
      // The 7 panel's tag could not be read clearly on the shelf photo: left out, never guessed.
      { store: 'walgreens', low: 16.99, high: 39.99, item: 'Shelf: THC $16.99, Cocaine $19.99, 4 panel $28.99, 14 panel $37.99. Store page: cups $19.99, $29.99, $39.99', source: `${SHELF}; ${PAGE}`, on: SHELF_DATE, seen: WAG_SCREEN },
      { store: 'cvs', low: 17.49, high: 37.99, item: 'Cups $20.99, $28.49, $37.99; THC $17.49; saliva 6-drug $25.99, THC 2-pack $29.49', ...page(CVS_DRUG) },
    ],
    checked: HOME_TESTS_CHECKED,
    fda: 'Over-the-counter drug screens are FDA 510(k) cleared as a class. Product clearance numbers not checked.',
    source: `${FEED}; ${SHELF}`,
    sensitive: true,
    emergency: true,
    catalog: DRUG_ROWS,
    alt: { key: 'saliva', catalog: SALIVA_ROWS },
  },
  {
    id: 'fentanyl',
    product: 'fentanyl home drug test',
    brands: ['2san Fentanyl Home Drug Test'],
    prices: [
      { store: 'walgreens', low: 17.99, high: 19.99, item: '2san Fentanyl (urine): shelf $19.99, store page $17.99', count: 1, source: `${SHELF}; ${PAGE}`, on: SHELF_DATE, seen: WAG_SCREEN },
      { store: 'cvs', low: 20.79, item: 'Fentanyl urine test', ...page(CVS_DRUG) },
    ],
    checked: SHELF_DATE,
    fda: 'Over-the-counter urine drug screens are FDA 510(k) cleared as a class. This product’s clearance not checked.',
    source: `${SHELF}; ${PAGE}`,
    sensitive: true,
    emergency: true,
    catalog: ['u-fentanyl'],
  },
  {
    id: 'alcohol',
    product: 'breath alcohol tester',
    brands: ['BACtrack'],
    prices: [
      { store: 'walgreens', low: 59.99, high: 79.99, item: 'BACtrack: shelf $64.99 and $79.99; store page S35 $59.99, T60 $79.99', source: `${SHELF}; ${PAGE}`, on: SHELF_DATE, seen: WAG_SCREEN },
      { store: 'cvs', low: 42.99, item: 'BACtrack keychain', ...page(CVS_DRUG) },
    ],
    checked: SHELF_DATE,
    fda: 'Breath alcohol testers are regulated by the FDA as devices. Model clearance numbers not checked.',
    source: `${SHELF}; ${PAGE}`,
    sensitive: true,
    emergency: true,
    catalog: ['br-breath-alcohol'],
  },
  {
    id: 'water',
    product: 'home water test kit',
    brands: ['2san Home Water Test'],
    prices: [{ store: 'walgreens', low: 17.99, item: '2san Home Water Test', ...shelf }],
    checked: SHELF_DATE,
    fda: 'Not a medical test: it checks tap water, not your body. Drinking water rules come from the EPA. Kit accuracy not checked.',
    source: SHELF,
    fact: 'water',
  },
  {
    id: 'ancestry',
    product: 'homedna ancestry',
    brands: ['HomeDNA Ancestry'],
    prices: [{ store: 'walgreens', low: 24.99, item: 'HomeDNA Ancestry (mail-in kit)', ...shelf }],
    checked: SHELF_DATE,
    fda: 'Not a medical test. Ancestry DNA kits do not check your health.',
    source: SHELF,
    fact: 'ancestry',
    notMedical: true,
    mailIn: true,
  },
  {
    id: 'paternity',
    product: 'paternity test kit',
    brands: ['Walgreens Paternity Test Kit'],
    prices: [
      { store: 'walgreens', low: 29.99, high: 119.99, item: 'Kit $29.99 on the shelf (lab fee extra); $119.99 kit on the store page', source: `${SHELF}; ${PAGE}`, on: SHELF_DATE },
      { store: 'cvs', low: 109.99, item: 'Paternity test, lab fee included', ...page('https://www.cvs.com/shop/home-health-care/home-tests/parental-dna-gender-tests') },
    ],
    checked: SHELF_DATE,
    fda: 'Not a medical test. A home kit is for your own information; a court usually needs a witnessed (legal) test.',
    source: `${SHELF}; ${PAGE}`,
    sensitive: true,
    fact: 'paternity',
    notMedical: true,
    mailIn: true,
  },
  {
    id: 'productcheck',
    product: 'verifique cannabis test',
    brands: ['Verifique Cannabis Test', 'Verifique Cocaine Test', 'DrugCheck fentanyl test strips'],
    prices: [
      { store: 'walgreens', low: 19.99, item: 'Verifique Cannabis (shelf) or Cocaine (store page) surface test', source: `${SHELF}; ${PAGE}`, on: SHELF_DATE, seen: 'https://www.walgreens.com/store/c/drug-and-alcohol-tests/ID=361307-tier3' },
      { store: 'cvs', low: 9.99, item: 'DrugCheck fentanyl test strips', count: 10, ...page(CVS_DRUG) },
    ],
    checked: SHELF_DATE,
    fda: 'Tests a product (a pill, powder, vape pen, edible or sample), not a person, so it is not a medical test. FDA status not checked.',
    source: `${SHELF}; ${PAGE}`,
    sensitive: true,
    emergency: true,
    fact: 'product',
  },
  {
    id: 'syphilis',
    product: 'first to know syphilis test',
    brands: ['First To Know Syphilis Test'],
    prices: [{ store: 'walgreens', low: 29.99, item: 'First To Know (finger stick)', count: 1, ...page(WAG_SCREEN) }],
    checked: SHELF_DATE,
    fda: 'FDA De Novo authorized (DEN230090, 2024): the first home syphilis antibody test.',
    source: PAGE,
    sensitive: true,
    catalog: ['syphilis'],
    free: ['cdcTesting'],
  },
  {
    id: 'stipanel',
    product: 'std test kit',
    brands: ['CVS Common STI Test Kit', 'Simple HealthKit'],
    prices: [{ store: 'cvs', low: 69.99, high: 89.99, item: 'Simple HealthKit $69.99, CVS Common STI $89.99 (mail-in)', ...page('https://www.cvs.com/shop/home-health-care/home-tests/std-hiv-tests') }],
    checked: SHELF_DATE,
    fda: 'Mail-in kits: a lab runs the tests. FDA status of each kit not checked.',
    source: PAGE,
    sensitive: true,
    mailIn: true,
    catalog: STI_ROWS,
    free: ['cdcTesting'],
  },
  {
    id: 'fertility',
    product: 'male fertility test',
    brands: ['SwimCount', 'DDC Male Fertility Test', 'SpermCheck'],
    prices: [],
    checked: SHELF_DATE,
    fda: 'Home sperm screens are FDA cleared as a class. Product clearance numbers not checked.',
    source: 'Seen 2026-12-21: SwimCount $54.99, DDC $47.99 (store not recorded); SpermCheck at CVS, price not verified.',
    sensitive: true,
    catalog: ['sm-sperm-count-home'],
    words: ['Normal', 'Low', 'Invalid'],
  },
  {
    id: 'vaginalph',
    product: 'vaginal health screening kit',
    brands: ['Walgreens Screening Kit for Vaginal Health', 'Winx Test+Treat', 'CVS Feminine Screening Kit'],
    prices: [{ store: 'walgreens', low: 12.99, item: 'Walgreens Screening Kit for Vaginal Health', ...page('https://www.walgreens.com/store/c/productlist/N=100072463') }],
    checked: SHELF_DATE,
    fda: 'Vaginal pH screens are FDA cleared as a class. Product clearance numbers not checked. Winx ($18.99) and the CVS kit price not verified by store.',
    source: PAGE,
    sensitive: true,
    catalog: ['sw-vaginal-ph-home'],
    words: ['Normal', 'Elevated', 'Invalid'],
  },
  {
    id: 'menopause',
    product: 'menopause test',
    brands: ['Walgreens One Step Menopause', 'Clearblue Menopause Stage Indicator'],
    prices: [{ store: 'walgreens', low: 9.99, item: 'One Step Menopause (this store page may be old)', ...page('https://www.walgreens.com/findcare/category/labsandat-homekits') }],
    checked: SHELF_DATE,
    fda: 'Urine FSH tests are FDA cleared as a class. Product clearance numbers not checked.',
    source: `${PAGE} (the listing may be old)`,
    sensitive: true,
    catalog: ['u-fsh-home'],
  },
  {
    id: 'ketones',
    product: 'ketone test strips',
    brands: ['Walgreens Ketone Test Strips', 'Ketostix', 'CVS Ketocare'],
    prices: [{ store: 'walgreens', low: 12.99, item: 'Walgreens Ketone strips', count: 50, ...page(WAG_SCREEN) }],
    checked: SHELF_DATE,
    fda: 'Urine ketone strips are FDA cleared as a class. Product clearance numbers not checked.',
    source: PAGE,
    emergency: true,
    catalog: ['u-ketones'],
    words: ['Negative', 'Trace', 'Small', 'Moderate', 'Large'],
  },
  {
    id: 'radon',
    product: 'radon test kit',
    brands: ['Safe Home Premium Radon Test Kit'],
    prices: [{ store: 'cvs', low: 14.99, item: 'Safe Home Premium (mail-in)', ...page('https://www.cvs.com/shop/safe-home-premium-radon-test-kit-prodid-945948') }],
    checked: SHELF_DATE,
    fda: 'Not a medical test: it checks the air in your home. Radon advice comes from the EPA.',
    source: PAGE,
    fact: 'radon',
    mailIn: true,
  },
  {
    id: 'earlygender',
    product: 'early gender dna test',
    brands: ['SneakPeek Early Gender DNA Test', 'Peekaboo Early Gender Test'],
    prices: [{ store: 'cvs', low: 19.99, high: 26.49, item: 'Peekaboo $19.99; SneakPeek $26.49 on sale (lab fee extra)', ...page('https://www.cvs.com/shop/home-health-care/home-tests/parental-dna-gender-tests') }],
    checked: SHELF_DATE,
    fda: 'Not a medical test: it guesses the baby\'s sex from a drop of the mother\'s blood, mailed to a lab.',
    source: PAGE,
    sensitive: true,
    fact: 'gender',
    notMedical: true,
    mailIn: true,
  },
  // Home devices: the number they show saves as a reading in the health record (vitals), like the meter tool.
  {
    id: 'bpmonitor',
    product: 'blood pressure monitor',
    brands: ['Upper arm monitor', 'Wrist monitor'],
    prices: [{ store: 'walgreens', low: 29.99, high: 129.99, item: 'Upper arm and wrist monitors', source: PAGE, on: SHELF_DATE, seen: WAG_SCREEN }],
    checked: SHELF_DATE,
    fda: 'A medical device. Upper arm cuffs that are clinically validated (validatebp.org) read best.',
    source: PAGE,
    emergency: true,
    reading: 'bp',
  },
  {
    id: 'pulseox',
    product: 'pulse oximeter',
    brands: ['Fingertip pulse oximeter'],
    prices: [{ store: 'walgreens', low: 34.99, high: 64.99, item: 'Fingertip pulse oximeters', source: PAGE, on: SHELF_DATE, seen: WAG_SCREEN }],
    checked: SHELF_DATE,
    fda: 'Over-the-counter oximeters are not cleared for medical use, and the FDA warns they can read high on darker skin.',
    source: PAGE,
    emergency: true,
    reading: 'oxygen',
  },
  {
    id: 'peakflow',
    product: 'peak flow meter',
    brands: ['Peak flow meter'],
    prices: [{ store: 'walgreens', low: 21.99, item: 'Peak flow meter', source: PAGE, on: SHELF_DATE, seen: WAG_SCREEN }],
    checked: SHELF_DATE,
    fda: 'A medical device for asthma plans. Compare with your own best number.',
    source: PAGE,
    emergency: true,
    reading: 'peakflow',
  },
  {
    // Price not verified on 2026-12-21: no price shown, the store buttons still work.
    id: 'thermometer',
    product: 'digital thermometer',
    brands: ['Digital thermometer'],
    prices: [],
    checked: SHELF_DATE,
    fda: 'A medical device. Mouth, ear, forehead and armpit readings differ a little.',
    source: 'Price not verified',
    emergency: true,
    reading: 'temp',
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
