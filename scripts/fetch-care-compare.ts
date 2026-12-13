/**
 * Medicare Care Compare hospital star ratings (build 30, row 11), bundled for the care cards.
 *
 *   bun scripts/fetch-care-compare.ts
 *
 * Writes src/data/care/hospitals.json: every hospital registered with Medicare, with its address,
 * phone, type, whether it has an emergency room, and its overall star rating (1 to 5, blank when
 * Medicare has no rating). Placed on the map by ZIP code center (zips.json), so distances are rough.
 *
 * Source (public, no key): CMS Provider Data Catalog, "Hospital General Information" (xubh-q36u)
 *   https://data.cms.gov/provider-data/dataset/xubh-q36u
 * Care Compare has no ratings for urgent care centers or clinics; only hospitals are rated.
 * Refresh: quarterly (CMS updates the file a few times a year).
 */
import { cell, isMain, csvObjects, download, tidyCase, today, writeCareFile } from './care-data-lib';

export const CMS_META = 'https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/xubh-q36u';

const TYPE: Record<string, string> = {
  'Acute Care Hospitals': 'acute',
  'Critical Access Hospitals': 'critical',
  Psychiatric: 'psych',
  'Acute Care - Veterans Administration': 'va',
  Childrens: 'kids',
  'Rural Emergency Hospital': 'rural-er',
  'Acute Care - Department of Defense': 'dod',
  'Dedicated Cancer Care': 'cancer',
  'Long-term': 'long-term',
};

async function hospitals() {
  const metaRes = await fetch(CMS_META);
  if (!metaRes.ok) throw new Error(`${CMS_META}: HTTP ${metaRes.status}`);
  const meta = (await metaRes.json()) as { modified?: string; released?: string; distribution?: { downloadURL?: string }[] };
  const csvUrl = meta.distribution?.find((d) => d.downloadURL?.endsWith('.csv'))?.downloadURL;
  if (!csvUrl) throw new Error('No CSV in the CMS dataset.');
  const { text } = await download(csvUrl);
  const rows: string[] = [];
  for (const r of csvObjects(text)) {
    const zip = cell(r['ZIP Code']).padStart(5, '0').slice(0, 5);
    if (!/^\d{5}$/.test(zip)) continue;
    const stars = /^[1-5]$/.test(r['Hospital overall rating']) ? r['Hospital overall rating'] : '';
    rows.push(
      [
        cell(r['Facility ID']),
        tidyCase(cell(r['Facility Name'])),
        tidyCase(cell(r['Address'])),
        tidyCase(cell(r['City/Town'])),
        cell(r['State']),
        zip,
        cell(r['Telephone Number']),
        TYPE[r['Hospital Type']] ?? 'other',
        r['Emergency Services'] === 'Yes' ? 'Y' : 'N',
        stars,
      ].join('\t'),
    );
  }
  rows.sort();
  writeCareFile('hospitals.json', {
    source: 'Medicare Care Compare, Hospital General Information',
    url: 'https://data.cms.gov/provider-data/dataset/xubh-q36u',
    asOf: meta.released ?? meta.modified ?? today(),
    fetched: today(),
    count: rows.length,
    cols: ['id', 'name', 'street', 'city', 'state', 'zip', 'phone', 'type', 'er', 'stars'],
    rows: rows.join('\n'),
  });
}

if (isMain(import.meta)) await hospitals();
