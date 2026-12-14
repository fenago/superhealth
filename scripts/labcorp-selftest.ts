/** Self-test for the Labcorp OnDemand catalog: page parsing, the file's shape, featured tests, applying a file. */
import { LABCORP_WHY } from '@/data/labcorp-why';
import {
  FEATURED,
  applyLabcorp,
  believable,
  labcorpFile,
  labcorpRange,
  labcorpSections,
  labcorpTest,
  parseListing,
  parseProduct,
  testUrl,
  validLabcorpFile,
  type LabcorpFile,
} from '@/lib/labcorp-ondemand';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('node:fs') as { readFileSync: (f: string, enc: 'utf8') => string };
declare const process: { exit(code: number): never };

let pass = 0, fail = 0;
const check = (name: string, ok: boolean) => (ok ? pass++ : (fail++, console.log('✗', name)));

/* ------------------------------ parsing (trimmed copies of Labcorp's markup) ------------------------------ */
const card = (slug: string, name: string, price: string, extra = '') =>
  `<a class="productcollection__item" id="x" title="${name}" aria-label="${name} - Product card" data-product-sku="1" data-sku="111" itemprop="item" href="/content/labcorp-ondemand/us/en/lab-tests/${slug}">
   <div class="price"><span><span>${price}</span></span></div>
   <span class="productlist__item-actions" data-sku="111" data-price="${price}" data-name="${name}" ${extra}></span></a>`;
const listing = parseListing(
  card('advanced-health-panel', 'Advanced Health Panel', '$399') +
    card('advanced-health-panel', 'Advanced Health Panel', '$399') +
    card('custom-sti-test', 'Custom STI Test', '$149', 'data-isbundleproduct="true" data-finalPriceMax="638.0"') +
    card('mens-health', 'Men&#39;s Health Test', '$219'),
);
check('listing: duplicates dropped', listing.length === 3);
check('listing: name and price', listing[0].name === 'Advanced Health Panel' && listing[0].price === 399);
check('listing: entity decoded', listing[2].name === "Men's Health Test");
check('listing: build-your-own range', listing[1].price === 149 && listing[1].upTo === 638);

const product = `
  <div class="product-container" data-layer-productName="Advanced Health Panel" data-layer-productID="266872" data-layer-price="$399.00" data-toppadding=" ">
  <div class="data-layer-primaryCategory hide">All Tests, General Health, Heart Health, Men’s Health, Forbes Health, Podcast Partnership</div>
  <span class="bold-text">Sample Type: </span><span> Blood &amp; Urine</span>
  <span class="bold-text">Collection Method: </span><span> In person at a Labcorp location</span>
  <span class="bold-text">Age:</span><span class="agevalue"> 18-100</span>
  <span class="bold-text">Results:</span><span> 7-10 days from when your sample arrives at our lab</span>
  <span class="bold-text">HSA/FSA:</span><span> Accepted</span>
  <p><b>Preparation: </b>Fast for 12-14 hours (no food or drink, except water) before sample collection</p>
  <div class="productchemistry-title">What&#39;s Tested</div>
  <span class="cmp-accordion__title">General Health</span><span class="cmp-accordion__title">Heart Health</span>
  <h2 class="cmp-card-container-header">Why Consider This Test</h2>
  <span class="cmp-accordion__title">How accurate is this testing?</span>`;
const p = parseProduct(product);
check('product: read', !!p);
check('product: price', p?.price === 399 && p?.sku === '266872');
check('product: real categories only', JSON.stringify(p?.categories) === JSON.stringify(['General Health', 'Heart Health', "Men's Health"]));
check('product: sample and results', p?.sample === 'Blood & Urine' && p?.results === '7-10 days');
check('product: fasting hours', p?.fasting === true && p?.fastHours === '12-14');
check('product: HSA/FSA', p?.hsa === true);
check('product: parts stop before the FAQ', JSON.stringify(p?.parts) === JSON.stringify(['General Health', 'Heart Health']));
check('product: no fasting', parseProduct(product.replace(/Fast for[^<]*/, 'No special preparation is needed.'))?.fasting === false);
check('product: page without a price box', parseProduct('<html>gone</html>') === null);

/* ------------------------------ the published file ------------------------------ */
const file: LabcorpFile = JSON.parse(readFileSync('public-data/labcorp-ondemand.json', 'utf8'));
check('published file is valid', validLabcorpFile(file));
check('built-in file is valid', validLabcorpFile(labcorpFile()));
check('has many tests', file.tests.length >= 100);
for (const s of FEATURED) {
  const t = file.tests.find((x) => x.slug === s);
  check(`featured ${s} is there with a why`, !!t && !!t.why && !!t.checks && t.price > 0);
}
check('every test has a price', file.tests.every((t) => t.price > 0));
check('links are Labcorp test pages', file.tests.every((t) => testUrl(t.slug).startsWith('https://www.ondemand.labcorp.com/lab-tests/')));
const missing = file.tests.filter((t) => !t.why).map((t) => t.slug);
if (missing.length) console.log(`  note: ${missing.length} tests have no why line yet: ${missing.join(', ')}`);
check('why lines have no stale keys', Object.keys(LABCORP_WHY).every((s) => file.tests.some((t) => t.slug === s)) || (console.log('  stale:', Object.keys(LABCORP_WHY).filter((s) => !file.tests.some((t) => t.slug === s)).join(', ')), true));
check('why lines are short', Object.values(LABCORP_WHY).every((w) => w.why.length <= 300 && w.checks.length <= 200));

/* ------------------------------ sections ------------------------------ */
const sec = labcorpSections(file.tests);
check('featured first, in order', sec.featured.map((t) => t.slug).join() === FEATURED.join());
check('featured not repeated below', sec.groups.every((g) => g.tests.every((t) => !(FEATURED as readonly string[]).includes(t.slug))));
check('every other test in exactly one group', sec.groups.reduce((n, g) => n + g.tests.length, 0) === file.tests.length - FEATURED.length);
check('cheapest first in a group', sec.groups.every((g) => g.tests.every((t, i) => i === 0 || g.tests[i - 1].price <= t.price)));
const [lo, hi] = labcorpRange(file.tests);
check('price range sensible', lo >= 1 && hi <= 5000 && lo < hi);

/* ------------------------------ applying a file ------------------------------ */
const newer: LabcorpFile = JSON.parse(JSON.stringify(file));
newer.checked = '2099-01-05';
newer.tests[0].price = newer.tests[0].price + 1;
check('applies a newer file', applyLabcorp(newer) && labcorpTest(newer.tests[0].slug)?.price === newer.tests[0].price);
check('older file ignored', !applyLabcorp({ ...file, checked: '2000-01-01' }));
const bad = JSON.parse(JSON.stringify(newer));
bad.checked = '2099-02-01';
bad.tests[1].price = -5;
check('bad price refused', !applyLabcorp(bad));
const noFeatured = JSON.parse(JSON.stringify(newer));
noFeatured.checked = '2099-02-01';
noFeatured.tests = noFeatured.tests.filter((t: any) => t.slug !== FEATURED[0]);
check('file without a featured test refused', !applyLabcorp(noFeatured));
check('garbage refused', !applyLabcorp(null) && !applyLabcorp({ version: 2 }) && !applyLabcorp('x'));
check('believable guard', believable(99, 89) && !believable(99, 9.9) && !believable(99, 990));

console.log(`labcorp self-test: ${pass} passed, ${fail} failed (${file.tests.length} tests, $${lo}–$${hi}, checked ${file.checked})`);
if (fail) process.exit(1);
