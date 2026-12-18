/* eslint-disable @typescript-eslint/no-require-imports */
// "Your next step" and "From your health map" (src/lib/next-steps/), on made-up people only. Run: bun scripts/next-steps-selftest.ts
import { CATALOGS, translate, type MessageKey } from '@/i18n';
import type { Edge } from '@/lib/graph/links';
import type { Point } from '@/lib/graph/points';
import { pickLabs } from '@/lib/lab-picks';
import { buildSteps, withPicks } from '@/lib/next-steps/build';
import { highlightOfDay, highlights } from '@/lib/next-steps/highlight';
import { finishedSince, isHidden, learned, rankSteps, weekProgress, weekStart } from '@/lib/next-steps/rank';
import { INDEX_DDL, NEW_TABLES_DDL } from '@/lib/repo/schema';
import { STEP_EVENTS, type LogEntry, type NextStep, type StepEventName, type StepFacts } from '@/lib/next-steps/types';

declare const process: { exit(code: number): never };
const fs: { readFileSync(p: string, e: string): string } = require('node:fs');
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? void pass++ : (fail++, console.log('FAIL', m)));

const DAY = 86_400_000;
const today = '2026-12-16'; // a Wednesday
const now = new Date(2026, 11, 16, 12).getTime();
const back = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) - d * DAY).toISOString().slice(0, 10);

const empty: StepFacts = { today, empty: true, doctors: [], hasPharmacy: false, hasMeds: false, noMeds: false, hasLabs: false, lastVisitOn: null, followUps: [], labsOut: [], labsDue: [], refills: [], prices: [], lastBp: null, bpCondition: false, hasWeight: false };
const drOwn = { id: 'doc1', name: 'Dr. Rosa Made-Up', isPrimary: true };
const rich: StepFacts = {
  ...empty, empty: false, doctors: [{ id: 'doc2', name: 'Dr. Second Example', isPrimary: false }, drOwn], hasPharmacy: true, hasMeds: true, hasLabs: true, lastVisitOn: back(200), hasWeight: true, lastBp: back(20), age: 58,
  followUps: [{ key: 'o1', what: 'blood pressure check', due: back(12) }],
  labsOut: [{ key: 'ldl', name: 'LDL Cholesterol', date: back(40) }],
  labsDue: [{ part: 'a1c', name: 'A1c', because: 'Because of your age.', seller: 'Jason Health', price: 33, route: '/tools/lab-tests?test=a1c', overdue: false }],
  refills: [{ id: 'rx1', name: 'Losartan 50 mg', daysLeft: 3, filled: '1' }],
  prices: [{ id: 'm1', name: 'Rosuvastatin 10 mg, once a day', mine: 4200, low: { seller: 'Example Pharmacy', cents: 900, on: back(5) } }],
};
const ids = (xs: NextStep[]) => xs.map((s) => s.id);
let n = 0;
const ev = (s: Pick<NextStep, 'id' | 'promise' | 'source' | 'sig'>, event: StepEventName, daysAgo = 0): LogEntry => ({ id: `e${n++}`, stepId: s.id, promise: s.promise, source: s.source, sig: s.sig, event, surface: 'home', at: now - daysAgo * DAY });

// ---- Empty record: one easy first step.
const first = rankSteps(buildSteps(empty), [], now);
ok(first.length === 1 && first[0].id === 'start:medicine' && first[0].effort === 1, 'a new person gets exactly one easy step');
ok(ids(buildSteps({ ...empty, noMeds: true })).join() === 'start:doctor', 'takes no medicines: not asked for one');

// ---- Rich record.
const built = buildSteps(rich);
const ranked = rankSteps(built, [], now);
ok(['care:followup:o1', 'result:ldl', 'refill:rx1', 'price:m1', 'rule:a1c'].every((x) => ids(built).includes(x)), `every source speaks (${ids(built)})`);
ok(ids(ranked)[0] === 'refill:rx1', `a medicine about to run out comes first (${ids(ranked)})`);
ok(ranked.filter((s) => s.visit).length === 1, 'one "see a doctor" at a time');
ok(!ids(built).some((x) => x.startsWith('number:') || x.startsWith('start:')), 'nothing asked for that is already there');
ok(built.find((s) => s.id === 'price:m1')!.vars.amount === '$33' && built.find((s) => s.id === 'price:m1')!.vars.seller === 'Example Pharmacy', 'a saving names the amount and where it came from');
ok(new Set(ids(built)).size === built.length, 'no step twice');
ok(!ids(buildSteps({ ...rich, lastVisitOn: back(1) })).some((x) => x.startsWith('care:followup') || x.startsWith('result:')), 'a visit since then settles the follow-up and the result');
ok(!ids(buildSteps({ ...rich, refills: [{ id: 'old', name: 'Losartan', daysLeft: -90, filled: '1' }] })).includes('refill:old'), 'an old fill is not a warning');
ok(ids(buildSteps({ ...rich, lastBp: back(400) })).includes('number:bp') && !ids(buildSteps({ ...rich, lastBp: back(400), age: 9 })).includes('number:bp'), 'a blood pressure only when none in a year, and not for a child');

// ---- Their own doctor first, a video visit only without one.
const noDoc = buildSteps({ ...rich, doctors: [] });
ok(built.filter((s) => s.visit).every((s) => s.route === '/you/doctor/doc1'), 'own (primary) doctor for every visit step');
ok(noDoc.filter((s) => s.visit).every((s) => s.route.startsWith('/need/doctor') && s.action === 'nextstep.video_a'), 'video visit when no doctor is saved');
ok(buildSteps({ ...rich, followUps: [{ key: 'o2', what: 'recheck', due: back(3), doctor: 'Dr. Second Example' }] }).find((s) => s.id === 'care:followup:o2')!.route === '/you/doctor/doc2', 'a follow-up goes to the doctor who asked for it');

// ---- Private things never become a step.
const priv: StepFacts = {
  ...rich,
  followUps: [{ key: 'p1', what: 'HIV follow-up', due: back(5) }],
  labsOut: [{ key: 'x:hiv', name: 'HIV Ag/Ab', date: back(5) }, { key: 'x:secret', name: 'Plain looking name', date: back(5), sensitive: true, urgent: true }, { key: 'x:hcg', name: 'Pregnancy test', date: back(5), urgent: true }],
  labsDue: [{ part: 'sti', name: 'Chlamydia and gonorrhea', because: '', seller: 'Jason Health', price: 1, route: '/need/labs', overdue: true }],
  refills: [{ id: 'p2', name: 'Biktarvy', daysLeft: 1, filled: '1' }, { id: 'p3', name: 'Plain', daysLeft: 1, filled: '1', sensitive: true }],
  prices: [{ id: 'p4', name: 'Truvada', mine: 9000, low: { seller: 'X', cents: 100, on: back(1) } }, { id: 'p5', name: 'Suboxone' }],
};
ok(!buildSteps(priv).length, `no private thing on a card (${ids(buildSteps(priv))})`);
const dirty = pickLabs({ person: { age: 30, sex: 'female' }, conditions: ['HIV'], labs: {} } as never, today, 'en').due;
ok(!dirty.some((d) => /hiv|chlamyd|gonor|syphil|pregnan/i.test(d.name)), 'the lab rules already keep private tests out');

// ---- Urgent.
const urgent = buildSteps({ ...rich, labsOut: [...rich.labsOut, { key: 'k', name: 'Potassium', date: back(1), urgent: true }] });
ok(urgent.length === 1 && urgent[0].urgent && urgent[0].route === '/tools/lab-results', 'an urgent result stands alone and opens the page with what to do');
ok(rankSteps(urgent, [ev(urgent[0], 'not_for_me'), ev(urgent[0], 'dismissed')], now).length === 1, 'an urgent result cannot be put away');

// ---- Put away stays away.
const refill = built.find((s) => s.source === 'refill')!;
const lab = built.find((s) => s.source === 'rule')!;
ok(isHidden(refill, [ev(refill, 'dismissed', 1)], now) && !isHidden(refill, [ev(refill, 'dismissed', 3)], now), '"Not now" on a refill: two days');
ok(isHidden(lab, [ev(lab, 'dismissed', 29)], now) && !isHidden(lab, [ev(lab, 'dismissed', 31)], now), '"Not now" on a lab test: a month');
ok(isHidden(lab, [ev(lab, 'not_for_me', 900)], now) && !isHidden({ ...lab, sig: 'changed' }, [ev(lab, 'not_for_me', 900)], now), '"Not for me": until the facts change');
ok(isHidden(lab, [ev(lab, 'done', 10)], now) && !isHidden(lab, [ev(lab, 'done', 61)], now), 'done goes away, and comes back only if the record still asks much later');
const quiet = [ev(lab, 'shown', 3), ev(lab, 'shown', 2), ev(lab, 'shown', 2), ev(lab, 'shown', 1)];
ok(isHidden(lab, quiet, now) && !isHidden(lab, quiet.slice(1), now), 'three quiet days hide it; the same day counts once');
ok(!isHidden(lab, [...quiet, ev(lab, 'opened', 0.5)], now), 'opening it starts the count again');
ok(!isHidden(lab, [ev(lab, 'shown', 2), ev(lab, 'shown', 1), ev(lab, 'shown', 0)], now), 'never hidden while they are looking at it');
ok(!isHidden(lab, quiet.map((e) => ({ ...e, at: e.at - 30 * DAY })), now), 'a month later it may come back');

// ---- Learns from what they do.
const savings = built.find((s) => s.source === 'price')!;
const pos = (log: LogEntry[]) => ids(rankSteps(built, log, now)).indexOf(lab.id);
const other = { ...lab, id: 'rule:lipid' };
ok(pos([ev(other, 'done', 5), ev(other, 'opened', 5), ev(other, 'done', 12), ev(other, 'opened', 12)]) < pos([]), 'finishing lab steps moves lab steps up');
ok(learned(lab, [ev(other, 'done', 5)], now) > 0 && learned(lab, [ev(other, 'not_for_me', 5)], now) < 0 && learned(lab, [ev(savings, 'done', 5)], now) === 0, 'it learns per type');
ok(learned(lab, Array.from({ length: 50 }, () => ev(other, 'done', 1)), now) === 20, 'habit never outweighs what matters');
ok(ids(rankSteps(built, Array.from({ length: 50 }, () => ev(other, 'done', 1)), now))[0] === 'refill:rx1', 'a refill due in 3 days still comes first');

// ---- This week, and steps that finish themselves.
ok(new Date(weekStart(now)).getDay() === 1, 'the week starts on Monday');
ok(JSON.stringify(weekProgress([ev(lab, 'done', 1), ev(refill, 'done', 0), ev(savings, 'done', 9)], 4, now)) === '{"done":2,"total":3}', '2 of 3 this week');
ok(weekProgress([ev(lab, 'done', 1)], 0, now).total === 1 && weekProgress([], 0, now).total === 0, 'never asks for more than there is');
const bp = { id: 'number:bp', promise: 'doctor' as const, source: 'number' as const, sig: 'none' };
ok(finishedSince(built, [ev(bp, 'opened', 1)], now).length === 1 && !finishedSince(buildSteps({ ...rich, lastBp: null }), [ev(bp, 'opened', 1)], now).length, 'opened, and now the number is there: done');
ok(!finishedSince([], [ev(lab, 'opened', 1)], now).length && !finishedSince(built, [ev(bp, 'opened', 2), ev(bp, 'auto_done', 1)], now).length, 'only once, and only where the record can tell');

// ---- The model's ideas only fill gaps.
const pick = (promise: 'doctor' | 'medicine' | 'labs', vars = {}) => ({ id: `p-${promise}`, promise, title: 'home.pickSave', vars, why: { key: 'home.pickSaveWhy', vars: {} }, action: 'home.pickSaveGo', route: '/tools/cheaper', source: {} }) as never;
ok(withPicks(built, [pick('medicine')]).length === built.length, 'no model idea where the record already speaks');
ok(withPicks([], [pick('medicine', { name: 'Metformin' })]).length === 1 && !withPicks([], [pick('medicine', { name: 'Biktarvy' })]).length && withPicks(urgent, [pick('labs')]).length === 1, 'fills a gap, never private, never beside an urgent result');

// ---- Words: three languages, nothing left unfilled, no doctoring.
const all = [...buildSteps(empty), addDoc(), ...built, ...noDoc, ...urgent, ...buildSteps({ ...rich, lastVisitOn: null, followUps: [], labsOut: [], hasLabs: false, hasPharmacy: false, hasWeight: false, lastBp: null, bpCondition: true, prices: [{ id: 'm2', name: 'Rosuvastatin' }], refills: [{ id: 'r9', name: 'Losartan', daysLeft: 0, filled: '1' }] })];
function addDoc() {
  return buildSteps({ ...empty, noMeds: true })[0];
}
for (const s of all)
  for (const lang of ['en', 'es', 'ht'] as const)
    for (const k of [s.title, s.why, s.action]) {
      const line = translate(k, lang, s.vars);
      ok(line && !/[{}]/.test(line) && !line.startsWith('nextstep.'), `${s.id} ${k} ${lang}: ${line}`);
    }
const cat = CATALOGS.nextstep;
for (const k of Object.keys(cat.en)) ok((cat.es as Record<string, string>)[k] && (cat.ht as Record<string, string>)[k], `${k} in Spanish and Haitian Creole`);
for (const [k, v] of Object.entries(cat.en)) ok(!/\b(stop taking|start taking|switch to|you have diabetes|diagnos|because of your medicine|caused)\b/i.test(v), `${k}: no diagnosis, no medicine change, no cause`);

// ---- From your health map.
const P = (ref: string, kind: string, row: Record<string, unknown>, o: Partial<Point> = {}): Point => ({ ref, table: ref.split(':')[0], kind: kind as Point['kind'], person: 'mk', label: String(row.name ?? row.label ?? row.display ?? ref), text: '', date: null, sensitive: false, suggested: false, row: { id: ref.split(':')[1], ...row }, ...o });
const L = (id: string, name: string, test_key: string, value: number, date: string, unit = 'mg/dL', o: Partial<Point> = {}) => P(`lab_results:${id}`, 'lab_result', { name, test_key, value, unit }, { date, ...o });
const E = (a: string, rel: string, b: string, o: Partial<Edge> = {}): Edge => ({ a, rel, b, by: 'db', ...o }) as Edge;
const points = [
  L('1', 'LDL Cholesterol', 'ldl', 148, '2026-06-10'), L('2', 'LDL Cholesterol', 'ldl', 130, '2026-11-20'),
  L('3', 'eGFR', 'egfr', 80, '2026-11-20', 'mL/min'),
  P('medications:1', 'medicine', { display: 'Losartan 50 mg' }), P('medications:2', 'medicine', { display: 'Amlodipine 5 mg' }), P('medications:3', 'medicine', { display: 'Metformin 500 mg' }), P('medications:4', 'medicine', { display: 'Old pill', stopped_on: '2025-01-01' }),
  P('conditions:1', 'condition', { label: 'High blood pressure', category: 'condition' }), P('conditions:2', 'condition', { label: 'Type 2 diabetes', category: 'condition' }),
];
const H = (edges: Edge[], ps = points) => highlights({ person: 'mk', points: ps, edges, today });
const hid = (edges: Edge[], ps = points) => H(edges, ps).map((h) => h.id);
ok(hid([]).join() === 'trend:ldl', `no links, no link claims (${hid([])})`);
const down = H([])[0];
ok(down.text === 'nextstep.hlDown' && down.vars.change === '18 mg/dL' && down.vars.since === '2026-06-10' && down.open === 'lab_results:2', 'LDL is down 18 since June, and opens the newest result');
const bpFor = [E('medications:1', 'for', 'conditions:1'), E('medications:2', 'for', 'conditions:1')];
const two = H(bpFor).find((h) => h.id === 'for:conditions:1')!;
ok(two.text === 'nextstep.hlMeds' && two.vars.n === 2, '2 of your medicines are for high blood pressure');
ok(!hid([{ ...bpFor[0], suggested: true }, E('medications:2', 'for', 'conditions:1', { until: '2025-01-01' }), E('medications:4', 'for', 'conditions:1'), E('medications:3', 'about', 'conditions:2')]).some((x) => x.startsWith('for:')), 'a guessed, ended, stopped or different link is never claimed');
ok(hid([E('lab_results:3', 'about', 'lab:egfr')]).length === 1 && hid([E('lab_results:3', 'about', 'lab:egfr'), E('medications:3', 'about', 'drug:metformin')]).includes('watch:lab_results:3:medications:3'), 'a test and a medicine are joined only when both reach the reviewed link');
for (const [what, o, row] of [['private', { sensitive: true }, {}], ['not confirmed', { suggested: true }, {}], ['only suspected', {}, { clinical_status: 'suspected' }], ['someone else’s', { person: 'other' }, {}], ['HIV', {}, { label: 'HIV' }]] as const)
  ok(!hid(bpFor, points.map((p) => (p.ref === 'conditions:1' ? { ...p, ...o, label: (row as { label?: string }).label ?? p.label, row: { ...p.row!, ...row } } : p)) as Point[]).some((x) => x.startsWith('for:')), `a ${what} condition is never shown`);
ok(!hid([], [L('1', 'LDL', 'ldl', 148, '2026-06-10'), L('2', 'LDL', 'ldl', 3.4, '2026-11-20', 'mmol/L')]).length, 'different units are never compared');
ok(!hid([], [L('1', 'LDL', 'ldl', 130, '2026-06-10'), L('2', 'LDL', 'ldl', 131, '2026-11-20')]).length, 'a tiny change is not news');
const many = H([...bpFor, E('medications:3', 'for', 'conditions:2')]);
ok(highlightOfDay(many, '2026-12-16')!.id !== highlightOfDay(many, '2026-12-17')!.id && highlightOfDay(many, today)!.id === highlightOfDay(many, today)!.id && highlightOfDay([], today) === null, 'a new one each day, the same all day, nothing when there is nothing');
for (const h of many) for (const lang of ['en', 'es', 'ht'] as const) ok(!/[{}]/.test(translate(h.text as MessageKey, lang, h.vars)), `${h.id} ${lang}`);
const refs = new Set(points.map((p) => p.ref));
ok(many.every((h) => refs.has(h.open)), 'it opens a dot that is on the map');

// ---- The log: one table, no words about health in it, not in backups, prompts or the graph.
const schema = fs.readFileSync('src/lib/repo/schema.ts', 'utf8');
const ddl = schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS step_log'), schema.indexOf(');', schema.indexOf('CREATE TABLE IF NOT EXISTS step_log')));
ok(/PERSON/.test(ddl) && !/CHECK|name TEXT|title|value/.test(ddl), 'step_log goes with the person and has no names or values');
ok(STEP_EVENTS.length === 6, 'six events');
{
  // The real DDL and the real INSERT, SELECT and person delete, on a real SQLite.
  const { Database } = require('bun:sqlite');
  const d = new Database(':memory:');
  d.exec('PRAGMA foreign_keys = ON; CREATE TABLE people (id TEXT PRIMARY KEY NOT NULL)');
  d.exec(NEW_TABLES_DDL.slice(NEW_TABLES_DDL.indexOf('CREATE TABLE IF NOT EXISTS step_log'), NEW_TABLES_DDL.indexOf(');', NEW_TABLES_DDL.indexOf('CREATE TABLE IF NOT EXISTS step_log')) + 2));
  d.exec(INDEX_DDL.split('\n').find((l) => l.includes('step_log_person')));
  d.exec("INSERT INTO people VALUES ('mk')");
  const src = fs.readFileSync('src/lib/next-steps/log.ts', 'utf8');
  const ins = src.match(/'(INSERT INTO step_log[^']+)'/)![1];
  d.query(ins).run('e1', 'mk', 'rule:a1c', 'labs', 'proactive', 'rule', 'not_for_me', 'home', 1, 52, 'never', '{}', 1);
  const sel = src.match(/`(SELECT id, step_id[^`]+)`/)![1];
  const got = d.query(sel).all('mk', 999);
  ok(got.length === 1 && got[0].stepId === 'rule:a1c' && got[0].event === 'not_for_me', 'a choice is saved and read back, however old');
  d.exec("DELETE FROM people WHERE id = 'mk'");
  ok(!d.query('SELECT * FROM step_log').all().length, 'and goes away with the person');
}
ok(fs.readFileSync('src/lib/backup.ts', 'utf8').includes('DELETE FROM bk.step_log'), 'left out of backups');
for (const f of ['src/lib/graph/points.ts', 'src/lib/graph/store.ts', 'src/lib/memory.ts', 'src/lib/sensor-tools.ts', 'src/lib/persona.ts', 'src/lib/ai-profile.ts']) ok(!/step_log|next-steps/.test(fs.readFileSync(f, 'utf8')), `${f} never reads it`);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
