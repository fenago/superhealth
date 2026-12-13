/**
 * Care team, lookup, cues, check-in, blood type and "said" lab checks (pure modules only).
 * Run: bun scripts/care-selftest.ts
 */
import { ALL_TYPES, donatesTo, explainBlood, pairNote, receivesFrom, redCellsOk } from '@/data/blood-types';
import { parseBloodType } from '@/lib/blood-type';
import { classifyLooseFact, doctorLinks, doctorsByRules, enrichFromResults, priceRange, roleFromText, splitAddress } from '@/lib/care-parse';
import { buildCues, type CueInput } from '@/lib/cues';
import { draftLabRequest } from '@/lib/lab-request';
import { labKeyOrSlug, matchLabName } from '@/lib/lab-name';
import { parseNppes } from '@/lib/npi';
import { contactsByRules, labsByRules } from '@/lib/said-rules';
import { buildCandidates, isDue, pickQuestions } from '@/lib/profile-checkin';
import { exchangeGate } from '@/lib/learn-gate';
import { DEFAULT_LEARN, learningAllowed, learnSourceOf, setLearnCache } from '@/lib/learn-prefs';
import { foundKind, foundToValue, valueToFound } from '@/lib/fact-edit';

let fails = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};

// Blood type parsing
check('O positive', parseBloodType("I'm O positive") === 'O+', parseBloodType("I'm O positive"));
check('ABO/Rh report', parseBloodType('ABO Group: AB  Rh Type: Negative') === 'AB-', parseBloodType('ABO Group: AB  Rh Type: Negative'));
check('not "a positive person"', parseBloodType("I'm a positive person") === null);
check('Spanish', parseBloodType('Mi tipo de sangre es B negativo') === 'B-', parseBloodType('Mi tipo de sangre es B negativo'));

// Blood compatibility (NEEDS CLINICIAN REVIEW content; rules are standard)
check('O- gives to all', donatesTo('O-').length === 8);
check('AB+ receives from all', receivesFrom('AB+').length === 8);
check('A+ receives A+, A-, O+, O-', receivesFrom('A+').sort().join(',') === ['A+', 'A-', 'O+', 'O-'].sort().join(','), receivesFrom('A+'));
check('Rh+ never to Rh-', !ALL_TYPES.some((d) => d.endsWith('+') && ALL_TYPES.some((r) => r.endsWith('-') && redCellsOk(d, r))));
check('A- pregnancy note', !!explainBlood('A-', 'en').pregnancy && !explainBlood('A+', 'en').pregnancy);
check('pair Rh note', !!pairNote({ name: 'Ana', type: 'O-' }, { name: 'Luis', type: 'A+' }, 'en') && !pairNote({ name: 'A', type: 'O+' }, { name: 'B', type: 'A+' }, 'en'));
check('Spanish words', explainBlood('O+', 'es').common.includes('100'));

// Care parsing
check('role: Internal Medicine → pcp', roleFromText('Internal Medicine') === 'pcp');
check('role: Cardiovascular Disease → cardiology', roleFromText('Cardiovascular Disease') === 'cardiology');
check('role: patient services → staff', roleFromText('Patient Services Representative') === 'staff');
const said = doctorsByRules('My cardiologist Dr. Patel said my heart is fine.');
check('doctor from words', said.length === 1 && said[0].name.includes('Patel') && !said[0].name.includes('said'), said);
check('links', doctorLinks({ name: 'Jane Smith', practice: '', address: '1 Main St, Miami, FL 33101', npi: '1234567890', specialty: '' }).some((l) => l.id === 'npi'));
check('address split', splitAddress('1 Main St, Miami, FL 33101').state === 'FL', splitAddress('1 Main St, Miami, FL 33101'));
check('needle fear → fear', classifyLooseFact("I'm scared of needles") === 'fear');
check('no car → access', classifyLooseFact("I don't drive") === 'access');
check('enrich: email from results', enrichFromResults([{ url: 'https://x.com', title: 'Dr Jane', description: 'Contact jane@clinic.com', markdown: '' }], 'Jane').email === 'jane@clinic.com');
check('price range', (priceRange([{ url: 'a', title: '', description: 'metformin $4.00 to $12.50', markdown: '' }]) ?? { low: 0 }).low === 4);

// NPPES parse
const nppes = parseNppes({
  result_count: 1,
  results: [
    {
      number: '1234567890',
      enumeration_type: 'NPI-1',
      basic: { first_name: 'JANE', last_name: 'SMITH', credential: 'MD' },
      addresses: [{ address_purpose: 'LOCATION', address_1: '1 MAIN ST', city: 'MIAMI', state: 'FL', postal_code: '331011234', telephone_number: '305-555-0100', fax_number: '305-555-0101' }],
      taxonomies: [{ desc: 'Internal Medicine', primary: true }],
    },
  ],
});
check('NPPES → match', nppes.matches.length === 1 && nppes.matches[0].phone.includes('305') && nppes.matches[0].role === 'pcp', nppes);

// Cues
const base: CueInput = { today: '2026-12-13', doctors: [], hasPharmacy: false, lastVisitOn: null, followUps: [], labsOut: [], hasLabs: false, lowMeds: [], tele: { low: 30, high: 90 } } as unknown as CueInput;
const cues = buildCues(base).map((c) => c.id);
check('no doctor → telehealth cue', cues.includes('noDoctor'), cues);
check('no pharmacy → cue', cues.includes('pharmacy'), cues);

// Check-in: never the same six twice
const cands = buildCandidates({ today: '2026-12-13', bloodType: null, doctors: [], followUpsDue: [], meds: [], labs: [], hasPharmacy: false, allergiesKnown: false, lastVisitOn: null, insuranceKnown: false } as never);
const first = pickQuestions(cands, []);
const second = pickQuestions(cands, first.map((q) => q.id));
check('6 questions', first.length === 6, first.length);
check('not the same six', second.map((q) => q.id).sort().join() !== first.map((q) => q.id).sort().join(), second.map((q) => q.id));

// Lab names said in words
check('A1c', matchLabName('my A1c') === 'a1c');
check('vitamin D level', matchLabName('vitamin D level') === 'vitd');
check('hep C test', matchLabName('hep C test') === 'hcv');
check('unknown kept as said', labKeyOrSlug('Lyme titer') === 'said:lyme titer', labKeyOrSlug('Lyme titer'));

// Labs and contacts said in words
const labs = labsByRules('my A1c was 7.0 last July, and cholesterol 237. My doctor said my vitamin D is low. My hep C test was negative.');
check('4 said labs', labs.length === 4, labs);
check('A1c 7.0 % with a month', labs[0]?.value === '7.0' && labs[0]?.detail === '%' && /^\d{4}-07$/.test(labs[0]?.date ?? ''), labs[0]);
check('hep C negative', labs.some((l) => /hep c/i.test(l.name) && l.value === 'negative'), labs);
const ct = contactsByRules('Thanks,\nJane Doe\nPatient Services Representative\nLabcorp\n(800) 555-1234 ext. 123\njane.doe@labcorp.com');
check('email signature → contact', ct[0]?.name === 'Jane Doe' && ct[0]?.org === 'Labcorp' && ct[0]?.ext === '123' && ct[0]?.email === 'jane.doe@labcorp.com', ct);
const em = 'From: Jane Doe <jane.doe@labcorp.com>\n\nYour hep C test was negative and your A1c was 6.1 %.\n\nThanks,\nJane Doe\nPatient Services Representative\nLabcorp\n(800) 555-1234 ext. 123\njane.doe@labcorp.com';
check('"Jane" is not January', labsByRules(em).every((l) => !l.date), labsByRules(em));
check('signature under a From: line', contactsByRules(em)[0]?.name === 'Jane Doe' && contactsByRules(em)[0]?.org === 'Labcorp', contactsByRules(em));
check('no signature → nothing', contactsByRules('I feel fine today').length === 0);

// Lab request draft
const d = draftLabRequest({ how: 'email', doctorName: 'Dr. Lee', patientName: 'Ana' });
check('draft asks for PDF', /PDF/.test(d) && /Dr\. Lee's office/.test(d), d);

// "Learn about me": with the switch off, learnFromExchange stops at its gate (nothing extracted or queued)
const personal = 'My cardiologist Dr. Patel put me on metformin 500 mg';
const ON = { ...DEFAULT_LEARN };
check('learn: on by default', DEFAULT_LEARN.on && DEFAULT_LEARN.chats && DEFAULT_LEARN.pastes && DEFAULT_LEARN.photos && DEFAULT_LEARN.checkins);
check('learn: on → chat is read', exchangeGate(personal, { source: 'chat' }, ON) === null, exchangeGate(personal, { source: 'chat' }, ON));
check('learn: master off → queues nothing', exchangeGate(personal, { source: 'chat' }, { ...ON, on: false }) === 'learning_off');
check('learn: chats off → chat not read', exchangeGate(personal, { source: 'chat' }, { ...ON, chats: false }) === 'learning_off');
check('learn: chats off, Tell still read', exchangeGate(personal, { source: 'interview' }, { ...ON, chats: false }) === null);
check('learn: pastes off → Tell/Visit not read', exchangeGate(personal, { source: 'interview' }, { ...ON, pastes: false }) === 'learning_off');
check('learn: paused 24 h', exchangeGate(personal, {}, { ...ON, pausedUntil: Date.now() + 3_600_000 }) === 'learning_off');
check('learn: pause ends', exchangeGate(personal, {}, { ...ON, pausedUntil: Date.now() - 1 }) === null);
check('learn: crisis never read', exchangeGate('I want to kill myself, my doctor is Dr. Patel', {}, ON) === 'flagged');
check('learn: photo source → photos switch', learnSourceOf('photo') === 'photos' && !learningAllowed('photos', { ...ON, photos: false }));
setLearnCache({ checkins: false });
check('learn: check-ins off → never due', !isDue({ lastAt: 0, lastIds: [], snoozeUntil: 0, remind: true }));
setLearnCache({ checkins: true });
check('learn: check-ins on → due', isDue({ lastAt: 0, lastIds: [], snoozeUntil: 0, remind: true }));

// Fact editor: a found item → fields → back, keeping what it said
const med = { key: 'm', type: 'medication' as const, name: 'Metformin', detail: '50 mg', how: 'twice a day', on: true };
const mv = foundToValue(med);
check('editor: medicine fields', foundKind(med) === 'medicine' && mv.name === 'Metformin' && mv.dose === '50 mg' && mv.often === 'twice a day', mv);
const fixed = valueToFound(med, { ...mv, dose: '500 mg' });
check('editor: fix keeps quote', fixed.detail === '500 mg' && fixed.quote === 'Metformin 50 mg twice a day', fixed);
const lab = { key: 'l', type: 'lab' as const, name: 'my A1c', value: '7.2', detail: '%', on: true };
const lv = foundToValue(lab);
check('editor: lab picks catalog test', lv.testId === 'hemoglobin-a1c' && lv.value === '7.2', lv);
const neg = foundToValue({ key: 'h', type: 'lab', name: 'hep C test', value: 'negative', on: true });
check('editor: word result → qual', neg.qual === 'negative' && neg.value === '', neg);
const cond = valueToFound({ key: 'c', type: 'condition', name: 'asthma', on: true }, { name: 'Asthma', since: '2019', resolved: '1' });
check('editor: condition resolved', cond.resolved === true && cond.date === '2019' && cond.quote === 'asthma', cond);

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nAll care checks passed');
