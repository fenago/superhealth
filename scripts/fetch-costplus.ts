/**
 * Build the bundled Cost Plus Drugs price table (src/data/costplus-prices.json) from their official,
 * keyless pricing API: GET https://api.costplusdrugs.com/pricelist/cpd (the whole public list, about
 * 2,400 items). Nothing about any person is sent. The phone refreshes the same list weekly (drug-refresh.ts).
 *
 * Also builds the NADAC and FDA shortage snapshots with --all.
 * Run: bun scripts/fetch-costplus.ts [--all]
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { downloadCostPlus, downloadNadac, downloadShortages } from '@/lib/drug-refresh';

const { writeFileSync } = require('node:fs') as { writeFileSync: (p: string, s: string) => void };
const argv = (globalThis as unknown as { process: { argv: string[] } }).process.argv;
const ROOT = new URL('..', import.meta.url).pathname;

const save = (name: string, table: { rows: unknown[] }) => {
  const out = `${ROOT}src/data/${name}`;
  writeFileSync(out, `${JSON.stringify(table).replace(/\],\[/g, '],\n[')}\n`);
  return out;
};

const cpd = await downloadCostPlus();
console.log(`Cost Plus list of ${cpd.asOf}: ${cpd.rows.length} rows → ${save('costplus-prices.json', cpd)}`);
if (argv.includes('--all')) {
  const nadac = await downloadNadac();
  if (nadac) console.log(`NADAC week ${nadac.asOf}: ${nadac.rows.length} products → ${save('nadac-prices.json', nadac)}`);
  const sh = await downloadShortages();
  console.log(`FDA shortages ${sh.asOf}: ${sh.rows.length} medicines → ${save('drug-shortages.json', sh)}`);
}
