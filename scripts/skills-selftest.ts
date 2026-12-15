/* eslint-disable @typescript-eslint/no-require-imports */
// Self-test for src/lib/skills.ts. Run: bun scripts/skills-selftest.ts
import { FEATURES } from '../src/lib/features';
import { NOT_SKILLS, SKILLS, SKILL_IDS_EXPECTED, getSkill, pickSkills, skillsPrompt } from '../src/lib/skills';

declare const process: { exit(code: number): never };
const fs: { readFileSync(p: string, e: string): string } = require('node:fs');

let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};

// Every feature is a skill or a screen, exactly once.
const skillIds = SKILLS.map((s) => s.id);
const not = new Set<string>(NOT_SKILLS);
for (const id of SKILL_IDS_EXPECTED) ok(skillIds.includes(id) !== not.has(id), `${id}: in exactly one of SKILLS / NOT_SKILLS`);
ok(new Set(skillIds).size === skillIds.length, 'no duplicate skill ids');
const allIds = new Set([...SKILL_IDS_EXPECTED, ...FEATURES.map((f) => f.id)]);
for (const id of FEATURES.map((f) => f.id)) ok(skillIds.includes(id) !== not.has(id), `${id}: feature is a skill or a screen`);
for (const id of not) ok(allIds.has(id), `NOT_SKILLS ${id} is a real feature`);

const count = (k: string) => SKILLS.filter((s) => s.kind === k).length;
ok(count('answer') === 21, `21 answer skills (Labcorp OnDemand added; find a specialist in 42; web research in 42) (got ${count('answer')})`);
ok(count('action') === 29, `29 action skills (health joined in Phase 6; body basics and recently added in build 41; add a record and VA in 42; import files in 48) (got ${count('action')})`);
ok(count('camera') === 9, `9 camera skills (got ${count('camera')})`);
ok(count('measure') === 13, `13 measurement skills (got ${count('measure')})`);
ok(count('session') === 6, `6 live sessions (got ${count('session')})`);

// The rules.
const toolNames = new Set([...fs.readFileSync('src/lib/sensor-tools.ts', 'utf8').matchAll(/^ {4}name: '([a-z_]+)'/gm)].map((m) => m[1]));
for (const s of SKILLS) {
  ok(s.reads.length > 0, `${s.id} reads something`);
  if (s.kind === 'answer') ok(s.writes.length === 0 && !s.confirm, `${s.id}: answer skills write nothing`);
  if (s.kind === 'action') ok(s.writes.length > 0 && s.confirm, `${s.id}: action skills write back, after a tap`);
  if (s.kind === 'camera' && !s.parked) ok(s.writes.includes('document') || s.writes.length > 0, `${s.id}: camera skills write`);
  if (s.kind === 'measure') ok(s.writes.includes('series') && !s.confirm, `${s.id}: measurements save a reading`);
  if (s.autoSaves) ok(s.autoSaves.every((k) => k === 'price') && s.autoSaves.every((k) => s.writes.includes(k)), `${s.id}: only public prices are saved without a tap`);
  if (s.drafts) ok(s.kind === 'action' && s.confirm, `${s.id}: only confirmed actions draft messages`);
  for (const t of s.tools ?? []) ok(toolNames.has(t), `${s.id}: tool ${t} exists in sensor-tools.ts`);
  ok(s.route.startsWith('/'), `${s.id}: has a route`);
  ok(!!s.when, `${s.id}: has a when line`);
}

// Supplements are first-class.
ok(getSkill('interview')?.writes.includes('supplement'), 'the get-to-know-you questions save supplements');
ok(getSkill('profilecheck')?.writes.includes('supplement'), 'quick questions save supplements');
ok(getSkill('labresults')?.reads.includes('supplement'), 'lab results read supplements (biotin and thyroid tests)');
ok(getSkill('interactions')?.reads.includes('supplement'), 'interactions read supplements');

// Picking.
const top = (q: string, o = {}) => pickSkills(q, o).map((s) => s.id);
ok(top('my metformin is too expensive')[0] === 'cheaper', `metformin too expensive → cheaper (got ${top('my metformin is too expensive')})`);
ok(top('I have a fever and no insurance, where do I go?').includes('triage'), 'fever, no insurance → triage');
ok(top('I got a hospital bill that looks wrong').includes('bill'), 'hospital bill → bill');
ok(top('can I take ibuprofen with my blood pressure medicine together').includes('interactions'), 'together → interactions');
ok(top('I need my lab results from my doctor').some((id) => id === 'requestlabs' || id === 'labphoto'), 'lab results from my doctor → requestlabs or labphoto');
ok(top('I want a cholesterol test without a doctor').includes('labtests'), 'cholesterol test → labtests');
ok(top('remind me to take my pills').includes('reminders'), 'remind me → reminders');
ok(top('hello').length === 0, 'small talk picks nothing');
ok(pickSkills('what should I eat at this restaurant').every((s) => !s.parked), 'parked skills are never picked');
ok(pickSkills('my metformin is too expensive', { max: 1 }).length === 1, 'max is respected');

const p = skillsPrompt(pickSkills('I got a hospital bill that looks wrong'));
ok(/bill \(action\)/.test(p) && /never sends/.test(p) && /after the person taps/.test(p), 'prompt says what a skill saves and that it never sends');
ok(skillsPrompt([]) === '', 'no skills, no prompt');

console.log(`${pass} passed, ${fail} failed (${SKILLS.length} skills, ${not.size} screens)`);
if (fail) process.exit(1);
