// Which checks are due again (src/lib/due-checks.ts), on made-up people. Run: bun scripts/due-checks-selftest.ts
import { CATALOGS } from '@/i18n';
import { DUE_MAX, dueChecks } from '@/lib/due-checks';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => (c ? void pass++ : (fail++, console.log('FAIL', m)));
const today = '2026-12-16';
const back = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) - d * 86_400_000).toISOString().slice(0, 10);
const fresh = [{ name: 'Weight', on: back(3) }, { name: 'Heart rate', on: back(1) }, { name: 'Breathing rate', on: back(5) }];
const ids = (p: Omit<Parameters<typeof dueChecks>[0], 'today'>) => dueChecks({ ...p, today }).map((x) => x.id).join();

ok(ids({ rows: [], empty: true }) === '', 'a brand-new person is not asked for anything here');
ok(ids({ rows: fresh }) === '', 'nothing due when the numbers are fresh');
ok(ids({ rows: [{ name: 'Weight', on: back(31) }, ...fresh.slice(1)] }) === 'weight', 'weight again after a month');
ok(ids({ rows: [{ name: 'Weight', on: back(400) }, ...fresh] }) === '', 'the newest reading counts, not the oldest');
ok(ids({ rows: [fresh[0], { name: 'Heart rate', on: back(14) }, fresh[2]] }) === 'pulse', 'pulse again after two weeks');
ok(ids({ rows: [], empty: false }) === 'weight,pulse,breathing', 'never saved: weight, pulse, breathing');
ok(ids({ rows: [...fresh, { name: 'Blood pressure', on: back(8) }], highBp: true }) === 'bp' && ids({ rows: [...fresh, { name: 'Blood pressure', on: back(8) }] }) === '', 'blood pressure weekly only with high blood pressure');
ok(ids({ rows: fresh, highBp: true, age: 9 }) === '', 'no blood pressure ask for a child');
ok(ids({ rows: [...fresh, { name: 'Walking speed', on: back(40) }] }) === 'gait' && ids({ rows: fresh, age: 70 }) === 'gait', 'a check they use comes back; walking for older adults');
const many = dueChecks({ today, rows: [{ name: 'Walking speed', on: back(300) }, { name: 'Reaction time', on: back(100) }, { name: 'Blood pressure', on: back(70) }] });
ok(many.length === DUE_MAX && many[0].id === 'weight' && many[1].id === 'pulse', 'at most three, weight and pulse first');
const one = dueChecks({ today, rows: [...fresh, { name: 'Walking speed', on: back(300) }, { name: 'Reaction time', on: back(100) }] });
ok(one[0].id === 'gait' && one[0].last === back(300), 'then the one that waited longest, with its date');
const tools = CATALOGS.tools.en as Record<string, string>;
for (const id of ['breathing', 'gait', 'lung', 'steady', 'sitstand', 'reaction', 'vision', 'hearing']) ok(tools[`n_${id}`], `${id} has a name to show`);
console.log(`due-checks-selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
