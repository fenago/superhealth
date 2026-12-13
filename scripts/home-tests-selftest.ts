/**
 * Home tests from the drugstore (src/data/home-tests.ts, src/i18n/hometests.ts). Pure: no phone needed.
 * Run: bun scripts/home-tests-selftest.ts
 */
import { FREE_LINKS, HOME_TESTS, STORES, homePriceRange, storeSearch } from '@/data/home-tests';
import { testById } from '@/data/lab-catalog';
import catalog from '@/i18n/hometests';

let fails = 0;
let passes = 0;
const check = (name: string, ok: unknown, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  if (!ok) console.log(`FAIL ${name}${got === undefined ? '' : ` → ${JSON.stringify(got)}`}`);
};

const en = catalog.en as Record<string, string>;
const es = catalog.es as Record<string, string | undefined>;
const ht = catalog.ht as Record<string, string | undefined>;

// 1. Every test has a source and a checked date; prices are real numbers.
for (const t of HOME_TESTS) {
  check(`${t.id}: source`, t.source.trim().length > 10, t.source);
  check(`${t.id}: checked date`, /^\d{4}-\d{2}-\d{2}$/.test(t.checked) && !Number.isNaN(Date.parse(t.checked)), t.checked);
  check(`${t.id}: FDA status`, t.fda.trim().length > 10, t.fda);
  check(`${t.id}: brands`, t.brands.length > 0);
  for (const p of t.prices) {
    check(`${t.id}/${p.store}: price`, p.low > 0 && p.low < 500 && (p.high == null || p.high >= p.low), p);
    if (p.seen) check(`${t.id}/${p.store}: seen on the store`, p.seen.includes(p.store), p.seen);
  }
  const r = homePriceRange(t);
  check(`${t.id}: range matches prices`, t.prices.length ? !!r && r[0] <= r[1] : r === null, r);
  for (const cat of t.catalog ?? []) check(`${t.id}: catalog id ${cat}`, !!testById(cat), cat);
  for (const f of t.free ?? []) check(`${t.id}: free link ${f}`, FREE_LINKS[f]?.startsWith('https://'), f);
}
check('unique ids', new Set(HOME_TESTS.map((t) => t.id)).size === HOME_TESTS.length);

// 2. Store links are searches that carry only the product name.
for (const t of HOME_TESTS) {
  for (const s of STORES) {
    const url = storeSearch(s, t.product);
    const u = new URL(url);
    const q = [...u.searchParams.entries()];
    check(`${t.id}/${s}: one search param`, q.length === 1, q);
    check(`${t.id}/${s}: param is the product name`, q[0]?.[1] === t.product.trim(), q);
    check(`${t.id}/${s}: store host`, u.hostname === `www.${s}.com`, u.hostname);
    check(`${t.id}/${s}: a search, not a product page`, /search/.test(u.pathname), u.pathname);
  }
  check(`${t.id}: product name is short words only`, /^[a-z0-9 \-]{3,40}$/.test(t.product), t.product);
}
// Nothing about a person can sneak in: the link is a pure function of the product name.
check('no extra data', storeSearch('cvs', 'pregnancy test') === 'https://www.cvs.com/search?searchTerm=pregnancy%20test');
check('walgreens shape', storeSearch('walgreens', 'a1c home test') === 'https://www.walgreens.com/search/results.jsp?Ntt=a1c%20home%20test');
check('walmart shape', storeSearch('walmart', 'uti test strips') === 'https://www.walmart.com/search?q=uti%20test%20strips');

// 3. Sensitive tests are flagged, and so are the catalog tests they save into.
for (const id of ['hiv', 'pregnancy', 'drugs'] as const) check(`${id}: sensitive`, HOME_TESTS.find((t) => t.id === id)?.sensitive === true);
for (const t of HOME_TESTS) for (const cat of t.catalog ?? []) if (testById(cat)?.sensitive) check(`${t.id}: sensitive like its catalog test ${cat}`, t.sensitive === true);
check('pregnancy saves as sensitive', testById('u-urine-pregnancy-test')?.sensitive === true);

// 4. Every key exists in es and ht, with the same {placeholders}; every test has its four texts.
const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
for (const key of Object.keys(en)) {
  check(`es has ${key}`, !!es[key]?.trim());
  check(`ht has ${key}`, !!ht[key]?.trim());
  if (es[key]) check(`es ${key} placeholders`, vars(es[key]!) === vars(en[key]), es[key]);
  if (ht[key]) check(`ht ${key} placeholders`, vars(ht[key]!) === vars(en[key]), ht[key]);
}
for (const t of HOME_TESTS) for (const p of ['n', 'tells', 'cant', 'then']) check(`en ${p}_${t.id}`, !!en[`${p}_${t.id}`]);
for (const f of Object.keys(FREE_LINKS)) check(`free text ${f}`, !!en[`free_${f}`] && !!en[`freeBtn_${f}`]);

// 5. Safety wording: never "you're fine"; the rules the clinician asked for are there.
const all = [en, es, ht].flatMap((c) => Object.values(c).filter((x): x is string => !!x));
check("never says you're fine", !all.some((s) => /you.?re fine|you are fine|est(á|a) bien|ou byen/i.test(s)));
check('emergency tests name 911', HOME_TESTS.filter((t) => t.emergency).every((t) => en[`then_${t.id}`].includes('911')));
check('covid retest 48h', en.then_covid.includes('48 hours') && en.then_covidflu.includes('48 hours'));
check('hiv confirm + window', /lab test/.test(en.then_hiv) && /3 months/.test(en.cant_hiv));
check('fit colonoscopy + yearly', /colonoscopy/.test(en.then_fit) && /every year/.test(en.then_fit));
check('uti culture + today', /culture/.test(en.cant_uti) && /today/.test(en.then_uti));
check('glucose low sugar now', /sugar now/.test(en.then_glucose) && /911/.test(en.then_glucose));
check('pregnancy pain or bleeding today', /pain or bleeding\? Get care today/.test(en.then_pregnancy));

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
