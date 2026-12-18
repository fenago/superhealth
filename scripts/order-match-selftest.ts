/**
 * Open orders that the records already show as done (src/lib/order-match.ts, used by careOrders.closeCovered).
 *   bun scripts/order-match-selftest.ts
 */
import { familiesOf, fulfilment, resultCoversOrder, type OpenOrder, type ResultSeen, type VisitSeen } from '../src/lib/order-match';

let bad = 0;
let n = 0;
const ok = (c: boolean, name: string, got?: unknown) => {
  n++;
  if (!c) bad++;
  console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${c || got === undefined ? '' : `\n     got: ${JSON.stringify(got)}`}`);
};

// ---- which result is a result for which order
ok(resultCoversOrder('Hemoglobin A1c', 'HbA1c', 'a1c'), 'A1c order ← "HbA1c" result (by its app key)');
ok(resultCoversOrder('A1c', 'Hemoglobin A1c'), 'A1c order ← "Hemoglobin A1c"');
ok(resultCoversOrder('Lipid panel', 'LDL Cholesterol', 'ldl'), 'lipid panel ← an LDL result (same panel)');
ok(resultCoversOrder('CBC with differential', 'Platelets', 'platelets'), 'CBC ← platelets');
ok(resultCoversOrder('Comprehensive metabolic panel', 'Creatinine'), 'CMP ← creatinine');
ok(resultCoversOrder('TSH', 'Thyroid stimulating hormone'), 'TSH ← thyroid stimulating hormone');
ok(!resultCoversOrder('Urine microalbumin', 'Albumin'), 'urine albumin is not covered by blood albumin');
ok(!resultCoversOrder('Hemoglobin A1c', 'Hemoglobin'), 'A1c is not covered by hemoglobin (blood count)');
ok(!resultCoversOrder('CBC', 'Hemoglobin A1c', 'a1c'), 'a blood count is not covered by an A1c');
ok(!resultCoversOrder('Lipid panel', 'Glucose'), 'lipid panel is not covered by glucose');
ok(!resultCoversOrder('Labs', 'Glucose'), 'a vague "Labs" order is never closed by a guess');
ok(familiesOf('Urine albumin').join() === 'urine', 'a urine test keeps only its urine family');

// ---- dates and kinds
const order = (o: Partial<OpenOrder>): OpenOrder => ({ id: 'o', kind: 'lab', what: 'Hemoglobin A1c', ordered_on: '2026-03-01', created_at: Date.UTC(2026, 2, 1), from_contact_id: 'drA', to_contact_id: null, ...o });
const res = (r: Partial<ResultSeen>): ResultSeen => ({ id: 'r', name: 'Hemoglobin A1c', test_key: 'a1c', observed_on: '2026-03-20', report_id: 'rep1', created_at: Date.UTC(2026, 2, 21), ...r });
const now = Date.UTC(2026, 11, 18);

ok(JSON.stringify(fulfilment(order({}), [res({})], [], now)) === '{"done_ref":"report:rep1"}', 'a matching result after the order closes it, linked to its report');
ok(fulfilment(order({}), [res({ observed_on: '2025-11-02' })], [], now) === null, 'a result from BEFORE the order never closes it (an old report imported today)');
ok(fulfilment(order({}), [res({ observed_on: '2026-03-01' })], [], now) !== null, 'drawn the same day as the order: closes');
ok(JSON.stringify(fulfilment(order({}), [res({ report_id: null })], [], now)) === '{"done_ref":null}', 'a typed result with no report: done, with no report link');
ok(fulfilment(order({}), [res({ observed_on: null })], [], now) === null, 'a result with no date does not close a dated order');
ok(fulfilment(order({ ordered_on: null, created_at: Date.UTC(2026, 2, 1) }), [res({ observed_on: null, created_at: Date.UTC(2026, 2, 5) })], [], now) !== null, 'no order date: a result saved after the order was saved closes it');
ok(fulfilment(order({ ordered_on: null, created_at: Date.UTC(2026, 2, 1) }), [res({ observed_on: null, created_at: Date.UTC(2026, 1, 5) })], [], now) === null, 'no order date: a result saved before it does not');
ok(fulfilment(order({}), [res({ name: 'LDL Cholesterol', test_key: 'ldl' })], [], now) === null, 'a different test after the order leaves it open');

const visit = (v: Partial<VisitSeen>): VisitSeen => ({ id: 'v1', contact_id: 'drA', at: Date.UTC(2026, 5, 10, 15), kind: 'visit', state: 'done', ...v });
const fu = order({ kind: 'follow_up', what: 'Follow up in 3 months' });
ok(JSON.stringify(fulfilment(fu, [], [visit({})], now)) === '{"done_ref":"event:v1"}', 'a follow-up closes after a later visit with the doctor who asked for it');
ok(fulfilment(fu, [], [visit({ at: Date.UTC(2026, 2, 1, 15) })], now) === null, 'the visit on the order day (where it was asked for) does not count');
ok(fulfilment(fu, [], [visit({ contact_id: 'drB' })], now) === null, 'a visit with a different doctor does not close it');
ok(fulfilment(fu, [], [visit({ state: 'scheduled' })], now) === null, 'a booked visit that has not happened yet does not close it');
ok(fulfilment(fu, [], [visit({ state: 'cancelled' })], now) === null, 'a cancelled visit does not close it');
ok(fulfilment(fu, [], [visit({ state: null, at: Date.UTC(2027, 0, 5) })], now) === null, 'an old row with no state in the future: not yet');
ok(fulfilment(fu, [], [visit({ state: null })], now) !== null, 'an old row with no state in the past: happened');
ok(fulfilment(fu, [], [visit({ kind: 'call' })], now) === null, 'a phone call is not the follow-up visit');
const ref = order({ kind: 'referral', what: 'Endocrinology consult', from_contact_id: 'drA', to_contact_id: 'drEndo' });
ok(fulfilment(ref, [], [visit({ contact_id: 'drEndo', kind: 'telehealth' })], now) !== null, 'a referral closes after a visit (or video visit) with the doctor it sends them to');
ok(fulfilment(ref, [], [visit({ contact_id: 'drA' })], now) === null, 'a visit back with the referring doctor does not close the referral');
ok(fulfilment(order({ kind: 'imaging', what: 'Chest X-ray' }), [res({})], [visit({})], now) === null, 'imaging and other orders are left as they are');

console.log(`order-match-selftest: ${n - bad} passed, ${bad} failed`);
if (bad) process.exit(1);
