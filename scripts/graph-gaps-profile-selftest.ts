/**
 * Checks for the pure helpers that move profile-type kv values into the graph's records
 * (docs/architecture/graph-coverage.md G1, G10, G11, G12, G13, G14, G19, T4). Run: bun scripts/graph-gaps-profile-selftest.ts
 */
import { bodyFromRecords, bodyRecords } from '@/lib/body-basics';
import {
  cleanZip,
  isNeedFact,
  isStepGoalFact,
  isUnderSwitchFact,
  needFacts,
  needsFromFacts,
  noneFromStart,
  steadyVital,
  stepGoalOf,
  stepGoalText,
  stepGoalToCopy,
  stepsLog,
  stepsPlan,
  UNDER_TEXT,
  zipToCopy,
} from '@/lib/profile-graph-rows';

let fails = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};

// ---- G1: body basics read back from records ----
{
  const t0 = Date.parse('2026-12-01T08:00:00');
  const t1 = Date.parse('2026-12-15T07:30:00');
  const plan = bodyRecords({}, { heightIn: 70, weights: [{ at: t0, lb: 180 }, { at: t1, lb: 176 }], waistIn: 36, smoke: 'former', drink: 'some', activeDays: 4 }, '2026-12-15');
  // Rows as the repo returns them (what writeBodyRecords saves), newest first.
  const vitals = plan.vitals.map((v, i) => ({ ...v, measured_at: v.measured_at ?? null, value_num: Number(v.value_text), created_at: 1000 + i }));
  const facts = plan.facts.map((f) => ({ text: f.text, tags: JSON.stringify([f.tag]) }));
  const b = bodyFromRecords(vitals, facts);
  check('body ← records: height, waist, habits come back', b.heightIn === 70 && b.waistIn === 36 && b.smoke === 'former' && b.drink === 'some' && b.activeDays === 4, b);
  check('body ← records: weights keep their time', b.weights?.length === 2 && b.weights[0].at === t0 && b.weights[1].lb === 176, b.weights);
  const again = bodyRecords(b, b, '2026-12-16');
  check('body ← records → save: nothing written twice', !again.vitals.length && !again.facts.length && !again.clear.length, again);
  // A weight from Apple Health (date only, in kg) and a newer height in cm.
  const more = bodyFromRecords(
    [
      ...vitals,
      { name: 'Weight', value_text: '79', value_num: 79, unit: 'kg', measured_on: '2026-12-20', measured_at: null, created_at: 2000 },
      { name: 'Height', value_text: '180', value_num: 180, unit: 'cm', measured_on: '2026-12-20', measured_at: null, created_at: 2001 },
    ],
    facts,
  );
  check('body ← records: health-app weight in kg joins the history', more.weights?.length === 3 && more.weights[2].lb === 174.2, more.weights);
  check('body ← records: newest height wins, cm → in', more.heightIn === 70.9, more.heightIn);
  const sameDay = bodyFromRecords(
    [
      { name: 'Weight', value_text: '180', unit: 'lb', measured_on: '2026-12-15', measured_at: t1, created_at: 1 },
      { name: 'Weight', value_text: '178', unit: 'lb', measured_on: '2026-12-15', measured_at: t1 + 3600_000, created_at: 2 },
    ],
    [],
  );
  check('body ← records: one weight per day, the latest', sameDay.weights?.length === 1 && sameDay.weights[0].lb === 178, sameDay.weights);
  check('body ← records: nothing saved → empty', JSON.stringify(bodyFromRecords([], [])) === '{}', bodyFromRecords([], []));
}

// ---- G12: what the person came for ----
{
  const fs = needFacts(['doctor', 'labs', 'doctor', 'bogus']);
  check('needs → facts: one goal per need, with its promise', fs.length === 2 && fs[0].promise === 'doctor' && fs[1].promise === 'labs', fs);
  check('needs → facts: old ids keep a promise or none', needFacts(['sick'])[0].promise === 'doctor' && needFacts(['bills'])[0].promise === null);
  const rows = [...fs.map((f) => ({ kind: 'goal', text: f.text })), { kind: 'goal', text: 'Lose 10 pounds' }, { kind: 'worry', text: fs[0].text }];
  check('facts → needs: read back in order, other goals ignored', JSON.stringify(needsFromFacts(rows)) === '["doctor","labs"]', needsFromFacts(rows));
  check('isNeedFact only for its own sentences', isNeedFact(rows[0]) && !isNeedFact(rows[2]) && !isNeedFact(rows[3]));
}

// ---- G10: high deductible or copays ----
check('high deductible fact is the switch fact', isUnderSwitchFact({ kind: 'insurance', text: UNDER_TEXT }));
check('other insurance sentences are not the switch', !isUnderSwitchFact({ kind: 'insurance', text: 'Insurance, but high deductibles or copays' }) && !isUnderSwitchFact({ kind: 'goal', text: UNDER_TEXT }));

// ---- G11: ZIP ----
check('zip: copied when the record has none', zipToCopy('33101', null) === '33101' && zipToCopy(' 33101-1234', '') === '33101');
check('zip: record wins, junk not copied', zipToCopy('33101', '10001') === null && zipToCopy('331', null) === null && zipToCopy(null, null) === null);
check('zip: cleaned to five digits', cleanZip('33101-1234') === '33101' && cleanZip('abc') === '');

// ---- G13: step goal ----
check('step goal: default not copied', stepGoalToCopy('7000') === null && stepGoalToCopy(null) === null && stepGoalToCopy('x') === null);
check('step goal: other goals copied', stepGoalToCopy('10000') === 10000);
{
  const rows = [
    { kind: 'goal', text: stepGoalText(6000) },
    { kind: 'goal', text: 'Came for: lab tests' },
    { kind: 'goal', text: stepGoalText(8000) },
  ];
  check('step goal: newest fact read back', stepGoalOf(rows) === 8000 && stepGoalOf([]) === undefined, stepGoalOf(rows));
  check('step goal: only its own facts', isStepGoalFact(rows[0]) && !isStepGoalFact(rows[1]));
}

// ---- G14: steps per day ----
{
  const plan = stepsPlan(
    [
      { id: 'a', day: '2026-12-10', steps: 5000 },
      { id: 'b', day: '2026-12-11', steps: 9000 },
    ],
    { '2026-12-10': 6200, '2026-12-11': 8000, '2026-12-12': 3000, '2026-12-13': 0, junk: 5 },
  );
  check('steps: new days added', plan.add.length === 1 && plan.add[0].day === '2026-12-12' && plan.add[0].steps === 3000, plan);
  check('steps: a growing day is raised, never lowered', plan.raise.length === 1 && plan.raise[0].id === 'a' && plan.raise[0].steps === 6200, plan);
  const again = stepsPlan([{ id: 'c', day: '2026-12-12', steps: 3000 }], { '2026-12-12': 3000 });
  check('steps: nothing new, nothing written', !again.add.length && !again.raise.length, again);
  const log = stepsLog([
    { measured_on: '2026-12-10', value_num: 6200, value_text: '6200' },
    { measured_on: '2026-12-10', value_num: null, value_text: '5000' },
    { measured_on: null, value_text: '1' },
  ]);
  check('steps: rows back to a day map', JSON.stringify(log) === '{"2026-12-10":6200}', log);
}

// ---- T4: steadiness ----
{
  const at = Date.parse('2026-12-15T09:00:00');
  const v = steadyVital({ id: 'x1', at, mode: 'rest', rmsMg: 12.345, freqHz: 5.04 });
  check('steadiness → vital: name, value, time, once by id', v.name === 'Steadiness' && v.value_text === '12.3' && v.unit === 'mg' && v.measured_on === '2026-12-15' && v.measured_at === at && v.external_id === 'steady-x1', v);
  check('steadiness → vital: mode and frequency kept', v.context === 'rest; 5 Hz', v.context);
}

// ---- G19: none answers ----
check('none: answered with nothing on record', JSON.stringify(noneFromStart(['lang', 'meds', 'conditions'], { meds: false, conditions: false })) === '["meds","conditions"]');
check('none: answered with a record is not none', !noneFromStart(['meds', 'conditions'], { meds: true, conditions: true }).length);
check('none: not answered is not none', !noneFromStart(['lang'], { meds: false, conditions: false }).length);

console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
