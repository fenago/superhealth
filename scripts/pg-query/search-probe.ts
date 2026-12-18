/**
 * search.ts with a switch on the planner hook, for tests and benchmarks only. SYNTHETIC DATA ONLY in every caller.
 * Never edits search.ts (another lane owns it): a copy is written to a temporary folder, its relative imports
 * pointed back at src/lib/kb, and the hook line replaced by a switch. Two sources:
 *   'shipped'  src/lib/kb/search.ts as it is (step 5 deleted; the hook gives every pin)
 *   'step5'    scripts/pg-query/search-step5.ts.txt: the same search on pg_* with step 5's own body still in it
 *              (Lane A's port to pg_* SQL, saved when step 5 was deleted), the baseline the planner must match.
 * globalThis.__planMode, set before each search:
 *   'plan'     as shipped: the planner's pins when it has any
 *   'step5'    step 5's own pins, the planner not run (for timing step 5)
 *   'off'      no pins
 *   'compare'  step 5's pins kept; the planner run too, its pins recorded
 * After each search: __last = { step5, planned, input }, __planMs = the planner's time.
 */
import type { PlanInput } from '@/lib/kb/plan';
import type { searchKb as SearchFn } from '@/lib/kb/search';

declare const Bun: { write(path: string, data: string): Promise<number>; file(p: string): { text(): Promise<string> } };
declare const require: (m: string) => { tmpdir(): string; mkdtempSync(p: string): string; rmSync(p: string, o: object): void };

/** The hook in search.ts, after step 5's comment (before `timing.graph = …`). One line. */
export const HOOK =
  "const planned = await planPins(graphOf(sql), { question: q.question, today: q.today, raw, content, extraWords, things: real, period, startMed, nearAnchor, beforeAnchor, wantKind }, { scope: q.person, audience: q.cloud ? 'cloud' : 'device' }); if (planned.length) pins.splice(0, pins.length, ...planned);";

export type PlanMode = 'plan' | 'step5' | 'off' | 'compare';
export type ProbeState = { __planMode: PlanMode; __planMs: number; __last: { step5: string[][]; planned: string[][]; input: PlanInput } };
export const probeState = globalThis as unknown as ProbeState;

export async function loadProbe(source: 'shipped' | 'step5' = 'shipped'): Promise<{ search: typeof SearchFn; cleanup: () => void }> {
  const ROOT = new URL('../..', import.meta.url).pathname;
  const src = await Bun.file(source === 'shipped' ? `${ROOT}src/lib/kb/search.ts` : `${ROOT}scripts/pg-query/search-step5.ts.txt`).text();
  const at = src.indexOf('const planned = await planPins(');
  if (at < 0) throw new Error(`${source} search has no planner hook (const planned = await planPins(…)); the probe needs it`);
  const end = src.indexOf('\n', at);
  const probe = `const __in = { question: q.question, today: q.today, raw, content, extraWords, things: real, period, startMed, nearAnchor, beforeAnchor, wantKind };
  const __mode = (globalThis as any).__planMode ?? 'plan';
  const __step5 = pins.map((g) => [...g]);
  const __t = performance.now();
  const __planned = __mode === 'step5' ? [] : await planPins(graphOf(sql), __in, { scope: q.person, audience: q.cloud ? 'cloud' : 'device' });
  (globalThis as any).__planMs = performance.now() - __t;
  (globalThis as any).__last = { step5: __step5, planned: __planned, input: __in };
  if (__mode === 'plan' && __planned.length) pins.splice(0, pins.length, ...__planned);
  if (__mode === 'off') pins.splice(0, pins.length);`;
  const patched = (src.slice(0, at) + probe + src.slice(end)).replace(/from '\.\/(\w[\w-]*)'/g, (_, m) => `from '${ROOT}src/lib/kb/${m}'`).replace(/from '@\/([\w/-]+)'/g, (_, m) => `from '${ROOT}src/${m}'`);
  const os = require('node:os');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kb-plan-`);
  await Bun.write(`${dir}/search-${source}.ts`, patched);
  const search = (await import(`${dir}/search-${source}.ts`)).searchKb as typeof SearchFn;
  return { search, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
