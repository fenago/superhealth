/* eslint-disable @typescript-eslint/no-require-imports */
// The on-phone learning loops that close the graph model's gaps (docs/audits/2026-12-21-first-time-and-learning.md §2),
// on made-up graphs and people only. Run: bun scripts/graph-learn-selftest.ts
//   1. per-head personal layers from Yes / No in pg_learn_log (pocket-graph/learn infer.ts adaptHeads)
//   2. inbox "Not right" and skipped check-in questions as negatives; the next-question boost in pickQuestions
//   3. the person's own next-step reweighting from step_log features (next-steps/rank.ts)
//   4. the question router's per-person nudge (router/learn.ts)
//   5. "Forget what the app learned" keeps every record and decision
import { graphStore } from '../src/lib/pocket-graph/store';
import { createDecisions } from '../src/lib/pocket-graph/decisions/api';
import type { Sql } from '../src/lib/pocket-graph/core/sql';
import type { LearnGraph } from '../src/lib/pocket-graph/learn/features';
import { GraphLearner } from '../src/lib/pocket-graph/learn/infer';
import { headKey, loadLayers, parseHeadKey, PERSONAL_DEFAULTS } from '../src/lib/pocket-graph/learn/personal';
import { noteLog, readScoreboard } from '../src/lib/pocket-graph/learn/score';
import { loadPgw } from '../src/lib/pocket-graph/learn/weights';
import * as HL from '../src/lib/health-graph/learn';
import { buildCandidates, checkInItem, MODEL_BOOST, pickQuestions, type CheckInInput } from '../src/lib/profile-checkin';
import { personalBonus, rankSteps, STEP_FIT, stepWeights } from '../src/lib/next-steps/rank';
import type { LogEntry, NextStep, StepEventName } from '../src/lib/next-steps/types';
import { ROUTER_LEARN, routerBias, labelOfRoute, type RouterUse } from '../src/lib/router/learn';
import { routeQuestion, routerScores, ROUTER_BIAS_MAX } from '../src/lib/router/router';
import { bunSql } from './kb/bun-sql';
import { allHeads, makeGraph, makeModel } from './pg-learn/fixture';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? void pass++ : (fail++, console.log('FAIL', m)));
const sqlOf = () => bunSql() as unknown as Sql;

async function putGraph(sql: Sql, scope: string, g: LearnGraph) {
  await graphStore(sql).ensure();
  for (const n of g.nodes)
    await sql.run('INSERT OR REPLACE INTO pg_nodes (id, scope, layer, kind, key, name, code_system, code, first_on, last_on, ended, sensitive, suggested, props, origin, h, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', n.id, scope, n.layer, n.kind, n.key, n.name, n.code_system, n.code, n.first_on, n.last_on, n.ended, n.sensitive ? 1 : 0, n.suggested ? 1 : 0, n.props ? JSON.stringify(n.props) : null, 'record:x', n.h ?? 'h', 0);
  for (const e of g.edges) await sql.run('INSERT OR REPLACE INTO pg_edges (id, scope, a, rel, b, sensitive, origin, h, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', e.id, scope, e.a, e.rel, e.b, e.sensitive ? 1 : 0, e.origin, e.h ?? 'h', 0);
}

// A model whose probability heads are calibrated plainly (the fixture's b = 50 pins every probability near 1).
const specs = allHeads(8).specs.map((h) => (h.calibration ? { ...h, calibration: { a: 1, b: 0 } } : h));
const bytes = makeModel({ seed: 71, heads: specs });

// ---------------------------------------------------------------- 1. per-head personal layers
{
  ok(headKey('repeat_too_soon', null, 'n1') === 'repeat_too_soon||n1|' && parseHeadKey('side_effect||a|b')?.b === 'b' && parseHeadKey('model:link:x') === null, 'headKey and parseHeadKey round trip; other shapes are not head keys');
  const sql = sqlOf();
  const g = makeGraph({ nodes: 160, seed: 31 });
  // One database per person here: the fixture's node ids are the same in every copy of the graph.
  const sql2 = sqlOf();
  const sql3 = sqlOf();
  await putGraph(sql, 's1', g);
  await putGraph(sql2, 's2', g);
  const L = new GraphLearner(loadPgw(bytes), { sql, rels: HL.ALLOWED_RELS, today: '2026-12-21' });
  const H = 'repeat_too_soon';
  const base = await L.evalHead('s1', H);
  ok(base.length >= 10, `the node head scores every lab result (${base.length})`);
  const no = base.slice(0, 10);
  const key = (r: (typeof base)[number]) => headKey(H, r.item, r.node_id);
  await noteLog(sql, 's1', no.map((r) => ({ model: L.id, head: H, item: null, key: key(r), kind: 'no' as const })));
  // fewer answers than the minimum: saved, not applied
  await noteLog(sql2, 's2', no.slice(0, 5).map((r) => ({ model: L.id, head: H, item: null, key: key(r), kind: 'no' as const })));
  const st = await L.adaptHeads('s1');
  ok(st.byHead[H]?.neg === 10 && st.answers === 10, `adaptHeads reads the No answers from pg_learn_log (${st.answers})`);
  const saved = await loadLayers(sql, 's1', L.id);
  ok(saved.layers.get(`${H}|`)?.active === true, 'the head\'s layer is saved in pg_learn and active after 8+ answers');
  const after = await L.evalHead('s1', H);
  const pOf = (rs: typeof base, id: string | null) => rs.find((r) => r.node_id === id)!;
  const lower = no.filter((r) => (pOf(after, r.node_id).personal ?? 1) < r.values.p - 1e-6).length;
  ok(lower >= 8, `No answers lower the head's score for this person (${lower} of 10 lower)`);
  ok(after.every((r) => r.personal == null || r.personal <= r.values.p + PERSONAL_DEFAULTS.cap + 1e-9), 'the layer never raises a score by more than the cap');
  ok(after.every((r) => r.personal == null || r.personal > 0.01 || r.values.p < 0.05), 'pulled toward the shipped head: a few answers nudge, never zero it');

  const Lb = new GraphLearner(loadPgw(bytes), { sql: sql2, rels: HL.ALLOWED_RELS, today: '2026-12-21' });
  await Lb.adaptHeads('s2');
  const few = await Lb.evalHead('s2', H);
  ok(few.every((r) => r.personal == null || Math.abs(r.personal - r.values.p) < 1e-9), 'under the minimum answers the shipped score is unchanged');

  // Yes answers: up, by at most the cap
  const L3 = new GraphLearner(loadPgw(bytes), { sql: sql3, rels: HL.ALLOWED_RELS, today: '2026-12-21' });
  await putGraph(sql3, 's3', g);
  const b3 = await L3.evalHead('s3', H);
  await noteLog(sql3, 's3', b3.slice(0, 12).map((r) => ({ model: L3.id, head: H, item: null, key: headKey(H, r.item, r.node_id), kind: 'yes' as const })));
  await L3.adaptHeads('s3');
  const up = await L3.evalHead('s3', H);
  const raised = b3.slice(0, 12).filter((r) => (pOf(up, r.node_id).personal ?? 0) > r.values.p + 1e-6).length;
  ok(raised >= 8 && up.every((r) => r.personal == null || r.personal <= r.values.p + PERSONAL_DEFAULTS.cap + 1e-9), `Yes answers raise it, at most by the cap (${raised} of 12 higher)`);

  // the two refits own their rows: the graph heads' refit keeps the declared heads' layers and back
  await L.adapt('s1');
  ok((await loadLayers(sql, 's1', L.id)).layers.has(`${H}|`), 'refitting the graph heads keeps the prediction heads\' layers');
  const L2 = new GraphLearner(loadPgw(bytes), { sql, rels: HL.ALLOWED_RELS, today: '2026-12-21' });
  ok((await L2.evalHead('s1', H)).some((r) => r.personal != null && r.personal < r.values.p - 1e-6), 'a new learner (app restart) applies the saved layer on its next run');
  // an undo takes the answer back at the next refit
  await noteLog(sql, 's1', no.map((r) => ({ model: L.id, head: H, item: null, key: key(r), kind: 'undo' as const })));
  await L.adaptHeads('s1');
  ok(!(await loadLayers(sql, 's1', L.id)).layers.has(`${H}|`), 'undone answers leave no layer at the next refit');
  // the mute rule still sees the same log (scoreboard)
  await noteLog(sql, 's1', no.slice(0, 4).map((r) => ({ model: L.id, head: H, item: null, key: key(r), kind: 'no' as const })));
  const board = await readScoreboard(sql, 's1');
  ok(board.find((h) => h.head === H)?.rejected === 4, 'the scoreboard (mute / easier rules) reads the same answers');

  // a person-level head with items: the head-wide layer
  const E = 'early_risk_3y';
  const pe = await L3.evalHead('s3', E);
  ok(pe.length === 3, 'a person-level head scores one row per item');

  // graph-head answers outside the decisions flow (default key shape)
  const med = g.nodes.find((n) => n.layer === 'record' && n.kind === 'medicine')!;
  const conds = g.nodes.filter((n) => n.layer === 'record' && n.kind === 'condition');
  await noteLog(sql2, 's2', conds.slice(0, 3).map((c) => ({ model: L.id, head: 'link', item: 'for', key: headKey('link', 'for', med.key, c.key), kind: 'no' as const })));
  const sg = await Lb.adapt('s2');
  ok((sg.byHead.link?.neg ?? 0) === 3, `link answers in pg_learn_log become link labels (${sg.byHead.link?.neg ?? 0})`);
  ok(HL.modelLogLabel({ head: 'link', item: 'for', key: 'model:link:medications:m1|for|conditions:c1', kind: 'no', at: 0 })?.b_key === 'conditions:c1' && HL.modelLogLabel({ head: 'same', item: '', key: 'model:same:a|b', kind: 'no', at: 0 })?.head === 'same', 'the app\'s "Check these" keys parse into labels');
  await L.resetPersonal('s1');
  ok((await sql.all('SELECT 1 FROM pg_learn WHERE scope = ?', 's1')).length === 0, 'reset forgets every head\'s layer');
}

// ---------------------------------------------------------------- 2. "Not right", skipped check-in questions, the boost
{
  const sql = sqlOf();
  HL.setLearnSource({ sql, model: null });
  await noteLog(sql, 'p1', [
    { model: 'm', head: 'link', item: 'for', key: 'model:link:medications:m1|for|conditions:c1', kind: 'shown' },
    { model: 'm', head: 'link', item: 'for', key: 'model:link:medications:m2|for|conditions:c1', kind: 'shown' },
  ]);
  ok((await HL.notRightForModel('p1', 'medications:m1')) === 1, '"Not right" on a record: a No for the model row that linked it');
  const rows = await sql.all<{ key: string; kind: string }>("SELECT key, kind FROM pg_learn_log WHERE scope = 'p1' AND kind = 'no'");
  ok(rows.length === 1 && rows[0].key.includes('medications:m1'), 'only that record\'s rows, under the shown row\'s own key');
  ok((await HL.notRightForModel('p1', 'medications:none')) === 0, 'a record the model never linked: nothing to learn');

  await HL.checkInForModel('p1', [
    { id: 'a1c', answered: false },
    { id: 'insurance', answered: true },
    { id: 'life:sleep', answered: false },
    { id: 'still:x', answered: false },
    { id: 'newMeds', answered: true },
  ]);
  const nq = await sql.all<{ item: string; kind: string }>("SELECT item, kind FROM pg_learn_log WHERE scope = 'p1' AND head = 'next_question' ORDER BY item");
  const by = Object.fromEntries(nq.map((r) => [r.item, r.kind]));
  ok(by.a1c_result === 'no' && by.coverage === 'yes' && by.medicine_list === 'yes' && nq.length === 3, `skipped check-in questions are No, answered ones Yes, per next-question item (${JSON.stringify(by)})`);
  const board = await readScoreboard(sql, 'p1');
  ok(board.find((h) => h.head === 'next_question')?.rejected === 1, 'they reach the scoreboard that mutes a question skipped again and again');
  HL.setLearnSource(null);

  ok(checkInItem('a1c') === 'a1c_result' && checkInItem('dose:m9') === 'medicine_list' && checkInItem('life:sleep') === null, 'check-in ids map to next-question items');
  const input: CheckInInput = { today: '2026-12-21', doctors: [], meds: [], labs: [{ test: 'a1c', label: 'A1c', date: '2024-01-01' }], bloodType: 'O+', hasPharmacy: true, allergiesKnown: true, lastVisitOn: '2026-11-01', followUpsDue: [], insuranceKnown: false };
  const cands = buildCandidates(input);
  const asked = { a1c: Date.now(), talk: Date.now() };
  const plain = pickQuestions(cands, asked, Date.now());
  const boosted = pickQuestions(cands, asked, Date.now(), 6, { coverage: 1 });
  ok(!plain.some((q) => q.id === 'insurance') && boosted.some((q) => q.id === 'insurance') && boosted[0].id === plain[0].id, `the model's next-question score moves its question up (${plain.map((q) => q.id).join(', ')} -> ${boosted.map((q) => q.id).join(', ')})`);
  const plainAll = pickQuestions(cands, {}, Date.now());
  const fresh = { ...input, recent: { flagged: [{ id: 'l1', label: 'LDL', flag: 'H' as const, date: '2026-12-18', days: 3 }] } };
  ok(pickQuestions(buildCandidates(fresh), {}, Date.now(), 6, { coverage: 1, a1c_result: 1 })[0].id === 'lab:l1', 'something new in the record still comes first');
  ok(JSON.stringify(pickQuestions(cands, {}, Date.now(), 6, {})) === JSON.stringify(plainAll) && MODEL_BOOST <= 10, 'no model, no change');
}

// ---------------------------------------------------------------- 3. the person's own next-step weights
{
  const DAY = 86_400_000;
  const now = Date.UTC(2026, 11, 21, 12);
  let n = 0;
  const step = (id: string, o: Partial<NextStep>): NextStep => ({ id, promise: 'medicine', source: 'price', sig: id, impact: 2, effort: 1, cooldownDays: 7, title: { key: 'x' }, why: { key: 'x' }, route: '/x', ...o }) as unknown as NextStep;
  const ev = (s: NextStep, event: StepEventName, daysAgo: number): LogEntry => ({ id: `e${n++}`, stepId: s.id, promise: s.promise, source: s.source, sig: s.sig, event, surface: 'home', at: now - daysAgo * DAY, features: { impact: s.impact, effort: s.effort, dollarsPerYear: s.dollarsPerYear, overdueDays: s.overdueDays } });
  const saver = step('save', { dollarsPerYear: 400, impact: 2 });
  const small = step('small', { dollarsPerYear: 0, impact: 2 });
  ok(stepWeights([], now) === null && stepWeights([ev(saver, 'done', 1), ev(saver, 'done', 2)], now) === null, 'no weights until enough answers');
  ok(stepWeights(Array.from({ length: 8 }, (_, i) => ev(saver, 'done', i)), now) === null, 'no weights from one kind of answer only');
  const log = [...Array.from({ length: 5 }, (_, i) => ev(saver, 'done', i + 1)), ...Array.from({ length: 5 }, (_, i) => ev(small, 'not_for_me', i + 1))];
  const sw = stepWeights(log, now);
  ok(!!sw && sw.n === 10, 'weights from the saved features');
  const up = personalBonus({ impact: 2, effort: 1, dollarsPerYear: 450 }, sw);
  const down = personalBonus({ impact: 2, effort: 1, dollarsPerYear: 0 }, sw);
  ok(up > 0 && down < 0, `a person who acts on money savers gets them a little higher (${up.toFixed(1)} vs ${down.toFixed(1)})`);
  const extreme = stepWeights([...Array.from({ length: 60 }, (_, i) => ev(saver, 'done', i % 80)), ...Array.from({ length: 60 }, (_, i) => ev(small, 'not_for_me', i % 80))], now);
  ok(Math.abs(personalBonus({ impact: 5, effort: 1, dollarsPerYear: 5000, overdueDays: 99 }, extreme)) <= STEP_FIT.max, `bounded to ±${STEP_FIT.max} points`);
  ok(stepWeights(log.map((e) => ({ ...e, features: null })), now) === null, 'forgotten features: no weights (the events stay)');
  ok(stepWeights(log.map((e) => ({ ...e, at: e.at - 120 * DAY })), now) === null, 'answers older than 90 days fade out');
  const a = step('a-plain', { promise: 'labs', source: 'rule', dollarsPerYear: 0, impact: 2 });
  const b = step('b-money', { promise: 'labs', source: 'rule', dollarsPerYear: 300, impact: 2, effort: 1 });
  const urgent = step('z-urgent', { urgent: true, impact: 1, dollarsPerYear: 0 });
  const plainOrder = rankSteps([a, b, urgent], [], now).map((s) => s.id);
  const mine = rankSteps([a, b, urgent], log, now).map((s) => s.id);
  ok(mine[0] === 'z-urgent' && plainOrder[0] === 'z-urgent', 'an urgent step stays first');
  ok(mine.indexOf('b-money') <= plainOrder.indexOf('b-money'), 'the person\'s weights reorder close steps their way');
}

// ---------------------------------------------------------------- 4. the question router's nudge
{
  const now = Date.UTC(2026, 11, 21);
  const u = (route: string | null, taps: string[], verdict: string | null = null, daysAgo = 1): RouterUse => ({ route, taps, verdict, at: now - daysAgo * 86_400_000 });
  ok(labelOfRoute('/tools/cheaper?q=metformin') === 'cheaper', 'a screen path maps to its skill');
  ok(routerBias([u('refills', ['/tools/cheaper'])], now).size === 0, `nothing before ${ROUTER_LEARN.minUses} answers`);
  const uses = [u('refills', ['/tools/cheaper']), u('refills', ['/tools/cheaper']), u('refills', [], 'wrong'), u('none', ['/tools/cheaper']), u('red_flag', [], 'wrong')];
  const b = routerBias(uses, now);
  ok((b.get('cheaper') ?? 0) > 0 && (b.get('refills') ?? 0) < 0, `what they opened goes up, the pick they turned away from goes down (${[...b].map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')})`);
  ok(!b.has('none') && !b.has('red_flag'), 'never a nudge for "just talk" or "sounds urgent"');
  const many = routerBias(Array.from({ length: 200 }, () => u('refills', ['/tools/cheaper'])), now);
  ok([...many.values()].every((v) => Math.abs(v) <= ROUTER_BIAS_MAX + 1e-9), 'bounded');
  ok(routerBias(uses.map((u) => ({ ...u, at: now - 100 * 86_400_000 })), now).size === 0, 'answers older than 90 days fade out');
  const q = 'how much is my metformin';
  const plainP = routerScores(q, 101, null).find((x) => x.id === 'cheaper')!.p;
  const nudged = routerScores(q, 101, new Map([['cheaper', ROUTER_BIAS_MAX]])).find((x) => x.id === 'cheaper')!.p;
  ok(nudged > plainP, `the nudge lifts that skill's share (${plainP.toFixed(3)} -> ${nudged.toFixed(3)})`);
  const { setRouterBiasSource } = require('../src/lib/router/router') as typeof import('../src/lib/router/router');
  setRouterBiasSource(() => new Map([['cheaper', ROUTER_BIAS_MAX], ['none', ROUTER_BIAS_MAX]]));
  ok(routeQuestion('I have crushing chest pain and can not breathe').kind === 'emergency', 'the 911 rules still win with a nudge on');
  setRouterBiasSource(() => {
    throw new Error('broken');
  });
  ok(routerScores(q, 3).length === 3, 'a broken nudge never breaks the router');
  setRouterBiasSource(null);
}

// ---------------------------------------------------------------- 5. forget what the app learned
{
  const sql = sqlOf();
  const g = makeGraph({ nodes: 60, seed: 41 });
  await putGraph(sql, 'p5', g);
  HL.setLearnSource({ sql, model: bytes });
  const dec = createDecisions({ sql });
  const med = g.nodes.find((n) => n.layer === 'record' && n.kind === 'medicine')!;
  const cond = g.nodes.find((n) => n.layer === 'record' && n.kind === 'condition')!;
  await dec.decide('p5', { kind: 'confirm', target: { edge: { a: med.key, rel: 'for', b: cond.key } } }, 'person');
  await noteLog(sql, 'p5', [{ model: 'm', head: 'repeat_too_soon', item: null, key: 'repeat_too_soon||x|', kind: 'no' }]);
  await sql.exec('CREATE TABLE IF NOT EXISTS pg_learn_probe (x INTEGER)');
  const { ensureSelfLearn } = require('../src/lib/health-graph/self-learn') as typeof import('../src/lib/health-graph/self-learn');
  await ensureSelfLearn(sql);
  await sql.run("INSERT INTO sh_learn_word (scope, said, means, seen, at) VALUES ('p5', 'plaquetas', 'platelets', 2, 1)");
  await sql.run("INSERT INTO sh_learn_event (scope, kind, detail, at) VALUES ('p5', 'rollback', 'v1', 1), ('p5', 'muted', 'x|y', 1)");
  await HL.learnFromAnswers('p5');
  const nodes = (await sql.all('SELECT 1 FROM pg_nodes WHERE scope = ?', 'p5')).length;
  ok((await HL.forgetLearned('p5')) === true, 'forget runs');
  ok((await sql.all('SELECT 1 FROM pg_learn WHERE scope = ?', 'p5')).length === 0 && (await sql.all('SELECT 1 FROM pg_learn_log WHERE scope = ?', 'p5')).length === 0, 'learned layers and the answer log are gone');
  ok((await sql.all('SELECT 1 FROM sh_learn_word WHERE scope = ?', 'p5')).length === 0, 'learned words are gone');
  const ev = await sql.all<{ kind: string }>('SELECT kind FROM sh_learn_event WHERE scope = ?', 'p5');
  ok(ev.length === 1 && ev[0].kind === 'rollback', 'which model versions were rolled back is kept');
  ok((await sql.all('SELECT 1 FROM pg_nodes WHERE scope = ?', 'p5')).length === nodes && (await dec.list('p5')).length === 1, 'every record and every decision (the person\'s own fixes) stays');
  HL.setLearnSource(null);
}

console.log(`graph-learn: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
