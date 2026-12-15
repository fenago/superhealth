// The graph doctor and the graph-database habits (src/lib/graph/integrity.ts, graph-core.md §0d):
// link rules, standard codes, same thing twice, time on links, impossible values and stale facts.
//   bun scripts/graph-integrity-selftest.ts
import { buildPoints } from '../src/lib/graph/points';
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { checkGraph, codeOf, linkEnded, linkFits, loincOf, sameThings } from '../src/lib/graph/integrity';
import { walk } from '../src/lib/graph/walk';
import { FIXTURE, TODAY } from './graph-testset/fixture';

declare const process: { exit(code: number): never };
let n = 0;
const ok = (c: unknown, m: string) => {
  if (!c) {
    console.log('FAIL', m);
    process.exit(1);
  }
  n++;
};
const approved = approvedPoints();
const run = (fx: typeof FIXTURE) => {
  const points = buildPoints(fx);
  const edges = buildEdges(fx, [...points, ...approved]);
  return { points, edges, check: checkGraph(fx, points, edges, TODAY) };
};

// 0. The test family's graph is clean: nothing to report.
{
  const { check } = run(FIXTURE);
  ok(check.issues.length === 0, `clean fixture has no issues (${check.issues.map((i) => i.why).join('; ')})`);
}

// 1. Link rules.
ok(linkFits('prescribed by', 'medicine', 'doctor'), 'medicine prescribed by a doctor fits');
ok(!linkFits('prescribed by', 'medicine', 'pharmacy'), 'medicine prescribed by a pharmacy does not fit');
ok(!linkFits('filled at', 'medicine', 'doctor'), 'filled at a doctor does not fit');
ok(linkFits('for', 'medicine', 'condition') && !linkFits('for', 'condition', 'medicine'), '"for" goes medicine → condition only');
ok(linkFits('same as', 'medicine', 'supplement') && !linkFits('same as', 'medicine', 'doctor'), '"same as" joins the same kind only');
ok(!linkFits('treats', 'medicine', 'condition'), 'unknown link types never fit');
{
  const fx = {
    ...FIXTURE,
    graph_links: [
      { id: 'gl1', person_id: 'rosa', a_ref: 'medications:m1', rel: 'for', b_ref: 'conditions:c1', made_by: 'builder', status: 'suggested' },
      { id: 'gl2', person_id: 'rosa', a_ref: 'conditions:c1', rel: 'for', b_ref: 'care_contacts:d1', made_by: 'builder', status: 'suggested' },
      { id: 'gl3', person_id: 'rosa', a_ref: 'medications:m1', rel: 'mentions', b_ref: 'medications:gone', made_by: 'builder', status: 'suggested' },
      { id: 'gl4', person_id: 'rosa', a_ref: 'conditions:c2', rel: 'for', b_ref: 'medications:m2', made_by: 'person', status: 'confirmed' },
    ],
  };
  const { edges, check } = run(fx);
  ok(edges.some((e) => e.a === 'medications:m1' && e.rel === 'for' && e.b === 'conditions:c1' && e.by === 'builder'), 'a stored link that fits is walked');
  ok(!edges.some((e) => e.a === 'conditions:c1' && e.b === 'care_contacts:d1'), 'a stored link that breaks the rules is not walked');
  const bad = check.issues.filter((i) => i.type === 'bad_link');
  ok(bad.some((i) => i.fix?.id === 'gl2'), 'an app-made link that breaks the rules is fixed');
  ok(bad.some((i) => i.refs.includes('conditions:c2') && !i.fix), 'a person-made link that breaks the rules is listed, never removed');
  ok(check.issues.some((i) => i.type === 'broken_link' && i.fix?.id === 'gl3'), 'an app-made link to a record that is gone is fixed');
}
// A database link with the wrong kind at its end: a pharmacy saved as the prescriber.
{
  const fx = { ...FIXTURE, medications: FIXTURE.medications.map((m) => (m.id === 'm2' ? { ...m, prescriber_id: 'ph1' } : m)) };
  ok(run(fx).check.issues.some((i) => i.type === 'bad_link' && i.refs.includes('medications:m2') && /prescribed by/.test(i.why)), 'a pharmacy saved as the prescriber is listed');
}
// A saved id that points at a deleted record.
{
  const fx = { ...FIXTURE, care_contacts: FIXTURE.care_contacts.map((c) => (c.id === 'd2' ? { ...c, deleted_at: 1 } : c)), medications: FIXTURE.medications.map((m) => (m.id === 'm3' ? { ...m, prescriber_id: 'd2' } : m)) };
  ok(run(fx).check.issues.some((i) => i.type === 'broken_link' && i.refs.includes('medications:m3')), 'a prescriber that was deleted is listed');
}

// 2. Standard codes.
ok(loincOf({ id: 'x', test_key: 'a1c', name: 'Hemoglobin A1c' }) === '4548-4', `A1c gets LOINC 4548-4 (${loincOf({ id: 'x', test_key: 'a1c', name: 'Hemoglobin A1c' })})`);
ok(loincOf({ id: 'x', test_key: 'zz', name: 'HbA1c' }) === '4548-4', 'HbA1c printed on a report gets the same LOINC');
ok(loincOf({ id: 'x', test_key: 'zz', loinc: '1234-5' }) === '1234-5', 'a saved LOINC wins');
{
  const pts = buildPoints(FIXTURE);
  ok(codeOf(pts.find((p) => p.ref === 'medications:m2')!)?.system === 'rxnorm', 'a medicine with an RxNorm code is matched by it');
  ok(codeOf(pts.find((p) => p.ref === 'medications:m5')!)?.code === 'med:vitamin d3', `a medicine without one is matched by its cleaned name (${codeOf(pts.find((p) => p.ref === 'medications:m5')!)?.code})`);
  ok(run(FIXTURE).check.codes.codable > 0, 'the check reports how many things carry a standard code');
}

// 3. Same thing twice.
{
  const fx = {
    ...FIXTURE,
    medications: [
      ...FIXTURE.medications,
      { id: 'm9', person_id: 'rosa', raw_text: 'Metformin HCl 500mg tablet', display: 'Metformin HCl 500 mg tablet', kind: 'rx', created_at: 9 },
      { id: 'm10', person_id: 'rosa', raw_text: 'lisinopril 20 mg', display: 'Lisinopril 20 mg', kind: 'rx', rxcui: '314077', created_at: 9 },
      { id: 'm11', person_id: 'rosa', raw_text: 'atorvastatin 20 mg', display: 'Atorvastatin 20 mg', kind: 'rx', stopped_on: '2020-01-01', created_at: 9 },
    ],
    care_contacts: [...FIXTURE.care_contacts, { id: 'd9', person_id: 'rosa', kind: 'doctor', name: 'Anita Patel MD', created_at: 9 }],
    lab_results: [...FIXTURE.lab_results, { ...FIXTURE.lab_results[0], id: 'l9', name: 'HbA1c', report_id: null }],
  };
  const pts = buildPoints(fx);
  const groups = sameThings(pts).map((g) => g.map((p) => p.ref).sort().join(' '));
  ok(groups.includes('medications:m1 medications:m9'), `metformin typed two ways is one medicine (${groups.join(' | ')})`);
  ok(!groups.some((g) => g.includes('medications:m10')), 'two different RxNorm codes are two medicines, whatever the name');
  ok(!groups.some((g) => g.includes('medications:m11')), 'an old, stopped course of the same medicine is history, not a duplicate');
  ok(groups.includes('care_contacts:d1 care_contacts:d9'), '"Dr. Anita Patel" and "Anita Patel MD" are one doctor');
  ok(groups.includes('lab_results:l1 lab_results:l9'), 'the same A1c on the same day imported twice is one result');
  const { edges, check } = run(fx);
  ok(edges.some((e) => e.rel === 'same as' && e.by === 'rule' && [e.a, e.b].sort().join(' ') === 'medications:m1 medications:m9'), 'duplicates get a "same as" link, so the walk sees one thing');
  ok(check.issues.filter((i) => i.type === 'duplicate').length === 3, `the doctor lists each duplicate group once (${check.issues.filter((i) => i.type === 'duplicate').length})`);
}

// 4. Time on links.
{
  const fx = {
    ...FIXTURE,
    care_contacts: FIXTURE.care_contacts.map((c) => (c.id === 'ph2' ? { ...c, active: 0, ended_on: '2026-06-01' } : c)),
    graph_links: [{ id: 'gl5', person_id: 'rosa', a_ref: 'medications:m7', rel: 'for', b_ref: 'conditions:c6', made_by: 'person', status: 'confirmed', valid_until: '2026-03-01' }],
  };
  const { points, edges } = run(fx);
  const filled = edges.find((e) => e.a === 'medications:m3' && e.rel === 'filled at' && e.b === 'care_contacts:ph2');
  ok(filled?.until === '2026-06-01' && linkEnded(filled.until, TODAY), 'a pharmacy they stopped using ends its links');
  ok(edges.find((e) => e.a === 'medications:m7' && e.rel === 'for')?.until === '2026-03-01', "a stored link's valid_until is kept");
  ok(!linkEnded('2027-01-01', TODAY) && linkEnded('ended', TODAY), 'a future end date has not ended; "ended" has');
  const r = walk({ question: 'Where do I get my atorvastatin?', person: 'rosa', points, approved, edges, today: TODAY });
  const atv = r.facts.find((f) => f.ref === 'medications:m3');
  ok(/filled at Mark Cuban Cost Plus Drugs \(until Jun 1, 2026\)/.test(atv?.text ?? ''), `an ended link says so in the fact (${atv?.text})`);
}

// 5. Impossible values and stale facts.
{
  const fx = {
    ...FIXTURE,
    vitals: [...FIXTURE.vitals, { id: 'vt9', person_id: 'rosa', name: 'Blood pressure', value_text: '80/120', unit: 'mmHg', measured_on: '2026-12-02' }],
    lab_results: [...FIXTURE.lab_results, { id: 'l10', person_id: 'rosa', test_key: 'a1c', name: 'Hemoglobin A1c', value: 72, unit: '%', observed_on: '2026-10-01' }, { id: 'l11', person_id: 'rosa', test_key: 'ldl', name: 'LDL', value: 99, unit: 'mg/dL', observed_on: '2027-06-01' }],
    medications: FIXTURE.medications.map((m) => (m.id === 'm7' ? { ...m, stopped_on: '2026-01-01' } : m)),
    coverages: [{ id: 'cv1', person_id: 'rosa', kind: 'private', payer: 'Old Plan', start_on: '2024-01-01', end_on: '2025-12-31' }],
    facts: [...(FIXTURE.facts ?? []), { id: 'f9', person_id: 'rosa', kind: 'note', text: 'No regular doctor, uses urgent care' }],
  };
  const why = run(fx).check.issues.map((i) => `${i.type}:${i.refs.join(',')}`);
  ok(why.includes('impossible:vitals:vt9'), 'blood pressure 80/120 (top below bottom) is listed');
  ok(why.includes('impossible:lab_results:l10'), 'an A1c of 72% is listed');
  ok(why.includes('impossible:lab_results:l11'), 'a result dated next year is listed');
  ok(why.includes('stale:medications:m7'), 'a medicine marked "taking" with a stop date is listed');
  ok(why.includes('stale:coverages:cv1'), 'insurance that ended, with nothing newer, is listed');
  ok(why.includes('stale:facts:f9'), '"no regular doctor" with a doctor saved is listed');
}

console.log(`Graph doctor and graph-database habits: ${n} checks passed`);
