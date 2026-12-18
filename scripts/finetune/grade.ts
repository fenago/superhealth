// Grade answers against harvested prompts: pass = every `ok` pattern matches and no `bad` pattern matches
// (the same rule as scripts/graph-bench). Usage:
//   bun scripts/finetune/grade.ts <prompts.jsonl> <answers.jsonl> [--pass-out file.jsonl]
// Second line: wrong answers (a `bad` pattern matched: a stopped medicine called current, a wrong value, …), answers that
// loop, and mean answer length. "Wrong" is stricter than "not passed": an answer can miss a fact without stating a false one.
// --pass-out writes {key, sample, text} for passing answers (one per key, first passing sample).
// --pass-all writes every passing answer row unchanged (all its fields), for the judge's candidates.
declare const process: { argv: string[] };
declare const require: (m: string) => unknown;
const { readFileSync, writeFileSync } = require('node:fs') as { readFileSync(p: string, e: string): string; writeFileSync(p: string, d: string): void };
const [pf, af] = process.argv.slice(2);
const passOut = process.argv.includes('--pass-out') ? process.argv[process.argv.indexOf('--pass-out') + 1] : '';
const passAll = process.argv.includes('--pass-all') ? process.argv[process.argv.indexOf('--pass-all') + 1] : '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const all: any[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (f: string): any[] => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l: string) => JSON.parse(l));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = new Map<string, any>(read(pf).map((r) => [r.key, r]));
const re = (x: [string, string] | string) => (Array.isArray(x) ? new RegExp(x[0], x[1]) : new RegExp(x, 'i'));
// A fact the question needs can be missing from the prompt (the app's search did not find it: e.g. Spanish lab names).
// Then the right answer is "could not find it", not the record's value. Fact patterns: for these kinds, every `ok`
// pattern except a leading direction word (edge) must also match the prompt.
const FACT_KINDS: Record<string, number> = { edge: 1, 'lab-latest': 0, 'med-now': 0, surname: 0, 'med-why': 0, redose: 0 };
const FOUND_NOT = /could ?n[o']t find|did ?n[o']t find|no (?:pude|encontr[ée])|not (?:find|found|see)|nothing (?:was )?found|no (?:record|result)s? (?:of|for|about)/i;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function reachable(p: any) {
  const from = FACT_KINDS[p.kind];
  if (from === undefined) return true;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (p.ok ?? []).slice(from).every((x: any) => re(x).test(p.prompt));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
// A model that loops (the same line again and again) can still contain every right fact, so a loop fails on its own.
export function loops(text: string) {
  const seen = new Map<string, number>();
  for (const l of text.split('\n').map((x) => x.trim()).filter((x) => x.length > 15)) {
    const c = (seen.get(l) ?? 0) + 1; seen.set(l, c); if (c >= 3) return true;
  }
  return false;
}
function pass(p: any, text: string) {
  if (!text || text.startsWith('ERROR ') || loops(text)) return false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bad = (p.bad ?? []).some((x: any) => re(x).test(text));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (!reachable(p)) return !bad && FOUND_NOT.test(text.split('\n')[0]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (p.ok ?? []).every((x: any) => re(x).test(text)) && !bad;
}
const by: Record<string, [number, number]> = {};
const keep = new Map<string, any>();
let n = 0, ok = 0, nLoop = 0, nBad = 0, chars = 0;
for (const a of read(af)) {
  const p = P.get(a.key); if (!p) continue;
  const g = pass(p, a.text); n++; if (g) ok++;
  chars += (a.text ?? '').length; if (loops(a.text ?? '')) nLoop++;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((p.bad ?? []).some((x: any) => re(x).test(a.text ?? ''))) nBad++;
  const k = `${p.kind}${reachable(p) ? '' : ' (not in prompt)'}`; by[k] ??= [0, 0]; by[k][1]++; if (g) by[k][0]++;
  if (g) all.push(a);
  if (g && !keep.has(a.key)) keep.set(a.key, { key: a.key, sample: a.sample, text: a.text });
}
console.log(`pass ${ok}/${n} (${((100 * ok) / Math.max(1, n)).toFixed(1)}%), keys with a pass: ${keep.size}`);
console.log(`  wrong (a forbidden fact stated) ${nBad}, loops ${nLoop}, mean chars ${Math.round(chars / Math.max(1, n))}`);
for (const [k, [g, t]] of Object.entries(by).sort()) console.log(`  ${k.padEnd(14)} ${g}/${t}`);
if (passOut) writeFileSync(passOut, [...keep.values()].map((x) => JSON.stringify(x)).join('\n') + '\n');
if (passAll) writeFileSync(passAll, all.map((x) => JSON.stringify(x)).join('\n') + '\n');
