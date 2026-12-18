/**
 * Self-learning loops (src/lib/health-graph/self-learn.ts): forecast checks, yes/no tuning and switch-off, automatic
 * rollback, learned words, gaps and missed-number rules. Made-up data only.
 *   bun scripts/self-learn-selftest.ts
 */
import { bunSql } from './kb/bun-sql';
import * as S from '../src/lib/health-graph/self-learn';
import type { HeadScore } from '../src/lib/pocket-graph/learn/score';

let bad = 0;
let n = 0;
const ok = (c: boolean, name: string, got?: unknown) => {
  n++;
  if (!c) bad++;
  console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${c || got === undefined ? '' : `\n     got: ${JSON.stringify(got)?.slice(0, 300)}`}`);
};

const sql = bunSql();
await sql.exec("CREATE TABLE pg_learn_log (scope TEXT, model TEXT, head TEXT, item TEXT, key TEXT, kind TEXT, at INTEGER); CREATE TABLE pg_decisions (scope TEXT, kind TEXT, payload TEXT, made_at INTEGER, undone_at INTEGER)");

// ---------- 1. forecast check
{
  const f = (made_day: number, lo: number, hi: number): S.ForecastRow => ({ measure: 'a1c', made_day, model: 'm@1', mean: (lo + hi) / 2, lo, hi, checked_day: null, actual: null, inside: null });
  const sc = S.scoreForecasts([f(100, 6, 7), f(110, 6.2, 7.2)], { a1c: [[90, 6.4], [130, 7.5]] });
  ok(sc.length === 2 && sc.find((x) => x.f.made_day === 110)?.inside === false && sc.find((x) => x.f.made_day === 100)?.inside === null, 'a result scores the newest forecast before it; older open ones close unscored', sc.map((x) => [x.f.made_day, x.inside]));
  ok(S.scoreForecasts([f(100, 6, 7)], { a1c: [[90, 6.4]] }).length === 0, 'a result from before the forecast scores nothing');
  const rows = (ins: (0 | 1)[]): S.ForecastRow[] => ins.map((i, k) => ({ ...f(k, 6, 7), checked_day: k + 1, actual: 6.5, inside: i }));
  const good = S.forecastCalibration(rows([1, 1, 1])).get('a1c')!;
  const half = S.forecastCalibration(rows([1, 0])).get('a1c')!;
  const off = S.forecastCalibration(rows([0, 0, 0])).get('a1c')!;
  ok(good.widen === 1 && !good.off, 'results inside the range: nothing changes');
  ok(half.widen > 1 && half.widen <= 2 && !half.off, `half outside: a wider range for this person (×${half.widen.toFixed(2)})`);
  ok(off.off, 'three of three outside: that forecast stops for this person');

  await S.noteForecast(sql, 'p1', { measure: 'a1c', made_day: 100, model: 'm@1', mean: 6.5, lo: 6, hi: 7 });
  await S.noteForecast(sql, 'p1', { measure: 'a1c', made_day: 100, model: 'm@1', mean: 9, lo: 8, hi: 10 });
  let c = await S.checkForecasts(sql, 'p1', { a1c: [[120, 7.8]] }, 'a1c');
  ok(c.widen === 1 && !c.off, 'one miss: not enough to change anything yet');
  await S.noteForecast(sql, 'p1', { measure: 'a1c', made_day: 130, model: 'm@1', mean: 6.5, lo: 6, hi: 7 });
  await S.noteForecast(sql, 'p1', { measure: 'a1c', made_day: 150, model: 'm@1', mean: 6.5, lo: 6, hi: 7 });
  c = await S.checkForecasts(sql, 'p1', { a1c: [[120, 7.8], [140, 7.9], [160, 8.1]] }, 'a1c');
  ok(c.off, 'three real results outside the range: the a1c outlook is off for this person', c);
  const ev = await S.learnEvents(sql, 'p1');
  ok(ev.some((e) => e.kind === 'forecast_off' && e.detail === 'a1c'), 'the switch-off is written down for the screen');
  await S.undoLearnEvent(sql, 'p1', 'forecast_off', 'a1c');
  c = await S.checkForecasts(sql, 'p1', { a1c: [[120, 7.8], [140, 7.9], [160, 8.1]] }, 'a1c');
  ok(!c.off && c.widen > 1, 'the person turned it back on: shown again, with the wider range');
}

// ---------- 2 + 3. yes and no tune what is shown
{
  const sc = (accepted: number, rejected: number) => ({ shown: accepted + rejected, accepted, rejected, undone: 0, accuracy: accepted + rejected ? accepted / (accepted + rejected) : null });
  const board: HeadScore[] = [
    { head: 'missing_labs', models: ['m@1'], ...sc(1, 4), items: [{ item: 'lipid_panel', ...sc(0, 3) }, { item: 'a1c', ...sc(4, 0) }, { item: 'cbc', ...sc(1, 1) }] },
    { head: 'next_care_step', models: ['m@1'], ...sc(0, 7), items: [] },
    { head: 'side_effect', models: ['m@1'], ...sc(5, 1), items: [] },
  ];
  const t = S.personalTune(board);
  ok(S.isMuted(t, 'missing_labs', 'lipid_panel'), 'an item said no to 3 times (no yes) stops');
  ok(!S.isMuted(t, 'missing_labs', 'cbc') && !S.isMuted(t, 'missing_labs', 'a1c'), 'mixed answers and yes answers keep showing');
  ok(S.isMuted(t, 'next_care_step', 'flu_vaccine'), 'a whole kind said no to 7 times stops, every item');
  ok(S.thresholdFactor(t, 'missing_labs', 'a1c') === S.EASY.factor && S.thresholdFactor(t, 'side_effect', null) === S.EASY.factor && S.thresholdFactor(t, 'missing_labs', 'cbc') === 1, 'mostly yes: shown a little sooner (threshold ×0.85)');
  const t2 = S.personalTune(board, new Set([S.tuneKey('missing_labs', 'lipid_panel')]));
  ok(!S.isMuted(t2, 'missing_labs', 'lipid_panel'), 'turned back on by the person: never switched off again on its own');
  const lt = await S.loadTune(sql, 'p2', board);
  ok(lt.muted.size === 2 && (await S.learnEvents(sql, 'p2')).filter((e) => e.kind === 'muted').length === 2, 'each switch-off is written down once');
  await S.loadTune(sql, 'p2', board);
  ok((await S.learnEvents(sql, 'p2')).filter((e) => e.kind === 'muted').length === 2, 'loading again adds no duplicate rows');
  await S.undoLearnEvent(sql, 'p2', 'muted', S.tuneKey('missing_labs', 'lipid_panel'));
  ok(!S.isMuted(await S.loadTune(sql, 'p2', board), 'missing_labs', 'lipid_panel'), 'undo on the screen: that suggestion shows again');
}

// ---------- 8. rollback
{
  const now = Date.UTC(2026, 11, 18);
  const log = (model: string, yes: number, no: number, at: number) => [
    ...Array.from({ length: yes }, (_, i) => ({ model, head: 'missing_labs', item: 'a1c', key: `${model}y${i}`, kind: 'yes' as const, at })),
    ...Array.from({ length: no }, (_, i) => ({ model, head: 'missing_labs', item: 'a1c', key: `${model}n${i}`, kind: 'no' as const, at })),
  ];
  const rates = S.modelRates([...log('old@1', 10, 4, now - 9e9), ...log('new@2', 4, 10, now)], [{ kind: 'edge_add', payload: JSON.stringify({ model: 'old@1', head: 'link' }), made_at: now - 9e9, undone_at: null }]);
  const old = rates.find((r) => r.model === 'old@1')!;
  ok(old.yes === 11 && old.no === 4, 'per-model yes/no from the log and from decisions that name the model');
  const why = S.rollbackReason(rates, 'new@2');
  ok(!!why && why.to === 'old@1' && why.now < why.before - 0.2, 'a newer model said yes to clearly less often: roll back to the one before', why);
  ok(S.rollbackReason(rates, 'old@1') === null, 'never rolls back to a newer model');
  ok(S.rollbackReason(S.modelRates([...log('old@1', 10, 4, now - 9e9), ...log('new@2', 3, 5, now)], []), 'new@2') === null, 'fewer than 12 answers on the new model: wait');
  ok(S.rollbackReason(S.modelRates([...log('old@1', 10, 4, now - 9e9), ...log('new@2', 8, 6, now)], []), 'new@2') === null, 'a small drop is not enough (needs 20 points)');
  await S.noteRollback(sql, 'p3', { from: 'new@2', to: 'old@1' });
  ok(!(await S.rollbackRefused(sql, 'p3', 'new@2')), 'not refused until the person turns it back on');
  await S.undoLearnEvent(sql, 'p3', 'rollback', 'new@2 → old@1');
  ok(await S.rollbackRefused(sql, 'p3', 'new@2'), 'the person turned the newer model back on: it is never rolled back on its own again');
}

// ---------- 4 + 5. their words and their gaps
{
  S.forgetLastAsk();
  const t0 = Date.UTC(2026, 11, 18, 12);
  await S.noteAsk(sql, 'p4', { question: '¿Mis plaquetas?', missing: ['plaquetas'], found: null }, t0);
  await S.noteAsk(sql, 'p4', { question: 'my platelet count', missing: [], found: 'Platelets' }, t0 + 30_000);
  ok((await S.learnedWords(sql, 'p4')).size === 0, 'one reworded question is not proof: nothing used yet');
  await S.noteAsk(sql, 'p4', { question: 'plaquetas bajas?', missing: ['plaquetas'], found: null }, t0 + 3_600_000);
  ok((await S.repeatGaps(sql, 'p4', ['plaquetas'])).includes('plaquetas'), 'asked again and still not found: a repeat gap');
  ok(/before, and it was not in their records then either/.test(S.gapLine(['plaquetas'])), 'the gap line asks the answer to offer how to add it');
  await S.noteAsk(sql, 'p4', { question: 'platelets?', missing: [], found: 'Platelets' }, t0 + 3_620_000);
  const w = await S.learnedWords(sql, 'p4');
  ok(w.get('plaquetas') === 'platelets', 'seen twice: "plaquetas" now means platelets for this person', [...w]);
  ok(S.withLearnedWords('¿Cómo están mis plaquetas?', w) === '¿Cómo están mis plaquetas?\nplatelets', 'later questions are searched with their word and its meaning');
  ok(S.withLearnedWords('my platelets', w) === 'my platelets', 'nothing added when the question has neither');
  ok((await S.learnEvents(sql, 'p4')).some((e) => e.kind === 'word' && e.detail === 'plaquetas → platelets'), 'the word is written down for the screen');
  await S.noteAsk(sql, 'p4', { question: 'plaquetas', missing: [], found: 'Platelets' }, t0 + 3_700_000);
  ok(!(await S.repeatGaps(sql, 'p4', ['plaquetas'])).length, 'found later: the gap is filled');
  await S.undoLearnEvent(sql, 'p4', 'word', 'plaquetas → platelets');
  ok(!(await S.learnedWords(sql, 'p4')).has('plaquetas'), 'undo forgets the word');
  // never learned: too slow, the same word, or a sensitive thing
  S.forgetLastAsk();
  await S.noteAsk(sql, 'p5', { question: 'my sugar pill', missing: ['sugar pill'], found: null }, t0);
  await S.noteAsk(sql, 'p5', { question: 'metformin', missing: [], found: 'Metformin' }, t0 + 10 * 60_000);
  await S.noteAsk(sql, 'p5', { question: 'the clinic test', missing: ['clinic test'], found: null }, t0 + 11 * 60_000);
  await S.noteAsk(sql, 'p5', { question: 'my hiv result', missing: [], found: 'HIV 1+2 antibody', sensitive: (s) => /hiv/i.test(s) }, t0 + 11 * 60_000 + 5000);
  const rowsP5 = await sql.all<{ said: string }>("SELECT said FROM sh_learn_word WHERE scope = 'p5'");
  ok(rowsP5.length === 0, 'more than 3 minutes apart, or a sensitive result: no word learned', rowsP5);
  ok((await S.topGaps(sql, 'p5')).map((g) => g.term).join(',') === 'clinic test,sugar pill', 'what they asked about that is not saved, newest first');
}

// ---------- 7. numbers the answer got wrong
{
  ok(S.questionKind('What dose of metformin do I take?') === 'medicine' && S.questionKind('¿Mi último colesterol está normal?') === 'lab' && S.questionKind('When is my next appointment?') === 'visit', 'kinds of question');
  for (const m of [1, 0, 1]) await S.noteCiteCheck(sql, 'p6', 'Is my A1c normal?', m);
  ok((await S.stricterLine(sql, 'p6', 'What was my cholesterol?')) === '', 'two misses: no rule yet');
  await S.noteCiteCheck(sql, 'p6', 'my last glucose result', 2);
  const strict = await S.stricterLine(sql, 'p6', 'What was my cholesterol?');
  ok(/Copy every number and date exactly/.test(strict), 'three misses in four lab answers: a stricter copy-the-numbers rule for lab questions');
  ok((await S.stricterLine(sql, 'p6', 'What dose of metformin do I take?')) === '', 'only for that kind of question');
  ok(JSON.stringify(await S.missCounts(sql, 'p6')) === JSON.stringify([{ kind: 'lab', answers: 4, misses: 3 }]), 'counts only, never a number from their records');
  await S.undoLearnEvent(sql, 'p6', 'stricter', 'lab');
  ok((await S.stricterLine(sql, 'p6', 'What was my cholesterol?')) === '', 'undo: back to the usual rule');
}

// ---------- erase
{
  await S.dropSelfLearn(sql, 'p4');
  const left = await sql.all("SELECT 1 FROM sh_learn_gap WHERE scope = 'p4' UNION ALL SELECT 1 FROM sh_learn_word WHERE scope = 'p4' UNION ALL SELECT 1 FROM sh_learn_event WHERE scope = 'p4'");
  ok(left.length === 0 && (await S.topGaps(sql, 'p5')).length === 2, 'erasing one person forgets only what was learned about them');
}

console.log(`self-learn-selftest: ${n - bad} passed, ${bad} failed`);
if (bad) process.exit(1);
