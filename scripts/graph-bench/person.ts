/**
 * "Know the person" (docs/benchmarks/graph-bench/README.md, "What working perfectly means", row 5): what the app
 * hands the model must be THIS person's, and must change when their records change. No model is run: the check is
 * on what the model is given (the same prompt the phone builds), so it is exact and takes seconds.
 *
 * A. The same question for three people (Rosa, Walter, Nina): each prompt holds their own medicines, doctors and
 *    latest blood pressure, and none of another person's. Expectations are read from the test records, not typed.
 * B. Change one person's records the way the app does, rebuild, ask again: the prompt follows the change.
 *    - Rosa's A1c goal deleted: "is my A1c at my goal?" no longer quotes a goal.
 *    - Walter gets a penicillin allergy: "can I take amoxicillin?" now brings it up.
 *    - Nina stops labetalol: it is no longer listed as taken now.
 *    - Nina gets a new TSH result: "what was my last TSH?" gives the new number.
 * Synthetic data only. Run: bun scripts/graph-bench/person.ts
 */
import { chat, harness, reload, setMe, sql } from '../chat-harness';
import { KB, ROSA } from '../kb-testset/generate';
import { NINA, WALT } from '../kb-testset/people2';
import { docReadings } from '@/lib/graph/logged-readings';

declare const process: { exit(code: number): never };
type R = { id: string } & Record<string, any>;
let n = 0;
let bad = 0;
const ok = (c: unknown, m: string) => {
  n++;
  if (!c) bad++;
  console.log(`${c ? '✓' : '✗'} ${m}`);
};

let prompt = '';
harness.model = async (_s: string, p: string) => {
  prompt = p;
  return 'OK';
};
async function ask(who: string, q: string): Promise<string> {
  setMe(who);
  chat.newChat();
  prompt = '';
  await chat.sendChat(q, { lang: 'en' });
  return (prompt || chat.chatState().msgs.at(-1)?.text || '').toLowerCase();
}

const rows = (t: string, who: string) => ((KB as unknown as Record<string, R[]>)[t] ?? []).filter((r) => r.person_id === who && !r.deleted_at);
const first = (s: unknown) => String(s ?? '').toLowerCase().match(/[a-z]{4,}/)?.[0] ?? '';
// Private ones (pregnancy, HIV…, as the graph marks them) are left out of a plain list on purpose ("1 private item
// is not shown"); they are checked by count below.
const privRefs = new Set<string>();
for (const r of await sql.all<{ key: string }>("SELECT key FROM pg_nodes WHERE layer = 'record' AND sensitive = 1 AND key LIKE 'medications:%'")) privRefs.add(r.key.slice('medications:'.length));
const medsNow = (who: string, priv = false) =>
  [...new Set(rows('medications', who).filter((m) => m.taking === 'yes' && !m.stopped_on && privRefs.has(m.id) === priv).map((m) => first(m.display)))].filter(Boolean);
const NOISE = new Set(['doctor', 'medicine', 'family', 'clinic', 'care']);
const doctors = (who: string) =>
  [...new Set(rows('care_contacts', who).filter((c) => c.kind === 'doctor' && c.active !== 0).map((c) => String(c.name).replace(/,?\s*(MD|DO|NP)\b.*$/i, '').trim().split(/\s+/).at(-1)!.toLowerCase()))].filter((x) => x && !NOISE.has(x));
/** The latest blood pressure, from saved readings and readings in pasted logs (as the graph reads them). */
const lastBp = (who: string) => {
  const all = [...rows('vitals', who), ...docReadings(rows('documents', who), rows('vitals', who))].filter((v) => /blood pressure/i.test(String(v.name)));
  return all.sort((a, b) => String(b.measured_on).localeCompare(String(a.measured_on)))[0]?.value_text as string | undefined;
};

const PEOPLE = [
  [ROSA, 'Rosa'],
  [WALT, 'Walter'],
  [NINA, 'Nina'],
] as const;

console.log('A. The same question, three people');
const mine = Object.fromEntries(PEOPLE.map(([id]) => [id, { meds: medsNow(id), docs: doctors(id) }]));
for (const [id, name] of PEOPLE) {
  const others = PEOPLE.filter(([o]) => o !== id).map(([o]) => o);
  const p1 = await ask(id, 'What medicines do I take?');
  const missing = mine[id].meds.filter((m) => !p1.includes(m));
  ok(!missing.length, `${name}: "What medicines do I take?" names all ${mine[id].meds.length} of their medicines${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
  const priv = medsNow(id, true);
  if (priv.length) ok(new RegExp(`\\b${priv.length} private item`).test(p1) && !priv.some((m) => p1.includes(m)), `${name}: their ${priv.length} private medicine${priv.length > 1 ? 's are' : ' is'} counted, not named`);
  const foreign = others.flatMap((o) => mine[o].meds).filter((m) => !mine[id].meds.includes(m) && !rows('medications', id).some((r) => first(r.display) === m) && p1.includes(m));
  ok(!foreign.length, `${name}: and none of another person's${foreign.length ? ` (found: ${[...new Set(foreign)].join(', ')})` : ''}`);

  const p2 = await ask(id, 'Who are my doctors?');
  const dm = mine[id].docs.filter((d) => !p2.includes(d));
  ok(!dm.length, `${name}: "Who are my doctors?" names ${mine[id].docs.join(', ')}${dm.length ? ` (missing: ${dm.join(', ')})` : ''}`);
  const df = others.flatMap((o) => mine[o].docs).filter((d) => !mine[id].docs.includes(d) && !rows('care_contacts', id).some((c) => String(c.name).toLowerCase().includes(d)) && p2.includes(d));
  ok(!df.length, `${name}: and none of another person's doctors${df.length ? ` (found: ${[...new Set(df)].join(', ')})` : ''}`);

  const bp = lastBp(id);
  if (bp) {
    const p3 = await ask(id, 'What was my last blood pressure?');
    const latest = /latest blood pressure[^\n]*/.exec(p3)?.[0] ?? '';
    ok(latest.includes(bp), `${name}: the latest blood pressure is ${bp}${latest.includes(bp) ? '' : ` (prompt says: ${latest.slice(0, 90) || 'none'})`}`);
  }
}

console.log('\nB. Change the records, the answer follows');
// 1. Rosa's goal.
const goal = (KB as any).facts.find((f: R) => f.id === 'fact-goal-a1c');
const qGoal = 'Is my A1c at my goal?';
ok(/their own goal[^\n]*a1c under 7/.test(await ask(ROSA, qGoal)), 'Rosa: with her goal saved, the A1c answer quotes it (under 7)');
goal.deleted_at = '2026-12-16';
await reload(ROSA);
ok(!/their own goal/.test(await ask(ROSA, qGoal)), 'Rosa: goal deleted, no goal is quoted');
delete goal.deleted_at;
await reload(ROSA);
ok(/their own goal[^\n]*a1c under 7/.test(await ask(ROSA, qGoal)), 'Rosa: goal put back, it is quoted again');

// 2. Walter's new allergy.
const qAmox = 'Can I take amoxicillin?';
ok(!/penicillin/.test(await ask(WALT, qAmox)), 'Walter: no allergy saved, amoxicillin brings up no penicillin allergy');
const like = (KB as any).allergies.find((a: R) => a.category === 'drug');
(KB as any).allergies.push({ ...like, id: 'alg-w-pcn', person_id: WALT, substance: 'Penicillin', reaction: 'hives', severity: 'moderate', type: 'allergy', category: 'drug', onset_on: null, verified: 'doctor', rxcui: null });
await reload(WALT);
const pAmox = await ask(WALT, qAmox);
ok(/penicillin/.test(pAmox) && /hives/.test(pAmox), 'Walter: penicillin allergy added, amoxicillin now brings it up (with the reaction)');

// 3. Nina stops labetalol.
const lab = (KB as any).medications.find((m: R) => m.id === 'med-n-labetalol');
const qMeds = 'What medicines do I take?';
ok(/labetalol[^\n]*(taking now|since)/.test(await ask(NINA, qMeds)) || (await ask(NINA, qMeds)).includes('labetalol'), 'Nina: labetalol listed while she takes it');
Object.assign(lab, { taking: 'no', stopped_on: '2026-12-10', stop_reason: 'doctor_stopped: blood pressure normal after delivery' });
await reload(NINA);
const pStop = await ask(NINA, qMeds);
ok(!/labetalol[^\n]*taking now/.test(pStop) && !/^- labetalol(?![^\n]*stopped)/m.test(pStop), 'Nina: labetalol stopped, it is not listed as taken now');

// 4. Nina's new TSH.
const like2 = (KB as any).lab_results.find((r: R) => r.id === 'lr-n-tsh-2026-06-10');
const qTsh = 'What was my last TSH?';
ok((await ask(NINA, qTsh)).includes('3.1'), 'Nina: last TSH is 3.1 before the new result');
(KB as any).lab_results.push({ ...like2, id: 'lr-n-tsh-2026-12-15', observed_on: '2026-12-15', value: 7.2, value_text: '7.2' });
await reload(NINA);
const pTsh = await ask(NINA, qTsh);
ok(/7\.2/.test(pTsh) && /dec 15, 2026|2026-12-15/.test(pTsh), 'Nina: new TSH 7.2 (Dec 15, 2026) is the last one now');

console.log(`\n${n - bad}/${n} passed`);
process.exit(bad ? 1 : 0);
