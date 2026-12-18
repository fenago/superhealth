/**
 * "Your life" and "Family health history" (lib/life-basics.ts, lib/family-history.ts): the facts saved, read back
 * (ages grow with the years), the AI profile line, and family rows that the screening rules and chat facts read.
 * Run: bun scripts/life-basics-selftest.ts
 */
import { familyPlans, familyRow, ILLNESSES, illnessLabel, shownRow } from '@/lib/family-history';
import { familyFlags, familySteps } from '@/lib/family-screening';
import { hasLife, lifeFacts, lifeFromFacts, lifeLine, type Life } from '@/lib/life-basics';

let bad = 0;
const ok = (name: string, pass: boolean, got?: unknown) => {
  if (!pass) bad++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : `\n     got: ${JSON.stringify(got)?.slice(0, 400)}`}`);
};

// ---- Your life ----
const life: Life = {
  partner: { name: 'Maria', age: 52 },
  kids: [{ name: 'Leo', age: 9 }, { name: '  ', age: undefined }],
  pets: [{ kind: 'Dog', name: 'Max' }, { kind: '' }],
  home: 'family',
  work: 'night shift nurse',
  caresFor: 'my mother',
};
const facts = lifeFacts(life, 2026);
ok('one fact per item, blanks dropped', facts.length === 6, facts);
ok('partner saved with the year of the age', facts.some((f) => f.text === 'Partner: Maria, age 52 in 2026' && f.tag === 'life:partner'), facts);
ok('pet saved plainly', facts.some((f) => f.text === 'Pet: dog named Max'), facts);
ok('looking after someone is a caregiving fact', facts.some((f) => f.tag === 'life:cares' && f.category === 'caregiving'), facts);
const rows = facts.map((f) => ({ text: f.text, tags: JSON.stringify([f.tag]) }));
const back = lifeFromFacts(rows, 2028);
ok('ages grow with the years (52 in 2026 reads 54 in 2028)', back.partner?.name === 'Maria' && back.partner?.age === 54, back.partner);
ok('kids, pets, home, work, care read back', back.kids[0]?.name === 'Leo' && back.kids[0]?.age === 11 && back.pets[0]?.name === 'Max' && back.pets[0]?.kind === 'dog' && back.home === 'family' && back.work === 'night shift nurse' && back.caresFor === 'my mother', back);
ok('other facts are ignored', !hasLife(lifeFromFacts([{ text: 'Smoking: never smoked', tags: '["body:smoke"]' }], 2026)));
const line = lifeLine(back);
ok('profile line names them', /partner Maria, 54/.test(line) && /pets: dog Max/.test(line) && /lives with family/.test(line) && /looks after my mother/.test(line), line);
ok('nothing saved: no line', lifeLine({ kids: [], pets: [] }) === '');
ok('only an age is fine', lifeFacts({ partner: { age: 40 }, kids: [], pets: [] }, 2026)[0]?.text === 'Partner: age 40 in 2026');

// ---- Family health history ----
const dad = familyRow({ relative: 'father', illness: { id: 'f_colon' }, age: 52 });
ok('a picked illness keeps its code, relative and age', dad?.label === 'Father: Colon cancer' && dad.code === 'f_colon' && dad.relative === 'father' && dad.onset_age === 52, dad);
const mom = familyRow({ relative: 'mother', illness: { text: '  lupus ' } });
ok('typed illness: no code, no age', mom?.label === 'Mother: lupus' && mom.code === null && mom.onset_age === null, mom);
ok('nothing picked: nothing saved', familyRow({ relative: 'sister', illness: { text: ' ' } }) === null);
ok('a silly age is dropped', familyRow({ relative: 'sister', illness: { id: 'f_heart' }, age: 400 })?.onset_age === null);
// Several at once (owner, 2026-12-18: "diabetes: mother, father, sister, grandparents" let me pick only one).
const many = familyPlans(['mother', 'father', 'sister', 'grandmother', 'grandfather'], [{ id: 'f_sugar' }], { age: 50 });
ok('five relatives with diabetes: five rows', many.length === 5 && new Set(many.map((p) => p.label)).size === 5 && many.every((p) => p.code === 'f_sugar'), many);
ok('several picked: no age guessed for all of them', many.every((p) => p.onset_age === null), many);
const two = familyPlans(['mother', 'father'], [{ id: 'f_sugar' }, { id: 'f_bp' }]);
ok('two relatives x two illnesses: four rows', two.length === 4, two);
ok('already saved pairs are skipped', familyPlans(['mother', 'father'], [{ id: 'f_sugar' }], { saved: [many[0].label] }).length === 1);
ok('one relative, one illness keeps the age', familyPlans(['father'], [{ id: 'f_colon' }], { age: 52 })[0]?.onset_age === 52);
ok('the same pick twice is one row', familyPlans(['mother', 'mother'], [{ id: 'f_sugar' }]).length === 1);
ok('Mom and Dad with the same illness are two rows (labels differ)', familyRow({ relative: 'mother', illness: { id: 'f_heart' } })?.label !== familyRow({ relative: 'father', illness: { id: 'f_heart' } })?.label);
ok('the interview boxes are all here', ['f_sugar', 'f_heart', 'f_bp', 'f_chol', 'f_colon', 'f_breast', 'f_prostate', 'f_bone'].every((id) => ILLNESSES.some((i) => i.id === id)));
ok('Spanish and Creole names', illnessLabel('f_heart', 'es').startsWith('Enfermedad del corazón') && illnessLabel('f_colon', 'ht') === 'Kansè kolon');
const box = shownRow({ id: 'x', label: 'Heart disease or stroke', code: 'f_heart', relative: null, onset_age: null }, 'en');
ok('an interview box with no relative asks who', box.needsWho && box.what === 'Heart disease or stroke', box);
const shown = shownRow({ id: 'y', label: 'Father: Colon cancer', code: 'f_colon', relative: 'father', onset_age: 52 }, 'es');
ok('a saved row in Spanish', shown.what === 'Cáncer de colon' && shown.age === 52 && !shown.needsWho, shown);

// The screening rules read these rows as they are saved.
const steps = familySteps([{ label: dad!.label, code: dad!.code, relative: dad!.relative, onsetAge: dad!.onset_age }], { age: 45, sex: 'male' });
ok("Dad's colon cancer at 52: colon screening comes earlier", steps.some((s) => /colon/i.test(s.id) || s.because.some((b) => /colon/i.test(b.condition))), steps.map((s) => s.id));
ok('family flags see it', familyFlags([{ label: dad!.label, code: dad!.code, relative: dad!.relative, onsetAge: dad!.onset_age }]).length > 0);

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
