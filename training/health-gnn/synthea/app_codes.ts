/**
 * Which standard code the APP puts on a thing with a given name (lib/codes.ts + schema-hooks.ts order), for the trainer.
 *   bun training/health-gnn/synthea/app_codes.ts names.json > training/health-gnn/train/app_codes.json
 * names.json: [[kind, name, count], ...], the distinct thing names in the shards. Not part of the frozen converter:
 * the shards stay as they are, and data.py looks codes up here at training time. Rerun when src/data/codes.ts changes.
 */
import { codesFor } from '@/lib/codes';

declare const require: (m: string) => unknown;
declare const process: { argv: string[] };
const fs = require('node:fs') as { readFileSync(p: string, e: string): string };

const ROW: Record<string, (name: string) => [string, Record<string, unknown>, string[]]> = {
  condition: (label) => ['conditions', { label, category: 'condition' }, ['icd10', 'snomed']],
  symptom: (label) => ['conditions', { label, category: 'symptom' }, ['icd10', 'snomed']],
  family_history: (label) => ['conditions', { label: label.replace(/^Family history:\s*/i, ''), category: 'family_history' }, ['icd10']],
  medicine: (display) => ['medications', { display }, ['rxnorm']],
  allergy: (n) => ['allergies', { substance: n.replace(/^[^:]*:\s*/, '') }, ['rxnorm']],
  vaccine: (name) => ['vaccines', { name }, ['cvx']],
  vital: (name) => ['vitals', { name }, ['loinc']],
};
const out: Record<string, Record<string, string>> = {};
for (const [kind, name] of JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as [string, string, number][]) {
  const f = ROW[kind];
  if (!f) continue;
  const [table, row, order] = f(name);
  const codes = codesFor(table, row);
  const hit = order.map((s) => codes.find((c) => c.system === s)).find(Boolean);
  if (hit) (out[kind] ??= {})[name.toLowerCase().trim()] = `${hit.system}:${hit.code}`;
}
for (const k of Object.keys(out)) out[k] = Object.fromEntries(Object.entries(out[k]).sort(([a], [b]) => (a < b ? -1 : 1)));
console.log(JSON.stringify(out, null, 1));
