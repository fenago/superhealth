/**
 * Build 30 care finder (rows 8, 9, 11): HRSA health centers, Care Compare stars, ZIP centers,
 * FindTreatment.gov parsing, the AI's find_care tool and its places visual. Pure modules only.
 * Run: bun scripts/build30-care-selftest.ts        (add LIVE=1 to also call FindTreatment.gov once)
 */
import carefind from '@/i18n/carefind';
import {
  addressOf,
  careFile,
  careSources,
  centers,
  cleanZip,
  hospitals,
  milesBetween,
  nearbyCenters,
  nearbyHospitals,
  parsePlaces,
  placesFence,
  roundPoint,
  searchPoint,
  setCareFile,
  telLink,
  validCareFile,
  zipPoint,
  type CareFile,
} from '@/lib/care-finder';
import { CRISIS_988, findCare } from '@/lib/find-care';
import { findTreatment, parseTreatment, treatmentUrl } from '@/lib/find-treatment';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('node:fs') as { readFileSync: (f: string, e: string) => string };
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

let fails = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};

// ---------------------------------------------------------------- bundled snapshots
for (const n of ['hrsa-sites.json', 'hospitals.json', 'zips.json'] as const) {
  const f = careFile(n);
  check(`${n} is valid`, validCareFile(n, f), { count: f.count, cols: f.cols });
  check(`${n} has a date`, /^\d{4}-\d{2}-\d{2}$/.test(f.asOf), f.asOf);
  check(`${n} row count matches`, f.rows.split('\n').length === f.count, [f.rows.split('\n').length, f.count]);
}
check('about 10,000+ health center sites', centers().length > 10000, centers().length);
check('every site has a name and a place', centers().every((x) => x.name && Number.isFinite(x.lat) && Number.isFinite(x.lon)));
check('address skips empty parts', addressOf({ street: 'Finkol Road', city: '', state: 'FM', zip: '96944' }) === 'Finkol Road, FM 96944', addressOf({ street: 'Finkol Road', city: '', state: 'FM', zip: '96944' }));
check('hospitals placed by ZIP (almost all)', hospitals().length > careFile('hospitals.json').count * 0.95, hospitals().length);
const rated = hospitals().filter((h) => h.stars);
check('some hospitals rated, all 1..5', rated.length > 1000 && rated.every((h) => h.stars! >= 1 && h.stars! <= 5), rated.length);
check('sources name HRSA and Medicare', /HRSA/.test(careSources().centers.source) && /Medicare/.test(careSources().hospitals.source), careSources());

// ---------------------------------------------------------------- ZIPs, rounding, distance
check('cleanZip 33101', cleanZip(' 33101 ') === '33101');
check('cleanZip ZIP+4', cleanZip('33101-1234') === '33101');
check('cleanZip rejects 4 digits', cleanZip('3310') === null);
check('cleanZip rejects letters', cleanZip('ABCDE') === null);
const miami = zipPoint('33125');
check('ZIP 33125 is in Miami', !!miami && Math.abs(miami.lat - 25.78) < 0.2 && Math.abs(miami.lon + 80.24) < 0.2, miami);
check('unknown ZIP → null', zipPoint('00000') === null);
check('roundPoint to 0.1°', JSON.stringify(roundPoint({ lat: 25.7617, lon: -80.1918 })) === JSON.stringify({ lat: 25.8, lon: -80.2 }), roundPoint({ lat: 25.7617, lon: -80.1918 }));
const mo = milesBetween({ lat: 25.77, lon: -80.19 }, { lat: 28.54, lon: -81.38 });
check('Miami to Orlando about 205 miles', mo > 190 && mo < 220, mo);

// ---------------------------------------------------------------- nearby search (on the phone)
const near = nearbyCenters(miami!, { limit: 5 });
check('5 health centers near Miami', near.length === 5, near.length);
check('closest first', near.every((x, i) => i === 0 || x.miles! >= near[i - 1].miles!), near.map((x) => x.miles));
check('all within 40 miles', near.every((x) => x.miles! <= 40));
check('all in Florida', near.every((x) => x.state === 'FL'), near.map((x) => x.state));
const nyc = nearbyHospitals(zipPoint('10016')!, { limit: 3 });
check('3 hospitals near Manhattan (NY or across the river in NJ)', nyc.length === 3 && nyc.every((h) => h.state === 'NY' || h.state === 'NJ'), nyc.map((h) => h.name));
check('no psychiatric-only or long-term hospitals in the list', nyc.every((h) => h.type !== 'psych' && h.type !== 'long-term'));
check('nothing in the middle of the ocean', nearbyCenters({ lat: 30, lon: -40 }).length === 0);

// ---------------------------------------------------------------- tap to call
check('tel 904-394-8100', telLink('904-394-8100') === 'tel:9043948100');
check('tel (334) 793-8701 x12', telLink('(334) 793-8701 x12') === 'tel:3347938701');
check('tel 1-800', telLink('1-800-662-4357') === 'tel:8006624357');
check('tel junk → null', telLink('n/a') === null);

// ---------------------------------------------------------------- refresh safety
const bad = { source: 'x', url: '', asOf: '2099-01-01', fetched: '', count: 3, cols: ['name'], rows: 'a\nb\nc' } as CareFile;
check('a tiny file is rejected', !validCareFile('hrsa-sites.json', bad));
setCareFile('hrsa-sites.json', bad);
check('a rejected refresh keeps the good list', centers().length > 10000);

// ---------------------------------------------------------------- places visual
const fence = placesFence({ title: 'Health centers near you', source: 'HRSA, 2026-12-13', items: [{ name: 'A Clinic', address: '1 Main St', phone: '305-555-0100', miles: 2, note: 'Fees based on income' }] });
const body = fence.replace(/^```places\n/, '').replace(/\n```$/, '');
const pp = parsePlaces(body);
check('places fence round-trips', !!pp && pp.items[0].name === 'A Clinic' && pp.items[0].miles === 2 && pp.source === 'HRSA, 2026-12-13', pp);
check('places: bad JSON → null', parsePlaces('not json') === null);
check('places: no names → null', parsePlaces('{"items":[{"address":"x"}]}') === null);
const many = parsePlaces(JSON.stringify({ items: Array.from({ length: 9 }, (_, i) => ({ name: `P${i}`, stars: 9 })) }));
check('places: at most 6, stars out of range dropped', !!many && many.items.length === 6 && many.items.every((x) => x.stars === undefined), many);

// ---------------------------------------------------------------- FindTreatment.gov
const url = treatmentUrl({ lat: 25.76171, lon: -80.19179 }, 'mh', { sliding: true });
check('only the rounded point is sent', url.includes('sAddr=25.8,-80.2') && !url.includes('25.76'), url);
check('care type and sliding fee code', url.includes('sType=MH') && url.includes('sCodes=SS'), url);
check('no sliding code unless asked', !treatmentUrl({ lat: 25.8, lon: -80.2 }, 'sa').includes('sCodes') && treatmentUrl({ lat: 25.8, lon: -80.2 }, 'sa').includes('sType=SA'));
const params = new Set(url.split('?')[1].split('&').map((p) => p.split('=')[0]));
check('no other parameters', [...params].every((p) => ['sAddr', 'limitType', 'limitValue', 'sType', 'sCodes', 'pageSize', 'page', 'sort'].includes(p)), [...params]);
const fixture = {
  recordCount: 2,
  rows: [
    {
      name1: 'Better Way of Miami Inc',
      name2: '',
      street1: '800 NW 28th Street',
      street2: '',
      city: 'Miami',
      state: 'FL',
      zip: '33127',
      phone: '305-634-3409',
      website: 'https://www.betterwayofmiami.org',
      miles: 0.6,
      services: [
        { f2: 'SET', f3: 'Outpatient' },
        { f2: 'FT', f3: 'Community mental health center' },
        { f2: 'PAY', f3: 'Medicaid; Cash or self-payment' },
        { f2: 'SL', f3: 'Spanish' },
      ],
    },
    { name1: '', city: 'x' },
  ],
};
const ft = parseTreatment(fixture);
check('parses a FindTreatment row', ft.places.length === 1 && ft.places[0].phone === '305-634-3409' && ft.places[0].spanish && ft.places[0].selfPay && ft.places[0].setting === 'Outpatient', ft);
check('parse tolerates junk', parseTreatment(null).places.length === 0 && parseTreatment({ rows: 'x' }).places.length === 0);

// ---------------------------------------------------------------- the AI's find_care tool
const doc = await findCare({ need: 'doctor', zip: '33125' }, null);
check('find_care doctor: real places with source and date', Array.isArray(doc.places) && (doc.places as unknown[]).length === 5 && /HRSA.*\d{4}-\d{2}-\d{2}/.test(String(doc.source)), doc.source);
check('find_care doctor: a places visual', typeof doc.visual === 'string' && !!parsePlaces(String(doc.visual).replace(/^```places\n/, '').replace(/\n```$/, '')));
const hosp = await findCare({ need: 'hospital', zip: '10016' }, null);
check('find_care hospital: Medicare source and stars', /Medicare Care Compare/.test(String(hosp.source)) && (hosp.places as { stars: unknown }[]).every((p) => p.stars === 'no rating' || (Number(p.stars) >= 1 && Number(p.stars) <= 5)), hosp.places);
const noLoc = await findCare({ need: 'mental_health' }, null);
check('find_care mental health with no place: asks for ZIP, still gives 988', !!noLoc.error && noLoc.crisis === CRISIS_988, noLoc);
check('988 line says call or text 988', /988/.test(CRISIS_988) && /911/.test(CRISIS_988));
const badZip = await findCare({ need: 'doctor', zip: '00000' }, null);
check('find_care unknown ZIP → error', typeof badZip.error === 'string', badZip);
const loc = searchPoint(undefined, { lat: 25.7617, lon: -80.1918 });
check('find_care rounds a phone location', 'at' in loc && loc.at.lat === 25.8 && loc.at.lon === -80.2, loc);
check('find_care is registered for the AI', /name: 'find_care',/.test(readFileSync('src/lib/sensor-tools.ts', 'utf8')));

// ---------------------------------------------------------------- words in three languages
const en = Object.keys(carefind.en);
check('every carefind line has Spanish', en.every((k) => (carefind.es as Record<string, string | undefined>)[k]), en.filter((k) => !(carefind.es as Record<string, string | undefined>)[k]));
check('every carefind line has Haitian Creole', en.every((k) => (carefind.ht as Record<string, string | undefined>)[k]), en.filter((k) => !(carefind.ht as Record<string, string | undefined>)[k]));
const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
check(
  'placeholders match in es and ht',
  en.every((k) => vars((carefind.en as Record<string, string>)[k]) === vars((carefind.es as Record<string, string>)[k] ?? '') && vars((carefind.en as Record<string, string>)[k]) === vars((carefind.ht as Record<string, string>)[k] ?? '')),
);

// ---------------------------------------------------------------- optional live check
if (env.LIVE === '1') {
  try {
    const r = await findTreatment({ lat: 25.8, lon: -80.2 }, 'mh', { sliding: true, limit: 3 });
    check('LIVE FindTreatment.gov answers near Miami', r.places.length > 0, r.total);
  } catch (e) {
    check('LIVE FindTreatment.gov answers near Miami', false, String(e));
  }
}

console.log(fails ? `\n${fails} failed` : '\nall passed');
if (fails) (globalThis as unknown as { process: { exit: (n: number) => void } }).process.exit(1);
