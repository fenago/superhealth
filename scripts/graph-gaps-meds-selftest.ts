// Personal data moved out of kv lists and side tables into the graph's records (docs/architecture/graph-coverage.md
// G2 refills → prescriptions, G17 pulse history from vitals, T1 dose times, T2 "none" answers, T3 skin spots and
// receipt snaps). Pure helpers only, made-up rows. Run: bun scripts/graph-gaps-meds-selftest.ts
import { DAY, dayStart, daysSupply, priceSnapRow, pulseHistory, refillDaysLeft, refillRunsOut, refillToRx, rxToRefill, sameRefill, spotCondition, ymdLocal } from '../src/lib/graph-gap-rows';
import { buildPoints, doseWords, noneText, type Snapshot } from '../src/lib/graph/points';
import { doseProps, healthRecords } from '../src/lib/health-graph/records';
import { cleanMedName, looksLikeMedicine, medKey, priceListNames, tidyMedText } from '../src/lib/med-name';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? pass++ : (fail++, console.log('FAIL', m)));

/* ---------------- G2: refills ↔ prescriptions ---------------- */
const filled = new Date(2026, 11, 1, 9, 30).getTime();
const rx = refillToRx({ name: ' Metformin 500 mg ', count: 60, perDay: 2, filled });
ok(rx?.drug_text === 'Metformin 500 mg', 'refill → rx: name trimmed');
ok(rx?.quantity === '60' && rx?.days_supply === 30, 'refill → rx: 60 pills at 2 a day is 30 days');
ok(rx?.last_filled_on === '2026-12-01' && rx?.next_fill_on === '2026-12-31', 'refill → rx: filled and next fill days');
ok(refillToRx({ name: '', count: 30, perDay: 1, filled }) === null, 'refill → rx: no name, no row');
ok(refillToRx({ name: 'X', count: 0, perDay: 1, filled }) === null, 'refill → rx: no count, no row');
ok(refillToRx({ name: 'X', count: 30, perDay: 0, filled }) === null, 'refill → rx: no pills a day, no row');
ok(refillToRx({ name: 'X', count: 30, perDay: 1, filled: NaN })?.last_filled_on === ymdLocal(Date.now()), 'refill → rx: a missing fill day is today');
ok(daysSupply(45, 2) === 22 && daysSupply(1, 4) === 1, 'days supply: whole days, at least 1');

const back = rxToRefill({ id: 'rx1', ...rx!, medication_id: 'm1' }, null, 'rem1');
ok(back?.id === 'rx1' && back.name === 'Metformin 500 mg' && back.count === 60 && back.perDay === 2, 'rx → refill: round trip');
ok(back?.reminderId === 'rem1' && back.medicationId === 'm1', 'rx → refill: keeps the reminder id and the medicine');
ok(back?.runsOut === dayStart('2026-12-31'), 'rx → refill: runs out on next_fill_on');
ok(refillDaysLeft(back!, dayStart('2026-12-26')) === 5, 'rx → refill: 5 days left');
ok(refillDaysLeft(back!, dayStart('2027-01-02')) <= 0, 'rx → refill: out after the day');
ok(rxToRefill({ id: 'x', drug_text: 'A', quantity: '30', days_supply: null, last_filled_on: '2026-12-01' }) === null, 'rx → refill: no supply, not a countdown');
ok(rxToRefill({ id: 'x', drug_text: 'A', quantity: null, days_supply: 30, last_filled_on: '2026-12-01' }) === null, 'rx → refill: no count, not a countdown');
ok(rxToRefill({ id: 'x', drug_text: 'A', quantity: '30', days_supply: 30, last_filled_on: null }) === null, 'rx → refill: no fill day, not a countdown');
ok(rxToRefill({ id: 'x', drug_text: 'A', quantity: '45', days_supply: 22, last_filled_on: '2026-12-01' })?.perDay === 2, 'rx → refill: pills a day to the nearest half');
ok(rxToRefill({ id: 'x', drug_text: '', quantity: '30', days_supply: 30, last_filled_on: '2026-12-01' }, 'Lisinopril')?.name === 'Lisinopril', 'rx → refill: the medicine name when the row has none');
// The old list item (always "me") is found again, so the copy runs once.
const oldItem = { id: '1', name: 'Metformin 500 mg', count: 60, perDay: 2, filled };
ok(sameRefill({ id: 'rx1', ...rx! }, oldItem), 'copy: same name, count and fill day is the same refill');
ok(!sameRefill({ id: 'rx1', ...rx! }, { ...oldItem, filled: filled + 3 * DAY }), 'copy: a later fill is a new one');
ok(!sameRefill({ id: 'rx1', ...rx!, drug_text: 'Lisinopril' }, oldItem), 'copy: another medicine is a new one');
// Same arithmetic as the old screens (filled + floor(count / perDay) days).
ok(refillRunsOut({ count: 30, perDay: 1, filled }) === filled + 30 * DAY, 'runs out: old formula for a new entry');

/* ---------------- G17: pulse history from vitals ---------------- */
const vit = (over: Record<string, unknown>) => ({ name: 'Heart rate', value_text: '70', created_at: 1, source_detail: 'camera', ...over }) as Parameters<typeof pulseHistory>[0][number];
const hist = pulseHistory([vit({ value_text: '72', measured_at: 3000 }), vit({ value_text: '65', measured_at: 1000 }), vit({ value_text: '80', source_detail: 'cuff', measured_at: 2000 }), vit({ name: 'Blood pressure', value_text: '120/80', measured_at: 4000 })]);
ok(hist.length === 2 && hist[0].bpm === 65 && hist[1].bpm === 72, 'pulse: only camera heart rates, oldest first');
ok(pulseHistory(Array.from({ length: 70 }, (_, i) => vit({ value_text: String(60 + (i % 20)), measured_at: i + 1 }))).length === 60, 'pulse: the last 60');
ok(pulseHistory([vit({ value_text: '', value_num: 77, measured_at: 5 })])[0]?.bpm === 77, 'pulse: the number column when the text has none');

/* ---------------- T3: skin spots and receipt snaps ---------------- */
const spot = spotCondition('s1', { name: 'Spot on arm', kind: 'mole', area: 'arm', side: 'left' }, filled);
ok(spot.code === 'skin:s1' && spot.category === 'symptom', 'spot → condition: symptom, found again by code');
ok(spot.label === 'Skin mole on the left arm: Spot on arm', `spot → condition: label (${spot.label})`);
ok(spot.since === '2026-12-01', 'spot → condition: since the day it was added');
ok(spotCondition('s2', { name: 'mole', kind: 'mole', area: 'other', side: 'left' }, filled).label === 'Skin mole', 'spot → condition: no repeated name, no place for "other"');
ok(spotCondition('s3', { name: 'x', kind: 'weird' }, filled).label.startsWith('Skin spot'), 'spot → condition: an unknown kind is a spot');
const price = priceSnapRow('p1', { at: filled, drug: 'Atorvastatin', strength: '20 mg', qty: 30, paid: 12.5 }, 5);
ok(price?.id === 'snap-p1' && price.medName === 'Atorvastatin 20 mg', 'price snap → med_prices: id and medicine');
ok(price?.price_cents === 1250 && price.quantity_text === '30' && price.checked_at === filled && price.kind === 'other', 'price snap → med_prices: what was paid, how many, when');
ok(priceSnapRow('p2', { drug: 'X', paid: 0 }, 5) === null, 'price snap: no price, no row');
ok(priceSnapRow('p3', { drug: '', paid: 4 }, 5) === null, 'price snap: no medicine, no row');

/* ---------------- T1 / T2: the graph reads med_doses and the "none" answers ---------------- */
ok(doseWords({ id: 'm1', mode: 'times', times: '["08:00","21:00"]' }) === 'taken at 8:00 AM and 9:00 PM', 'dose words: two times');
ok(doseWords({ id: 'm1', mode: 'times', times: '["12:30","08:00","18:00"]' }) === 'taken at 12:30 PM, 8:00 AM and 6:00 PM', 'dose words: three times');
ok(doseWords({ id: 'm1', mode: 'as_needed', times: '[]' }) === 'taken as needed', 'dose words: as needed');
ok(doseWords(undefined) === '' && doseWords({ id: 'm', mode: 'times', times: 'bad' }) === '', 'dose words: nothing known, nothing said');
ok(noneText('drug_allergies') === 'No known drug allergies' && noneText('allergies') === 'No known allergies', 'none text: allergies');
ok(noneText('new_thing') === 'None: new thing' && noneText('') === '', 'none text: an unknown answer still reads');
ok(doseProps({ id: 'm1', mode: 'times', times: '["08:00"]' }).dose_times === '08:00', 'dose props: times');
ok(doseProps({ id: 'm1', mode: 'as_needed', times: '[]' }).dose_mode === 'as_needed', 'dose props: as needed');
ok(Object.keys(doseProps({ id: 'm1', mode: 'times', times: '[]' })).length === 0, 'dose props: no times, no props');

const snap: Snapshot = {
  people: [{ id: 'me', name: 'Test' }],
  medications: [{ id: 'm1', person_id: 'me', raw_text: 'Metformin 500 mg', status: 'confirmed' }],
  med_doses: [{ id: 'm1', medication_id: 'm1', person_id: 'me', mode: 'times', times: '["08:00","20:00"]', updated_at: 1 }],
  record_none: [{ id: 'none-allergies', person_id: 'me', what: 'allergies', created_at: filled }],
  answered_none: [{ id: 'answered-surgeries', person_id: 'me', what: 'surgeries', answered_at: filled, created_at: filled }],
  prescriptions: [{ id: 'rx1', person_id: 'me', medication_id: 'm1', ...rx!, status: 'confirmed' }],
  conditions: [{ id: 'c1', person_id: 'me', ...spot, status: 'confirmed' }],
};
const pts = buildPoints(snap);
const med = pts.find((p) => p.ref === 'medications:m1');
ok(med?.text.includes('taken at 8:00 AM and 8:00 PM'), 'medicine point: says when it is taken');
ok(pts.some((p) => p.ref === 'record_none:none-allergies' && p.kind === 'fact' && p.label === 'No known allergies' && p.person === 'me'), 'none answer: a fact point');
ok(pts.some((p) => p.ref === 'answered_none:answered-surgeries' && p.label === 'No past surgeries' && p.date === '2026-12-01'), 'other none answer: a fact point with its day');
ok(!pts.some((p) => p.table === 'med_doses'), 'med_doses: props, not points of their own');
ok(pts.some((p) => p.ref === 'prescriptions:rx1' && p.label.includes('Metformin 500 mg') && p.label.includes('next fill 2026-12-31')), 'refill: a prescription point on the medicine');
ok(pts.some((p) => p.ref === 'conditions:c1' && p.kind === 'symptom'), 'skin spot: a symptom point');
const recs = healthRecords(snap, 'me');
const medRec = recs.find((r) => r.ref === 'medications:m1');
ok(medRec?.props.dose_mode === 'times' && medRec.props.dose_times === '08:00,20:00', 'medicine record: dose props');
ok(recs.some((r) => r.ref === 'record_none:none-allergies' && r.kind === 'fact'), 'none answer: a record node');

/* ---------------- medicines list: guard, names, duplicates, the price box (owner report, Dec 15) ---------------- */
const OWNER = [
  'Rosuvastatin Lee · 40mg · Take 1 tablet by mouth every day at bedtime',
  'OZEMPIC · 0.25 mg · Administer 0.5 mg under the skin weekly',
  'rosuvastatin',
  "What's going on with my overall health",
  'vitamin D',
  'vitamin C',
];
ok(!looksLikeMedicine("What's going on with my overall health"), 'guard: a question is not a medicine');
ok(!looksLikeMedicine('How do I take this?') && !looksLikeMedicine('Should I stop metformin') && !looksLikeMedicine('¿Qué me pasa?'), 'guard: questions (en/es) are not medicines');
ok(!looksLikeMedicine('hello') && !looksLikeMedicine('Thanks!') && !looksLikeMedicine('medicines'), 'guard: greetings and list words are not medicines');
ok(!looksLikeMedicine('I feel tired all the time and my back hurts a lot'), 'guard: a long sentence is not a medicine');
ok(!looksLikeMedicine('blood pressure') && !looksLikeMedicine('my overall health'), 'guard: everyday words with no drug word are not medicines');
ok(['metformin', 'Tylenol', 'vitamin D', 'fish oil', 'water pill', 'Metformin ER 500 mg', 'Lisinopril 10 mg: take 1 daily', 'ROSUVASTATIN CA 10MG TAB', 'insulin glargine'].every(looksLikeMedicine), 'guard: real medicines pass');
ok(looksLikeMedicine('Zorvexa') && looksLikeMedicine('Leqembi Iqlik'), 'guard: an unknown single word (a new medicine) passes');
const lee = tidyMedText('Rosuvastatin Lee 40mg', ['Ernesto Lee']);
ok(lee.raw_text === 'Rosuvastatin 40mg' && lee.changed, `tidy: person's last name Lee comes off ("${lee.raw_text}")`);
const label = tidyMedText(OWNER[0], ['Ernesto Lee']);
ok(label.raw_text === 'Rosuvastatin 40mg' && label.directions === 'Take 1 tablet by mouth every day at bedtime', 'tidy: name · strength · directions split, name off');
ok(!tidyMedText('Metformin 500 mg', ['Ernesto Lee']).changed, 'tidy: a clean text is saved exactly as typed');
ok(tidyMedText('LEE, ERNESTO ROSUVASTATIN 40MG', ['Ernesto Lee']).raw_text === 'Rosuvastatin 40MG', 'tidy: "LEE, FIRSTNAME" before the drug comes off');
ok(cleanMedName('Rosuvastatin Rx# 123456 Qty: 30 CVS', []) === 'Rosuvastatin', 'tidy: Rx number, quantity and pharmacy come off');
ok(medKey(label.raw_text) === medKey('rosuvastatin'), 'dedupe: the label row and "rosuvastatin" are one medicine once the name is off');
ok(medKey('Metformin ER') !== medKey('Metformin') && medKey('simvastatin') !== medKey('rosuvastatin'), 'dedupe: different medicines never match');
ok(medKey('Vitamin D · take daily') === 'vitamin d', 'dedupe: " · " ends the name');
const pf = priceListNames(OWNER.map((raw_text) => ({ raw_text })), ['Ernesto Lee']);
ok(pf.join(', ') === 'Rosuvastatin 40 mg, Ozempic 0.25 mg, Vitamin D, Vitamin C', `price box: clean names, one per drug ("${pf.join(', ')}")`);
const pf2 = priceListNames(OWNER.map((raw_text) => ({ raw_text })), ['Ernesto']);
ok(pf2.join(', ') === 'Rosuvastatin 40 mg, Ozempic 0.25 mg, Vitamin D, Vitamin C', 'price box: label name off even when the profile has no last name');
ok(priceListNames([{ raw_text: 'Lisinopril 10 mg', stopped_on: '2026-01-02' }, { raw_text: 'Metformin', taking: 'no' }, { raw_text: 'Aspirin 81 mg' }]).join() === 'Aspirin 81 mg', 'price box: stopped medicines are left out');

console.log(`${fail ? '✗' : '✓'} graph gaps (meds): ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
