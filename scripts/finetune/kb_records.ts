// The made-up kb-testset people's records, one JSON object per person ({ table: rows }), for the blind graders.
// These people are test-only: this file is for grading, never for training data.
// Run from a `git archive` copy of the main session's branch (its scripts/kb-testset is the one the ceiling used):
//   bun scripts/finetune/kb_records.ts <out.json>
import { KB } from '../kb-testset/generate';
import '../kb-testset/people2';
declare const Bun: { argv: string[]; write: (p: string, s: string) => Promise<number> };
const DROP_TABLES = new Set(['documents', 'provenance']); // the records path: the graph was built from rows, not documents
const DROP_COLS = new Set(['created_at', 'updated_at', 'synced_at', 'deleted_at', 'embedding', 'raw']);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const by: Record<string, Record<string, any[]>> = {};
for (const [t, rows] of Object.entries(KB)) {
  if (DROP_TABLES.has(t)) continue;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of rows as any[]) {
    const p = t === 'people' ? r.id : (r.person_id ?? 'rosa');
    const slim = Object.fromEntries(Object.entries(r).filter(([c, v]) => v !== null && v !== '' && !DROP_COLS.has(c)));
    ((by[p] ??= {})[t] ??= []).push(slim);
  }
}
await Bun.write(Bun.argv[2], JSON.stringify(by));
console.log(Object.entries(by).map(([p, t]) => `${p} ${JSON.stringify(t).length} chars`).join(', '));
