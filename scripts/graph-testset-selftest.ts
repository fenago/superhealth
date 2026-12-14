// Checks the graph test set itself: every ref points at a fixture row of the right person.
// Phase 2 adds the walk's score to this file. Run: bun scripts/graph-testset-selftest.ts
import { FIXTURE } from './graph-testset/fixture';
import { QUESTIONS } from './graph-testset/questions';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

const owner = new Map<string, string>();
for (const [table, rows] of Object.entries(FIXTURE))
  for (const r of rows) {
    if (table === 'entries') owner.set(`series:${r.kind}@${r.person}`, String(r.person));
    else if (table === 'vitals' && r.external_source)
      // Device readings are one series point per reading (points.ts vitalRows).
      owner.set(`series:vital.${String(r.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}@${r.person_id}`, String(r.person_id));
    else owner.set(`${table}:${r.id}`, String(table === 'people' ? r.id : r.person_id));
  }
const APPROVED = /^(lab|topic|supp|drug):[a-z0-9-]+$/;
ok(QUESTIONS.length >= 50, `50+ questions (${QUESTIONS.length})`);
ok(new Set(QUESTIONS.map((q) => q.id)).size === QUESTIONS.length, 'unique ids');
for (const q of QUESTIONS) {
  const who = q.person ?? 'rosa';
  for (const r of q.needs) ok(APPROVED.test(r) || owner.get(r) === who, `${q.id}: needs ${r} belongs to ${who}`);
  for (const r of q.never ?? []) ok(owner.has(r), `${q.id}: never ${r} exists`);
  if (q.screen) ok(owner.get(q.screen) === who, `${q.id}: screen ${q.screen} exists`);
  if (q.kind === 'notcovered') ok(q.needs.length === 0, `${q.id}: not-covered needs nothing`);
}
for (const k of ['one', 'multi', 'screen', 'notcovered', 'sensitive', 'family', 'supplement', 'money'])
  ok(QUESTIONS.some((q) => q.kind === k), `has ${k} questions`);
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
