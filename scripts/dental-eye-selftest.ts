/**
 * Teeth and eyes (src/lib/dental-eye.ts): what a visit saves, reading it back, due dates and reasons, a snapped
 * prescription or dental receipt, and "Your next step". Synthetic data only. Run: bun scripts/dental-eye-selftest.ts
 */
import { areaOf, cadence, careNoteForMed, QUICK, quickFrom, quickOf, cdtDone, dentalEyeFrom, dentalEyeLine, doneFromWords, lensNum, rxFromText, rxText, visitPlan, type Context } from '../src/lib/dental-eye';
import { buildSteps } from '../src/lib/next-steps/build';
import { NO_FACTS } from '../src/lib/next-steps/links';
import { buildPoints } from '../src/lib/graph/points';
import { approvedPoints, buildEdges } from '../src/lib/graph/links';
import { checkGraph } from '../src/lib/graph/integrity';
import { APPROVED_LINKS, DRUG_GROUPS, TOPICS } from '../src/data/approved-links';

let pass = 0;
let fail = 0;
const ok = (c: unknown, what: string) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL', what);
  }
};
const eq = (a: unknown, b: unknown, what: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const ctx = (o: Partial<Context> = {}): Context => ({ today: '2026-12-17', age: 40, conditions: [], meds: [], ...o });
const row = (title: string, values: Record<string, string>, at = 1) => ({ id: `${title}-${at}`, title, values, createdAt: at });

// ---- A visit becomes records ----
const p = visitPlan({ area: 'dental', on: '2026-06-03', done: ['cleaning', 'xrays', 'filling'], doctor: 'Dr. Sample Smile', found: '1 small cavity', where: 'tooth 14' }, 182);
eq(p.visit.summary, 'Dental visit: cleaning, X-rays, filling', 'dental summary');
eq(p.visit.tests, 'X-rays', 'X-rays are a test');
eq(p.visit.follow_up_on, '2026-12-02', 'next cleaning in about 6 months');
eq(p.procedures.map((x) => x.name), ['Dental filling'], 'a filling is a procedure');
eq(p.procedures[0].notes, 'tooth 14', 'which tooth kept');
eq(p.vitals.length, 0, 'no readings for a dental visit');
const e = visitPlan({ area: 'eye', on: '2026-05-01', done: ['exam', 'glasses_rx', 'pressure'], rx: { kind: 'glasses', right: { sph: -2.25, cyl: -0.5, axis: 180 }, left: { sph: -2, add: 2 } }, pressure: { right: 16, left: 17 } }, 365);
eq(e.visit.summary, 'Eye exam: glasses prescription, eye pressure check', 'eye summary');
eq(e.vitals.map((v) => `${v.name}=${v.value_text}`), ['Glasses prescription (right eye)=-2.25 -0.50 x 180', 'Glasses prescription (left eye)=-2.00 add +2.00', 'Eye pressure (right eye)=16', 'Eye pressure (left eye)=17'], 'prescription and pressure are readings');
eq(e.visit.follow_up_on, '2027-05-01', 'next eye exam in a year when yearly');
eq(visitPlan({ area: 'dental', on: '2025', done: ['cleaning'] }, 182).visit.visited_on, '2025', 'a year alone is kept as typed');
eq(visitPlan({ area: 'dental', on: '2026-06-03', done: ['cleaning'], next: '2026-09-03' }, 182).visit.follow_up_on, '2026-09-03', 'what the dentist said wins');
eq(visitPlan({ area: 'eye', on: '2026-05-01', done: [], pressure: { right: 99 } }, 730).vitals.length, 0, 'an impossible eye pressure is not saved');

// ---- Lens numbers ----
eq(lensNum('-2.25'), -2.25, 'lens -2.25');
eq(lensNum('−1,5'), -1.5, 'unicode minus and comma');
eq(lensNum('pl'), 0, 'plano');
eq(lensNum('-2.3'), -2.25, 'rounded to 0.25');
eq(lensNum('45'), undefined, 'too big');
eq(rxText({ sph: 0, cyl: -0.75, axis: 90 }), 'plano -0.75 x 90', 'plano with astigmatism');

// ---- Which visits are teeth or eyes ----
eq(areaOf('Dental visit: cleaning'), 'dental', 'own prefix');
eq(areaOf('Eye exam: dilated'), 'eye', 'own eye prefix');
eq(areaOf('Saw the dentist, two cavities'), 'dental', 'chat words');
eq(areaOf('Limpieza con el dentista'), 'dental', 'Spanish');
eq(areaOf('Optometrist, new glasses prescription'), 'eye', 'optometrist');
eq(areaOf('Annual physical with Dr. Daniel'), null, 'Daniel is not a dentist');
eq(areaOf('Follow-up for blood pressure'), null, 'a doctor visit is neither');
eq(areaOf('Dance class'), null, 'dance');
eq(areaOf(''), null, 'empty');

// ---- How often ----
eq(cadence('dental', ctx()).every, 182, 'dental every 6 months');
eq(cadence('eye', ctx()).every, 730, 'eyes every 2 years');
eq(cadence('eye', ctx({ conditions: ['Type 2 diabetes'] })), { every: 365, because: ['becDiabetesEyes'] }, 'diabetes: yearly eye exam');
eq(cadence('eye', ctx({ age: 70 })).because, ['becAge'], '65 and up: yearly');
eq(cadence('eye', ctx({ wears: 'contacts' })).because, ['becContacts'], 'contacts: yearly');
eq(cadence('eye', ctx({ meds: ['Hydroxychloroquine 200 mg'] })).because, ['becHcq'], 'hydroxychloroquine: yearly');
eq(cadence('dental', ctx({ conditions: ['Type 2 diabetes'], smokes: true })).because, ['becDiabetesGums', 'becSmokeGums'], 'gum reasons');

// ---- Reading back ----
const visits = [
  row('Dental visit: cleaning, X-rays', { visited_on: '2026-03-01', doctor: 'Dr. Sample Smile', follow_up_on: '2026-08-30' }, 2),
  row('Dental visit: cleaning', { visited_on: '2025-09-01' }, 1),
  row('Eye exam: dilated eye exam', { visited_on: '2024-11-01' }, 3),
  row('Annual physical', { visited_on: '2026-12-01' }, 4),
];
const vitals = [
  row('Glasses prescription (right eye)', { name: 'Glasses prescription (right eye)', value_text: '-2.25 -0.50 x 180', measured_on: '2024-11-01' }),
  row('Glasses prescription (left eye)', { name: 'Glasses prescription (left eye)', value_text: '-2.00', measured_on: '2024-11-01' }),
  row('Glasses prescription (right eye)', { name: 'Glasses prescription (right eye)', value_text: '-1.75', measured_on: '2022-10-01' }),
];
const de = dentalEyeFrom(visits, [], vitals, ctx({ conditions: ['Type 2 diabetes'], meds: ['Eliquis 5 mg', 'Alendronate 70 mg'] }));
eq(de.dental.last?.on, '2026-03-01', 'newest dental visit');
eq(de.dental.last?.what, 'cleaning, X-rays', 'what was done, without the prefix');
eq(de.dental.nextOn, '2026-08-30', 'the date the dentist gave');
ok(de.dental.due, 'dental due after the next date passed');
eq(de.eye.last?.on, '2024-11-01', 'eye exam');
ok(de.eye.due, 'diabetes: eye exam due after a year');
eq(de.eye.glasses, { right: '-2.25 -0.50 x 180', left: '-2.00', on: '2024-11-01' }, 'newest prescription both eyes');
eq(de.tell.map((x) => x.key), ['tellBlood', 'tellBone'], 'blood thinner and bone medicine: tell the dentist');
ok(/last dental visit 2026-03-01/.test(dentalEyeLine(de)) && /glasses prescription 2024-11-01/.test(dentalEyeLine(de)), 'AI line');
const none = dentalEyeFrom([], [], [], ctx());
ok(none.dental.due && none.eye.due && !none.dental.last, 'never seen: due, no last');
ok(!dentalEyeFrom([], [], [], ctx({ age: 12 })).dental.due, 'a child is not told "due" with nothing saved');
const fresh = dentalEyeFrom([row('Dental visit: cleaning', { visited_on: '2026-11-01' })], [], [], ctx());
ok(!fresh.dental.due && fresh.dental.nextOn === '2027-05-02', 'recent cleaning: not due');
const proc = dentalEyeFrom([], [row('Cataract surgery', { done_on: '2026-02-01' })], [], ctx());
eq(proc.eye.last?.what, 'Cataract surgery', 'a procedure alone counts as the last eye visit');

// ---- Medicines to mention ----
eq(careNoteForMed('Warfarin 5 mg'), { area: 'dental', key: 'tellBlood' }, 'warfarin');
eq(careNoteForMed('Plaquenil'), { area: 'eye', key: 'tellHcq' }, 'plaquenil');
eq(careNoteForMed('Metformin 500 mg'), null, 'metformin');
eq(careNoteForMed('Truvada'), null, 'a private medicine is never named');

// ---- Snapped papers ----
eq(cdtDone('D0120 Periodic oral eval  D1110 Prophylaxis adult  D0274 Bitewings four films  D2391 Resin one surface').sort(), ['cleaning', 'exam', 'filling', 'xrays'], 'CDT codes');
eq(cdtDone('D2740 crown porcelain; D3330 molar root canal').sort(), ['crown', 'root_canal'], 'crown and root canal codes');
eq(doneFromWords('dental', 'Adult cleaning and x-rays').sort(), ['cleaning', 'xrays'], 'dental words');
eq(doneFromWords('eye', 'Dilated exam, refraction, IOP').sort(), ['dilated', 'exam', 'pressure'], 'eye words');
eq(rxFromText('OD -2.25 -0.50 x 180   OS -2.00 -0.75 x 175 ADD +2.00'), { right: { sph: -2.25, cyl: -0.5, axis: 180 }, left: { sph: -2, cyl: -0.75, axis: 175, add: 2 } }, 'printed prescription');
eq(rxFromText('OD: PL  OS: +1.25'), { right: { sph: 0 }, left: { sph: 1.25 } }, 'plano and plus');

// ---- Your next step ----
const base = { ...NO_FACTS, today: '2026-12-17', empty: false, doctors: [{ id: 'd1', name: 'Dr. Sample', isPrimary: true }], hasLabs: true, hasMeds: true, lastVisitOn: '2026-12-01', lastBp: '2026-12-01', hasWeight: true, age: 40 };
const steps = buildSteps({ ...base, dentalEye: { dentalDue: true, dentalLast: '2026-03-01', eyeDue: true, eyeLast: '2024-11-01', eyeBecause: 'With diabetes, a yearly dilated eye exam can catch eye damage early.', tell: [{ med: 'Eliquis 5 mg', key: 'tellBlood' }] } });
ok(steps.some((s) => s.id === 'care:dental' && s.vars.date === '2026-03-01'), 'dental step with the last date');
ok(steps.some((s) => s.id === 'care:eye' && s.impact === 3), 'eye step, higher with a reason');
ok(steps.some((s) => s.id === 'care:tell:tellBlood' && s.vars.med === 'Eliquis'), 'tell the dentist about a blood thinner');
ok(!buildSteps({ ...base, dentalEye: { dentalDue: false, eyeDue: false, eyeBecause: '', tell: [] } }).some((s) => /dental|eye/.test(s.id)), 'nothing when not due');
ok(!buildSteps({ ...base, age: 10, dentalEye: { dentalDue: true, eyeDue: true, eyeBecause: '', tell: [] } }).some((s) => /dental|eye/.test(s.id)), 'children: not from here');

// ---- graph: teeth and eyes are linked, not loose points ----
{
  const P = 'p1';
  const row = (o: Record<string, unknown>) => ({ person_id: P, created_at: 1, updated_at: 1, deleted_at: null, status: 'confirmed', ...o });
  const snap = {
    people: [{ id: P, name: 'Test', created_at: 1, updated_at: 1 }],
    care_contacts: [row({ id: 'c1', name: 'Dr. Smile Dental', kind: 'doctor', role: 'dentist', specialty: 'General dentistry' }), row({ id: 'c2', name: 'Bright Eye Care', kind: 'clinic', role: 'eye' })],
    visit_summaries: [
      row({ id: 'v1', summary: 'Dental visit: cleaning, filling', doctor: 'Dr. Smile Dental', visited_on: '2026-11-02' }),
      row({ id: 'v2', summary: 'Eye exam: glasses prescription', doctor: 'Bright Eye Care', visited_on: '2026-10-05' }),
    ],
    procedures: [row({ id: 'pr1', name: 'Dental filling', done_on: '2026-11-02', facility: 'Dr. Smile Dental', kind: 'procedure' })],
    vitals: [row({ id: 'vt1', name: 'Glasses prescription, right eye', value_text: '-2.25 -0.50 x 180', measured_on: '2026-10-05' }), row({ id: 'vt2', name: 'Eye pressure, right eye', value_text: '15', unit: 'mmHg', measured_on: '2026-10-05' })],
    contact_events: [row({ id: 'e1', kind: 'visit', at: '2026-12-01', reason: 'knee pain', location: 'Main St clinic', state: 'scheduled' })],
  } as any;
  const pts = buildPoints(snap);
  const edges = buildEdges(snap, [...pts, ...approvedPoints()]);
  const has = (a: string, rel: string, b: string) => edges.some((e) => e.a === a && e.rel === rel && e.b === b);
  ok(has('visit_summaries:v1', 'about', 'topic:teeth'), 'dental visit is about teeth and gums');
  ok(has('visit_summaries:v2', 'about', 'topic:eyes'), 'eye exam is about eyes and vision');
  ok(has('procedures:pr1', 'from visit', 'visit_summaries:v1'), 'the filling links to its dental visit');
  ok(has('procedures:pr1', 'done by', 'care_contacts:c1'), 'the filling links to the dentist who did it');
  ok(has('vitals:vt1', 'from visit', 'visit_summaries:v2'), 'the glasses prescription links to its eye exam');
  ok(has('vitals:vt2', 'from visit', 'visit_summaries:v2') && has('vitals:vt2', 'about', 'topic:eyes'), 'eye pressure links to its exam and to eyes');
  ok(!has('vitals:vt1', 'from visit', 'visit_summaries:v1'), 'a reading never links to the other area\'s visit');
  ok(has('visit_summaries:v1', 'with', 'care_contacts:c1'), 'the visit links to the dentist by name');
  const bad = checkGraph(snap, pts, edges, '2026-12-17').issues.filter((i: any) => i.type === 'bad_link');
  ok(bad.length === 0, `no link breaks the link rules (${bad.map((i: any) => i.why).join('; ')})`);
  const text = (ref: string) => { const p = pts.find((x) => x.ref === ref); return `${p?.label ?? ''} ${p?.text ?? ''}`; };
  ok(/done by Dr\. Smile Dental/.test(text('procedures:pr1')), 'who did the filling is in its text');
  ok(/General dentistry/.test(text('care_contacts:c1')) && /dentist/.test(text('care_contacts:c1')), "the dentist's specialty is in its text");
  ok(/for knee pain/.test(text('contact_events:e1')) && /scheduled/.test(text('contact_events:e1')), "a visit's reason and state are in its text");
  // Approved teeth and eyes facts: each names a source and points at things that exist.
  const ids = new Set([...TOPICS.map((t) => `topic:${t.id}`), ...DRUG_GROUPS.map((d) => `drug:${d.id}`)]);
  const mf = APPROVED_LINKS.filter((l) => l.rel === 'matters for');
  ok(mf.length >= 6 && mf.every((l) => ids.has(l.a) && ids.has(l.b) && l.source.trim().length > 3), 'every "matters for" fact has real ends and a source');
  ok(!mf.some((l) => /\b(stop|switch|quit)\b/i.test(l.note)), 'no "matters for" note says to stop or switch a medicine');
}

// Quick questions: each answer's words read back as that answer; bleeding gums bring the dental visit sooner.
{
  const all = Object.entries(QUICK).flatMap(([tag, q]) => Object.entries(q.options).map(([o, w]) => ({ tag, o, w })));
  ok(all.every((x) => quickOf(x.w)?.tag === x.tag && quickOf(x.w)?.option === x.o), 'every quick answer reads back as itself');
  ok(new Set(all.map((x) => x.w)).size === all.length, 'no two quick answers share words');
  const q = quickFrom(['Wears dentures', 'Gums bleed when brushing or flossing', 'something else']);
  ok(q['tooth:missing'] === 'dentures' && q['tooth:gums'] === 'bleed' && !q['tooth:wisdom'], 'answers found among other facts');
  ok(cadence('dental', { today: '2026-12-17', conditions: [], meds: [], quick: q }).because.includes('becGumsBleed'), 'bleeding gums is a reason to see the dentist');
  const d = dentalEyeFrom([], [], [], { today: '2026-12-17', conditions: [], meds: [], quick: q });
  ok(/wears dentures/.test(dentalEyeLine(d)) && /gums bleed/.test(dentalEyeLine(d)), 'the AI line says the answers');
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
