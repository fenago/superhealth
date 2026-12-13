/**
 * The weekly price check: reads each seller's own page and updates public-data/prices.json, which
 * phones download (src/lib/price-file.ts). Run by .github/workflows/prices.yml every Monday, or by hand:
 *
 *   bun scripts/update-prices.ts          check every page and write the file
 *   bun scripts/update-prices.ts --seed   write the file from the app's built-in tables, no network
 *
 * Adding a test: add it to LAB_TESTS in src/data/lab-tests.ts (with its sellers' page links). The next
 * run copies it into the file, and phones show it without a new build (with its English `name` until a
 * build adds translations).
 *
 * Safety: a price is only changed when it's read from the page's price spot and is within 40%–250% of
 * the last one. A page that can't be read, or a price outside that range, keeps the last price and is
 * listed in the run's log, so one broken page never wipes out a price.
 */
import { LAB_TESTS, type LabOffer } from '../src/data/lab-tests';
import { believable, currentPrices, validPriceFile, type PriceFile } from '../src/lib/price-file';
import type { TelePrices } from '../src/lib/care-costs';

// Bun runs this; node modules are required so the app's tsconfig (no Node types) still checks it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs') as {
  existsSync: (f: string) => boolean;
  mkdirSync: (d: string, o: { recursive: boolean }) => void;
  readFileSync: (f: string, enc: 'utf8') => string;
  writeFileSync: (f: string, s: string) => void;
};
declare const process: { argv: string[]; exit(code: number): never };

const OUT = 'public-data/prices.json';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const today = new Date().toISOString().slice(0, 10);

/** Where each seller puts the test's list price on its page (2nd group, when present, is the list price under a sale). */
const LAB_PRICE: Record<LabOffer['lab'], RegExp[]> = {
  // Test pages, and bundle pages like the STD panel.
  jason: [/<div class="flex-auto self-center ph3 f4 tc">\s*\$([\d,.]+)/, /id="addon-tests-total"[^>]*>\s*\$([\d,.]+)/],
  // On sale, Quest shows the sale price then the list price struck through: we keep the list price.
  quest: [/qd-pdp-price[^>]*>\s*<span class="price-formatted">\s*\$([\d,.]+)\s*<\/span>\s*(?:<del[^>]*>\s*\$([\d,.]+))?/],
  labcorp: [/data-layer-price="\$([\d,.]+)"/, /itemprop="price"[^>]*>([\d.]+)</],
};

/** Video-visit prices: page and the sentence the price sits in (read from the page's text). */
const TELE_PRICE: Partial<Record<keyof TelePrices, [string, RegExp]>> = {
  circleSelf: ['https://www.circlemedical.com/', /self-pay, appointments start at \$(\d+)/i],
  circleIns: ['https://www.circlemedical.com/', /average of \$(\d+) out of pocket/i],
  amazonMsg: ['https://health.amazon.com/onemedical', /Message Care\s*-\s*from \$(\d+)/i],
  amazonVideo: ['https://health.amazon.com/onemedical', /Video Care\s*-\s*from \$(\d+)/i],
  sesame: ['https://sesamecare.com/complaint/online-urgent-care', /as low as \$(\d+)/i],
  // MDLIVE doesn't print its self-pay urgent care price on a public page: kept as set in the app.
};

const pages = new Map<string, Promise<string>>();
function page(url: string): Promise<string> {
  if (!pages.has(url))
    pages.set(
      url,
      (async () => {
        const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.text();
      })(),
    );
  return pages.get(url)!;
}
const text = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ');


const log: string[] = [];

async function checkOffer(o: LabOffer): Promise<LabOffer> {
  try {
    const html = await page(o.url);
    const m = LAB_PRICE[o.lab].map((re) => html.match(re)).find(Boolean);
    if (!m) return log.push(`  ? ${o.lab} ${o.name}: price not found on page, kept $${o.price}`), o;
    const p = Math.round(Number((m[2] ?? m[1]).replace(/,/g, '')) * 100) / 100;
    if (!believable(o.price, p)) return log.push(`  ! ${o.lab} ${o.name}: read $${p}, too far from $${o.price}, kept`), o;
    if (p !== o.price) log.push(`  $ ${o.lab} ${o.name}: $${o.price} → $${p}`);
    return { ...o, price: p };
  } catch (e) {
    log.push(`  ? ${o.lab} ${o.name}: ${(e as Error).message}, kept $${o.price}`);
    return o;
  }
}

async function main() {
  const seed = process.argv.includes('--seed');
  const built = currentPrices(today);
  if (seed) return write(built);

  const last: PriceFile | null = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
  const base: PriceFile = last && validPriceFile(last) ? last : built;

  // Tests come from the app's list (so new ones are added); prices start from last week's file.
  const labs = await Promise.all(
    LAB_TESTS.map(async (t) => {
      const prev = base.labs.find((x) => x.id === t.id);
      const offers = await Promise.all(
        t.offers.map((o) => {
          const p = prev?.offers.find((x) => x.lab === o.lab && x.url === o.url);
          return checkOffer(p ? { ...o, price: p.price } : o);
        }),
      );
      if (!prev) log.push(`  + new test: ${t.name ?? t.id}`);
      return { ...t, offers, checked: today };
    }),
  );

  const tele = { ...base.tele };
  for (const [k, [url, re]] of Object.entries(TELE_PRICE) as [keyof TelePrices, [string, RegExp]][]) {
    try {
      const m = text(await page(url)).match(re);
      const p = m ? Number(m[1]) : NaN;
      if (!m) log.push(`  ? ${k}: price not found on ${url}, kept $${tele[k]}`);
      else if (!believable(tele[k], p)) log.push(`  ! ${k}: read $${p}, too far from $${tele[k]}, kept`);
      else {
        if (p !== tele[k]) log.push(`  $ ${k}: $${tele[k]} → $${p}`);
        tele[k] = p;
      }
    } catch (e) {
      log.push(`  ? ${k}: ${(e as Error).message}, kept $${tele[k]}`);
    }
  }

  write({ version: 1, updated: today, labs, tele, care: base.care });
}

function write(f: PriceFile) {
  if (!validPriceFile(f)) throw new Error('price file failed its own check');
  mkdirSync('public-data', { recursive: true });
  writeFileSync(OUT, JSON.stringify(f, null, 2) + '\n');
  console.log(`Wrote ${OUT} (${f.labs.length} tests, ${f.labs.reduce((n, t) => n + t.offers.length, 0)} prices).`);
  console.log(log.length ? log.join('\n') : '  no changes or problems');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
