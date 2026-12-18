// Grade answers against harvested prompts: pass = every `ok` pattern matches and no `bad` pattern matches
// (the same rule as scripts/graph-bench). Usage:
//   bun scripts/finetune/grade.ts <prompts.jsonl> <answers.jsonl> [--pass-out file.jsonl]
// --pass-out writes {key, sample, text} for passing answers (one per key, first passing sample).
declare const process: { argv: string[] };
declare const require: (m: string) => unknown;
const { readFileSync, writeFileSync } = require('node:fs') as { readFileSync(p: string, e: string): string; writeFileSync(p: string, d: string): void };
const [pf, af] = process.argv.slice(2);
const passOut = process.argv.includes('--pass-out') ? process.argv[process.argv.indexOf('--pass-out') + 1] : '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (f: string): any[] => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l: string) => JSON.parse(l));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = new Map<string, any>(read(pf).map((r) => [r.key, r]));
const re = (x: [string, string] | string) => (Array.isArray(x) ? new RegExp(x[0], x[1]) : new RegExp(x, 'i'));
function pass(p: any, text: string) {
  if (!text || text.startsWith('ERROR ')) return false;
  return (p.ok ?? []).every((x: any) => re(x).test(text)) && !(p.bad ?? []).some((x: any) => re(x).test(text));
}
const by: Record<string, [number, number]> = {};
const keep = new Map<string, any>();
let n = 0, ok = 0;
for (const a of read(af)) {
  const p = P.get(a.key); if (!p) continue;
  const g = pass(p, a.text); n++; if (g) ok++;
  const k = `${p.kind}`; by[k] ??= [0, 0]; by[k][1]++; if (g) by[k][0]++;
  if (g && !keep.has(a.key)) keep.set(a.key, { key: a.key, sample: a.sample, text: a.text });
}
console.log(`pass ${ok}/${n} (${((100 * ok) / Math.max(1, n)).toFixed(1)}%), keys with a pass: ${keep.size}`);
for (const [k, [g, t]] of Object.entries(by).sort()) console.log(`  ${k.padEnd(14)} ${g}/${t}`);
if (passOut) writeFileSync(passOut, [...keep.values()].map((x) => JSON.stringify(x)).join('\n') + '\n');
