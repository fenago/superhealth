/**
 * Graph gaps G4, G5, G6, G7, G15, G16 (docs/architecture/graph-coverage.md): the pure helpers that turn the lab-day
 * plan, visit summaries, visit questions, "where to go", the stroke check and the emergency card into record rows.
 * Run: bun scripts/graph-gaps-visits-selftest.ts
 */
import {
  closeTags,
  coverageKindOf,
  fastingNote,
  followUpsDated,
  iceFactText,
  iceFactValue,
  iceFieldOf,
  iceSettings,
  iceTags,
  isoBirth,
  knownDoctor,
  labDayAt,
  labDayCovered,
  labDayOrder,
  labDayRef,
  parseLabDayRef,
  planStillAhead,
  questionFacts,
  questionsByEvent,
  rowToSaved,
  sameVisit,
  splitDoctor,
  strokeCheckRecord,
  triageFact,
  triageFresh,
  triageTags,
  triageVisitEvent,
  visitInput,
  ymd,
} from '@/lib/care-rows';

let fails = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};
const DAY = 86_400_000;

// ---- G4 lab day ----
const plan = { tests: ['a1c', 'lipid'], lab: 'jason', place: null, date: '2026-12-20', time: '08:30', source: 'plan' as const };
const ref = labDayRef(plan);
const back = parseLabDayRef(ref);
check('lab-day ref round trip', JSON.stringify(back) === JSON.stringify({ tests: ['a1c', 'lipid'], lab: 'jason', source: 'plan', time: '08:30' }), back);
check('lab-day ref: no time, no lab', JSON.stringify(parseLabDayRef(labDayRef({ ...plan, lab: null, time: null, source: 'manual' }))) === JSON.stringify({ tests: ['a1c', 'lipid'], lab: null, source: 'manual', time: null }));
check('lab-day ref: other refs ignored', parseLabDayRef('doc:abc') === null && parseLabDayRef(null) === null && parseLabDayRef('lab-day:|x|manual|') === null);
const order = labDayOrder(plan, (id) => ({ a1c: 'Hemoglobin A1c', lipid: 'Cholesterol panel' })[id] ?? id, 'Jason Health', '2026-12-15');
check('order: kind lab, open, due the plan day', order.kind === 'lab' && order.state === 'open' && order.due_by === '2026-12-20' && order.ordered_on === '2026-12-15', order);
check('order: what = test names, to the lab', order.what === 'Hemoglobin A1c, Cholesterol panel' && order.to_text === 'Jason Health' && order.source_detail === 'lab-day' && order.source_ref === ref, order);
const at = new Date(labDayAt('2026-12-20', '08:30'));
check('draw time is local 8:30', at.getHours() === 8 && at.getMinutes() === 30 && ymd(at.getTime()) === '2026-12-20', at.toString());
check('draw without time is noon', new Date(labDayAt('2026-12-20', null)).getHours() === 12);
check('fasting note', fastingNote(9).includes('9 hours') && fastingNote(0) === 'No fasting needed');
check('copy plan today or later', planStillAhead('2026-12-15', '2026-12-15') && planStillAhead('2027-01-02', '2026-12-15'));
check('no copy of a past plan', !planStillAhead('2026-12-14', '2026-12-15') && !planStillAhead('', '2026-12-15') && !planStillAhead('soon', '2026-12-15'));
check('result closes: A1c report', labDayCovered(['a1c'], ['Hemoglobin A1c']));
check('result closes: lipid by LDL', labDayCovered(['a1c', 'lipid'], ['LDL Cholesterol Calc', 'HDL']));
check('result closes: CBC, not by A1c', labDayCovered(['cbc'], ['Hemoglobin']) && !labDayCovered(['cbc'], ['Hemoglobin A1c']));
check('unrelated report does not close', !labDayCovered(['tsh', 'vitd'], ['Glucose', 'Sodium']));

// ---- G5 visit summaries ----
const t0 = new Date(2026, 11, 1, 10).getTime();
const saved = {
  date: t0,
  summary: {
    plain: 'Blood pressure is a bit high.',
    diagnosis: ['High blood pressure'],
    medicines: [{ name: 'Lisinopril', change: 'new', how: '10 mg daily' }],
    tests: ['A1c', 'Lipid panel'],
    follow_up: [{ what: 'Recheck BP', when_days: 14 }, { what: 'Eye exam' }, { what: 'Call with results', when_days: 3 }],
    warning_signs: ['Chest pain'],
    questions_left: ['Can I take it at night?'],
  },
};
const fus = followUpsDated(t0, saved.summary);
check('follow-ups dated, soonest first, undated last', fus.map((f) => f.date).join() === '2026-12-04,2026-12-15,' && fus[2].what === 'Eye exam', fus);
const vi = visitInput(saved, 'transcript words', { watch: 'Watch for', ask: 'Questions to ask' });
check('visit: day, found, tests, med changes', vi.visitedOn === '2026-12-01' && vi.found[0] === 'High blood pressure' && vi.tests.length === 2 && vi.medChanges[0].how === '10 mg daily', vi);
check('visit: first follow-up + the rest as orders', vi.followUp?.what === 'Call with results' && vi.followUp?.date === '2026-12-04' && vi.moreFollowUps.length === 2, vi);
check('visit summary keeps warning signs and questions', vi.summary.startsWith('Blood pressure is a bit high.') && vi.summary.includes('Watch for:\n- Chest pain') && vi.summary.includes('Can I take it at night?'), vi.summary);
check('visit: no plain words → reason and diagnosis', visitInput({ date: t0, summary: { reason: 'Cough', diagnosis: ['Cold'] } }, '', { watch: 'W', ask: 'A' }).summary === 'Cough. Cold');
check('visit: empty summary still saves', visitInput({ date: t0, summary: {} }, '', { watch: 'W', ask: 'A' }).summary === '—');
const row = { visited_on: '2026-12-01', created_at: 5, summary: vi.summary };
const listed = rowToSaved(row);
check('row back to the screen list', listed.summary.plain === 'Blood pressure is a bit high.' && ymd(listed.date) === '2026-12-01', listed);
check('same visit is not copied twice', sameVisit(row, vi) && !sameVisit({ ...row, visited_on: '2026-12-02' }, vi));

// ---- G6 visit questions ----
const start = Date.UTC(2026, 11, 20, 15);
const qf = questionFacts('evt42', ['Ask about cost', ' ', 'Bring: list'], start);
check('questions → care facts linked to the event', qf.length === 2 && qf.every((f) => f.kind === 'care' && f.promise === 'doctor' && f.source_ref === 'visit-q:evt42' && f.expires_at === start + DAY), qf);
check('hand-typed visit: no event time, no expiry from it', questionFacts('manual', ['Q'], null)[0].expires_at === null);
const byEvent = questionsByEvent([
  { text: 'Second', source_ref: 'visit-q:evt42', created_at: 2 },
  { text: 'First', source_ref: 'visit-q:evt42', created_at: 1 },
  { text: 'Other fact', source_ref: 'chat:1', created_at: 3 },
  { text: 'Mine', source_ref: 'visit-q:manual', created_at: 4 },
]);
check('facts back into lists by event, in order', JSON.stringify(byEvent) === JSON.stringify({ evt42: ['First', 'Second'], manual: ['Mine'] }), byEvent);

// ---- G7 where to go ----
const tf = triageFact('cold', 'A cold', 'urgent', t0);
check('triage fact text and day', tf.text === 'Asked where to go for a cold: urgent care' && tf.happened_on === '2026-12-01' && tf.source_detail === 'triage', tf);
check('nearby search fact', triageFact('nearby', null, 'tele', t0).text === 'Looked for care nearby: a video visit');
const tg = triageTags(tf.tags);
check('tags → place and problem, open', tg.place === 'urgent' && tg.problem === 'cold' && !tg.closed && tg.outcome === null, tg);
const closed = triageTags(closeTags(tf.tags, 'went'));
check('closed with an outcome', closed.closed && closed.outcome === 'went' && closed.place === 'urgent', closed);
check('closing twice keeps one outcome', triageTags(closeTags(closeTags(tf.tags, 'went'), 'better')).outcome === 'better');
check('copy closed answer', triageTags(triageFact('cold', 'A cold', 'urgent', t0, true).tags).closed);
check('bad tags are empty', triageTags('nope').place === null);
const ev = triageVisitEvent('urgent', t0, 85.5, 'A cold');
check('"I went" → a visit with cost', ev.kind === 'visit' && ev.kind_detail === 'urgent_care' && ev.cost_cents === 8550 && ev.state === 'done', ev);
check('"I went" to the ER → er; video → telehealth', triageVisitEvent('er', t0, null, null).kind === 'er' && triageVisitEvent('tele', t0, null, null).kind === 'telehealth' && triageVisitEvent('tele', t0, null, null).cost_cents === null);
check('copy if under 7 days', triageFresh(t0, t0 + 6 * DAY) && !triageFresh(t0, t0 + 8 * DAY) && !triageFresh(null, t0));

// ---- G16 stroke check ----
const clock = () => '9:15 AM';
const call = strokeCheckRecord({ signs: ['face', 'speech'], answered: true, called911: true, lastWell: t0, now: t0 + 60_000, clock });
check('911 called → contact_events er', call?.table === 'contact_events' && call.row.kind === 'er' && call.row.notes.includes('signs: face, speech') && call.row.notes.includes('last known well 9:15 AM'), call);
const calm = strokeCheckRecord({ signs: [], answered: true, called911: false, lastWell: null, now: t0, clock });
check('no call → loose fact', calm?.table === 'loose_facts' && calm.row.text === 'Stroke check (FAST): no signs found' && calm.row.happened_on === '2026-12-01', calm);
check('911 without answers is still recorded', strokeCheckRecord({ signs: [], answered: false, called911: true, lastWell: null, now: t0 })?.table === 'contact_events');
check('opened and left → nothing', strokeCheckRecord({ signs: [], answered: false, called911: false, lastWell: t0, now: t0 }) === null);

// ---- G15 emergency card ----
check('ice tags round trip', iceFieldOf(iceTags('devices')) === 'devices' && iceFieldOf('["x"]') === null && iceFieldOf(null) === null);
check('ice fact text round trip', iceFactValue('devices', iceFactText('devices', ' Pacemaker ')) === 'Pacemaker' && iceFactText('devices', 'Pacemaker').startsWith('Implanted device'));
check('coverage kinds', coverageKindOf('Florida Medicaid') === 'medicaid' && coverageKindOf('Medicare Part B') === 'medicare' && coverageKindOf('VA health care') === 'va' && coverageKindOf('Aetna PPO') === 'other' && coverageKindOf('none') === 'none');
const sd = splitDoctor('Dr. Ana Lee 305-555-1234');
check('doctor name and phone', sd.name === 'Dr. Ana Lee' && sd.phone === '305-555-1234', sd);
check('doctor without phone', JSON.stringify(splitDoctor('Dr Ruiz')) === JSON.stringify({ name: 'Dr Ruiz', phone: null }));
check('known doctor by name or phone', knownDoctor('Dr. Ana Lee 305-555-1234', [{ name: 'Ana Lee', phone: null }]) && knownDoctor('Lee clinic 305 555 1234', [{ name: 'X', phone: '(305) 555-1234' }]));
check('new doctor is not known', !knownDoctor('Dr Ruiz', [{ name: 'Ana Lee', phone: '3055551234' }]));
check('birth dates', isoBirth('1950-03-04') === '1950-03-04' && isoBirth('3/4/1950') === '1950-03-04' && isoBirth('1950') === '1950' && isoBirth('March 1950') === null && isoBirth('13/40/1950') === null);
check('blob keeps only settings', JSON.stringify(iceSettings({ name: 'Ana', language: 'Spanish', showOnLock: true, devices: 'Pacemaker', insurance: 'Medicaid' } as never)) === JSON.stringify({ name: 'Ana', language: 'Spanish', showOnLock: true }));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
