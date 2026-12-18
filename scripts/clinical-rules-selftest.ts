/**
 * The rules that turn a pasted or spoken note, a pill-bottle label and a lab report into graph records
 * (src/lib/reader/clinical.ts, src/lib/found-plan.ts). Made-up notes only.
 *
 *   bun scripts/clinical-rules-selftest.ts
 */
import { clinicalByRules } from '@/lib/reader/clinical';
import { bottleFound, conditionMatch, doctorName, labContacts, personLike, placeName, planFound, sameDoctor, samePlace, type PlanOp } from '@/lib/found-plan';

let bad = 0;
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    bad++;
    console.log(`FAIL ${what}`);
  }
};
const find = (items: ReturnType<typeof clinicalByRules>, type: string, name: RegExp) => items.find((f) => f.type === type && name.test(f.name));

// A visit note: letterhead, signer, a stop and a start, a problem list, a negation.
const visit = `HARBOR LANE FAMILY MEDICINE
Visit date: 03/04/2025
Provider: Jane Quill, MD - Family Medicine

Assessment:
1. Hypertension. Cough on lisinopril.
2. Type 2 diabetes since 2019.
No chest pain. Denies asthma.

Plan:
1. Stop lisinopril 10 mg. Start losartan 25 mg daily for blood pressure.
2. Continue metformin 500 mg twice daily.`;
const v = clinicalByRules(visit);
ok(find(v, 'provider', /^Dr\. Jane Quill$/), 'signer read as Dr. Jane Quill');
ok(find(v, 'condition', /hypertension/i), 'hypertension from the assessment');
ok(find(v, 'condition', /diabetes/i)?.date === '2019', 'diabetes since 2019');
ok(!find(v, 'condition', /asthma/i), 'a denied condition is not saved');
ok(find(v, 'medication', /lisinopril/i)?.status === 'stopped', 'lisinopril stopped');
const los = find(v, 'medication', /losartan/i);
ok(los && los.status !== 'stopped', 'losartan started');
ok(los?.by === 'Dr. Jane Quill', 'losartan prescribed by the signer');
ok(los?.date === '2025-03-04', 'losartan started on the visit day');
ok(find(v, 'medication', /metformin/i), 'metformin kept');
ok(!v.some((f) => f.type === 'medication' && /^(twice|daily|one|blood)$/i.test(f.name)), 'no dose words read as medicines');

// A spoken note with misspellings: the nearest verb decides.
const said = clinicalByRules('My doctor stopped the lisinipril because of the cough and now I am on losarten 50 mg.');
ok(find(said, 'medication', /lisinopril/i)?.status === 'stopped', 'spoken: lisinopril stopped (spelling fixed)');
ok(find(said, 'medication', /losartan/i)?.status !== 'stopped', 'spoken: losartan current (spelling fixed)');

// An intolerance is an allergy, not a start.
const intol = clinicalByRules('Plan: added lisinopril (cough) to intolerances.');
ok(intol.some((f) => f.type === 'allergy' && /lisinopril/i.test(f.name)), 'intolerance read as an allergy');
ok(!find(intol, 'medication', /lisinopril/i), 'intolerance is not a medicine start');

// Names as labels and reports print them.
ok(doctorName('PATEL, ANITA') === 'Dr. Anita Patel', 'last, first → Dr. First Last');
ok(doctorName('Dr. MIGUEL RUIZ') === 'Dr. Miguel Ruiz', 'capitals made readable');
ok(sameDoctor('A PATEL', 'Dr. Anita Patel'), 'an initial matches the first name');
ok(!sameDoctor('Dr. Rebecca Hale', 'Dr. Samuel Hale'), 'two Hales are two doctors');
ok(placeName('SUNBELT PHARMACY #212 (561) 555-0176') === 'Sunbelt Pharmacy #212', 'phone dropped from a pharmacy');
ok(samePlace('Labcorp', 'LABCORP Wellington'), 'a lab and its branch');

// A pill bottle: the medicine linked to its prescriber and pharmacy, and both added once.
const today = '2026-12-17';
const opts = { source: 'photo' as const, ref: 't', label: 'test', today };
const empty = { meds: [], conditions: [], allergies: [], labs: [], contacts: [], procedures: [], vaccines: [], vitals: [], loose: [], notes: [], visits: [] };
const ops = planFound(bottleFound({ drug: 'Metformin', strength: '500 mg', prescriber: 'Dr. MIGUEL RUIZ', pharmacy: 'SUNBELT PHARMACY #212 (561) 555-0176' }), empty, opts);
const adds = ops.filter((o): o is Extract<PlanOp, { t: 'add' }> => o.t === 'add');
ok(adds.filter((o) => o.kind === 'contacts').length === 2, 'bottle: doctor and pharmacy added');
const med = adds.find((o) => o.kind === 'meds');
ok(med?.prescriber === 'Dr. Miguel Ruiz' && med?.pharmacy === 'Sunbelt Pharmacy #212', 'bottle: medicine linked to both');

// The same bottle when the medicine and doctor are saved: the doctor's name grows, the medicine gets links.
const saved = {
  ...empty,
  meds: [{ id: 'm1', title: 'Metformin', values: { name: 'Metformin' } }],
  contacts: [{ id: 'c1', title: 'Dr. M Ruiz', values: { name: 'Dr. M Ruiz', kind: 'doctor' } }],
};
const again = planFound(bottleFound({ drug: 'Metformin', prescriber: 'Dr. MIGUEL RUIZ', pharmacy: 'Sunbelt Pharmacy' }), saved, opts);
ok(again.some((o) => o.t === 'update' && o.id === 'c1' && o.values.name === 'Dr. Miguel Ruiz'), 'saved doctor renamed to the fuller name');
ok(again.some((o) => o.t === 'update' && o.id === 'm1' && o.prescriber && o.pharmacy), 'saved medicine linked');
ok(!again.some((o) => o.t === 'add' && o.kind === 'meds'), 'no second Metformin');

// A doctor first seen on a prescription, then on their signed note: the specialty is filled in.
const later = planFound([{ key: 'p', type: 'provider', name: 'Dr. Miguel Ruiz', detail: 'Endocrinology', on: true }], saved, opts);
ok(later.some((o) => o.t === 'update' && o.id === 'c1' && o.values.specialty === 'Endocrinology'), 'empty specialty filled from a later note');

// A note that says a saved medicine was stopped.
const stop = planFound(clinicalByRules('Plan: Stop metformin today.').map((f, i) => ({ ...f, key: String(i), on: true })), saved, opts);
ok(stop.some((o) => o.t === 'stop' && o.id === 'm1'), 'saved medicine marked stopped');

// A lab report: the lab and the ordering doctor.
const lab = labContacts('LABCORP', 'PATEL, ANITA');
ok(lab.some((f) => f.name === 'Dr. Anita Patel') && lab.some((f) => f.detail === 'lab'), 'lab report: lab and doctor');
ok(labContacts('Quest Diagnostics', 'RUIZ').every((f) => f.type !== 'provider' || f.detail === 'lab'), 'a last name alone is not a new doctor');

// A medicine started or kept under the problem its line opens with is for that problem; a stopped one never is.
const ap = clinicalByRules(
  'Dr. Anita Patel, MD\nASSESSMENT AND PLAN\n1. Hypertension. BP 148/92. Start losartan 50 mg daily.\n2. Dry cough for 3 months. Likely ACE inhibitor cough from lisinopril. Stop lisinopril.\nDM2 - A1c 8.2. Increase metformin to 1000 mg twice daily.\nHTN: continue amlodipine 5 mg\nRefill albuterol inhaler.',
);
const forOf = (n: string) => ap.find((x) => x.type === 'medication' && x.name === n)?.for;
ok(forOf('Losartan') === 'hypertension', 'started under "Hypertension." is for hypertension');
ok(forOf('Metformin') === 'type 2 diabetes', '"DM2 -" shorthand gives the reason');
ok(forOf('Amlodipine') === 'hypertension', '"HTN:" shorthand gives the reason');
ok(forOf('Lisinopril') === undefined, 'a medicine stopped under a symptom is not for it');
ok(forOf('Albuterol') === undefined, 'no reason where the note gives none');

// A doctor needs a person's name: "VA" on a medicine list is a place, not "Dr. Va".
const va = planFound([{ key: 'm', type: 'medication', name: 'Vitamin D', by: 'VA', on: true }], empty, opts);
ok(!va.some((o) => o.t === 'add' && o.kind === 'contacts'), 'initials alone never make a new doctor');
ok(personLike('Dr. Okafor') && personLike('PATEL, ANITA') && !personLike('RUIZ'), 'a titled surname or two names make a doctor; a bare surname does not');

// One condition said more or less fully is one row, named the fuller way; another condition is not merged.
ok(conditionMatch('Type 2 Diabetes', 'Diabetes') === 'more' && conditionMatch('Diabetes', 'Type 2 diabetes') === 'less', 'type 2 diabetes is the saved diabetes');
ok(conditionMatch('Heart failure with reduced ejection fraction', 'Heart Failure') === 'more', 'HFrEF is the saved heart failure');
ok(!conditionMatch('Gestational hypertension', 'Hypertension') && !conditionMatch('Type 1 diabetes', 'Type 2 diabetes') && !conditionMatch('Family history of diabetes', 'Diabetes'), 'different conditions stay apart');
const dm = planFound([{ key: 'c', type: 'condition', name: 'Type 2 Diabetes', on: true }], { ...empty, conditions: [{ id: 'k1', title: 'Diabetes', values: { label: 'Diabetes' } }] }, opts);
ok(dm.length === 1 && dm[0].t === 'update' && dm[0].values.label === 'Type 2 Diabetes', 'saved "Diabetes" renamed, not a second row');

// A medicine the note names is for the one condition there it treats; two such conditions give no reason.
const one = clinicalByRules('Provider: Anita Patel, MD\nReason for visit: asthma check\nCURRENT MEDICATIONS:\n- Albuterol 2 puffs as needed');
ok(one.find((x) => x.type === 'medication')?.for === 'asthma', 'albuterol in an asthma note is for asthma');
const two = clinicalByRules('Provider: Anita Patel, MD\nReason for visit: type 2 diabetes and hypertension follow-up\nCURRENT MEDICATIONS:\n- Losartan 50 mg daily');
ok(!two.find((x) => x.type === 'medication')?.for, 'losartan with diabetes and hypertension both named: no guess');

// Spanish: "me lo quitó" (took the old one away) is not "quit" for the new one; "me dio" starts it.
const es = clinicalByRules('La doctora me lo quitó y me dio losartán de 50 mg una vez al día.');
ok(es.find((x) => x.type === 'medication' && x.name === 'Losartan')?.status === 'active', 'losartán "me dio" is current, not stopped');
const es2 = clinicalByRules('Dejé el lisinopril y empecé losartán.');
ok(es2.find((x) => x.name === 'Lisinopril')?.status === 'stopped' && es2.find((x) => x.name === 'Losartan')?.status === 'active', 'dejé one, empecé the other');

console.log(bad ? `${bad} failed` : 'clinical rules: all passed');
process.exit(bad ? 1 : 0);
