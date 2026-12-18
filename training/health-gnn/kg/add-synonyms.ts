/**
 * The app's own names for a condition, added to each disease name in a treats-pairs file: "hypertension" also
 * gives "high blood pressure", "htn", "presion alta" (src/data/codes.ts CONDITION_CODES). A disease name gets a
 * group's names only when it is the same as one of them (treats-prior.ts `treatWords`), never by a shared word.
 *
 *   bun training/health-gnn/kg/add-synonyms.ts IN.json OUT.json
 */
import { CONDITION_CODES } from '@/data/codes';
import { treatWords } from '@/lib/health-graph/treats-prior';

declare const process: { argv: string[] };
declare const require: (m: string) => unknown;
const { readFileSync, writeFileSync } = require('node:fs') as { readFileSync(p: string, e: 'utf8'): string; writeFileSync(p: string, s: string): void };

const [inp, out] = process.argv.slice(2);
const file = JSON.parse(readFileSync(inp, 'utf8')) as { source: string; pairs: Record<string, string[]> };
const key = (s: string) => [...treatWords(s)].sort().join(' ');
const groups = new Map<string, string[]>();
for (const c of CONDITION_CODES) for (const n of c.names) groups.set(key(n), [...new Set([...(groups.get(key(n)) ?? []), ...c.names])]);
let added = 0;
for (const [med, ds] of Object.entries(file.pairs)) {
  const all = new Set(ds);
  for (const d of ds) for (const n of groups.get(key(d)) ?? []) if (!all.has(n)) (all.add(n), added++);
  file.pairs[med] = [...all].sort();
}
file.source += "; the app's own condition names (src/data/codes.ts)";
// One medicine a line, so a change to the file reads as a change to the medicines it touches.
const lines = Object.entries(file.pairs).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
writeFileSync(out, `{"source": ${JSON.stringify(file.source)}, "pairs": {\n${lines.join(',\n')}\n}}\n`);
console.log(`${Object.keys(file.pairs).length} medicines, ${added} names added`);
