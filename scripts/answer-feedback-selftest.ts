/**
 * Loop 10, answers the person rates (src/lib/health-graph/answer-feedback.ts, self-learn.ts carefulLine): storage,
 * boost and penalty in search order, fading over 90 days, corrections typed in chat, a tap that led to a step done,
 * the careful prompt rule and its undo, and the "what should I do next" check. Made-up data only.
 *   bun scripts/answer-feedback-selftest.ts
 */
import { bunSql } from './kb/bun-sql';
import * as F from '../src/lib/health-graph/answer-feedback';
import * as S from '../src/lib/health-graph/self-learn';
import { checksFor, wantsNext } from '../src/lib/ai-prefetch';

let bad = 0;
let n = 0;
const ok = (c: boolean, name: string, got?: unknown) => {
  n++;
  if (!c) bad++;
  console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${c || got === undefined ? '' : `\n     got: ${JSON.stringify(got)?.slice(0, 300)}`}`);
};
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 21);
const sql = bunSql();
const meta = (at: number, question: string, refs: string[]): F.AnswerMeta => ({ answerAt: at, question, route: 'my_medicines', model: 'gemma-e2b-tuned', refs });

// ---------- storage
{
  await F.rateAnswer(sql, 'p1', meta(NOW - 1000, 'What dose of metformin do I take?', ['medications:m1', 'medications:m1', 'conditions:c1']), 'helpful', null, NOW);
  const [r] = await sql.all<{ kind: string; route: string; model: string; refs: string; verdict: string }>('SELECT kind, route, model, refs, verdict FROM sh_answer WHERE scope = ?', 'p1');
  ok(r?.kind === 'medicine' && r.route === 'my_medicines' && r.model === 'gemma-e2b-tuned' && r.verdict === 'helpful', 'a rating keeps the kind of question, the router pick, the model and the label', r);
  ok(JSON.stringify(JSON.parse(r.refs)) === JSON.stringify(['medications:m1', 'conditions:c1']), 'cited records are kept once each', r.refs);
  ok((await F.verdictOf(sql, 'p1', NOW - 1000)) === 'helpful', 'the label reads back');
  await F.rateAnswer(sql, 'p1', meta(NOW - 1000, 'What dose of metformin do I take?', ['medications:m1']), null, null, NOW);
  ok((await F.verdictOf(sql, 'p1', NOW - 1000)) === null, 'tapping it again takes it back');
  await F.rateAnswer(sql, 'p1', meta(NOW - 1000, 'What dose of metformin do I take?', ['medications:m1']), 'wrong', '  I stopped metformin in May  ', NOW);
  const [w] = await sql.all<{ note: string; verdict: string }>('SELECT note, verdict FROM sh_answer WHERE scope = ? AND answer_at = ?', 'p1', NOW - 1000);
  ok(w?.verdict === 'wrong' && w.note === 'I stopped metformin in May', '"Not right" keeps the one-line note', w);
}

// ---------- boost and penalty, fading over 90 days
{
  const rows: F.FeedbackRow[] = [
    { refs: '["labs:a1c"]', verdict: 'helpful', verdict_at: NOW, acted_at: null },
    { refs: '["medications:old"]', verdict: 'wrong', verdict_at: NOW, acted_at: null },
    { refs: '["visits:v1"]', verdict: null, verdict_at: null, acted_at: NOW - 45 * DAY },
    { refs: '["labs:ldl"]', verdict: 'helpful', verdict_at: NOW - 91 * DAY, acted_at: null },
    { refs: '["labs:a1c"]', verdict: 'helpful', verdict_at: NOW, acted_at: NOW },
    { refs: '["labs:a1c"]', verdict: 'helpful', verdict_at: NOW, acted_at: null },
  ];
  const b = F.feedbackBoosts(rows, NOW);
  ok(b.get('labs:a1c') === F.BOOST.max, 'helpful answers lift what they cited, at most +3', b.get('labs:a1c'));
  ok((b.get('medications:old') ?? 0) < 0, '"Not right" lowers what it cited', b.get('medications:old'));
  ok(Math.abs((b.get('visits:v1') ?? 0) - 0.5) < 1e-9, 'an answer acted on 45 days ago counts half (fading over 90 days)', b.get('visits:v1'));
  ok(!b.has('labs:ldl'), 'after 90 days a label counts for nothing');

  const hits = [{ source: 'medications:old', id: 'a' }, { source: 'conditions:c1', id: 'b' }, { source: 'labs:a1c', id: 'c' }, { source: 'notes:n', id: 'd' }];
  const o = F.learnedOrder(hits, { boosts: b });
  ok(o[0].source === 'labs:a1c' && o.findIndex((h) => h.source === 'medications:old') >= 2, 'search order: the helpful record first, the wrong one moved down', o.map((h) => h.source));
  ok(F.learnedOrder(hits, {}).map((h) => h.id).join('') === 'abcd', 'no labels and no model: today\'s order');
  const m = F.learnedOrder(hits, { order: ['r:notes:n', 'r:conditions:c1', 'r:medications:old', 'r:labs:a1c'] });
  ok(m.map((h) => h.id).join('') === 'dbac', 'the on-phone model\'s order is used when it gives one', m.map((h) => h.id));
  const both = F.learnedOrder(hits, { order: ['r:notes:n', 'r:conditions:c1', 'r:medications:old', 'r:labs:a1c'], boosts: b });
  ok(both[0].source === 'labs:a1c', 'labels move records within the model\'s order', both.map((h) => h.source));

  const read = await F.readBoosts(sql, 'p1', NOW);
  ok((read.get('medications:m1') ?? 0) < 0, 'read from the database: the wrong answer\'s record is lowered', [...read]);
}

// ---------- corrections typed in chat
{
  const said = 'You take metformin 500 mg twice a day [1].';
  for (const s of ['no, I stopped that', "That's wrong", 'that is not right', 'No, it was 1000 mg', 'I stopped metformin last month', 'Eso está mal', 'Ya no tomo metformina', 'Sa pa vre', 'M sispann metfòmin', 'not anymore'])
    ok(F.isCorrection(s, said), `correction: "${s}"`);
  for (const s of ['no', 'No, I want to ask about my blood pressure', 'what about my cholesterol?', 'thanks', 'I stopped smoking in 2010', 'what should I do next?'])
    ok(!F.isCorrection(s, said), `not a correction: "${s}"`);
  await F.rateAnswer(sql, 'p2', meta(NOW, 'Do I still take metformin?', ['medications:m1']), 'correction', 'no, I stopped that', NOW);
  ok((await F.verdictOf(sql, 'p2', NOW)) === 'correction', 'a correction is kept as a label on the answer before it');
}

// ---------- a tap in an answer, then the matching step marked Done
{
  const a = meta(NOW - 2 * DAY, 'How can I pay less for atorvastatin?', ['medications:m2']);
  await F.noteTap(sql, 'p3', a, { route: '/tools/cheaper?q=atorvastatin', promise: 'medicine' }, NOW - 2 * DAY);
  ok((await F.noteStepDone(sql, 'p3', { route: '/labs/order', promise: 'labs' }, NOW)) === 0, 'a step for another promise is not this answer\'s doing');
  ok((await F.noteStepDone(sql, 'p3', { route: '/tools/cheaper', promise: 'medicine' }, NOW)) === 1, 'the step it pointed to, Done: the answer counts as one that helped');
  ok((await F.noteStepDone(sql, 'p3', { route: '/tools/cheaper', promise: 'medicine' }, NOW)) === 0, 'counted once');
  const rates = await S.answerRates(sql, 'p3', NOW);
  ok(rates.get('money')?.good === 1 || rates.get('medicine')?.good === 1, 'a positive for that kind of question', [...rates]);
  await F.noteTap(sql, 'p3', meta(NOW - 20 * DAY, 'Where can I get a cheap A1c test?', []), { route: '/labs' }, NOW - 20 * DAY);
  ok((await F.noteStepDone(sql, 'p3', { route: '/labs', promise: 'labs' }, NOW)) === 0, 'a tap more than 14 days before is not matched');
  ok(F.promiseOfRoute('/tools/lab-results') === 'labs' && F.promiseOfRoute('/tools/refills') === 'medicine' && F.promiseOfRoute('/doctor?tele=1') === 'doctor', 'screens map to their promise');
}

// ---------- many "Not right" on one kind: the careful rule, shown and undoable
{
  const q = 'What was my last cholesterol?';
  for (let i = 0; i < 2; i++) await F.rateAnswer(sql, 'p4', meta(NOW - i * 1000, q, ['labs:ldl']), 'wrong', null, NOW);
  ok((await S.carefulLine(sql, 'p4', q, NOW)) === '', 'two "Not right": no rule yet');
  await F.rateAnswer(sql, 'p4', meta(NOW - 5000, q, ['labs:ldl']), 'helpful', null, NOW);
  const r = await F.rateAnswer(sql, 'p4', meta(NOW - 9000, q, ['labs:ldl']), 'correction', 'it was 180', NOW);
  ok(r.careful, 'three of four lab answers not right: the careful rule turns on');
  ok(/Answer only from the numbered facts/.test(await S.carefulLine(sql, 'p4', q, NOW)), 'lab questions get the stay-with-the-facts rule');
  ok((await S.carefulLine(sql, 'p4', 'What dose of metformin do I take?', NOW)) === '', 'only for that kind of question');
  ok((await S.learnEvents(sql, 'p4')).some((e) => e.kind === 'careful' && e.detail === 'lab'), 'written down for the model scores screen');
  await S.undoLearnEvent(sql, 'p4', 'careful', 'lab');
  ok((await S.carefulLine(sql, 'p4', q, NOW)) === '', 'Undo: back to the usual prompt');
  ok((await S.carefulLine(sql, 'p4', q, NOW + 100 * DAY)) === '', 'and old labels age out after 90 days');
  const c = await F.feedbackCounts(sql, 'p4', NOW);
  ok(c.helpful === 1 && c.wrong === 3, 'counts for the screen', c);
}

// ---------- "what should I do next": the graph model's hints are checked first
{
  for (const q of ['What should I do next?', "What's next for me?", 'What should I watch for?', '¿Qué debo hacer ahora?', 'Kisa pou m fè kounye a?'])
    ok(checksFor(q).some((c) => c.name === 'graph_model_hints' && c.quiet), `hints checked: ${q}`, checksFor(q));
  for (const q of ['What should I do if my sugar is under 70', 'my husband is sick what should I do', 'How many steps did I take today?'])
    ok(!wantsNext(q), `no hints: ${q}`);
  ok(checksFor('What should I do next about my blood pressure readings?').length <= 3, 'still at most 3 checks');
}

// ---------- erase
{
  await S.dropSelfLearn(sql, 'p1');
  const left = await sql.all("SELECT 1 FROM sh_answer WHERE scope = 'p1' UNION ALL SELECT 1 FROM sh_answer_tap WHERE scope = 'p1'");
  ok(left.length === 0 && (await F.verdictOf(sql, 'p2', NOW)) === 'correction', 'erasing one person forgets only their labels');
}

console.log(`answer-feedback-selftest: ${n - bad} passed, ${bad} failed`);
if (bad) process.exit(1);
