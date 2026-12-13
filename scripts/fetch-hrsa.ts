/**
 * HRSA health centers (build 30, row 8) and ZIP code centers, bundled for the on-phone care finder.
 *
 *   bun scripts/fetch-hrsa.ts
 *
 * Writes:
 *   src/data/care/hrsa-sites.json   every active, fixed HRSA health center site (FQHCs and look-alikes)
 *   src/data/care/zips.json         the center of every ZIP code (Census ZCTA gazetteer), so a typed
 *                                   ZIP is turned into a place on the phone, with nothing sent
 *
 * Sources (public, no key):
 *   https://data.hrsa.gov/data/download  → "Health Center Service Delivery and Look-Alike Sites"
 *   https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html (ZCTA)
 *
 * Kept: sites that are Active, not mobile vans, and not inside a school (school clinics usually serve
 * only students). All HRSA-funded health centers and look-alikes must offer a sliding fee scale by
 * income, which is why the app can promise "fees based on income" for every site in this list.
 * Refresh: monthly. Commit the new JSON; phones pick it up from GitHub (src/lib/care-refresh.ts).
 */
import { unzipSync, strFromU8 } from 'fflate';

import { cell, isMain, csvObjects, download, isoFromUs, tidyCase, today, writeCareFile } from './care-data-lib';

export const HRSA_URL = 'https://data.hrsa.gov/DataDownload/DD_Files/Health_Center_Service_Delivery_and_LookAlike_Sites.csv';
export const ZCTA_URL = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip';

async function sites() {
  const { text, lastModified } = await download(HRSA_URL);
  const all = csvObjects(text);
  const seen = new Set<string>();
  const rows: string[] = [];
  let asOf = lastModified ?? today();
  for (const r of all) {
    asOf = isoFromUs(r['Data Warehouse Record Create Date']) ?? asOf;
    if (r['Site Status Description'] !== 'Active') continue;
    const kind = r['Health Center Location Type Description'];
    if (kind === 'Mobile') continue;
    if (/school/i.test(r['Health Center Service Delivery Site Location Setting Description'])) continue;
    const lon = Number(r['Geocoding Artifact Address Primary X Coordinate']);
    const lat = Number(r['Geocoding Artifact Address Primary Y Coordinate']);
    if (!lat || !lon || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const name = tidyCase(cell(r['Site Name']));
    const street = cell(r['Site Address']);
    const key = `${name}|${street}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const flags = (/look-alike/i.test(r['Health Center Type']) ? 'L' : '') + (kind === 'Seasonal' ? 'S' : '');
    const hours = Math.round(Number(r['Operating Hours per Week']) || 0);
    const web = cell(r['Site Web Address']).replace(/^https?:\/\//i, '').replace(/\/$/, '');
    rows.push(
      [name, street, cell(r['Site City']), cell(r['Site State Abbreviation']), cell(r['Site Postal Code']).slice(0, 5), cell(r['Site Telephone Number']), web, hours || '', lat.toFixed(4), lon.toFixed(4), flags]
        .map(cell)
        .join('\t'),
    );
  }
  rows.sort();
  writeCareFile('hrsa-sites.json', {
    source: 'HRSA Health Center Service Delivery and Look-Alike Sites',
    url: 'https://data.hrsa.gov/data/download',
    asOf,
    fetched: today(),
    count: rows.length,
    cols: ['name', 'street', 'city', 'state', 'zip', 'phone', 'web', 'hoursPerWeek', 'lat', 'lon', 'flags'],
    rows: rows.join('\n'),
  });
}

async function zips() {
  const r = await fetch(ZCTA_URL, { headers: { 'User-Agent': 'super-health-data-script' } });
  if (!r.ok) throw new Error(`${ZCTA_URL}: HTTP ${r.status}`);
  const files = unzipSync(new Uint8Array(await r.arrayBuffer()));
  const name = Object.keys(files).find((n) => n.endsWith('.txt'));
  if (!name) throw new Error('No gazetteer text file in the zip.');
  const lines = strFromU8(files[name]).split('\n').slice(1);
  const rows: string[] = [];
  for (const l of lines) {
    const f = l.split('\t').map((s) => s.trim());
    if (!/^\d{5}$/.test(f[0])) continue;
    const lat = Number(f[5]);
    const lon = Number(f[6]);
    if (!lat || !lon) continue;
    rows.push(`${f[0]}\t${lat.toFixed(2)}\t${lon.toFixed(2)}`);
  }
  writeCareFile('zips.json', {
    source: 'U.S. Census Bureau, 2024 ZCTA Gazetteer',
    url: 'https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html',
    asOf: '2024-01-01',
    fetched: today(),
    count: rows.length,
    cols: ['zip', 'lat', 'lon'],
    rows: rows.join('\n'),
  });
}

if (isMain(import.meta)) {
  await sites();
  await zips();
}
