/**
 * Shared helpers for the care-finder data scripts (fetch-hrsa.ts, fetch-care-compare.ts).
 * Every output is one small JSON file in src/data/care/ with the source, its date and a
 * tab-separated table, so the phone can search it offline. The app refreshes the same files
 * from GitHub (src/lib/care-refresh.ts), so committing a new snapshot updates every phone.
 */
// Bun scripts: node modules through require, so `tsc` for the app doesn't need Node's types.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { writeFileSync } = require('node:fs') as { writeFileSync: (f: string, s: string) => void };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join } = require('node:path') as { join: (...p: string[]) => string };

/** True when this file is the one bun was asked to run. */
export const isMain = (meta: ImportMeta) => (meta as unknown as { main?: boolean }).main === true;

export const OUT_DIR = join((import.meta as unknown as { dir: string }).dir, '..', 'src', 'data', 'care');

/** A small RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF). */
export function parseCsv(s: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(f);
      f = '';
    } else if (ch === '\n') {
      row.push(f.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      f = '';
    } else f += ch;
  }
  if (f || row.length) {
    row.push(f.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || r[0]);
}

/** Rows as objects keyed by the header line. */
export function csvObjects(s: string): Record<string, string>[] {
  const [head, ...rest] = parseCsv(s);
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

/** No tabs or newlines inside a cell. */
export const cell = (v: string | number | undefined | null) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();

export const today = () => new Date().toISOString().slice(0, 10);

/** "12/13/2026" → "2026-12-13". */
export function isoFromUs(d: string | undefined): string | undefined {
  const m = d?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : undefined;
}

export type CareFile = { source: string; url: string; asOf: string; fetched: string; count: number; cols: string[]; rows: string };

export function writeCareFile(name: string, f: CareFile) {
  const path = join(OUT_DIR, name);
  writeFileSync(path, JSON.stringify(f) + '\n');
  console.log(`wrote ${path}: ${f.count} rows, ${(JSON.stringify(f).length / 1024).toFixed(0)} KB, as of ${f.asOf}`);
}

export async function download(url: string): Promise<{ text: string; lastModified?: string }> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const lm = r.headers.get('last-modified');
  return { text: await r.text(), lastModified: lm ? new Date(lm).toISOString().slice(0, 10) : undefined };
}

const SMALL = new Set(['of', 'and', 'the', 'at', 'for', 'in', 'on', 'de', 'del', 'la', 'y']);
const KEEP = new Set(['LLC', 'INC', 'II', 'III', 'IV', 'VA', 'US', 'USA', 'UNC', 'UCLA', 'UC', 'NYC', 'HCA', 'SSM', 'CHI', 'MD', 'PC', 'PA', 'FQHC', 'HIV', 'AIDS', 'YMCA', 'NE', 'NW', 'SE', 'SW']);
/** "CALHOUN MEDICAL/DENTAL CLINIC" → "Calhoun Medical/Dental Clinic". Mixed-case names are kept as they are. */
export function tidyCase(s: string): string {
  if (/[a-z]/.test(s)) return s;
  return s
    .toLowerCase()
    .replace(/[a-z0-9']+/g, (w, i: number) => {
      const up = w.toUpperCase();
      if (KEEP.has(up)) return up;
      if (i > 0 && SMALL.has(w)) return w;
      if (/^(st|mt|ft)$/.test(w)) return w[0].toUpperCase() + w.slice(1);
      if (/^\d/.test(w)) return w;
      return w[0].toUpperCase() + w.slice(1);
    });
}
