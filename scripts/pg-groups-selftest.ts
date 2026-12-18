/**
 * Graph database v3, lane WP7b: group summaries (docs/architecture/graph-db-v3.md §6b).
 * Run: bun scripts/pg-groups-selftest.ts   (no model needed: a fake model checks the grounding rule)
 *
 * On the made-up test person (scripts/kb-testset, copied into pg_* by scripts/pg-query/fixture.ts) with the
 * real query layer:
 * 1. Recipes: one group per condition (not the family history), the care team (current people only), one per
 *    year; facts written by code with the right numbers and plain dates; the same graph gives the same text.
 * 2. Incremental: a second refresh changes nothing; a changed member refreshes only its groups; a group that
 *    no longer exists is removed.
 * 3. AI summaries: kept only when every number and date is in the input; refused ones are not retried until
 *    the members change; model errors are counted; a stale AI text is never shown.
 * 4. Privacy: a cloud model never gets a group with a sensitive member, nor a sensitive name in any prompt;
 *    a cloud reader of a sensitive group gets facts from the members it may see.
 * Synthetic data only.
 */
import type { Ask } from '@/lib/pocket-graph/core';
import { createGraphQuery } from '@/lib/pocket-graph/query';
import { groundedValues, groupId, groupsWith, groupText, listGroups, refreshGroups, valuesOf, writeAiSummaries } from '@/lib/pocket-graph/groups';
import { groupPrompt, healthGroupRecipes, plainDay } from '@/lib/health-graph/groups';
import { KB, KB_TODAY } from './kb-testset/generate';
import { fixtureDb, FIXTURE_INDEXED_PROPS } from './pg-query/fixture';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: boolean, name: string, detail?: unknown) => {
  if (c) pass++;
  else {
    fail++;
    console.log('✗', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 600));
  }
};

const P = 'rosa';
const DEV: Ask = { scope: P, audience: 'device' };
const CLOUD: Ask = { scope: P, audience: 'cloud' };
const db = await fixtureDb(KB, [P, 'leo']);
const q = createGraphQuery(db, { indexedProps: FIXTURE_INDEXED_PROPS });
const recipes = healthGroupRecipes({ today: KB_TODAY });
const opts = { sql: db, q, recipes, now: () => 1 };
const facts = (id: string) => (db.db.query("SELECT text FROM pg_group_text WHERE group_id = ? AND kind = 'facts'").all(...([id] as never[])) as { text: string }[])[0]?.text ?? '';

// ============ 0. the grounding check itself ============
{
  const v = valuesOf('A1c went from 8.9% on Jan 11, 2022 to 6.8% on 2026-11-03.');
  ok(v.numbers.has(8.9) && v.numbers.has(6.8) && v.days.has('2022-01-11') && v.days.has('2026-11-03'), 'valuesOf finds numbers and days', { n: [...v.numbers], d: [...v.days] });
  ok(groundedValues('Your A1c went from 8.9% to 6.8%.', 'Hemoglobin A1c: 8.9% (Jan 11, 2022) to 6.8% (Nov 3, 2026)').ok, 'grounded: numbers copied from the input');
  const bad = groundedValues('Your A1c went from 8.9% to 6.5%.', 'Hemoglobin A1c: 8.9% to 6.8%');
  ok(!bad.ok && bad.missing.includes('6.5'), 'not grounded: a number not in the input', bad);
  ok(!groundedValues('Since March 2020 you have…', 'since Mar 2021').ok, 'not grounded: a date not in the input');
  ok(groundedValues('Since 2021 you have taken it.', 'since Mar 2021').ok, 'a year from the input is fine');
  ok(plainDay('2026-11-03') === 'Nov 3, 2026' && plainDay('2021-03') === 'Mar 2021' && plainDay('2018') === '2018', 'plain dates');
}

// ============ 1. recipes ============
const r1 = await refreshGroups(opts, P);
const groups = await listGroups(db, P);
const by = (recipe: string) => groups.filter((g) => g.recipe === recipe);
ok(r1.changed === groups.length && groups.length >= 8, 'first refresh writes every group', r1);
console.log(`· ${groups.length} groups (${by('condition').length} conditions, ${by('care-team').length} care team, ${by('year').length} years) in ${r1.ms} ms`);
const t2 = by('condition').find((g) => g.title === 'Type 2 diabetes');
ok(by('condition').length === 4 && !by('condition').some((g) => /Family history/.test(g.title)), 'one group per own condition, none for a family history', by('condition').map((g) => g.title));
{
  const f = facts(t2!.id);
  ok(/Metformin/.test(f) && /Insulin Glargine/.test(f) && !/Atorvastatin/.test(f), 'diabetes: its medicines and not the others', f);
  ok(/Hemoglobin A1c: 8\.9% \(Jan 11, 2022\) to 6\.8% \(Nov 3, 2026\)/.test(f) && /down 2\.1/.test(f), 'diabetes: A1c first, last and change, with plain dates', f);
  ok(/Visits about it in the last 2 years: \d+, most recent Dec 8, 2026/.test(f), 'diabetes: visits of the last 2 years', f);
  ok(/Dr\. Anita Patel/.test(f), 'diabetes: its care team', f);
  const hbp = facts(by('condition').find((g) => g.title === 'High blood pressure')!.id);
  ok(/Lisinopril \(Dr\. Miguel Ruiz\), stopped/.test(hbp) && /Losartan/.test(hbp), 'a stopped medicine says so', hbp);
}
{
  const team = by('care-team')[0];
  const f = facts(team.id);
  ok(!!team && /Dr\. Anita Patel \(prescribes [^)]*Metformin/.test(f) && /MedPost Mail Pharmacy \(fills/.test(f), 'care team: who handles what', f);
  ok(!/Miguel Ruiz/.test(f) && !/Sunbelt Pharmacy/.test(f), 'care team: only current people and places', f);
}
{
  const y22 = by('year').find((g) => g.key === '2022');
  const f = y22 ? facts(y22.id) : '';
  ok(/^In 2022:/.test(f) && /Visits: \d+/.test(f) && /Hemoglobin A1c 8\.9% \(Jan 11, 2022\)/.test(f) && /Medicines started: Aspirin \(Jan 2022\); Atorvastatin \(Jan 2022\)/.test(f), 'year: visits, results outside the range, medicines started', f);
  ok(!by('year').some((g) => Number(g.key) > Number(KB_TODAY.slice(0, 4))), 'no year after today');
}
{
  // Same graph, same groups and the same words (a second database built from the same rows).
  const db2 = await fixtureDb(KB, [P]);
  await refreshGroups({ ...opts, sql: db2, q: createGraphQuery(db2, { indexedProps: FIXTURE_INDEXED_PROPS }) }, P);
  const a = groups.map((g) => `${g.id}:${g.member_sig}:${facts(g.id)}`).join('\n');
  const b = (await listGroups(db2, P)).map((g) => `${g.id}:${g.member_sig}:${(db2.db.query("SELECT text FROM pg_group_text WHERE group_id = ? AND kind = 'facts'").all(...([g.id] as never[])) as { text: string }[])[0]?.text}`).join('\n');
  ok(a === b, 'deterministic: the same rows give the same groups and facts');
  ok(!(await listGroups(db, 'leo')).length || (await listGroups(db, 'leo')).every((g) => g.scope === 'leo'), "groups are per person (leo's list has none of rosa's)");
}

// ============ 2. incremental ============
{
  const r2 = await refreshGroups(opts, P);
  ok(r2.changed === 0 && r2.unchanged === groups.length && r2.removed === 0, 'second refresh: nothing changed', r2);
  const metformin = (db.db.query("SELECT id FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND key = 'med:metformin'").all(...([P] as never[])) as { id: string }[])[0].id;
  const holding = await groupsWith(db, P, metformin);
  db.db.query("UPDATE pg_nodes SET h = h || 'x' WHERE id = ?").run(metformin as never);
  const r3 = await refreshGroups(opts, P);
  ok(holding.length >= 2 && r3.changed === holding.length && r3.unchanged === groups.length - holding.length, 'a changed member refreshes only the groups that hold it', { holding: holding.length, r3 });
  // A condition the person no longer has: its group goes.
  const cond = by('condition').find((g) => g.title === 'High blood pressure')!;
  const condNode = (db.db.query("SELECT id FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND key = ?").all(...([P, cond.key] as never[])) as { id: string }[])[0].id;
  db.db.query("UPDATE pg_nodes SET kind = 'past_note' WHERE id = ?").run(condNode as never);
  const r4 = await refreshGroups(opts, P);
  ok(r4.removed === 1 && !(await listGroups(db, P)).some((g) => g.id === cond.id), 'a group with no recipe output any more is removed', r4);
  db.db.query("UPDATE pg_nodes SET kind = 'condition' WHERE id = ?").run(condNode as never);
  await refreshGroups(opts, P);
}

// ============ 3. AI summaries with a fake model ============
const prompts: string[] = [];
const firstSentence = async (system: string, user: string) => {
  prompts.push(user);
  const facts = user.split('Facts:\n')[1] ?? '';
  return facts.split('\n')[0];
};
{
  const r = await writeAiSummaries({ ...opts, model: firstSentence, modelName: 'fake-1', cloud: false, prompt: groupPrompt, limit: 50 }, P);
  ok(r.tried === groups.length && r.accepted === groups.length && r.refused === 0, 'a model that copies the facts: every summary kept', r);
  const g = await groupText(opts, t2!.id, DEV);
  ok(g?.kind === 'ai' && g.model === 'fake-1' && /Type 2 diabetes/.test(g.text), 'groupText: the AI summary when it is fresh', g);
  const again = await writeAiSummaries({ ...opts, model: firstSentence, modelName: 'fake-1', cloud: false, prompt: groupPrompt, limit: 50 }, P);
  ok(again.tried === 0, 'nothing to write when nothing changed');
}
{
  let n = 0;
  const inventive = async () => (++n % 2 ? 'Your A1c fell to 6.2% by March 2027.' : 'You saw your team 41 times.');
  const r = await writeAiSummaries({ ...opts, model: inventive, modelName: 'fake-2', cloud: false, prompt: groupPrompt, limit: 4 }, P);
  ok(r.tried === 4 && r.accepted === 0 && r.refused === 4 && r.attempts.every((x) => x.reason === 'number or date not in its input' && x.missing.length > 0), 'a model that invents numbers or dates: refused', r.attempts.map((x) => [x.reason, x.missing]));
  const g = await groupText(opts, r.attempts[0].group_id, DEV);
  ok(g?.kind !== 'ai' || g.model !== 'fake-2', 'a refused summary is never shown');
  const retry = await writeAiSummaries({ ...opts, model: inventive, modelName: 'fake-2', cloud: false, prompt: groupPrompt, limit: 4 }, P);
  ok(!retry.attempts.some((x) => r.attempts.some((y) => y.group_id === x.group_id)), 'a refused group is not retried until its members change');
  const broken = await writeAiSummaries({ ...opts, model: async () => Promise.reject(new Error('offline')), modelName: 'fake-3', cloud: false, prompt: groupPrompt, limit: 2 }, P);
  ok(broken.errors === 2 && broken.attempts.every((x) => x.reason === 'model error'), 'model errors are counted, not saved');
  const long = await writeAiSummaries({ ...opts, model: async () => 'Type 2 diabetes. '.repeat(80), modelName: 'fake-4', cloud: false, prompt: groupPrompt, limit: 1 }, P);
  ok(long.attempts[0]?.reason === 'too long', 'a summary that is too long is refused');
  const empty = await writeAiSummaries({ ...opts, model: async () => '   ', modelName: 'fake-5', cloud: false, prompt: groupPrompt, limit: 1 }, P);
  ok(empty.attempts[0]?.reason === 'empty', 'an empty answer is refused');
  // Members change → the AI text is stale: facts are shown until a new summary is written.
  const metformin = (db.db.query("SELECT id FROM pg_nodes WHERE scope = ? AND layer = 'thing' AND key = 'med:metformin'").all(...([P] as never[])) as { id: string }[])[0].id;
  db.db.query("UPDATE pg_nodes SET h = h || 'y' WHERE id = ?").run(metformin as never);
  await refreshGroups(opts, P);
  const stale = await groupText(opts, t2!.id, DEV);
  ok(stale?.kind === 'facts', 'after a member changes the old AI summary is not shown', stale?.kind);
}

// ============ 4. privacy ============
{
  const sensitive = (await listGroups(db, P)).filter((g) => g.sensitive);
  ok(sensitive.length >= 1, 'the test person has a group with a sensitive member', sensitive.map((g) => g.title));
  const privateNames = (db.db.query('SELECT name FROM pg_nodes WHERE scope = ? AND sensitive = 1').all(...([P] as never[])) as { name: string }[]).map((r) => r.name.split(':')[0].trim()).filter((n) => n.length > 3);
  prompts.length = 0;
  const r = await writeAiSummaries({ ...opts, model: firstSentence, modelName: 'cloud-1', cloud: true, prompt: groupPrompt, limit: 50 }, P);
  ok(r.skippedSensitive === sensitive.length && !r.attempts.some((x) => sensitive.some((g) => g.id === x.group_id)), 'a cloud model never gets a group with a sensitive member', r);
  const leaked = privateNames.filter((n) => prompts.some((p) => p.includes(n)));
  ok(!leaked.length, 'no sensitive name in any cloud prompt', leaked);
  const g = sensitive[0];
  const dev = await groupText(opts, g.id, DEV);
  const cl = await groupText(opts, g.id, CLOUD);
  const leakedText = privateNames.filter((n) => cl?.text.includes(n));
  ok(!!cl && cl.kind === 'facts' && !cl.sensitive && !leakedText.length && cl.members.length < (dev?.members.length ?? 0), 'a cloud reader of a sensitive group: facts from the members it may see', { leakedText, cl: cl?.text.slice(0, 200) });
  ok(groupId(P, g.recipe, g.key) === g.id, 'group ids are stable (scope, recipe, key)');
}

console.log(`${fail ? '✗' : '✓'} pg-groups: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
