/**
 * Build 30, track 1 (Medicine): bundled Cost Plus list, store lists, compare links, NADAC fair price,
 * FDA shortages, RxClass families and the AI tools' results. Pure: no phone needed, and every network
 * call is stubbed, so it also proves lookups send nothing.
 * Run: bun scripts/build30-prices-selftest.ts
 */
import {
  adoptTable,
  compactCostPlus,
  compactNadac,
  compactShortages,
  costPlusItems,
  costPlusQuote,
  costPlusTable,
  fairPrice,
  nadacTable,
  parseMed,
  shortageFor,
  shortageTable,
} from '@/lib/drug-data';
import { refreshDrugData } from '@/lib/drug-refresh';
import { compareLinks, fairPriceForAI, lookupPrice, priceLookupForAI, storeQuotes } from '@/lib/price-lookup';
import { bundledCostPlus, STORE_LISTS } from '@/lib/retail-prices';
import { familyPrices } from '@/lib/rxclass';
import catalog from '@/i18n/rxprices';

let fails = 0;
let passes = 0;
const check = (name: string, ok: unknown, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  if (!ok) console.log(`FAIL ${name}${got === undefined ? '' : ` → ${JSON.stringify(got)}`}`);
};
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

// Every fetch is recorded; lookups must make none.
const calls: string[] = [];
const realFetch = globalThis.fetch;
let reply: (url: string, init?: RequestInit) => unknown = () => {
  throw new Error('offline');
};
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  calls.push(String(url));
  const body = reply(String(url), init);
  return { ok: true, status: 200, json: async () => body } as Response;
}) as typeof fetch;

// 1. The bundled snapshots are real, dated and sourced.
const cpd = costPlusTable();
const nadac = nadacTable();
const sh = shortageTable();
check('Cost Plus: rows', cpd.rows.length > 2000, cpd.rows.length);
check('Cost Plus: dated', isDate(cpd.asOf) && isDate(cpd.fetched), cpd.asOf);
check('Cost Plus: source url', cpd.url === 'https://api.costplusdrugs.com/pricelist/cpd', cpd.url);
check('NADAC: rows', nadac.rows.length > 3000, nadac.rows.length);
check('NADAC: dated', isDate(nadac.asOf), nadac.asOf);
check('NADAC: source url', nadac.url.startsWith('https://data.medicaid.gov/'), nadac.url);
check('Shortages: rows', sh.rows.length > 10, sh.rows.length);
check('Shortages: dated', isDate(sh.asOf), sh.asOf);
for (const r of cpd.rows.slice(0, 400)) {
  check(`Cost Plus row ${r[0]} ${r[1]}: price`, r[5] > 0 && r[5] < 5000, r);
  check(`Cost Plus row ${r[0]}: slug`, /^[^\s/?#]+$/.test(r[9]), r[9]);
}

// 2. Reading a typed medicine.
const m1 = parseMed('Metformin ER 500 mg twice a day');
check('parse: name', m1.name === 'metformin', m1);
check('parse: strength', m1.strength === '500mg', m1);
check('parse: slow', m1.slow === true, m1);
check('parse: 0.1 mg', parseMed('clonidine 0.1 mg').strength === '0.1mg');
check('parse: 1,000 mg', parseMed('metformin 1,000 mg').strength === '1000mg', parseMed('metformin 1,000 mg'));
check('parse: separate strength', parseMed('lisinopril', '10 MG').strength === '10mg');

// 3. Cost Plus from the bundled list: exact product only, the right math.
const met = lookupPrice('metformin', '500 mg', 60);
check('metformin 500: Cost Plus found', !!met.costPlus, met.costPlus);
if (met.costPlus) {
  const x = met.costPlus.item;
  check('metformin 500: math', Math.abs(met.costPlus.total - Math.round((x.perUnit * 60 + x.fee + x.shipping) * 100) / 100) < 0.011, met.costPlus);
  check('metformin 500: plain pill', /^tablet$/i.test(x.form), x.form);
  check('metformin 500: source and date', met.costPlus.source === 'Cost Plus Drugs' && isDate(met.costPlus.checked));
  check('metformin 500: link is Cost Plus', x.url.startsWith('https://www.costplusdrugs.com/medications/'), x.url);
}
check('metformin ER never matches the plain pill', costPlusItems(parseMed('metformin er 500 mg')).every((x) => /release|extend|er\b/i.test(`${x.name} ${x.form}`)));
check('lisinopril excludes Lisinopril / HCTZ', costPlusItems(parseMed('lisinopril')).every((x) => !x.name.includes('/')));
check('no strength: no single price when several', lookupPrice('lisinopril').costPlus === null);
check('no strength: strengths listed', lookupPrice('lisinopril').costPlusStrengths.length >= 3);
check('unknown medicine: nothing', lookupPrice('notarealmedicine 10 mg').costPlus === null);
const ator = bundledCostPlus('atorvastatin', { rxcui: 'x', name: '', short: '', strength: 20, unit: 'mg', form: 'Oral Tablet', siblings: [] });
check('retail-prices uses the bundled list (offline)', !!ator?.perUnit && ator.perUnit > 0, ator);
const inhaler = costPlusItems(parseMed('albuterol 90 mcg')).map((x) => costPlusQuote(x, 30)).find(Boolean);
check('inhaler priced per pack, not per 30', !!inhaler && inhaler.qty === null && inhaler.total > inhaler.drug, inhaler);

// 4. compactCostPlus: the API's real shapes.
const t1 = compactCostPlus(
  [
    { medication_name: 'Testdrug', strength: '10mg', form: 'Tablet', unit: 'ea', rxnorm_id: '1', brand_generic: 'Generic', url: 'https://www.costplusdrugs.com/medications/testdrug-10mg-tablet/?utm_source=api', sample_volume: '30 count', cpd_channel: { price_per_unit: 0.1, cash_dispensing_fee: 5, cash_shipping_cost: 5.25, in_stock: false, sample_pack_price: '3.00' } },
    { medication_name: 'Brandy', strength: '5mg', form: 'Tablet', unit: 'ea', brand_generic: 'Branded', url: 'https://www.costplusdrugs.com/medications/brandy/', cpd_channel: { price_per_unit: 2 } },
    { medication_name: 'Noprice', url: 'https://www.costplusdrugs.com/medications/noprice/', cpd_channel: { price_per_unit: null } },
  ],
  '2026-01-02',
);
check('compact: skips unpriced', t1.rows.length === 2, t1.rows.length);
check('compact: brand flag from "Branded"', t1.rows.find((r) => r[0] === 'Brandy')![8] === 3, t1.rows);
check('compact: out of stock flag', t1.rows.find((r) => r[0] === 'Testdrug')![8] === 0, t1.rows);
check('compact: slug', t1.rows.find((r) => r[0] === 'Testdrug')![9] === 'testdrug-10mg-tablet');
check('compact: dated', t1.asOf === '2026-01-02');

// 5. Store lists: only verified lists carry rows, every one dated.
check('Walmart list dated', isDate(STORE_LISTS[0].effective) && STORE_LISTS[0].url.startsWith('https://www.walmart.com/'));
for (const l of STORE_LISTS) check(`${l.store}: rows only with a date and url`, !Object.keys(l.rows).length || (isDate(l.effective) && l.url.startsWith('https://')), l);
const wm = storeQuotes('metformin', '500 mg');
check('store list: metformin 500 listed', wm.length === 1 && wm[0].strengthListed && wm[0].qty30 === 60, wm);
check('store list: ER not on the list', storeQuotes('metformin er', '500 mg').length === 0);

// 6. Compare links carry only the medicine name.
for (const l of compareLinks('Metformin 500 mg twice a day')) {
  check(`${l.site}: https`, l.url.startsWith('https://'), l.url);
  check(`${l.site}: no person data`, !/twice|day|500/.test(l.url), l.url);
}
check('four compare sites', compareLinks('metformin').map((l) => l.site).join() === 'goodrx,singlecare,amazon,costco');

// 7. NADAC fair price.
const n1 = compactNadac(
  [
    { ndc_description: 'TESTA 10 MG TABLET', nadac_per_unit: '0.10', pricing_unit: 'EA', classification_for_rate_setting: 'G' },
    { ndc_description: 'TESTA 10 MG TABLET', nadac_per_unit: '0.30', pricing_unit: 'EA', classification_for_rate_setting: 'G' },
    { ndc_description: 'TESTA 10 MG TABLET', nadac_per_unit: '9.00', pricing_unit: 'EA', classification_for_rate_setting: 'G' },
    { ndc_description: 'BAD', nadac_per_unit: '0', pricing_unit: 'EA' },
  ],
  '2026-01-07',
  'https://data.medicaid.gov/x',
);
check('NADAC compact: median', n1.rows.length === 1 && n1.rows[0][1] === 0.3, n1.rows);
const f1 = fairPrice('atorvastatin', '20 mg', 30, 45);
check('fair: atorvastatin 20 found', !!f1 && /ATORVASTATIN 20 MG/.test(f1.description), f1);
if (f1) {
  check('fair: $45 is very high', f1.verdict === 'very_high' && (f1.timesFair ?? 0) > 2, f1);
  check('fair: range from rule', f1.fair.low === Math.round(f1.pharmacyPays * 1.15 + 5) && f1.fair.high === Math.round(f1.pharmacyPays * 1.5 + 12), f1.fair);
  check('fair: dated source', f1.source === 'NADAC (CMS)' && isDate(f1.asOf));
}
check('fair: $8 is fair', fairPrice('atorvastatin', '20 mg', 30, 8)?.verdict === 'fair');
check('fair: "1,000 MG" matches 1000 mg', /1,?000 MG/.test(fairPrice('metformin', '1000 mg')?.description ?? ''), fairPrice('metformin', '1000 mg'));
check('fair: ER matches ER only', / ER /.test(fairPrice('metformin er', '500 mg')?.description ?? ''), fairPrice('metformin er', '500 mg'));
check('fair: plain does not match ER', !/ ER /.test(fairPrice('metformin', '500 mg')?.description ?? ' ER '));
check('fair: no strength, no verdict', fairPrice('atorvastatin') === null);
check('fair: liquids not priced per pill', fairPrice('albuterol', '2.5 mg') === null || /TAB|CAP/i.test(fairPrice('albuterol', '2.5 mg')!.description));

// 8. FDA shortages: current only, matched with care.
const s1 = compactShortages(
  [
    { status: 'Current', generic_name: 'Testol Tablet', availability: 'Available', update_date: '12/01/2026', dosage_form: 'Tablet', openfda: { substance_name: ['TESTOL'] } },
    { status: 'Current', generic_name: 'Testol Tablet', availability: 'Unavailable', update_date: '12/05/2026', dosage_form: 'Tablet' },
    { status: 'Resolved', generic_name: 'Gone Tablet', availability: 'Available', update_date: '12/05/2026', dosage_form: 'Tablet' },
  ],
  '2026-12-06',
);
check('shortage compact: current only', s1.rows.length === 1, s1.rows);
check('shortage compact: worst availability, latest date', s1.rows[0][2] === 'Unavailable' && s1.rows[0][3] === '2026-12-05', s1.rows[0]);
check('shortage: furosemide pills not warned by the injection', !shortageFor('furosemide 40 mg tablet').some((x) => /inject/i.test(x.forms)), shortageFor('furosemide 40 mg tablet'));
check('shortage: lisinopril not listed', shortageFor('lisinopril 10 mg').length === 0);
const anyPill = sh.rows.find((r) => /^tablet$|^capsule$/i.test(r[4]) && !/[/,]/.test(r[0]));
if (anyPill) check(`shortage: ${anyPill[0]} is found`, shortageFor(anyPill[0]).length > 0, anyPill);

// 9. adoptTable: only a valid, newer, full list replaces the bundled one.
check('adopt: rejects a tiny list', !adoptTable('costplus', { ...cpd, asOf: '2099-01-01', rows: cpd.rows.slice(0, 3) }));
check('adopt: rejects an older list', !adoptTable('costplus', { ...cpd, asOf: '2000-01-01' }));
check('adopt: rejects junk', !adoptTable('nadac', { rows: 'x' }));

// 10. The AI tools: facts with source and date, a visual, and nothing sent.
calls.length = 0;
const ai = priceLookupForAI('metformin', '500 mg', 60) as any;
check('price_lookup: no network', calls.length === 0, calls);
check('price_lookup: Cost Plus price', /^\$\d/.test(ai.costPlus.price), ai.costPlus);
check('price_lookup: Cost Plus source with date', /Cost Plus Drugs price list, checked \d{4}-\d{2}-\d{2}/.test(ai.costPlus.source), ai.costPlus.source);
check('price_lookup: store source with date', /effective \d{4}-\d{2}-\d{2}/.test(ai.storeLists[0]?.source ?? ''), ai.storeLists);
check('price_lookup: NADAC source with date', /NADAC \(CMS\), \d{4}-\d{2}-\d{2}/.test(ai.fairPrice?.source ?? ''), ai.fairPrice);
check('price_lookup: compare visual', ai.visual?.compare?.items?.length >= 2 && ai.visual.compare.unit === '$', ai.visual);
check('price_lookup: links are suggestions', ai.compareMore.links.length === 4 && /never quote/i.test(ai.compareMore.say));
const fp = fairPriceForAI('atorvastatin', '20 mg', 30, 45) as any;
check('fair_price: no network', calls.length === 0, calls);
check('fair_price: verdict', fp.verdict === 'very_high', fp);
check('fair_price: source', /NADAC/.test(fp.source) && /\d{4}-\d{2}-\d{2}/.test(fp.source), fp.source);
check('fair_price: visual has what they paid', fp.visual.compare.items[0].low === 45, fp.visual);
check('fair_price: unknown strength is honest', 'result' in (fairPriceForAI('atorvastatin') as any));

// 11. Phone refresh downloads whole lists only, never a medicine name.
calls.length = 0;
const mem: Record<string, string> = {};
const store = { getItem: async (k: string) => mem[k] ?? null, setItem: async (k: string, v: string) => void (mem[k] = v) };
reply = (url) => {
  if (url.includes('costplusdrugs')) return [];
  if (url.includes('medicaid')) return { results: [{ as_of_date: nadac.asOf }] };
  if (url.includes('api.fda.gov')) return { meta: { last_updated: '2026-01-01', results: { total: 0 } }, results: [] };
  throw new Error('unexpected');
};
const upd = await refreshDrugData(store, Date.now());
check('refresh: bad lists are not used', upd.length === 0, upd);
check('refresh: only whole-list URLs', calls.every((u) => /pricelist\/cpd$|datastore\/query|shortages\.json\?search=status/.test(u)), calls);
check('refresh: no medicine names sent', !calls.some((u) => /metformin|atorvastatin|lisinopril/i.test(u)), calls);
const n2 = calls.length;
await refreshDrugData(store, Date.now() + 1000);
check('refresh: not again until due', calls.length === n2, calls.length - n2);

// 12. RxClass family joined with Cost Plus: only the name goes out; framed for the doctor.
calls.length = 0;
reply = (url) => {
  if (url.includes('byDrugName')) return { rxclassDrugInfoList: { rxclassDrugInfo: [{ minConcept: { tty: 'IN' }, rxclassMinConceptItem: { classId: 'C09AA', className: 'ACE inhibitors, plain', classType: 'ATC1-4' } }] } };
  if (url.includes('classMembers')) return { drugMemberGroup: { drugMember: ['lisinopril', 'enalapril', 'ramipril', 'benazepril', 'zofenopril'].map((name) => ({ minConcept: { name } })) } };
  throw new Error('unexpected');
};
const fam = await familyPrices('Lisinopril 10 mg once a day');
check('family: found', fam?.family.className === 'ACE inhibitors, plain', fam);
check('family: sorted cheapest first', !!fam && fam.options.every((o, i) => i === 0 || fam.options[i - 1].total <= o.total), fam?.options);
check('family: marks theirs', !!fam?.options.some((o) => o.current && o.name === 'lisinopril'), fam?.options);
check('family: only names Cost Plus sells', !fam?.options.some((o) => o.name === 'zofenopril'), fam?.options);
check('family: sends only the medicine name', calls.length === 2 && !calls.some((u) => /once|day|10/.test(u.split('?')[1]?.replace(/classId=C09AA|relaSource=ATC|ttys=IN/g, '') ?? '')), calls);
const enAll = Object.values(catalog.en).join(' ');
check('family wording: ask your doctor', /Ask your doctor/.test(catalog.en.familyIntro) && /Don’t switch/.test(catalog.en.familyIntro));
check('no "switch to" advice anywhere', !/switch to/i.test(enAll));

// 13. i18n: es and ht complete, same placeholders.
const en = catalog.en as Record<string, string>;
for (const lang of ['es', 'ht'] as const) {
  const cat = catalog[lang] as Record<string, string | undefined>;
  for (const [k, v] of Object.entries(en)) {
    const s = cat[k];
    check(`${lang}.${k}: present`, !!s);
    if (s) {
      const ph = (x: string) => (x.match(/\{\w+\}/g) ?? []).sort().join();
      check(`${lang}.${k}: placeholders`, ph(s) === ph(v), [v, s]);
    }
  }
}

globalThis.fetch = realFetch;
console.log(`${passes} passed, ${fails} failed`);
if (fails) (globalThis as unknown as { process: { exit(n: number): void } }).process.exit(1);
