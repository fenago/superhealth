import type { RangeKey } from '@/data/ranges';

/**
 * Common lab tests a person can order themselves, with cash prices from the labs' own public pages.
 *
 * These are the prices built into the app. Every week scripts/update-prices.ts (a GitHub job) reads
 * each `url`, updates public-data/prices.json, and phones download it (lib/price-file.ts), so prices and
 * new tests arrive without a new build. Each `url` opens that exact test's page, not the lab's homepage.
 *
 * All three: a doctor working with the seller orders the test, so the person doesn't need their own
 * doctor's order. Quest adds a doctor-review fee (from $6) at checkout.
 * Quest doesn't sell in Arizona, Hawaii or Puerto Rico; Labcorp OnDemand isn't sold in every state either.
 *
 * Jason Health (jasonhealth.com) is listed first and is the owner's first pick: it sells the same Quest
 * tests (same Quest test codes) for less, with no extra fee at the lab ("Quest will not ask you to pay
 * anything else"), walk in at about 2,300 Quest labs, no appointment, results emailed in 1–3 days.
 * Not sold in NY, NJ or RI. HSA/FSA cards, no insurance. Prices checked 2026-12-13.
 */
export type LabId = 'jason' | 'quest' | 'labcorp';

export type LabOffer = {
  lab: LabId;
  /** The test's name on the lab's site. */
  name: string;
  price: number;
  url: string;
};

export type LabTestId = 'a1c' | 'lipid' | 'cmp' | 'cbc' | 'tsh' | 'vitd' | 'b12' | 'urine' | 'sti' | 'pregnancy' | 'fit';

export type LabTest = {
  id: LabTestId;
  /** English name, for a test added by the weekly price file that has no translated name in this build. */
  name?: string;
  offers: LabOffer[];
  /** No order from your own doctor needed (the lab's partner doctor orders it). */
  noDoctorOrder: boolean;
  /** Date the prices and links were checked (YYYY-MM-DD). */
  checked: string;
  /** Results you can type into "Your value sits here" for this test. */
  results: RangeKey[];
};

export const LAB_NAMES: Record<LabId, string> = { jason: 'Jason Health', quest: 'Quest', labcorp: 'Labcorp' };

/** Where people find the nearest lab in their maps app. */
/** Jason Health's blood draws happen at Quest labs. */
export const LAB_MAP_QUERY: Record<LabId, string> = { jason: 'Quest Diagnostics', quest: 'Quest Diagnostics', labcorp: 'Labcorp' };

const CHECKED = '2026-12-13';
const Q = 'https://www.questhealth.com/product/';
const L = 'https://www.ondemand.labcorp.com/lab-tests/';
const J = 'https://www.jasonhealth.com/';

export const LAB_TESTS: LabTest[] = [
  {
    id: 'a1c',
    offers: [
      { lab: 'jason', name: 'Hemoglobin A1c', price: 33, url: `${J}test/496-hemoglobin-a1c` },
      { lab: 'quest', name: 'Hemoglobin A1c (HbA1c) Test', price: 39, url: `${Q}hemoglobin-a1c-hba1c-test/496.html` },
      { lab: 'labcorp', name: 'Diabetes Risk (HbA1c) Test', price: 39, url: `${L}diabetes-risk-hbA1c-test` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: ['a1c'],
  },
  {
    id: 'lipid',
    offers: [
      { lab: 'jason', name: 'Lipid Panel, Standard', price: 28, url: `${J}test/7600-lipid-panel-standard` },
      { lab: 'quest', name: 'Cholesterol (Lipid) Panel', price: 59, url: `${Q}cholesterol-lipid-panel/94355.html` },
      { lab: 'labcorp', name: 'Cholesterol and Lipid Panel Test', price: 59, url: `${L}cholesterol-test-lipid-panel` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: ['ldl', 'chol', 'hdl', 'tg'],
  },
  {
    id: 'cmp',
    offers: [
      { lab: 'jason', name: 'Comprehensive Metabolic Panel', price: 26, url: `${J}test/10231-comprehensive-metabolic-panel` },
      { lab: 'quest', name: 'Comprehensive Metabolic Panel (CMP) Test', price: 49, url: `${Q}comprehensive-metabolic-panel-cmp/10231.html` },
      { lab: 'labcorp', name: 'Comprehensive Metabolic Panel (CMP)', price: 49, url: `${L}comprehensive-metabolic-panel` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: ['glu', 'k', 'na', 'egfr'],
  },
  {
    id: 'cbc',
    offers: [
      { lab: 'jason', name: 'CBC (includes Differential and Platelets)', price: 23, url: `${J}test/6399-cbc-includes-differential-and-platelets` },
      { lab: 'quest', name: 'Complete Blood Count (CBC) Test', price: 29, url: `${Q}complete-blood-count-cbc/6399.html` },
      { lab: 'labcorp', name: 'Complete Blood Count (CBC) Test', price: 29, url: `${L}complete-blood-count` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: ['hgb'],
  },
  {
    id: 'tsh',
    offers: [
      { lab: 'jason', name: 'TSH', price: 28, url: `${J}test/899-tsh` },
      { lab: 'quest', name: 'Thyroid TSH Function Test', price: 49, url: `${Q}thyroid-tsh-function-test/36127.html` },
      { lab: 'labcorp', name: 'Thyroid Stimulating Hormone (TSH) Test', price: 49, url: `${L}thyroid-stimulating-hormone-tsh-test` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: ['tsh'],
  },
  {
    id: 'vitd',
    offers: [
      { lab: 'jason', name: 'Vitamin D, 25-Hydroxy, Total', price: 63, url: `${J}test/17306-vitamin-d-25-hydroxy-total-immunoassay` },
      { lab: 'quest', name: 'Vitamin D Test', price: 75, url: `${Q}vitamin-d-test/17306.html` },
      { lab: 'labcorp', name: 'Vitamin D Test', price: 99, url: `${L}vitamin-d-test` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: ['vitd'],
  },
  {
    id: 'b12',
    offers: [
      { lab: 'jason', name: 'Vitamin B12 (Cobalamin)', price: 33, url: `${J}test/927-vitamin-b12-cobalamin` },
      { lab: 'quest', name: 'Vitamin B12 Test', price: 49, url: `${Q}vitamin-b12-test/927.html` },
      { lab: 'labcorp', name: 'Vitamin B12 Test', price: 49, url: `${L}vitamin-b12-test` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: ['b12'],
  },
  {
    id: 'urine',
    offers: [
      { lab: 'jason', name: 'Urinalysis, Complete', price: 28, url: `${J}test/5463-urinalysis-complete` },
      { lab: 'quest', name: 'Urinalysis / Urinary Tract Infection (UTI) Test', price: 40, url: `${Q}urinalysis-urinary-tract-infection-uti-test/5463.html` },
      { lab: 'labcorp', name: 'Urine Analysis Test', price: 49, url: `${L}urine-analysis` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: [],
  },
  {
    id: 'sti',
    offers: [
      // Not the same panels: Jason Health's and Quest's check 4 infections (Jason adds HIV 2), Labcorp's checks 3.
      { lab: 'jason', name: 'Full STD Panel (HIV 1 & 2, chlamydia, gonorrhea, syphilis)', price: 108, url: `${J}l/std-testing-5` },
      { lab: 'quest', name: 'STD Screening Test Panel — Basic (4 infections)', price: 149, url: `${Q}std-screening-panel-basic/37327.html` },
      { lab: 'labcorp', name: 'Chlamydia, Gonorrhea, Trichomoniasis Test', price: 189, url: `${L}sti-test-chlamydia-gonorrhea-trichomoniasis` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: [],
  },
  {
    id: 'pregnancy',
    offers: [
      { lab: 'jason', name: 'Pregnancy Blood Test (hCG, Total, Quantitative)', price: 38, url: `${J}test/8396-pregnancy-blood-test-hcg-total-quantitative` },
      { lab: 'quest', name: 'Pregnancy Test — Quantitative hCG', price: 55, url: `${Q}pregnancy-test-quantitative-hcg/8396.html` },
      { lab: 'labcorp', name: 'Quantitative hCG Pregnancy Test', price: 49, url: `${L}pregnancy-test-hcg-quantitative` },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: [],
  },
  {
    // At-home stool kit for colon cancer screening (FIT): mailed to you, mailed back. Jason Health doesn't sell one.
    id: 'fit',
    name: 'Colon cancer screening kit (FIT, at home)',
    offers: [
      { lab: 'quest', name: 'Colorectal Screening (FIT) Test Home Collection Kit', price: 79, url: `${Q}colorectal-screening-fit-home-collection-kit/11290M.html` },
      { lab: 'labcorp', name: 'ColoFIT Home Collection Test', price: 89, url: 'https://www.ondemand.labcorp.com/at-home-test-kits/colofit-colon-cancer-test' },
    ],
    noDoctorOrder: true,
    checked: CHECKED,
    results: [],
  },
];

export const getLabTest = (id: string) => LAB_TESTS.find((t) => t.id === id);

/** Lowest and highest cash price across labs. */
export const priceRange = (t: LabTest): [number, number] => {
  const p = t.offers.map((o) => o.price);
  return [Math.min(...p), Math.max(...p)];
};

/** Free and low-cost STI testing near you (CDC). */
export const CDC_GET_TESTED = 'https://gettested.cdc.gov/';
/** Community health centers charge by income (HRSA). */
export const HRSA_FINDER = 'https://findahealthcenter.hrsa.gov/';
