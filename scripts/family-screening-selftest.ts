/**
 * Family history → earlier screenings (src/lib/family-screening.ts). Synthetic people only.
 * Checks each rule's start age against its source, the wording (ask, never diagnose), privacy (genetic items never
 * public), the three languages, the graph → care-rules flags, and the knowledge-graph prior.
 * Run: bun scripts/family-screening-selftest.ts
 */
import { familyFlags, familyForAI, familyForPublicSurfaces, familySteps, kgTopics, relativeOf, topicsOf, type FamilyEntry, type FamilyPerson } from '@/lib/family-screening';

declare const process: { exit(code: number): never };
let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string, d?: unknown) => (c ? pass++ : fails.push(`${m}${d === undefined ? '' : ` — ${JSON.stringify(d)}`}`));
const P = (age: number | null, sex: FamilyPerson['sex'], bmi?: number): FamilyPerson => ({ age, sex, bmi: bmi ?? null });
const E = (label: string, relative: string | null, onsetAge?: number, code?: string): FamilyEntry => ({ label, relative, onsetAge: onsetAge ?? null, code: code ?? null });
const ids = (s: ReturnType<typeof familySteps>) => s.map((x) => x.id);
const get = (s: ReturnType<typeof familySteps>, id: string) => s.find((x) => x.id === id);

/* relatives and topics */
ok(relativeOf('maternal_grandmother')?.degree === 2 && relativeOf('maternal_grandmother')?.side === 'maternal', 'maternal grandmother');
ok(relativeOf('Dad')?.key === 'father' && relativeOf('mi mamá')?.key === 'mother' && relativeOf('papa')?.key === 'father', 'dad, mamá');
ok(relativeOf('frè')?.key === 'brother' && relativeOf('manman')?.key === 'mother', 'Creole relatives');
ok(relativeOf('cousin')?.degree === 3 && relativeOf('neighbor') === null, 'cousin is third degree; unknown is null');
ok(topicsOf({ label: 'Colon cancer' }).includes('colon') && topicsOf({ label: 'cáncer de colon' }).includes('colon'), 'colon words');
ok(topicsOf({ label: 'Type 1 diabetes' }).join() === 'diabetes-1', 'type 1 is not type 2', topicsOf({ label: 'Type 1 diabetes' }));
ok(topicsOf({ label: 'x', code: 'Z80.0' }).includes('colon') && topicsOf({ label: 'f_colon', code: 'f_colon' }).includes('colon'), 'codes');
ok(topicsOf({ label: 'Heart attack' }).includes('heart') && topicsOf({ label: 'BRCA1 mutation' }).includes('brca'), 'heart, brca');

/* 1. colon: USMSTF 2017 */
{
  const s = familySteps([E('Colon cancer', 'father', 52)], P(30, 'male'));
  const c = get(s, 'family-colon');
  ok(c?.startAge === 40 && c.kind === 'screen-earlier' && !c.now, 'dad at 52 → start 40', c);
  ok(/your dad's colon cancer at 52/.test(c?.text.en ?? '') && /at 40, instead of 45/.test(c?.text.en ?? ''), 'wording en', c?.text.en);
  ok(/de su papá a los 52/.test(c?.text.es ?? '') && /papa ou a 52 an/.test(c?.text.ht ?? ''), 'wording es/ht', c?.text);
  const d = get(familySteps([E('Colon cancer', 'mother', 45)], P(30, 'female')), 'family-colon');
  ok(d?.startAge === 35 && /every 5 years/.test(d.text.en), 'mom at 45 → start 35, colonoscopy every 5 years', d);
  const e = get(familySteps([E('Colon cancer', 'father', 70)], P(42, 'male')), 'family-colon');
  ok(e?.startAge === 40 && e.now && e.kind === 'screen-now' && /stool test/.test(e.text.en), 'dad at 70, person 42 → now, usual tests', e);
  const two = get(familySteps([E('Colon cancer', 'father', 72), E('Colon cancer', 'sister', 68)], P(38, 'female')), 'family-colon');
  ok(two?.startAge === 40 && /every 5 years/.test(two.text.en), 'two first-degree at any age → colonoscopy from 40', two);
  ok(!get(familySteps([E('Colon cancer', 'uncle', 50)], P(30, 'male')), 'family-colon'), 'uncle alone → no earlier colon start');
  ok(get(familySteps([E('Colon cancer', 'father')], P(30, 'male')), 'family-colon')?.unsure?.includes('onset_age'), 'unknown age asks for it');
  ok(!get(familySteps([E('Colon cancer', 'father', 50)], P(80, 'male')), 'family-colon'), 'not past 75');
}
/* 2. breast */
{
  const s = familySteps([E('Breast cancer', 'mother', 38)], P(25, 'female'));
  const b = get(s, 'family-breast');
  ok(b?.startAge === 30 && /mammograms at 30 instead of 40/.test(b.text.en), 'mom at 38 → ask about 30 (not before 30)', b);
  ok(get(s, 'family-brca-counseling')?.sensitive === true, 'breast ≤50 → counseling, sensitive');
  const m = familySteps([E('Breast cancer', 'sister', 62)], P(45, 'female'));
  ok(get(m, 'family-breast')?.now === true && !get(m, 'family-brca-counseling'), 'sister at 62 → risk check now, no counseling', ids(m));
  ok(!get(familySteps([E('Breast cancer', 'mother', 40)], P(40, 'male')), 'family-breast'), 'men get no mammogram step');
  ok(!!get(familySteps([E('Breast cancer', 'mother', 40)], P(40, 'male')), 'family-brca-counseling'), 'men can get BRCA counseling (NCCN)');
  const side = familySteps([E('Breast cancer', 'paternal_aunt', 66), E('Breast cancer', 'paternal_grandmother', 70)], P(35, 'female'));
  ok(!!get(side, 'family-brca-counseling'), 'two on the same side → counseling', ids(side));
  const split = familySteps([E('Breast cancer', 'paternal_aunt', 66), E('Breast cancer', 'maternal_grandmother', 70)], P(35, 'female'));
  ok(!get(split, 'family-brca-counseling'), 'two on different sides, both late → no counseling', ids(split));
}
/* 3. ovarian, pancreatic, male breast, known BRCA → counseling */
for (const [label, rel] of [['Ovarian cancer', 'maternal_aunt'], ['Pancreatic cancer', 'father'], ['Male breast cancer', 'uncle'], ['BRCA2 mutation', 'sister']])
  ok(!!get(familySteps([E(label, rel, 60)], P(30, 'female')), 'family-brca-counseling'), `${label} → counseling`);
/* 4. Lynch */
{
  ok(!!get(familySteps([E('Uterine cancer', 'mother', 46)], P(28, 'female')), 'family-lynch-counseling'), 'uterine at 46 → Lynch counseling');
  ok(!!get(familySteps([E('Colon cancer', 'father', 48)], P(28, 'male')), 'family-lynch-counseling'), 'colon at 48 → Lynch counseling');
  const three = familySteps([E('Colon cancer', 'father', 66), E('Stomach cancer', 'paternal_uncle', 70), E('Uterine cancer', 'paternal_aunt', 61)], P(30, 'male'));
  ok(!!get(three, 'family-lynch-counseling'), 'three Lynch cancers → counseling', ids(three));
  ok(!get(familySteps([E('Colon cancer', 'father', 66)], P(30, 'male')), 'family-lynch-counseling'), 'one late colon → no Lynch counseling');
  ok(!!get(familySteps([E('Lynch syndrome', 'mother')], P(30, 'male')), 'family-lynch-counseling'), 'known Lynch → counseling');
}
/* 5. prostate (talk, never public) */
{
  const s = familySteps([E('Prostate cancer', 'father', 60)], P(38, 'male'));
  const pr = get(s, 'family-prostate');
  ok(pr?.startAge === 45 && pr.kind === 'talk' && pr.public === false, 'dad at 60 → talk at 45, not public', pr);
  ok(get(familySteps([E('Prostate cancer', 'father', 58), E('Prostate cancer', 'brother', 50)], P(38, 'male')), 'family-prostate')?.startAge === 40, 'two young → 40');
  ok(get(familySteps([E('Prostate cancer', 'father', 75)], P(38, 'male')), 'family-prostate')?.startAge === 50, 'dad at 75 → 50');
  ok(!get(familySteps([E('Prostate cancer', 'father', 60)], P(38, 'female')), 'family-prostate'), 'women: none');
}
/* 6. diabetes (ADA 2026 §2) */
{
  const a = get(familySteps([E('Type 2 diabetes', 'mother')], P(28, 'female', 29)), 'family-diabetes');
  ok(a?.now === true && /A1c/.test(a.text.en) && /35/.test(a.text.en), 'mom + BMI 29 → A1c now', a);
  const b = get(familySteps([E('Diabetes', 'father')], P(28, 'male')), 'family-diabetes');
  ok(b?.now === false && b.unsure?.includes('bmi'), 'no BMI → ask for it', b);
  ok(!get(familySteps([E('Diabetes', 'father')], P(40, 'male', 30)), 'family-diabetes'), '35+: the everyone rule covers it');
  ok(!get(familySteps([E('Type 1 diabetes', 'father')], P(28, 'male', 30)), 'family-diabetes'), 'type 1 in family: not this rule');
}
/* 7. heart */
{
  const h = get(familySteps([E('Heart attack', 'father', 50)], P(25, 'male')), 'family-heart');
  ok(h?.now === true && /Lp\(a\)/.test(h.text.en) && !h.unsure, 'dad at 50 → cholesterol + Lp(a) now', h);
  ok(!get(familySteps([E('Heart attack', 'father', 70)], P(25, 'male')), 'family-heart'), 'dad at 70 → no early step');
  ok(!!get(familySteps([E('Heart attack', 'mother', 60)], P(25, 'male')), 'family-heart'), 'mom at 60 (<65) → yes');
  ok(get(familySteps([E('Heart disease', 'father')], P(25, 'male')), 'family-heart')?.unsure?.includes('onset_age'), 'unknown age → asks how old');
}
/* 8. AAA */
ok(get(familySteps([E('Abdominal aortic aneurysm', 'brother')], P(67, 'female')), 'family-aaa')?.now === true, 'AAA brother, 67 → ultrasound now');

/* never diagnose; always "ask"/"tell"/"talk"/"plan"; three languages; sources */
{
  const all = familySteps(
    [E('Colon cancer', 'father', 52), E('Breast cancer', 'mother', 44), E('Prostate cancer', 'brother', 55), E('Type 2 diabetes', 'mother'), E('Heart attack', 'father', 50), E('Ovarian cancer', 'maternal_aunt', 60), E('Abdominal aortic aneurysm', 'father'), E('Stomach cancer', 'grandfather', 70)],
    P(30, 'female', 27),
  );
  ok(all.length >= 6, 'many steps', ids(all));
  for (const s of all) {
    ok(/\b(ask|tell|talk|plan)\b/i.test(s.text.en) && !/\byou have\b|\bdiagnos/i.test(s.text.en), `${s.id}: asks, never diagnoses`, s.text.en);
    ok(!!s.text.es && !!s.text.ht && s.text.es !== s.text.en && s.text.ht !== s.text.en, `${s.id}: es and ht`);
    ok(s.sources.length > 0 && s.sources.every((x) => /^https:\/\//.test(x.url) && x.year > 1990), `${s.id}: sourced`);
    ok(s.review === true, `${s.id}: marked for clinician review`);
    if (s.sensitive) ok(!s.public, `${s.id}: sensitive is never public`);
  }
  const pub = familyForPublicSurfaces(all);
  ok(pub.every((s) => !/counsel|genetic|gene|BRCA|Lynch/i.test(s.text.en)), 'Home/notifications: no genetic words', pub.map((s) => s.id));
  ok(!pub.some((s) => s.kind === 'talk' || s.kind === 'counseling'), 'no talk/counseling on public surfaces');
  ok(familyForAI(all, 'en', false).every((x) => !/counsel/i.test(x.text)), 'cloud AI without consent: no counseling items');
  ok(familyForAI(all, 'es', true).some((x) => /consejero/.test(x.text)), 'with consent: counseling in Spanish');
  ok(familySteps([E('Colon cancer', 'father', 40)], P(16, 'male')).length === 0, 'minors: nothing');
}
/* care-rules flags from the graph */
{
  const f = familyFlags([E('Colon cancer', 'father', 52), E('Heart attack', 'father', 70), E('Heart attack', 'brother', 50), E('Breast cancer', 'maternal_aunt', 60), E('Colon cancer', 'uncle', 50), E('f_sugar', null, undefined, 'f_sugar')]);
  ok(f.includes('colon') && f.includes('heart-early') && f.includes('breast') && f.includes('diabetes'), 'flags', f);
  ok(familyFlags([E('Colon cancer', 'uncle', 50)]).length === 0, 'uncle colon alone: no colon flag (care-rules colorectal-family is first-degree)');
}
/* knowledge-graph prior: only a ranking, only for what rules don't know */
{
  ok((kgTopics({ label: 'Gallbladder cancer' }).cancer ?? 0) >= 0.6, 'kg: gallbladder → cancer family', kgTopics({ label: 'Gallbladder cancer' }));
  ok((kgTopics({ label: 'Asthma' }).cancer ?? 0) === 0, 'kg: asthma → nothing');
  const t = familySteps([E('Gallbladder cancer', 'uncle', 60)], P(40, 'male'));
  const tell = t.find((s) => s.kind === 'tell-doctor');
  ok(!!tell && !tell.public && /your uncle's gallbladder cancer at 60/.test(tell.text.en) && !/graph|knowledge/i.test(tell.text.en), 'kg: tell your doctor, from their own record', tell?.text.en);
  ok(familySteps([E('Asthma', 'mother')], P(40, 'male')).length === 0, 'asthma in family → no step');
}

console.log(`family-screening: ${pass} passed, ${fails.length} failed`);
if (fails.length) {
  fails.forEach((f) => console.error('✗', f));
  process.exit(1);
}
