// Writes the resource library and the approved health links to public-data/ (library.ts).
//   bun scripts/build-library.ts           rebuild public-data/library.json from the app's checked data
//   bun scripts/build-library.ts --links   also write public-data/approved-links.json (only in a pull
//                                          request a clinician reviews; the weekly job never does this)
// The weekly job (.github/workflows/prices.yml) runs it after the price check, so lab prices match.
import { APPROVED_LINKS } from '../src/data/approved-links';
import { applyPrices } from '../src/lib/price-file';
import { buildLibrary, itemProblem, linkProblem, validApproved, validLibrary } from '../src/lib/library';

declare const process: { argv: string[]; exit(code: number): never };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { existsSync, readFileSync, writeFileSync } = require('node:fs') as { existsSync: (f: string) => boolean; readFileSync: (f: string, e: string) => string; writeFileSync: (f: string, s: string) => void };

if (existsSync('public-data/prices.json')) applyPrices(JSON.parse(readFileSync('public-data/prices.json', 'utf8')));
const today = new Date().toISOString().slice(0, 10);
const items = buildLibrary();
const bad = items.map(itemProblem).filter(Boolean);
if (bad.length) {
  console.log(`Library items break the rules:\n${bad.join('\n')}`);
  process.exit(1);
}
const old = existsSync('public-data/library.json') ? JSON.parse(readFileSync('public-data/library.json', 'utf8')) : null;
const same = old && JSON.stringify(old.items) === JSON.stringify(items);
const lib = { version: 1 as const, updated: same ? old.updated : today, items };
if (!validLibrary(lib)) process.exit(1);
if (!same) writeFileSync('public-data/library.json', `${JSON.stringify(lib, null, 2)}\n`);
console.log(`Library: ${items.length} items${same ? ' (no change)' : ', written'}.`);

if (process.argv.includes('--links')) {
  const problems = APPROVED_LINKS.map(linkProblem).filter(Boolean);
  const file = { version: 1 as const, updated: today, links: APPROVED_LINKS };
  if (problems.length || !validApproved(file)) {
    console.log(`Approved links break the rules:\n${problems.join('\n')}`);
    process.exit(1);
  }
  writeFileSync('public-data/approved-links.json', `${JSON.stringify(file, null, 2)}\n`);
  console.log(`Approved links: ${APPROVED_LINKS.length}, written.`);
}
