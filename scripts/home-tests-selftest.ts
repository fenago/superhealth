/**
 * Home tests from the drugstore (src/data/home-tests.ts, src/i18n/hometests.ts). Pure: no phone needed.
 * Run: bun scripts/home-tests-selftest.ts
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { FREE_LINKS, HOME_TESTS, RESULT_WORDS, SHELF, STORES, getHomeTest, homePriceRange, storeSearch } from '@/data/home-tests';
import { matchTest, testById } from '@/data/lab-catalog';
import catalog from '@/i18n/hometests';
import { resultMeta } from '@/lib/lab-interpret';

// ranges.ts imports the app's storage (React Native); these checks never touch it, so it is stubbed.
(require('bun:test') as { mock: { module: (id: string, f: () => unknown) => void } }).mock.module('@/lib/store', () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
const { cleanRow } = require('@/lib/lab-import') as typeof import('@/lib/lab-import');
const { ROW_LABEL, WATER_ITEMS, WATER_LEVELS, afterSave, deviceRow, factRecords, homeRows, homeTestSaid, parseBac, parseRadon, rowsOf, saidPicks, testFromBoxText, waterWarn, wordsFor } =
  require('@/lib/home-test-results') as typeof import('@/lib/home-test-results');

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

// 2b. Every price has a source; a shelf or store-page price has its date.
for (const t of HOME_TESTS)
  for (const p of t.prices) {
    check(`${t.id}/${p.store}: price has a source`, (p.source ?? t.source).trim().length > 10, p);
    if (p.source) check(`${t.id}/${p.store}: dated`, /^\d{4}-\d{2}-\d{2}$/.test(p.on ?? ''), p);
    if (p.source?.includes(SHELF)) check(`${t.id}: shelf price on walgreens`, p.store === 'walgreens', p);
  }
check('7 panel unpriced (tag unreadable)', !getHomeTest('drugs')!.prices.some((p) => /7 panel \$/.test(p.item)));

// 2c. Every test saves into the graph: body rows the catalog knows, or a fact kind.
for (const t of HOME_TESTS) {
  check(`${t.id}: has a save path`, !!t.catalog?.length || !!t.fact || !!t.reading);
  check(`${t.id}: one save path`, [t.catalog?.length, t.fact, t.reading].filter(Boolean).length === 1);
  for (const id of [...(t.catalog ?? []), ...(t.alt?.catalog ?? [])]) {
    const cat = testById(id);
    check(`${t.id}: ${id} in catalog`, !!cat);
    check(`${t.id}: ${id} has a label`, !!ROW_LABEL[id] && !!en[`r_${ROW_LABEL[id]}`], id);
    // The saved row finds its own catalog test again (lab-import cleanRow → matchTest by name + panel).
    const r = homeRows(t, { [id]: cat?.resultType === 'numeric' ? (id === 'br-breath-alcohol' ? '0.04' : id === 'hemoglobin-a1c' ? '6.1' : id === 'glucose' ? '110' : '180') : wordsFor(t)[0] }, t.alt?.catalog.includes(id) ? t.alt.key : null);
    check(`${t.id}: ${id} makes a row`, 'rows' in r && r.rows.length === 1, r);
    if ('rows' in r && r.rows[0]) check(`${t.id}: ${id} matches back`, cleanRow(r.rows[0]).catalog_id === id, cleanRow(r.rows[0]).catalog_id);
    if ('rows' in r && r.rows[0] && t.sensitive) check(`${t.id}: ${id} saved sensitive`, cleanRow(r.rows[0]).reader_sensitive === 1);
  }
  for (const w of wordsFor(t)) check(`${t.id}: word ${w} has text`, RESULT_WORDS.includes(w) && !!en[w.toLowerCase()], w);
  if (t.fact) check(`${t.id}: fact intro`, !!en[`factIntro_${t.fact}`]);
}
check('drugs has saliva rows', rowsOf(getHomeTest('drugs')!, 'saliva').every((id) => testById(id)?.specimen === 'oral'));
check('home rows from the screen are not lab-report names', matchTest('Influenza A/B', { panel: 'Swab Tests' })?.id === 'sw-influenza-a-b');

// 2d. Invalid is its own answer, never negative.
{
  const covid = getHomeTest('covid')!;
  const r = homeRows(covid, { 'sw-covid-19': 'Invalid' });
  check('invalid saved as Invalid', 'rows' in r && r.rows[0]?.value === 'Invalid');
  const c = 'rows' in r ? cleanRow(r.rows[0]) : null;
  const m = c ? resultMeta(c, testById('sw-covid-19')) : null;
  check('invalid is not negative', m?.interpretation !== 'negative' && m?.interpretation !== 'normal', m);
  const pos = homeRows(covid, { 'sw-covid-19': 'Positive' });
  check('positive reads positive', 'rows' in pos && resultMeta(cleanRow(pos.rows[0]), testById('sw-covid-19')).interpretation === 'positive');
  const hiv = homeRows(getHomeTest('hiv')!, { 'hiv-1-2-oral-antibody': 'Reactive' });
  check('hiv reactive reads positive', 'rows' in hiv && resultMeta(cleanRow(hiv.rows[0]), testById('hiv-1-2-oral-antibody')).interpretation === 'positive');
  check('drug cup: blanks are skipped', (() => { const x = homeRows(getHomeTest('drugs')!, { 'u-drug-thc': 'Positive' }); return 'rows' in x && x.rows.length === 1; })());
  check('words only, no free text', 'problem' in homeRows(covid, { 'sw-covid-19': 'maybe' }));
}

// 2e. Breath alcohol: a plain number, unit fixed.
check('bac 0.04', parseBac('0.04') === 0.04);
check('bac .08', parseBac('.08') === 0.08);
check('bac 0,02', parseBac('0,02') === 0.02);
check('bac 0', parseBac('0') === 0);
check('bac 4 is not a BAC', parseBac('4') === null);
check('bac 0.9 too high', parseBac('0.9') === null);
check('bac words', parseBac('drunk') === null);
{
  const r = homeRows(getHomeTest('alcohol')!, { 'br-breath-alcohol': '.05' });
  check('bac row unit fixed', 'rows' in r && r.rows[0].unit === '% BAC' && r.rows[0].value === '0.05', r);
  check('bac bad number', 'problem' in homeRows(getHomeTest('alcohol')!, { 'br-breath-alcohol': '8' }));
}
check('radon 4.2', parseRadon('4.2') === 4.2);
check('radon words', parseRadon('high') === null);

// 2f. Facts: about the home, a product or the family, never the body; private ones marked.
{
  const w = factRecords('water', { kind: 'water', items: { lead: 'found', ph: 'ok' } }, '2026-12-21');
  check('water: one fact per item', w.length === 2 && w[0].text.includes('lead found') && w.every((f) => !f.sensitive && f.tags.includes('home_test')), w);
  check('water warn on lead', waterWarn({ lead: 'found' }) && !waterWarn({ lead: 'notFound' }));
  for (const i of WATER_ITEMS) for (const l of WATER_LEVELS[i]) check(`water word ${l}`, !!en[`w_${l}`] && !!en[`water_${i}`]);
  const p = factRecords('paternity', { kind: 'paternity', text: 'Result came back' }, '2026-12-21');
  check('paternity is private', p.length === 1 && p[0].sensitive);
  const pr = factRecords('product', { kind: 'product', substance: 'fentanyl', word: 'Positive', what: 'a pill' }, '2026-12-21');
  check('product: private, about a product', pr[0].sensitive && /not a person/.test(pr[0].text) && /fentanyl/.test(pr[0].text), pr);
  const inv = factRecords('product', { kind: 'product', substance: 'thc', word: 'Invalid' }, '2026-12-21');
  check('product invalid not negative', /invalid/.test(inv[0].text) && !/negative/.test(inv[0].text));
  const a = factRecords('ancestry', { kind: 'ancestry', text: 'West Africa, Ireland' }, '2026-12-21');
  check('ancestry: not a health test', /Not a health test/.test(a[0].text) && !a[0].sensitive);
  check('radon fact', /4.5 pCi\/L, at or above/.test(factRecords('radon', { kind: 'radon', value: '4.5' }, '2026-12-21')[0]?.text ?? ''));
  check('empty text saves nothing', factRecords('ancestry', { kind: 'ancestry', text: '  ' }, '2026-12-21').length === 0);
}

// 2g. A photo of the box picks the test.
for (const [box, id] of [
  ['BinaxNOW COVID-19/Flu A&B Card Home Test', 'covidflu'],
  ['Flowflex Plus RSV + Flu A/B + COVID Home Test', 'rsvcombo'],
  ['Walgreens At-Home COVID-19 Test Kit', 'covid'],
  ['2san Fentanyl Home Drug Test', 'fentanyl'],
  ['Verifique Cannabis Test', 'productcheck'],
  ['2san Home Water Test', 'water'],
  ['HomeDNA Ancestry', 'ancestry'],
  ['Walgreens Paternity Test Kit', 'paternity'],
  ['OraQuick In-Home HIV Test', 'hiv'],
  ['BACtrack Breathalyzer', 'alcohol'],
  ['Walgreens 14 Panel Drug Test', 'drugs'],
  ['2san Colorectal Health Test', 'fit'],
  ['First To Know Syphilis Test', 'syphilis'],
  ['Ketostix Reagent Strips for Urinalysis ketone', 'ketones'],
  ['Safe Home Premium Radon Test Kit', 'radon'],
  ['SwimCount Sperm Quality Test', 'fertility'],
  ['SneakPeek Early Gender DNA Test', 'earlygender'],
  ['Peekaboo Early Gender Test', 'earlygender'],
  ['Omron Upper Arm Blood Pressure Monitor', 'bpmonitor'],
  ['Fingertip Pulse Oximeter', 'pulseox'],
  ['Peak Flow Meter', 'peakflow'],
  ['Digital Thermometer', 'thermometer'],
] as const)
  check(`box: ${box}`, testFromBoxText(box) === id, testFromBoxText(box));
check('box: unknown', testFromBoxText('Tylenol Extra Strength') === null);

// 2h. Chat: a result said in en/es/ht is recognized (to OFFER a save), a question is not.
const said = (s: string) => homeTestSaid(s);
const rowOf = (s: string, id: string) => said(s)?.rows.find((r) => r.id === id)?.value;
check('chat en covid positive', said('my covid test came back positive')?.test === 'covid' && rowOf('my covid test came back positive', 'sw-covid-19') === 'Positive');
check('chat en flu negative', rowOf('flu test negative', 'sw-influenza-a-b') === 'Negative' && said('flu test negative')?.test === 'covidflu');
check('chat en mixed', rowOf('my covid flu test: covid positive, flu negative', 'sw-covid-19') === 'Positive' && rowOf('my covid flu test: covid positive, flu negative', 'sw-influenza-a-b') === 'Negative');
check('chat en rsv', said('home rsv test was positive')?.test === 'rsvcombo');
check('chat en thc', said('home drug test positive for THC')?.test === 'drugs' && rowOf('home drug test positive for THC', 'u-drug-thc') === 'Positive');
check('chat en drug test negative', rowOf('my drug test came back negative', 'u-urine-drug-screen') === 'Negative');
check('chat en bac', rowOf('my BAC was 0.04', 'br-breath-alcohol') === '0.04' && said('my BAC was 0.04')?.test === 'alcohol');
check('chat en invalid', rowOf('my covid test was invalid', 'sw-covid-19') === 'Invalid');
check('chat en hiv private', said('my hiv self test was reactive')?.sensitive === true && rowOf('my hiv self test was reactive', 'hiv-1-2-oral-antibody') === 'Reactive');
check('chat en fentanyl', said('my fentanyl urine test came back positive')?.test === 'fentanyl');
check('chat en fentanyl strip is a product, private, in code', said('fentanyl test strip positive on a pill')?.test === 'productcheck' && said('my fentanyl strip was negative')?.sensitive === true && said('my fentanyl strip was negative')?.rows.length === 0);
check('chat en question is not a result', said('what does a positive covid test mean?') === null);
check('chat en no result word', said('should I buy a covid test') === null);
check('chat es covid', rowOf('mi prueba de covid salió positiva', 'sw-covid-19') === 'Positive');
check('chat es gripe', rowOf('la prueba de gripe dio negativo', 'sw-influenza-a-b') === 'Negative');
check('chat es drogas', rowOf('mi prueba de drogas salió positiva para marihuana', 'u-drug-thc') === 'Positive');
check('chat es bac', rowOf('mi alcoholemia fue 0.08', 'br-breath-alcohol') === '0.08');
check('chat ht covid', rowOf('tès kovid mwen an pozitif', 'sw-covid-19') === 'Positive');
check('chat ht grip', rowOf('rezilta tès grip mwen negatif', 'sw-influenza-a-b') === 'Negative');
check('chat ht dwog', said('tès dwòg mwen pozitif pou mariwana')?.test === 'drugs');
check('chat picks save', (() => { const h = said('my covid test came back positive')!; const r = homeRows(getHomeTest(h.test)!, saidPicks(h)); return 'rows' in r && r.rows.length === 1; })());
check('chat generic flu saves', (() => { const h = said('flu test negative')!; const r = homeRows(getHomeTest(h.test)!, saidPicks(h)); return 'rows' in r && r.rows[0]?.name === testById('sw-influenza-a-b')!.name; })());
check('chat syphilis private', said('my syphilis test was positive')?.sensitive === true);

// 2i. Leftovers and clinical-safety fixes (2026-12-21).
// Negations read the right way round; each test takes its own part of the message.
check('chat hiv non reactive = Negative', rowOf('my HIV test came back non reactive', 'hiv-1-2-oral-antibody') === 'Negative');
check('chat hiv non-reactive = Negative', rowOf('my hiv test was non-reactive', 'hiv-1-2-oral-antibody') === 'Negative');
check('chat es no reactiva = Negative', rowOf('mi prueba de vih salió no reactiva', 'hiv-1-2-oral-antibody') === 'Negative');
check('chat ht pa reyaktif = Negative', rowOf('tès vih mwen pa reyaktif', 'hiv-1-2-oral-antibody') === 'Negative');
check('chat syphilis non reactive', rowOf('my syphilis test was nonreactive', 'syphilis') === 'Negative');
check('chat not positive is unclear (no row, still in code)', said('my hiv test was not positive')?.test === 'hiv' && said('my hiv test was not positive')?.rows.length === 0);
check('chat es no positivo unclear', said('mi prueba de covid no positivo') === null || said('mi prueba de covid no positivo')?.rows.length === 0);
check('chat ht pa pozitif unclear', said('tès vih mwen pa pozitif')?.rows.length === 0);
check('chat not negative unclear', said('my covid test was not negative') === null);
check('chat pregnancy neg, HIV pos → HIV Positive', said('pregnancy test negative, HIV test positive')?.test === 'hiv' && rowOf('pregnancy test negative, HIV test positive', 'hiv-1-2-oral-antibody') === 'Reactive');
check('chat hiv later sentence', rowOf('my HIV test came back. It was negative', 'hiv-1-2-oral-antibody') === 'Negative');
check('chat syphilis own clause', rowOf('my syphilis test negative, chlamydia positive', 'syphilis') === 'Negative');
check('chat fentanyl own clause', rowOf('fentanyl urine test negative but thc positive', 'u-fentanyl') === 'Negative');
check('chat hiv not from another test', said('my hiv test, and covid positive')?.rows.length === 0);
// Pregnancy said plainly.
check('chat not pregnant', rowOf('my pregnancy test says not pregnant', 'u-urine-pregnancy-test') === 'Negative');
check('chat two lines', rowOf('pregnancy test shows two lines', 'u-urine-pregnancy-test') === 'Positive');
check('chat es embarazada', rowOf('la prueba de embarazo dice embarazada', 'u-urine-pregnancy-test') === 'Positive');
check('chat es no embarazada', rowOf('la prueba de embarazo dice no embarazada', 'u-urine-pregnancy-test') === 'Negative');
check('chat ht ansent', rowOf('tès gwoses la di m ansent', 'u-urine-pregnancy-test') === 'Positive');
check('chat ht pa ansent', rowOf('tès gwoses la di pa ansent', 'u-urine-pregnancy-test') === 'Negative');
check('chat pregnant question goes to AI', said("I'm pregnant, can I take ibuprofen?") === null);
check('chat pregnancy private', said('my pregnancy test was positive')?.sensitive === true);
// Ketone levels.
for (const [msg, v] of [
  ['ketones moderate', 'Moderate'],
  ['ketone strip large', 'Large'],
  ['my ketones are trace', 'Trace'],
  ['ketones small', 'Small'],
  ['ketones negative', 'Negative'],
  ['cetonas moderadas', 'Moderate'],
  ['mis cetonas salieron altas', 'Large'],
  ['ketòn modere', 'Moderate'],
  ['ketòn mwen anpil', 'Large'],
  ['sugar is high and ketones small', 'Small'],
] as const)
  check(`chat ketones: ${msg}`, said(msg)?.test === 'ketones' && rowOf(msg, 'u-ketones') === v, said(msg));
check('chat ketones question not a result', said('what do moderate ketones mean?') === null);
check('ketones is an emergency test (911 link)', getHomeTest('ketones')!.emergency === true);
// Breath alcohol private.
check('chat bac private', said('my BAC was 0.04')?.sensitive === true);
check('bac row saved sensitive', (() => { const r = homeRows(getHomeTest('alcohol')!, { 'br-breath-alcohol': '0.04' }); return 'rows' in r && (r.rows[0] as { sensitive?: boolean }).sensitive === true; })());
// Early gender test: private fact, not medical.
{
  const g = factRecords('gender', { kind: 'gender', text: 'Says girl' }, '2026-12-21');
  check('gender: private fact', g.length === 1 && g[0].sensitive && /Not a medical test/.test(g[0].text), g);
  const eg = getHomeTest('earlygender')!;
  check('gender: not medical, mail-in, CVS prices', !!eg.notMedical && !!eg.mailIn && eg.prices[0].low === 19.99 && eg.prices[0].high === 26.49);
  check('gender: no medical advice', /No medical advice/.test(en.then_earlygender));
}
// Home devices: Walgreens prices, thermometer unpriced, numbers checked.
check('bp monitor price', getHomeTest('bpmonitor')!.prices[0].low === 29.99 && getHomeTest('bpmonitor')!.prices[0].high === 129.99);
check('oximeter price', getHomeTest('pulseox')!.prices[0].low === 34.99 && getHomeTest('pulseox')!.prices[0].high === 64.99);
check('peak flow price', getHomeTest('peakflow')!.prices[0].low === 21.99);
check('thermometer unpriced', getHomeTest('thermometer')!.prices.length === 0);
check('device prices from the screening page', ['bpmonitor', 'pulseox', 'peakflow'].every((id) => getHomeTest(id)!.prices[0].seen === 'https://www.walgreens.com/q/home+screening+tests' && getHomeTest(id)!.prices[0].on === '2026-12-21'));
check('oxygen 95', deviceRow('oxygen', '95')?.value === '95' && deviceRow('oxygen', '95')?.name === 'Oxygen level');
check('oxygen 150 rejected', deviceRow('oxygen', '150') === null);
check('peak flow 420', deviceRow('peakflow', '420')?.unit === 'L/min' && deviceRow('peakflow', '420')?.name === 'Peak flow');
check('peak flow 5 rejected', deviceRow('peakflow', '5') === null);
check('temp 101.2 F', deviceRow('temp', '101.2')?.value === '101.2');
check('temp 38.5 C → °F', deviceRow('temp', '38.5', 'C')?.value === '101.3' && deviceRow('temp', '38,5', 'C')?.unit === '°F');
check('temp 38 typed as F rejected', deviceRow('temp', '38') === null);
check('device words rejected', deviceRow('oxygen', 'ninety') === null);
// After a save: then-what again, and 911 where it applies.
const af = (id: string, x: Parameters<typeof afterSave>[1]) => afterSave(getHomeTest(id)!, x);
check('after: large ketones → 911', af('ketones', { picks: { 'u-ketones': 'Large' } }).call);
check('after: small ketones → then only', !af('ketones', { picks: { 'u-ketones': 'Small' } }).call && af('ketones', { picks: { 'u-ketones': 'Small' } }).then);
check('after: sugar 65 → 911', af('glucose', { picks: { glucose: '65' } }).call);
check('after: sugar 320 → 911', af('glucose', { picks: { glucose: '320' } }).call);
check('after: sugar 110 → no 911', !af('glucose', { picks: { glucose: '110' } }).call);
check('after: fentanyl positive → 911', af('fentanyl', { picks: { 'u-fentanyl': 'Positive' } }).call);
check('after: any BAC → 911', af('alcohol', { picks: { 'br-breath-alcohol': '0.02' } }).call);
check('after: product fentanyl positive → 911', af('productcheck', { fact: { kind: 'product', substance: 'fentanyl', word: 'Positive' } }).call);
check('after: product negative → then (not safe line)', af('productcheck', { fact: { kind: 'product', substance: 'fentanyl', word: 'Negative' } }).then);
check('after: radon 4.5 → then', af('radon', { fact: { kind: 'radon', value: '4.5' } }).then && !af('radon', { fact: { kind: 'radon', value: '1.2' } }).then);
check('after: water lead → then', af('water', { fact: { kind: 'water', items: { lead: 'found' } } }).then && !af('water', { fact: { kind: 'water', items: { ph: 'ok' } } }).then);
check('after: paternity → nothing', !af('paternity', { fact: { kind: 'paternity', text: 'x' } }).then);
check('after: oxygen 89 → 911', af('pulseox', { reading: deviceRow('oxygen', '89') }).call && !af('pulseox', { reading: deviceRow('oxygen', '97') }).call);
check('after: temp 103.5 → 911', af('thermometer', { reading: deviceRow('temp', '103.5') }).call);
// Wording (en/es/ht).
const all3 = (key: string, re: [RegExp, RegExp, RegExp]) => check(`wording ${key}`, re[0].test(en[key]) && re[1].test(es[key] ?? '') && re[2].test(ht[key] ?? ''));
all3('then_ketones', [/Invokana.*urine strip can read low/, /Invokana.*puede marcar bajo/, /Invokana.*ka bay twò ba/]);
all3('then_glucose', [/15 grams.*don't put food.*Check ketones/, /15 gramos.*no le ponga.*cetonas/, /15 gram.*pa mete manje.*setòn/]);
all3('then_productcheck', [/Negative doesn't mean safe/, /Negativo no quiere decir seguro/, /Negatif pa vle di san danje/]);
all3('cant_productcheck', [/Negative doesn't mean safe/, /Negativo no quiere decir seguro/, /Negatif pa vle di san danje/]);
all3('then_water', [/nitrate or nitrite.*Boiling.*makes nitrate stronger.*Call 911/, /nitrato o nitrito.*Hervirla.*911/, /nitrat oswa nitrit.*Bouyi.*911/]);
for (const key of ['then_covid', 'then_covidflu', 'then_rsvcombo']) {
  all3(key, [/staying awake.*|waking/, /despierto/, /reveye/]);
  all3(key, [/Over 65.*under 3 months/, /más de 65.*menos de 3 meses/, /plis pase 65.*mwens pase 3 mwa/]);
}
all3('then_fit', [/family history of colon cancer/, /cáncer de colon en su familia/, /kansè kolon nan fanmi/]);
all3('then_syphilis', [/right away\. Treatment protects the baby/, /de inmediato\. El tratamiento protege/, /touswit\. Tretman an pwoteje/]);
all3('then_drugs', [/Call 911, and give naloxone/, /911 y dele naloxona/, /911, epi ba l naloksòn/]);
check('ht: no lestomak for chest', !Object.values(ht).some((v) => /lestomak/.test(v ?? '')));
check('ht: twò piti tan', /twò piti tan/.test(ht.cant_fertility ?? ''));
all3('free_takemehome', [/No insurance needed\./, /No necesita seguro\./, /pa bezwen asirans\./]);
all3('priceNote', [/\{source\}.*prices vary/, /\{source\}.*varían/, /\{source\}.*varye/]);
check('product chip label', !!en.productShowed && !!es.productShowed && !!ht.productShowed);
check('chat: no sensitive test falls through when named', ['my hiv test was not positive', 'my fentanyl strip was negative', 'tès vih mwen pa pozitif'].every((m) => !!said(m)));

// 3. Sensitive tests are flagged, and so are the catalog tests they save into.
for (const id of ['hiv', 'pregnancy', 'drugs', 'ovulation', 'fentanyl', 'paternity', 'productcheck', 'syphilis', 'stipanel', 'fertility', 'vaginalph', 'menopause', 'alcohol', 'earlygender'] as const) check(`${id}: sensitive`, HOME_TESTS.find((t) => t.id === id)?.sensitive === true);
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
check('rsv: 48 hours, baby or older adult today', /48 hours/.test(en.then_rsvcombo) && /baby or an older adult/.test(en.then_rsvcombo) && /first 2 days/.test(en.then_rsvcombo));
check('fentanyl: lab confirms, naloxone, 911, 988', /lab test confirms/.test(en.then_fentanyl) && /naloxone/.test(en.then_fentanyl) && /911/.test(en.then_fentanyl) && /988/.test(en.then_fentanyl));
check('alcohol: estimate, never drive', /estimate/.test(en.tells_alcohol + en.cant_alcohol) && /Don't drive after drinking, at any number/.test(en.then_alcohol));
check('water: bottled, formula, utility', /bottled water/.test(en.then_water) && /formula/.test(en.then_water) && /utility/.test(en.then_water));
check('ancestry/paternity: no medical advice', /No medical advice/.test(en.then_ancestry) && /No medical advice/.test(en.then_paternity));
check('product: naloxone, never alone', /never use alone/.test(en.then_productcheck) && /naloxone/.test(en.then_productcheck));
check('syphilis: confirm, antibiotics', /confirm/.test(en.then_syphilis) && /antibiotics/.test(en.then_syphilis));
check('vaginal pH: no yeast treatment', /yeast treatment until a clinician checks/.test(en.then_vaginalph));
check('ketones: SGLT2 medicines, 911', /Jardiance/.test(en.then_ketones) && /911/.test(en.then_ketones));
check('radon: 4 pCi/L EPA', /4 pCi\/L or more\? The EPA/.test(en.then_radon));
check('fit: Cologuard needs an order', /Cologuard/.test(en.cant_fit));
check('no "you have" diagnosis in then-what', !Object.entries(en).some(([k, v]) => k.startsWith('then_') && /\byou have (covid|hiv|syphilis|cancer|an infection)/i.test(v)));

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
