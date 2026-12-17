// Quiet links on medicines, results, readings and the rest (src/lib/next-steps/links.ts), on made-up people only.
// Run: bun scripts/row-links-selftest.ts
import { CATALOGS, translate } from '@/i18n';
import { buildSteps } from '@/lib/next-steps/build';
import { linksFor, MAX_ASKS, NO_FACTS, pickLinks, subjectOf, type LinkContext, type RowLink, type Subject } from '@/lib/next-steps/links';
import { MATERIAL } from '@/lib/icons';
import type { LogEntry, StepEventName, StepFacts } from '@/lib/next-steps/types';
import type { YouRow } from '@/lib/you';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? void pass++ : (fail++, console.log('FAIL', m)));
const DAY = 86_400_000;
const today = '2026-12-16';
const now = new Date(2026, 11, 16, 12).getTime();
const back = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) - d * DAY).toISOString().slice(0, 10);

const facts: StepFacts = {
  ...NO_FACTS, today, empty: false, age: 58, lastBp: back(5), lastVisitOn: back(200),
  doctors: [{ id: 'doc1', name: 'Dr. Rosa Made-Up', isPrimary: true }],
  labsOut: [{ key: 'ldl', name: 'LDL Cholesterol', date: back(40) }],
  labsDue: [{ part: 'a1c', name: 'A1c', because: '', seller: 'Jason Health', price: 33, route: '/tools/lab-tests?test=a1c', overdue: false }],
  refills: [{ id: 'rx1', medId: 'm1', name: 'Losartan 50 mg', daysLeft: 3, filled: '1' }],
  prices: [{ id: 'm1', name: 'Losartan 50 mg' }, { id: 'm2', name: 'Rosuvastatin 10 mg', mine: 4200, low: { seller: 'Example Pharmacy', cents: 900, on: back(5) } }],
};
const ctx = (f: StepFacts = facts, log: LogEntry[] = [], o: Partial<LinkContext> = {}): LinkContext => ({ facts: f, steps: buildSteps(f), log, now, ...o });
const med = (id: string, name: string, o = {}): Subject => ({ kind: 'med', id, ids: [id], name, sensitive: false, dose: true, times: true, start: true, ...o });
const lab = (id: string, test: string, date: string | null, o = {}): Subject => ({ kind: 'lab', id, test, date, sensitive: false, askDate: { ask: 'observed_on' }, ...o }) as Subject;
const read = (id: string, name: string, value: string, date: string, o = {}): Subject => ({ kind: 'reading', id, name, value, date, newest: true, ...o }) as Subject;
const top = (s: Subject, x = ctx()) => pickLinks([s], x).get(s.id)?.top ?? null;
const what = (l: RowLink | null) => l?.id.split(':').pop() ?? null;
let n = 0;
const ev = (l: Pick<RowLink, 'id' | 'promise' | 'source' | 'sig'>, event: StepEventName, daysAgo = 0): LogEntry => ({ id: `e${n++}`, stepId: l.id, promise: l.promise, source: l.source, sig: l.sig, event, surface: 'row', at: now - daysAgo * DAY });

const row = (kind: YouRow['kind'], values: Record<string, string>, o: Partial<YouRow> = {}): YouRow => ({ id: `${kind}${n++}`, kind, title: Object.values(values)[0] ?? '', sub: null, source: 'typed', sourceRef: null, status: 'confirmed', createdAt: now, values, ids: ['x'], sources: ['typed'], thumb: null, ...o }) as YouRow;

// ---- Medicines.
ok(what(top(med('m1', 'Losartan 50 mg'))) === 'refill', 'running out comes first');
const save = top(med('m2', 'Rosuvastatin 10 mg'))!;
ok(what(save) === 'save' && translate(save.label, 'en', save.vars) === '$33 less at Example Pharmacy', 'a saving names the amount and the store');
ok(what(top(med('m9', 'Zinc'))) === null, 'nothing to say: nothing shown');
ok(what(top(med('m9', 'Zinc', { times: false }))) === 'times', 'not asked yet when it is taken');
const priv = linksFor(med('m8', 'Biktarvy', { sensitive: true, times: false, dose: false, start: false }), ctx());
ok(priv.length === 3 && priv.every((l) => !('route' in l.go)), 'a private medicine only fills in its own row, never named to another screen');

// ---- Lab results.
ok(what(top(lab('l1', 'ldl', back(40)))) === 'talk' && (top(lab('l1', 'ldl', back(40)))!.go as { route: string }).route === '/you/doctor/doc1', 'out of range: their own doctor');
ok(what(top(lab('l9', 'hgb', back(20), { off: true }))) === 'talk' && what(top(lab('l9', 'hgb', back(300), { off: true }))) === 'again', 'a typed result outside the range counts too; after a visit, the price of testing again');
ok((subjectOf(row('labs', { test_key: 'LDL', observed_on: back(3) })) as { test: string }).test === 'ldl', 'a typed name finds its test');
ok(what(top(lab('l0', 'ldl', back(400)))) === null, 'an older result of the same test stays quiet');
ok(what(top(lab('l2', 'a1c', back(300)))) === 'due', 'due by the care rules');
ok(what(top(lab('l3', 'hgb', back(20)))) === null, 'a normal result stays quiet');
ok(what(top(lab('l4', 'hgb', null))) === 'labDate' || what(top(lab('l4', 'hgb', null))) === 'date', 'no date: add it');
ok(linksFor(lab('l5', 'sti', back(20), { sensitive: true }), ctx()).length === 0, 'private result: nothing');
ok(linksFor(lab('l1', 'ldl', back(40)), ctx({ ...facts, labsOut: [{ key: 'k', name: 'Potassium', date: back(1), urgent: true }] })).length === 0, 'nothing beside an urgent result');

// ---- Readings.
ok(what(top(read('v1', 'Blood pressure (camera estimate)', '134/86', today))) === 'cuff', 'a camera estimate: check with a cuff');
ok(what(top(read('v2', 'Heart rate', '72', back(40)))) === 'again', 'an old pulse: check again');
ok(what(top(read('v2', 'Heart rate', '72', back(40), { newest: false }))) === null, 'only the newest one asks');
ok(what(top(read('v3', 'Blood pressure', '148/94', today))) === 'share', 'above the usual range: show the doctor');
ok(linksFor(read('v4', 'Blood pressure', '190/124', today), ctx()).length === 0, 'an emergency number has no small links');
ok(what(top(read('v5', 'Weight', '180', today), ctx({ ...facts, hasHeight: false }))) === 'height', 'weight without a height');
ok(what(top(read('v6', 'Heart rate', '72', today, { fresh: true }))) === 'all', 'a good number: see them all');

// ---- Filling in what is missing.
for (const [kind, v, field] of [['allergies', { substance: 'Penicillin' }, 'reaction'], ['conditions', { label: 'Asthma' }, 'since'], ['procedures', { name: 'Knee surgery' }, 'done_on'], ['vaccines', { name: 'Flu' }, 'given_on'], ['visits', { summary: 'Checkup', visited_on: back(5) }, 'doctor']] as const) {
  const s = subjectOf(row(kind, v))!;
  ok((top(s)?.go as { ask?: string })?.ask === field, `${kind}: asks for ${field}`);
  ok(!top(subjectOf(row(kind, { ...v, [field]: 'x' })) ?? med('none', 'Zinc')), `${kind}: nothing once it is there`);
}
ok(subjectOf(row('conditions', { label: 'Asthma' }, { unconfirmed: true })) === null && subjectOf(row('meds', { raw_text: 'Old pill' }, { stoppedOn: back(9) })) === null, 'nothing asked about an unconfirmed condition or a stopped medicine');
ok(what(top({ kind: 'contact', id: 'c1', phone: false })) === 'phone', 'a doctor without a phone number');
ok(what(top({ kind: 'visit', id: 'w1', doctor: true, date: true, followUp: `Recheck, ${back(-7)}` })) === 'prep' && top({ kind: 'visit', id: 'w1', doctor: true, date: true, followUp: `Recheck, ${back(-60)}` }) === null, 'questions only when the visit is near');

// ---- The limits that keep it quiet.
const many = Array.from({ length: 12 }, (_, i) => med(`q${i}`, `Pill ${i}`, { times: false }));
const page = [...pickLinks([...many, med('m1', 'Losartan 50 mg')], ctx()).values()];
ok(page.filter((p) => p.top?.gap).length === MAX_ASKS && what(page[12].top) === 'refill', `at most ${MAX_ASKS} rows ask for something; a refill still shows`);
ok(page.every((p) => p.top || p.more.length), 'the rest stays behind More');
ok(top(med('m2', 'Rosuvastatin 10 mg'), ctx(facts, [1, 2, 3].map((d) => ev(save, 'shown', d)))) === null, 'three days without a tap: it rests');
ok(what(top(med('m2', 'Rosuvastatin 10 mg'), ctx(facts, [1, 2].map((d) => ev(save, 'shown', d))))) === 'save', 'not after two');
const no = pickLinks([med('m2', 'Rosuvastatin 10 mg')], ctx(facts, [ev(save, 'not_for_me', 1)])).get('m2')!;
ok(no.top === null && no.more.some((l) => l.id === save.id), '"Don’t suggest" quiets it, and it is still under More');
ok(top(med('m2', 'Rosuvastatin 10 mg'), ctx(facts, [ev(save.step!, 'not_for_me', 1)])) === null, 'answered on Home: answered here');
ok(what(top(med('m2', 'Rosuvastatin 10 mg'), ctx(facts, [1, 2, 3].map((d) => ev(save.step!, 'shown', d))))) === 'save', 'seeing Home’s card does not use up this one');
const urgent = ctx(facts, [], { urgent: true });
ok(top(med('m2', 'Rosuvastatin 10 mg'), urgent) === null && what(top(med('m9', 'Zinc', { times: false }), urgent)) === 'times', 'a very high blood pressure this week: no offers, rows can still be filled in');
ok(what(top(med('m9', 'Zinc', { times: false }), { facts: { ...NO_FACTS, today }, steps: buildSteps(NO_FACTS), log: [], now })) === 'times', 'record unreadable: times can still be added');

// ---- Words and icons.
const every = [...many, med('m1', 'Losartan 50 mg'), med('m2', 'Rosuvastatin 10 mg'), med('m7', 'Pill', { dose: false, start: false }), lab('l1', 'ldl', back(40)), lab('l2', 'a1c', back(9)), lab('l4', 'hgb', null), read('v1', 'Blood pressure (camera estimate)', '134/86', today, { fresh: true }), read('v2', 'Heart rate', '120', back(40))].flatMap((s) => linksFor(s, ctx()));
for (const l of every) {
  ok(MATERIAL[l.sf], `${l.sf} has an Android icon`);
  for (const lang of ['en', 'es', 'ht'] as const) {
    const w = translate(l.label, lang, l.vars);
    ok(w && !/[{}]/.test(w) && !w.startsWith('rowlink.') && w.length <= 56, `${l.id} ${lang}: ${w}`);
  }
}
const cat = CATALOGS.rowlink;
for (const [k, v] of Object.entries(cat.en)) {
  ok((cat.es as Record<string, string>)[k] && (cat.ht as Record<string, string>)[k], `${k} in Spanish and Haitian Creole`);
  ok(!/\b(stop taking|start taking|switch to|diagnos|you have)\b/i.test(v), `${k}: no diagnosis, no medicine change`);
}
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
