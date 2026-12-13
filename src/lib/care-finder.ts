/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Care finder (build 30, rows 8 and 11; Doctor promise): real places near the person, searched on the
 * phone from bundled public lists, so nothing about the person is sent anywhere.
 *
 * - HRSA health centers (src/data/care/hrsa-sites.json): every active, fixed federally funded health
 *   center and look-alike site. All of them must offer fees based on income (a sliding fee scale).
 * - Medicare Care Compare (src/data/care/hospitals.json): hospitals with their overall star rating.
 * - ZIP centers (src/data/care/zips.json): a typed ZIP becomes a place without a lookup.
 *
 * Searches use a rounded location (0.1 degree, about 7 miles) or a ZIP code center, so distances are
 * "about". Files are refreshed monthly from GitHub (care-refresh.ts) and fall back to the bundled copy.
 * Pure TypeScript (no React Native), so scripts/build30-care-selftest.ts can test it with bun.
 */

export type CareFile = { source: string; url: string; asOf: string; fetched: string; count: number; cols: string[]; rows: string };
export type CareFileName = 'hrsa-sites.json' | 'hospitals.json' | 'zips.json';
export const CARE_FILES: CareFileName[] = ['hrsa-sites.json', 'hospitals.json', 'zips.json'];

export type Point = { lat: number; lon: number };

export type Center = {
  kind: 'center';
  name: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  web?: string;
  /** Hours open in a typical week, from HRSA (HRSA lists weekly hours, not opening times). */
  hoursPerWeek?: number;
  lookAlike: boolean;
  seasonal: boolean;
  lat: number;
  lon: number;
  miles?: number;
};

export type HospitalType = 'acute' | 'critical' | 'psych' | 'va' | 'kids' | 'rural-er' | 'dod' | 'cancer' | 'long-term' | 'other';
export type Hospital = {
  kind: 'hospital';
  id: string;
  name: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  type: HospitalType;
  er: boolean;
  /** Medicare overall star rating, 1 to 5; undefined when Medicare has no rating. */
  stars?: number;
  /** Placed at its ZIP code's center. */
  lat: number;
  lon: number;
  miles?: number;
};

export type SourceInfo = { source: string; url: string; asOf: string };

// ---------------------------------------------------------------- data files

const bundled: Record<CareFileName, () => CareFile> = {
  'hrsa-sites.json': () => require('@/data/care/hrsa-sites.json'),
  'hospitals.json': () => require('@/data/care/hospitals.json'),
  'zips.json': () => require('@/data/care/zips.json'),
};
const override: Partial<Record<CareFileName, CareFile>> = {};
const parsed: Partial<Record<CareFileName, unknown>> = {};

/** Is this a usable care file with the expected columns (a refresh never replaces good data with bad)? */
export function validCareFile(name: CareFileName, f: unknown): f is CareFile {
  if (!f || typeof f !== 'object') return false;
  const x = f as CareFile;
  const want: Record<CareFileName, [string, number]> = { 'hrsa-sites.json': ['name', 5000], 'hospitals.json': ['id', 2000], 'zips.json': ['zip', 20000] };
  const [first, min] = want[name];
  return typeof x.rows === 'string' && Array.isArray(x.cols) && x.cols[0] === first && typeof x.asOf === 'string' && Number(x.count) >= min;
}

/** Use a newer copy (from the monthly refresh) instead of the bundled one. */
export function setCareFile(name: CareFileName, f: CareFile) {
  if (!validCareFile(name, f)) return;
  override[name] = f;
  delete parsed[name];
}

export function careFile(name: CareFileName): CareFile {
  return override[name] ?? bundled[name]();
}

/** The date of the copy in use, as "YYYY-MM-DD". */
export const careAsOf = (name: CareFileName) => careFile(name).asOf;

function rowsOf(name: CareFileName): string[][] {
  return careFile(name)
    .rows.split('\n')
    .map((l) => l.split('\t'));
}

export function centers(): Center[] {
  if (!parsed['hrsa-sites.json'])
    parsed['hrsa-sites.json'] = rowsOf('hrsa-sites.json').map(
      ([name, street, city, state, zip, phone, web, hours, lat, lon, flags = '']): Center => ({
        kind: 'center',
        name,
        street,
        city,
        state,
        zip,
        phone,
        web: web || undefined,
        hoursPerWeek: Number(hours) || undefined,
        lookAlike: flags.includes('L'),
        seasonal: flags.includes('S'),
        lat: Number(lat),
        lon: Number(lon),
      }),
    );
  return parsed['hrsa-sites.json'] as Center[];
}

function zipTable(): Map<string, Point> {
  if (!parsed['zips.json']) parsed['zips.json'] = new Map(rowsOf('zips.json').map(([z, lat, lon]) => [z, { lat: Number(lat), lon: Number(lon) }]));
  return parsed['zips.json'] as Map<string, Point>;
}

export function hospitals(): Hospital[] {
  if (!parsed['hospitals.json']) {
    const zips = zipTable();
    const out: Hospital[] = [];
    for (const [id, name, street, city, state, zip, phone, type, er, stars] of rowsOf('hospitals.json')) {
      const at = zips.get(zip);
      if (!at) continue;
      out.push({ kind: 'hospital', id, name, street, city, state, zip, phone, type: type as HospitalType, er: er === 'Y', stars: Number(stars) || undefined, lat: at.lat, lon: at.lon });
    }
    parsed['hospitals.json'] = out;
  }
  return parsed['hospitals.json'] as Hospital[];
}

export function careSources(): { centers: SourceInfo; hospitals: SourceInfo } {
  const pick = (n: CareFileName): SourceInfo => {
    const f = careFile(n);
    return { source: f.source, url: f.url, asOf: f.asOf };
  };
  return { centers: pick('hrsa-sites.json'), hospitals: pick('hospitals.json') };
}

// ---------------------------------------------------------------- places and distance

/** Round to 0.1 degree (about 7 miles): the only kind of location this feature uses or sends. */
export const roundPoint = (p: Point): Point => ({ lat: Math.round(p.lat * 10) / 10, lon: Math.round(p.lon * 10) / 10 });

/** A US ZIP code typed by the person: "33101", "33101-1234" or " 33101 ". */
export const cleanZip = (s: string): string | null => s.trim().match(/^(\d{5})(?:-\d{4})?$/)?.[1] ?? null;

/** The center of a ZIP code (Census ZCTA), already coarse. null when the ZIP isn't known. */
export function zipPoint(zip: string): Point | null {
  const z = cleanZip(zip);
  return z ? (zipTable().get(z) ?? null) : null;
}

export function milesBetween(a: Point, b: Point): number {
  const R = 3958.8;
  const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLon = r(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function nearest<T extends Point & { miles?: number; name: string }>(list: T[], at: Point, limit: number, maxMiles: number, keep: (x: T) => boolean = () => true): T[] {
  // A quick box first, so the full distance is only worked out for places that could be close.
  const dLat = maxMiles / 69;
  const dLon = maxMiles / Math.max(10, 69 * Math.cos((at.lat * Math.PI) / 180));
  const out: T[] = [];
  for (const x of list) {
    if (Math.abs(x.lat - at.lat) > dLat || Math.abs(x.lon - at.lon) > dLon || !keep(x)) continue;
    const miles = milesBetween(at, x);
    if (miles <= maxMiles) out.push({ ...x, miles: Math.round(miles * 10) / 10 });
  }
  return out.sort((a, b) => a.miles! - b.miles! || a.name.localeCompare(b.name)).slice(0, limit);
}

/** Health centers closest to a (rounded) place. Year-round sites before seasonal ones at the same distance. */
export function nearbyCenters(at: Point, opts: { limit?: number; maxMiles?: number } = {}): Center[] {
  const p = roundPoint(at);
  return nearest(centers(), p, opts.limit ?? 5, opts.maxMiles ?? 40);
}

/** Hospitals closest to a (rounded) place; rated ones and ones with an emergency room are what people ask about. */
export function nearbyHospitals(at: Point, opts: { limit?: number; maxMiles?: number; erOnly?: boolean } = {}): Hospital[] {
  const p = roundPoint(at);
  return nearest(hospitals(), p, opts.limit ?? 3, opts.maxMiles ?? 40, (h) => (opts.erOnly ? h.er : true) && h.type !== 'psych' && h.type !== 'long-term');
}

/** One line address for maps and screen readers. */
export const addressOf = (x: { street: string; city: string; state: string; zip: string }) =>
  [x.street, x.city, [x.state, x.zip].filter(Boolean).join(' ')].filter((p) => p && p.trim()).join(', ');

/** "904-394-8100" or "(334) 793-8701 x12" → "tel:9043948100". null when there's no usable number. */
export function telLink(phone: string): string | null {
  const main = phone.split(/x|ext/i)[0].replace(/\D/g, '');
  const d = main.length === 11 && main.startsWith('1') ? main.slice(1) : main;
  return d.length === 10 ? `tel:${d}` : null;
}

/** "2026-12-13" → "Dec 13, 2026" (English; screens format with the person's locale). */
export function shortDate(iso: string, locale = 'en-US'): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

// ---------------------------------------------------------------- the AI's places visual

/** One place in a ```places block (drawn by src/components/care-places.tsx). */
export type PlaceItem = { name: string; address?: string; phone?: string; miles?: number; stars?: number; note?: string };
export type PlacesBlock = { title: string; source?: string; items: PlaceItem[] };

/** Parse a ```places block from an AI answer. Lenient: up to 6 places, each needs a name. */
export function parsePlaces(body: string): PlacesBlock | null {
  try {
    const t = body.trim();
    const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
    const items: PlaceItem[] = (Array.isArray(j.items) ? j.items : Array.isArray(j.places) ? j.places : [])
      .filter((x: any) => x && typeof x.name === 'string' && x.name.trim())
      .slice(0, 6)
      .map((x: any) => ({
        name: String(x.name).slice(0, 90),
        address: typeof x.address === 'string' ? x.address.slice(0, 140) : undefined,
        phone: typeof x.phone === 'string' ? x.phone.slice(0, 30) : undefined,
        miles: Number.isFinite(Number(x.miles)) && x.miles !== null && x.miles !== '' ? Number(x.miles) : undefined,
        stars: Number(x.stars) >= 1 && Number(x.stars) <= 5 ? Math.round(Number(x.stars)) : undefined,
        note: typeof x.note === 'string' ? x.note.slice(0, 120) : undefined,
      }));
    if (!items.length) return null;
    return { title: typeof j.title === 'string' ? j.title.slice(0, 80) : '', source: typeof j.source === 'string' ? j.source.slice(0, 120) : undefined, items };
  } catch {
    return null;
  }
}

/** A ready ```places block for the AI to paste into its answer (keeps names and numbers exact). */
export function placesFence(p: PlacesBlock): string {
  return '```places\n' + JSON.stringify(p) + '\n```';
}

/** What the find_care tool needs: where to search from (rounded), or why it can't. */
export function searchPoint(zip: string | undefined, located: Point | null): { at: Point; from: 'zip' | 'location' } | { error: string } {
  if (zip) {
    const p = zipPoint(zip);
    return p ? { at: p, from: 'zip' } : { error: `Unknown ZIP code "${zip}". Ask the person to check it.` };
  }
  if (located) return { at: roundPoint(located), from: 'location' };
  return { error: 'No location. Ask the person for their ZIP code (5 numbers), then call find_care again with it.' };
}
