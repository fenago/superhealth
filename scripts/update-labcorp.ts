/**
 * The weekly Labcorp OnDemand check: reads Labcorp's public "All tests" page and every test's own page,
 * and writes public-data/labcorp-ondemand.json, which phones download (src/lib/labcorp-ondemand.ts).
 * Run by .github/workflows/prices.yml every Monday, or by hand:
 *
 *   bun scripts/update-labcorp.ts             read every page and write the public file
 *   bun scripts/update-labcorp.ts --builtin   same, and also refresh the app's built-in copy
 *                                             (src/data/labcorp-ondemand.json)
 *   bun scripts/update-labcorp.ts --dump F    also write every test's page text to F (for writing "why" lines)
 *
 * Plain fetch of public HTML: the prices sit in the page itself, so no API key or Firecrawl is needed.
 *
 * The "why" for each test is ours, in src/data/labcorp-why.ts. A new test Labcorp adds shows up with its
 * price and details right away; add its why line there and the next run publishes it.
 *
 * Safety: a price changes only when read from the test's page and within 40%–250% of last week's. A page
 * that can't be read keeps last week's entry. If fewer than half the tests can be read, nothing is written.
 */
import { LABCORP_WHY } from '../src/data/labcorp-why';
import { believable, LABCORP_ALL, parseListing, parseProduct, testUrl, validLabcorpFile, type LabcorpFile, type LabcorpTest } from '../src/lib/labcorp-ondemand';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs') as {
  existsSync: (f: string) => boolean;
  mkdirSync: (d: string, o: { recursive: boolean }) => void;
  readFileSync: (f: string, enc: 'utf8') => string;
  writeFileSync: (f: string, s: string) => void;
};
declare const process: { argv: string[]; exit(code: number): never };

const OUT = 'public-data/labcorp-ondemand.json';
const BUILTIN = 'src/data/labcorp-ondemand.json';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const today = new Date().toISOString().slice(0, 10);
const log: string[] = [];

async function get(url: string): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (i >= 2) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

/** A few pages at a time, to be polite to Labcorp's site. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const pageText = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\n\s*\n+/g, '\n');

async function main() {
  const builtin = process.argv.includes('--builtin');
  const dumpAt = process.argv.indexOf('--dump');
  const dump: string[] = [];

  const last: LabcorpFile | null = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
  const prev = new Map((last && validLabcorpFile(last) ? last.tests : []).map((t) => [t.slug, t]));

  const listing = parseListing(await get(LABCORP_ALL));
  if (listing.length < 20) throw new Error(`only ${listing.length} tests on ${LABCORP_ALL}: page changed?`);

  let read = 0;
  const tests = (
    await pool(listing, 6, async (item): Promise<LabcorpTest | null> => {
      const old = prev.get(item.slug);
      const why = LABCORP_WHY[item.slug];
      try {
        const html = await get(testUrl(item.slug, item.kit));
        const p = parseProduct(html);
        if (!p || !Number.isFinite(p.price)) throw new Error('details not found on page');
        if (dumpAt > 0) dump.push(`##### ${item.slug} | ${p.name} | $${p.price}\n${pageText(html).slice(0, 6000)}`);
        let price = p.price;
        if (old && !believable(old.price, price)) {
          log.push(`  ! ${item.slug}: read $${price}, too far from $${old.price}, kept`);
          price = old.price;
        } else if (old && old.price !== price) log.push(`  $ ${item.slug}: $${old.price} → $${price}`);
        if (!old) log.push(`  + ${item.slug}: $${price}${why ? '' : ' (no why line yet: add it to src/data/labcorp-why.ts)'}`);
        read++;
        const upTo = item.upTo && item.upTo > price ? { upTo: item.upTo } : {};
        return { slug: item.slug, ...(item.kit ? { kit: true } : {}), ...p, price, ...upTo, ...(why ?? {}) };
      } catch (e) {
        if (old) {
          log.push(`  ? ${item.slug}: ${(e as Error).message}, kept last week's`);
          return { ...old, ...(why ?? {}) };
        }
        // A new test whose page can't be read: use the card on the list page if it has a price.
        if (!Number.isFinite(item.price)) return log.push(`  ? ${item.slug}: ${(e as Error).message}, skipped`), null;
        log.push(`  ? ${item.slug}: ${(e as Error).message}, used the list price $${item.price}`);
        return { slug: item.slug, ...(item.kit ? { kit: true } : {}), sku: item.sku, name: item.name, price: item.price, ...(item.upTo ? { upTo: item.upTo } : {}), categories: [], ...(why ?? {}) };
      }
    })
  ).filter((t): t is LabcorpTest => !!t);

  for (const s of prev.keys()) if (!tests.some((t) => t.slug === s)) log.push(`  - ${s}: no longer on Labcorp's list`);
  if (read < listing.length / 2) throw new Error(`only ${read} of ${listing.length} test pages could be read: not writing`);

  const f: LabcorpFile = { version: 1, checked: today, tests };
  if (!validLabcorpFile(f)) throw new Error('Labcorp file failed its own check');
  const json = JSON.stringify(f, null, 2) + '\n';
  mkdirSync('public-data', { recursive: true });
  writeFileSync(OUT, json);
  if (builtin) writeFileSync(BUILTIN, json);
  if (dumpAt > 0) writeFileSync(process.argv[dumpAt + 1], dump.join('\n\n'));

  const prices = tests.map((t) => t.price);
  console.log(`Wrote ${OUT}${builtin ? ` and ${BUILTIN}` : ''}: ${tests.length} Labcorp OnDemand tests, $${Math.min(...prices)}–$${Math.max(...prices)}.`);
  const missing = tests.filter((t) => !t.why).map((t) => t.slug);
  if (missing.length) console.log(`  ${missing.length} without a why line: ${missing.join(', ')}`);
  console.log(log.length ? log.join('\n') : '  no changes or problems');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
