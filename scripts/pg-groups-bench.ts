/**
 * Graph database v3, lane WP7b: how well Gemma 4 on this computer writes group summaries that pass the
 * grounding rule (every number and date must be in its input). Synthetic test person only; the model runs on
 * this machine (scripts/reader-testset/local-model.ts refuses any other address).
 *
 *   READER_BENCH_MODEL=gemma4-e4b READER_BENCH_URL=http://127.0.0.1:9379/v1 bun scripts/pg-groups-bench.ts
 *
 * Prints: groups tried, % accepted, refusal reasons (with the values that were not in the input), time per group.
 */
import { createGraphQuery } from '@/lib/pocket-graph/query';
import { listGroups, refreshGroups, writeAiSummaries } from '@/lib/pocket-graph/groups';
import { GROUP_PROMPT_REV, groupPrompt, healthGroupRecipes } from '@/lib/health-graph/groups';
import { KB, KB_TODAY } from './kb-testset/generate';
import { fixtureDb, FIXTURE_INDEXED_PROPS } from './pg-query/fixture';
import { localModel } from './reader-testset/local-model';

declare const process: { exit(code: number): never; env: Record<string, string | undefined> };

const m = await localModel();
if ('skip' in m) {
  console.log(`· skipped: ${m.skip}`);
  process.exit(0);
}
const P = 'rosa';
const db = await fixtureDb(KB, [P]);
const q = createGraphQuery(db, { indexedProps: FIXTURE_INDEXED_PROPS });
const opts = { sql: db, q, recipes: healthGroupRecipes({ today: KB_TODAY }) };
await refreshGroups(opts, P);
const n = (await listGroups(db, P)).length;
const t0 = Date.now();
const r = await writeAiSummaries({ ...opts, model: (s, u) => m.ask(s, u), modelName: `${m.model}/${GROUP_PROMPT_REV}`, cloud: false, prompt: groupPrompt, limit: n }, P);
const ms = r.attempts.map((a) => a.ms).sort((a, b) => a - b);
const reasons = new Map<string, number>();
for (const a of r.attempts) if (a.reason) reasons.set(a.reason, (reasons.get(a.reason) ?? 0) + 1);
console.log(`model ${m.model} at ${m.url}, prompt ${GROUP_PROMPT_REV}`);
console.log(`groups ${n}, tried ${r.tried}, accepted ${r.accepted} (${Math.round((100 * r.accepted) / Math.max(1, r.tried))}%), refused ${r.refused}, errors ${r.errors}`);
console.log(`refusals: ${[...reasons].map(([k, v]) => `${k} ×${v}`).join(', ') || 'none'}`);
console.log(`time per group: median ${ms[Math.floor(ms.length / 2)] ?? 0} ms, max ${ms[ms.length - 1] ?? 0} ms, total ${Date.now() - t0} ms`);
for (const a of r.attempts) console.log(`\n[${a.ok ? 'kept' : `refused: ${a.reason}${a.missing.length ? ` (${a.missing.join(', ')})` : ''}`}] ${a.title} — ${a.ms} ms\n${a.text}`);
