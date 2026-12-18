/**
 * The no-AI document reader: what a person's own papers say reaches their graph (src/lib/extract.ts byRules,
 * src/lib/reader/records.ts, src/lib/reader/care-items.ts, src/lib/said-rules.ts dates, src/lib/found-plan.ts).
 * Made-up people, wording, dates and layouts only, none of them from the graph test set.
 *
 *   bun scripts/doc-reader-selftest.ts
 */
/* eslint-disable @typescript-eslint/no-require-imports */
declare const process: { exit(code: number): never };
type BunMock = { mock: { module: (id: string, f: () => unknown) => void } };
const { mock } = require('bun:test') as BunMock;
mock.module('@/lib/store', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
mock.module('@/lib/ai', () => ({ aiState: () => ({}), aiReady: () => false, usingCloud: () => false, parseJSON: () => null, runAI: async () => '' }));

const { extractFacts, dayFinder } = require('@/lib/extract') as typeof import('@/lib/extract');
const { recordsByRules } = require('@/lib/reader/records') as typeof import('@/lib/reader/records');
const care = require('@/lib/reader/care-items') as typeof import('@/lib/reader/care-items');
const { labsByRules, saidDate } = require('@/lib/said-rules') as typeof import('@/lib/said-rules');
const { clinicalByRules, letterheadPhone, stopReasonIn } = require('@/lib/reader/clinical') as typeof import('@/lib/reader/clinical');
const { planFound } = require('@/lib/found-plan') as typeof import('@/lib/found-plan');
type Found = import('@/lib/extract').Found;

let bad = 0;
let good = 0;
const ok = (cond: unknown, what: string) => {
  if (cond) good++;
  else {
    bad++;
    console.log(`FAIL ${what}`);
  }
};
const at = (day: string) => () => day;

async function main() {
  /* ---------------- C1: a records export (other portal, other keys), read record by record ---------------- */
  const portal = `MERIDIAN HEALTH PORTAL - RECORD SUMMARY
Printed: 2026-03-02

Vaccine: TDAP (BOOSTRIX)
Date Given: 08/14/2023
Location: Lakeside Pharmacy #12

Vaccine: HEPATITIS B (HEPLISAV-B), DOSE 2
Date Given: 02/09/2024

Vaccine: RSV (AREXVY)
Status: Declined by patient
Date: 10/01/2025

Test Name: LIPASE
Result: 41 U/L
Ref Range: 13-60
Collection Date: 01/22/2026
Ordered By: OSEI, KWAME

Test Name: HEPATITIS C ANTIBODY
Result: Non-reactive
Collection Date: 01/22/2026

Diagnosis: Gastroesophageal reflux disease without esophagitis
Status: Active
Onset: Sep 2019

Diagnosis: Pure hypercholesterolemia, unspecified
Status: Active
Onset: 2017

Medicine: ENALAPRIL MALEATE 10 MG TAB
Status: Discontinued 07/03/2025
Prescriber: OSEI, KWAME
Pharmacy: LAKESIDE PHARMACY

Medicine: OMEPRAZOLE 20 MG CAP
Status: Active
Start Date: 09/30/2019
Instructions: one capsule before breakfast
Indication: reflux

Appointment Date: 2026-04-07 2:15 PM
Clinic: Lakeside Gastroenterology
Reason: Upper endoscopy consult
Status: Booked

Appointment Date: 2025-11-12 9:00 AM
Clinic: Lakeside Gastroenterology
Status: Checked out`;
  const rec = recordsByRules(portal, '2026-03-02');
  const it = (type: string, re: RegExp) => rec.items.filter((x) => x.type === type && re.test(x.name));
  ok(it('vaccine', /tdap/i)[0]?.date === '2023-08-14', 'export: Tdap given 2023-08-14');
  ok(/lakeside/i.test(it('vaccine', /tdap/i)[0]?.at ?? ''), 'export: Tdap given at the pharmacy');
  ok(it('vaccine', /hepatitis b/i)[0]?.detail === 'dose 2', 'export: Hep B dose 2');
  ok(it('vaccine', /rsv|arexvy/i).length === 0, 'export: a declined shot is not a shot given');
  ok(it('lab', /lipase/i)[0]?.value === '41' && it('lab', /lipase/i)[0]?.date === '2026-01-22', 'export: lipase 41 on 2026-01-22');
  ok(/osei/i.test(it('lab', /lipase/i)[0]?.by ?? ''), 'export: lipase ordered by the doctor');
  ok(/non-reactive/i.test(it('lab', /hepatitis c/i)[0]?.value ?? ''), 'export: a word result is kept');
  ok(it('condition', /reflux/i)[0]?.date === '2019-09', 'export: reflux since Sep 2019');
  ok(it('condition', /cholesterol|hyperlipid/i)[0]?.date === '2017', 'export: high cholesterol since 2017');
  const enal = it('medication', /enalapril/i)[0];
  ok(enal?.status === 'stopped' && enal?.date === '2025-07-03', 'export: enalapril stopped 2025-07-03');
  const omep = it('medication', /omeprazole/i)[0];
  ok(omep?.status === 'active' && omep?.date === '2019-09-30' && /reflux/i.test(omep?.for ?? ''), 'export: omeprazole active since 2019-09-30, for reflux');
  ok(it('appointment', /endoscopy/i)[0]?.date === '2026-04-07', 'export: a booked appointment ahead');
  ok(rec.items.filter((x) => x.type === 'appointment').length === 1, 'export: a checked-out appointment is not one ahead');
  ok(!/Test Name: LIPASE/.test(rec.rest) && rec.rest.length === portal.length, 'export: read lines are blanked, places kept');

  // The whole export through the reader: no 40-sentence cap hides the records at the end.
  const long = `${Array.from({ length: 60 }, (_, i) => `Comment ${i + 1}: patient walked the dog around the lake today and felt fine.`).join('\n')}\n\n${portal}`;
  const all = (await extractFacts(long, { rulesOnly: true, docDate: '2026-03-02' })).items;
  ok(all.some((x) => x.type === 'vaccine' && /tdap/i.test(x.name)), 'long export: records after 60 lines still read');
  ok(all.some((x) => x.type === 'appointment'), 'long export: the appointment is read');

  /* ---------------- C3: dates are the note's own, not today ---------------- */
  ok(saidDate('in March', '2025-02-10') === '2024-03', 'a yearless month is read against the note day');
  ok(saidDate('on 4/2/2024') === '2024-04-02', 'm/d/yyyy is a date');
  const day = dayFinder(`Clinic Letter\nDate: 06/11/2025\n\nYour results are in.`, '2025-06-15');
  ok(day(40) === '2025-06-11', 'the letter date dates its text');
  const msg = `Date: Feb 3, 2026\nHi Ana, your lab results from 01/27/2026 are back. Your TSH is 2.1 and your ferritin is 18.`;
  const msgLabs = labsByRules(msg, dayFinder(msg));
  ok(msgLabs.find((l) => /tsh/i.test(l.name))?.date === '2026-01-27', '"results from <date>" dates the results that follow');
  const msg2 = `Date: Feb 3, 2026\nYour A1c is 6.4. Recheck in May.`;
  const a1c = labsByRules(msg2, dayFinder(msg2)).find((l) => /a1c/i.test(l.name));
  ok(a1c?.date === '2026-02-03' && a1c?.dated === 'note', 'an undated result takes the note day, marked as such (not "May")');
  ok(labsByRules('Fasting glucose was 101 this morning').every((l) => !l.date), 'no note day: no date made up');
  ok(labsByRules('LISINOPRIL POTASSIUM 20 MG TABLET').length === 0 && labsByRules('Losartan potassium 25 mg daily').length === 0, 'a salt and strength is not a lab result');

  /* ---------------- C2: orders, prior authorizations, bills, appointments ---------------- */
  const note = `RIVERBEND INTERNAL MEDICINE
Date of service: 09/09/2025
Provider: Lucia Ferreira, MD

Assessment and plan:
1. CKD stage 3a. Repeat BMP in 6 weeks.
2. Return to clinic in 4 months.
3. Refer to nephrology.
4. If symptoms worsen, return sooner.
Patient was referred by Dr. Amos Lund.`;
  const orders = care.ordersByRules(note, dayFinder(note), 'Dr. Lucia Ferreira');
  const bmp = orders.find((o) => /bmp/i.test(o.name));
  ok(bmp?.detail === 'lab' && bmp?.date === '2025-09-09' && bmp?.due === '2025-10-21', 'repeat BMP in 6 weeks: a lab order due 6 weeks after the visit');
  ok(orders.find((o) => /return to clinic/i.test(o.name))?.due === '2026-01-09', 'return in 4 months: due from the visit day, not today');
  ok(orders.some((o) => o.detail === 'referral' && /nephrology/i.test(o.name)), 'a referral is an order');
  ok(!orders.some((o) => /sooner|referred by/i.test(o.name)), '"if worse, return sooner" and "referred by" are not orders');
  ok(orders.every((o) => o.by === 'Dr. Lucia Ferreira'), 'orders are from the note doctor');

  const pa1 = care.priorAuthByRules(`From: Bluepine Health Plan\nDate: 03/18/2026\nCoverage decision: your request for an insulin pump has been DENIED.`, '2026-03-18');
  ok(pa1[0]?.state === 'denied' && /insulin pump/i.test(pa1[0]?.name ?? ''), 'a coverage decision denied is a prior authorization, denied');
  const pa2 = care.priorAuthByRules(`Pump prior authorization: appeal submitted 04/02/2026.`, '2026-04-02');
  ok(pa2[0]?.state === 'appealed', 'an appeal moves it to appealed');

  const stmt = `SUNCOAST IMAGING - Billing Office
Statement date: 05/01/2026
Date of service: 04/12/2026
Total charges: $640.00
Insurance paid: $512.00
Amount you owe: $128.00
Please pay by 05/31/2026`;
  const bill = care.billByRules(stmt);
  ok(bill?.money?.owe === 12800 && bill?.due === '2026-05-31' && bill?.date === '2026-04-12', 'a statement: owe $128, due 5/31, service 4/12');
  ok(/suncoast imaging/i.test(bill?.name ?? ''), 'billed by the imaging center');
  const eob = care.billByRules(`EXPLANATION OF BENEFITS - THIS IS NOT A BILL\nProvider: Suncoast Imaging\nService date: 04/12/2026\nYou may owe: $128.00`);
  ok(eob?.detail === 'eob' && eob?.state === 'info', 'an EOB is not a bill');

  const appt = care.appointmentsByRules(`Date: 01/05/2026\nYour next appointment is on 02/16/2026 with Dr. Lund.`, at('2026-01-05'));
  ok(appt[0]?.date === '2026-02-16', 'an appointment ahead of the note day');
  ok(care.appointmentsByRules(`Date: 01/05/2026\nYour appointment on 12/01/2025 was missed.`, at('2026-01-05')).length === 0, 'an appointment before the note day is not ahead');

  /* ---------------- shots and family history (rules only) ---------------- */
  const shots = care.vaccinesByRules(`Tdap booster given today in the left arm. Flu-like aches after the COVID booster last fall. Pneumococcal vaccine recommended next visit.`, at('2025-10-20'));
  ok(shots.length === 1 && /tdap/i.test(shots[0].name) && shots[0].date === '2025-10-20', 'given today: dated; recommended: not given; flu-like is not flu');
  ok(care.vaccinesByRules('I got my flu shot yesterday at the pharmacy.', at('2025-10-21'))[0]?.date === '2025-10-20', '"yesterday" is the day before the note');
  ok(care.vaccinesByRules('2. flu shot?', at('2025-10-21')).length === 0, 'a shot named in a question list is not a shot given');
  ok(care.vaccinesByRules('Me pusieron la vacuna contra la gripe hoy.', at('2025-11-02'))[0]?.date === '2025-11-02', 'Spanish: given today');

  const fam = care.familyByRules(`Family history: Father had a stroke at 58. Maternal aunt with breast cancer. No family history of diabetes.`);
  ok(fam.some((f) => /stroke/i.test(f.name) && /father/i.test(f.relation ?? '') && f.value === '58'), 'family: father, stroke at 58');
  ok(fam.some((f) => /breast cancer/i.test(f.name) && /aunt/i.test(f.relation ?? '')), 'family: aunt, breast cancer');
  ok(!fam.some((f) => /diabetes/i.test(f.name)), 'family: "no family history of" is not family history');
  ok(care.familyByRules('Mi papá tuvo diabetes a los 50 años.').some((f) => /diabetes/i.test(f.name) && /father/i.test(f.relation ?? '') && f.value === '50'), 'family: Spanish father, diabetes at 50');
  ok(care.familyByRules('Manman m gen tansyon.').length + care.familyByRules('My neighbor had a heart attack.').length <= 1, 'family: a neighbor is not family');

  /* ---------------- C4: a signed note is a visit; its plan is the summary ---------------- */
  const signed = `PULMONARY CONSULTATION
03/03/2026

Subjective: cough for 6 weeks.
Assessment: Mild persistent asthma.
Plan: Start budesonide inhaler. Follow-up in 2 months.

Rafael Ortega, MD`;
  const v = (await extractFacts(signed, { rulesOnly: true, docDate: '2026-03-04' })).items.find((x) => x.type === 'visit');
  ok(v?.date === '2026-03-03', 'a signed consult is a visit on its own date');
  ok(/consultation|consult/i.test(v?.name ?? '') && /asthma/i.test(v?.notes ?? '') && /follow-up/i.test(v?.notes ?? ''), 'the visit is named by its title, with its assessment and plan');
  const email = `From: Lakeside Clinic <noreply@lakeside.example>\nSubject: Message\nDate: 03/03/2026\n\nPlan: drink water.\nRafael Ortega, MD`;
  ok(!(await extractFacts(email, { rulesOnly: true })).items.some((x) => x.type === 'visit'), 'a message is not a visit');

  /* ---------------- C5: a stop with its reason; fills empty fields ---------------- */
  ok(stopReasonIn('Rash from amoxicillin, so we stopped it.', 'Amoxicillin') === 'side_effect: rash', 'a rash from the medicine is why it stopped');
  ok(stopReasonIn('Legs still swelling on hydrochlorothiazide. Stop hydrochlorothiazide.', 'Hydrochlorothiazide') === undefined, '"swelling on X" is not a side effect of X');
  ok(stopReasonIn('No cough from enalapril.', 'Enalapril') === undefined, 'a denied symptom is not a reason');
  const stopNote = `Visit date: 07/03/2025\nPlan: Dry cough from enalapril. Stop enalapril. Start valsartan 80 mg daily.`;
  const stopItems = clinicalByRules(stopNote);
  ok(stopItems.find((x) => /enalapril/i.test(x.name))?.why === 'side_effect: dry cough', 'clinical reader: the stop carries its reason');
  const curMeds = { meds: [{ id: 'm1', title: 'Valsartan 80 mg', values: { stopped_on: '' } }], conditions: [{ id: 'c1', title: 'GERD', values: { label: 'GERD', since: '2020' } }] };
  const fill = planFound(
    [
      { key: 'a', on: true, type: 'medication', name: 'Valsartan', detail: '80 mg', for: 'blood pressure', date: '2025-07-03' } as Found,
      { key: 'b', on: true, type: 'condition', name: 'GERD', date: '2019-09' } as Found,
    ],
    curMeds,
    { source: 'pasted', ref: 't', label: 't', today: '2026-01-01' },
  );
  ok(fill.some((o) => o.t === 'update' && o.id === 'm1' && o.values.reason === 'blood pressure' && o.values.started_on === '2025-07-03'), 'a saved medicine gets the reason and start it lacked');
  ok(fill.some((o) => o.t === 'update' && o.id === 'c1' && o.values.since === '2019-09'), 'a condition gets the earlier start');
  const dose = planFound([{ key: 'a', on: true, type: 'medication', name: 'Valsartan', detail: '160 mg', date: '2025-12-01' } as Found], { meds: [{ id: 'm1', title: 'Valsartan 80 mg', values: { stopped_on: '' } }] }, { source: 'pasted', ref: 't', label: 't', today: '2026-01-01' });
  ok(!dose.some((o) => o.t === 'update' && o.values.started_on), 'a new strength does not date the old strength');

  /* ---------------- C6: letterhead phone; sentences with a phone ---------------- */
  ok(letterheadPhone(['NORTHGATE PEDIATRICS', '12 Elm Row, Suite 4', 'Tel (555) 302-7719  Fax (555) 302-7720', 'Patient: Mia Cole']) === '(555) 302-7719', 'the letterhead phone, not the fax');
  const phoneFacts = (await extractFacts('Call (555) 201-3344 to book your hearing test before your next visit.\nPhone: (555) 201-3344', { rulesOnly: true })).items.filter((x) => x.type === 'fact');
  ok(phoneFacts.length === 1 && /hearing test/i.test(phoneFacts[0].name), 'a sentence with a phone is kept; a bare phone line is not');

  /* ---------------- C7: "on <date>" is not a medicine cue ---------------- */
  const c7 = clinicalByRules('Visit date: 02/02/2026\nMagnesium on 01/30 was 1.6, low. Calcium on Jan 30 was 9.0.');
  ok(!c7.some((x) => x.type === 'medication'), '"Magnesium on 01/30" is a result, not a medicine');

  /* ---------------- C8: a result said again is the same result ---------------- */
  const saved = { labs: [{ id: 'l1', title: 'TSH', values: { test_key: 'tsh', name: 'TSH', catalog_id: '', value_text: '2.1', observed_on: '2026-01-27' } }] };
  const again = planFound([{ key: 'x', on: true, type: 'lab', name: 'TSH', value: '2.10', date: '2026-02-03', dated: 'note' } as Found], saved, { source: 'pasted', ref: 't', label: 't', today: '2026-03-01' });
  ok(!again.some((o) => o.t === 'add'), 'the same TSH repeated a week later in a message is not a new result');
  const later = planFound([{ key: 'x', on: true, type: 'lab', name: 'TSH', value: '2.1', date: '2026-09-01' } as Found], saved, { source: 'pasted', ref: 't', label: 't', today: '2026-10-01' });
  ok(later.some((o) => o.t === 'add'), 'the same value on its own later date is a new result');

  /* ---------------- plan steps: orders, prior auths, bills, appointments ---------------- */
  const ops = planFound(
    [
      { key: '1', on: true, type: 'order', name: 'Prior authorization: insulin pump', detail: 'prior_auth', state: 'denied', date: '2026-03-18' } as Found,
      { key: '2', on: true, type: 'appointment', name: 'Endoscopy consult', date: '2026-04-07' } as Found,
      { key: '3', on: true, type: 'appointment', name: 'Old visit', date: '2025-01-07' } as Found,
      { key: '4', on: true, type: 'bill', name: 'Suncoast Imaging', detail: 'bill', state: 'owed', date: '2026-04-12', money: { owe: 12800 } } as Found,
    ],
    {},
    { source: 'pasted', ref: 't', label: 't', today: '2026-03-20' },
  );
  ok(ops.some((o) => o.t === 'order' && o.kind === 'prior_auth' && o.state === 'denied'), 'plan: a prior authorization is saved');
  ok(ops.filter((o) => o.t === 'appointment').length === 1, 'plan: only an appointment still ahead is booked');
  ok(ops.some((o) => o.t === 'bill' && o.oweCents === 12800), 'plan: a bill is saved in cents');
  const moved = planFound(
    [{ key: '1', on: true, type: 'order', name: 'Prior authorization: IP', detail: 'prior_auth', state: 'appealed' } as Found],
    { orders: [{ id: 'o1', title: 'Prior authorization: insulin pump', values: { kind: 'prior_auth', state: 'denied', thing: 'insulin pump' } }] },
    { source: 'pasted', ref: 't', label: 't', today: '2026-04-03' },
  );
  ok(moved.some((o) => o.t === 'order_state' && o.id === 'o1' && o.state === 'appealed'), 'plan: the same prior auth by its initials moves to appealed');

  // A medicine's reason from a lab on its own line, over another condition the note names; thousands in a dose.
  const forOf = async (t: string) => Object.fromEntries((await extractFacts(t, { rulesOnly: true, docDate: '2025-05-02' })).items.filter((x) => x.type === 'medication').map((x) => [x.name, (x as { for?: string }).for]));
  ok((await forOf('Assessment: Hypertension, BP 152/90.\nLipids high, LDL 171. Begin rosuvastatin 10 mg nightly.')).Rosuvastatin === 'high cholesterol', 'a statin started for an LDL is for cholesterol, not the blood pressure the note names');
  ok((await forOf('Assessment: Hypertension and dyslipidemia.\nStart pravastatin 40 mg.')).Pravastatin === 'high cholesterol', 'dyslipidemia names the statin reason');
  ok((await forOf('Assessment: Hypertension.\nStart amlodipine 5 mg daily.')).Amlodipine === 'hypertension', 'the one condition named is still the reason');
  const d3 = (await extractFacts('MEDICINES:\n- Cholecalciferol 1,000 IU: once a day', { rulesOnly: true })).items.find((x) => x.type === 'medication');
  ok(d3?.detail === '1,000 IU', `a dose with a thousands comma keeps its thousands (${d3?.detail})`);

  console.log(bad ? `doc-reader: ${bad} failed, ${good} passed` : `doc-reader: ${good} passed, 0 failed`);
  process.exit(bad ? 1 : 0);
}
main();
