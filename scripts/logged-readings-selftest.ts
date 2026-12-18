/**
 * Every check the phone can take reaches the health graph with its numbers (src/lib/graph/logged-readings.ts):
 * watch / cuff / scale readings from the health app, and the checks that keep their own list. Follows made-up rows
 * all the way: saved row → records → graph nodes and the words an answer can quote. Synthetic data only.
 * Run: bun scripts/logged-readings-selftest.ts
 */
import { logInfo } from '@/lib/log-lists';
import { detailFrom, entryReadings, loggedReadings } from '@/lib/graph/logged-readings';
import { daysToRead, keepPerDay, sleepNights } from '@/lib/health-days';
import { healthPlugin } from '@/lib/health-graph/plugin';
import { healthSchema } from '@/lib/health-graph/schema';
import { snapshotSig } from '@/lib/kb/write';
import { derive } from '@/lib/pocket-graph/derive/derive';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => {
  if (c) pass++;
  else {
    fail++;
    console.log('✗', m);
  }
};

const DAY = 86_400_000;
const now = Date.now();
const day = (n: number) => new Date(now - n * DAY).toLocaleDateString('en-CA');
let id = 0;
const entry = (kind: string, ago: number, data: object, person = 'p') => ({ id: ++id, person, kind, at: now - ago * DAY, day: day(ago), value: null, data: JSON.stringify(data) });
const watch = (name: string, value_text: string, unit: string, ago: number, context: string | null = null) => ({ id: `w${++id}`, person_id: 'p', name, value_text, unit, measured_on: day(ago), measured_at: now - ago * DAY, status: 'confirmed', source: 'healthkit', external_source: 'healthkit', external_id: `x${id}`, context, created_at: now, updated_at: now });

const entries = [
  entry('hearing', 1, { t: 1, right: [-65, -65, -55, -45, null], left: [-65, -65, -65, -65, -55] }),
  entry('vision', 1, { t: 1, right: [3, 4], left: [], smallest: 9 }),
  entry('night', 1, { start: now - DAY - 7 * 3_600_000, end: now - DAY, coughs: 12, snoreSec: 1800, pauses: 2 }),
  entry('mood', 1, { mood: 4, energy: 3, words: ['rested'] }),
  entry('checkin', 2, { mood: 2, energy: 2, pain: 4, note: 'PRIVATE WORDS' }),
  entry('symptoms', 3, { symptoms: ['headache', 'joint'] }),
  entry('journal', 3, { uri: 'f.jpg', note: 'left knee scrape' }),
  entry('dose', 1, { med: 'Metformin', at: 1 }),
  entry('dose', 2, { med: 'Metformin', at: 2 }),
  entry('mood', 1, { mood: 1, energy: 1 }, 'someone-else'),
];
const vitals: Record<string, unknown>[] = [watch('Blood pressure', '128/82', 'mmHg', 1), watch('Sleep', '7.2', 'hours', 1), watch('Oxygen level', '97', '%', 1)];
for (let i = 100; i < 160; i++) vitals.push(watch('Resting heart rate', String(60 + (i % 5)), 'bpm', i));
vitals.push(watch('Blood pressure', '140/90', 'mmHg', 200), watch('Blood pressure', '120/80', 'mmHg', 200));
const snap = { people: [{ id: 'p', name: 'Test', created_at: now, updated_at: now }], vitals, entries } as never;
const g = derive(healthPlugin, snap, 'p', { schema: healthSchema('quarantine'), onViolation: 'quarantine' }).graph;
const recs = g.nodes.filter((n) => n.layer === 'record' && n.kind === 'vital');
const find = (name: string) => recs.filter((n) => n.name.startsWith(`${name}:`));
const said = (re: RegExp) => g.passages.some((p) => re.test(p.text));
ok(!g.quarantine.length, `nothing turned away (${g.quarantine.map((q) => q.message).join('; ')})`);

// Each kind of check arrives, with its number.
for (const [name, value] of [['Hearing check (right ear)', 4], ['Hearing check (left ear)', 5], ['Vision grid marks (right eye)', 2], ['Vision grid marks (left eye)', 0], ['Smallest print read', 9], ['Coughs overnight', 12], ['Snoring overnight', 30], ['Possible breathing pauses overnight', 2], ['Pain', 4], ['Sleep', 7.2], ['Oxygen level', 97], ['Healing photo', 1], ['Days with headache', 1], ['Days with joint pain', 1]] as const)
  ok(find(name).length === 1 && find(name)[0].props?.value === value, `${name} is in the graph as ${value} (got ${find(name).map((n) => n.props?.value)})`);
ok(find('Mood').length === 2 && !find('Mood').some((n) => n.props?.value === 1), "mood check-ins arrive, another person's does not");
ok(find('Doses taken: Metformin').reduce((s, n) => s + Number(n.props?.value), 0) === 2, 'doses taken are counted');
ok(said(/6000 Hz not heard/) && said(/4000 Hz -45 dB/), 'hearing keeps every pitch');
ok(said(/left knee scrape/), 'a healing photo keeps its note');
ok(!JSON.stringify(g).includes('PRIVATE WORDS'), "a check-in's own words stay out (they may be a crisis note)");
ok(find('Blood pressure').some((n) => n.props?.value === 128 && n.props?.value2 === 82 && n.props?.measured_at), 'a cuff reading keeps both numbers and its time');

// Old months: one record each, nothing lost.
const rhr = find('Resting heart rate');
ok(rhr.length >= 2 && rhr.length <= 4 && rhr.reduce((s, n) => s + Number(n.props?.readings), 0) === 60, `60 old watch readings are kept as ${rhr.length} monthly averages`);
ok(find('Blood pressure').some((n) => n.props?.value === 130 && n.props?.value2 === 85 && n.props?.readings === 2), 'an old month of blood pressure is averaged, top and bottom');
ok(said(/average of 2 readings in \w+ \d{4}; top number 120 to 140/), 'a month says it is an average, with its range');

// Every list db.ts keeps is either read here or saved as records elsewhere.
const ELSEWHERE: Record<string, string> = { reading: 'vitals', refill: 'prescriptions', win: 'not a health reading' };
for (const key of ['hsl-doses-p-2026-12-01', 'hsl-mood-p', 'hsl-nights-p', 'hsl-hearing-p', 'hsl-vision-p', 'hsl-journal-p', 'hsl-checkins', 'hsl-checkins-p', 'hsl-readings', 'hsl-wins', 'hsl-refills']) {
  const kind = logInfo(key)?.kind ?? '?';
  const sample = entries.find((e) => e.kind === kind);
  ok(ELSEWHERE[kind] || (sample && entryReadings(sample as never).length > 0), `the list ${key} (${kind}) reaches the graph`);
}

ok(detailFrom('2026-01-15') === '2025-12-01' && detailFrom('2026-12-16') === '2026-11-01', 'this month and last month stay reading by reading');
ok(loggedReadings([], [], '2026-12-16').length === 0, 'no readings, no rows');
const e2 = entries.map((e) => (e.kind === 'mood' ? { ...e, data: JSON.stringify({ mood: 5, energy: 5 }) } : e));
ok(snapshotSig(snap) !== snapshotSig({ ...(snap as object), entries: e2 } as never), 'changing today’s check-in refreshes the graph');

// Health app samples.
const t = (s: string) => new Date(s);
const nights = sleepNights([{ start: t('2026-12-01T23:00:00'), end: t('2026-12-02T03:00:00') }, { start: t('2026-12-02T01:00:00'), end: t('2026-12-02T06:00:00') }, { start: t('2026-12-02T22:30:00'), end: t('2026-12-03T05:30:00') }]);
ok(nights.length === 2 && nights[0].day === '2026-12-02' && nights[0].hours === 7 && nights[1].hours === 7, 'sleep from a phone and a watch counts once, by the day they woke up');
const glucose = Array.from({ length: 20 }, (_, i) => ({ end: t(`2026-12-02T${String(20 - i).padStart(2, '0')}:00:00`), value: 100 + i }));
const k = keepPerDay([{ end: t('2026-12-03T08:00:00'), value: 90 }, ...glucose]);
ok(k.keep.length === 2 && k.days.length === 1 && k.days[0].n === 20 && k.days[0].min === 100 && k.days[0].max === 119, 'an all-day sensor keeps the latest, the average and the range');
ok(daysToRead(null, now) === 365 && daysToRead(now - 10 * DAY, now) === 12 && daysToRead(now, now) === 3, 'a year the first time, then what is new');

console.log(`logged-readings-selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
