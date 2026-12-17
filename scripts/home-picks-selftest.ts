/** Home's model suggestions (lib/home-picks.ts): the chooser alone, then the shipped model on the made-up people. Run: bun scripts/home-picks-selftest.ts */
import { translate } from '@/i18n';
import * as H from '@/lib/health-graph/learn';
import { pickForHome, pickWhy, shortMed, type HomePickInput } from '@/lib/home-picks';
import { isSensitiveName } from '@/lib/sensitive';
import { KB } from './kb-testset/generate';
import './kb-testset/people2';
import { bunSql } from './kb/bun-sql';
import { syncKb } from '@/lib/kb/write';

declare const process: { argv: string[]; exit(code: number): never };
declare const require: (m: string) => any;
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => (c ? pass++ : fails.push(m));
const src = { model: 'm', head: 'h', item: null, key: 'k' };
const R = (item: string) => ({ item, say: H.say('learn.nextStep'), model: 'm', source: src, because: [] });
const M = (medicine: string) => ({ medicine, because: [], source: src });
const base: HomePickInput = { labs: null, early: null, steps: null, savings: null, refills: null, visit: null, cues: [], doctorRoute: null, tracked: [], hidden: {}, now: 1000 };
const ids = (o: Partial<HomePickInput>) => pickForHome({ ...base, ...o }).map((p) => p.id);

ok(!ids({}).length, 'no model, no cards');
ok(ids({ labs: [R('lipid_panel'), R('a1c')], savings: [M('Metformin 500 mg')], visit: { because: [], source: src } }).join() === 'lab-lipid_panel,save-metformin', 'two at most, one per promise');
ok(ids({ labs: [R('hiv'), R('psa'), R('made_up')], steps: [R('depression_screening'), R('substance_use_check'), R('hpv_vaccine'), R('follow_up_visit')] }).length === 0, 'private or unlisted things never reach Home');
ok(ids({ labs: [R('a1c')], cues: [{ id: 'lab', promise: 'labs' }] }).length === 0, 'no second card for what a care cue already says');
ok(ids({ steps: [R('check_up'), R('flu_vaccine')], cues: [{ id: 'noDoctor', promise: 'doctor' }] }).join() === 'step-flu_vaccine', '"no doctor saved" hides visit cards, not a flu shot');
ok(ids({ savings: [M('Metformin')], cues: [{ id: 'pharmacy', promise: 'medicine' }] }).length === 1, '"set a pharmacy" does not hide a savings card');
ok(ids({ refills: [M('Labetalol 100 mg, twice a day')], tracked: ['labetalol'] }).length === 0 && ids({ refills: [M('Labetalol 100 mg')] }).length === 1, 'no refill card for a medicine already tracked');
ok(ids({ labs: [R('a1c')], hidden: { 'lab-a1c': 2000 } }).length === 0 && ids({ labs: [R('a1c')], hidden: { 'lab-a1c': 500 } }).length === 1, '"Not for me" hides it until its date');
ok(pickForHome({ ...base, steps: [R('mammogram')], doctorRoute: '/you/doctor/7' })[0].route === '/you/doctor/7' && pickForHome({ ...base, steps: [R('mammogram')] })[0].route === '/need/doctor', 'their own doctor first');
ok(shortMed('Insulin glargine (Lantus SoloStar) 100 units/mL pen, 12 units') === 'Insulin glargine' && shortMed('Metformin HCl 1000 mg, twice daily') === 'Metformin HCl' && shortMed('Prescription for Rosuvastatin 40mg') === 'Rosuvastatin', 'short medicine names');
ok(pickWhy([H.say('learn.becauseTake', { name: 'Alendronate' }), H.say('learn.becauseListed', { name: 'High cholesterol' })]).key === 'home.pickWhyListed' && pickWhy([H.say('learn.becauseTake', { name: 'Alendronate' })]).key === 'home.pickWhyRecords', 'only a reason a doctor would recognize');
ok(ids({ savings: [M('Aspirin 81 mg'), M('Ferrous sulfate 325 mg'), M('Metformin')] }).join() === 'save-metformin', 'no price help for aspirin or iron pills');

const model = new Uint8Array(require('node:fs').readFileSync('assets/models/health-gnn-50.pgw'));
for (const who of KB.people as any[]) {
  const sql = bunSql();
  await sql.exec('CREATE TABLE people (id TEXT PRIMARY KEY, birth_year INTEGER, sex TEXT, insurance TEXT)');
  await sql.run('INSERT INTO people VALUES (?,?,?,NULL)', who.id, Number(String(who.birth_year ?? who.birth_date ?? who.dob ?? '').slice(0, 4)) || null, who.sex ?? null);
  await syncKb(sql, KB, who.id, { sig: 's' });
  H.setLearnSource({ sql: sql as never, model });
  H.reloadModel();
  await H.modelPass(who.id);
  const o = { surface: 'home' as const };
  const xs = pickForHome({ ...base, labs: await H.missingLabs(who.id, o), early: await H.earlyRiskNudges(who.id, o), steps: await H.nextCareSteps(who.id, { ...o, max: 5 }), savings: await H.medicineSavings(who.id, o), refills: await H.refillGapRisk(who.id, o), visit: await H.visitRiskNudge(who.id, o) });
  const fs = require('node:fs');
  for (const p of xs)
    for (const lang of ['en', 'es', 'ht']) {
      const line = translate(p.title, lang, { ...p.vars, ...(p.word ? { [p.word.slot]: translate(p.word.key, lang) } : {}) });
      const why = translate(p.why.key, lang, p.why.vars);
      ok(!/\{|home\./.test(line + why + translate(p.action, lang)), `${who.id} ${lang}: every word filled in (${line})`);
      ok(!H.FORBIDDEN_WORDS.test(line) && !isSensitiveName(line + why), `${who.id} ${lang}: safe for Home (${line})`);
      if (lang === 'en') console.log(`${who.id}: ${line} — ${why} [${translate(p.action, lang)} → ${p.route}]`);
    }
  for (const p of xs) if (p.route.startsWith('/tools/')) ok(fs.existsSync(`src/app/(home,you,map,more,ask)${p.route.split('?')[0]}.tsx`), `${p.route} exists`);
  ok(xs.length >= 1 && xs.length <= 2, `${who.id}: one or two cards`);
}
H.setLearnSource(null);
for (const f of fails) console.log(`✗ ${f}`);
console.log(`home-picks-selftest: ${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
