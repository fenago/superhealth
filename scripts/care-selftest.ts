/**
 * Care team, lookup, cues, check-in, blood type and "said" lab checks (pure modules only).
 * Run: bun scripts/care-selftest.ts
 */
import { ALL_TYPES, donatesTo, explainBlood, pairNote, receivesFrom, redCellsOk } from '@/data/blood-types';
import { parseBloodType } from '@/lib/blood-type';
import { affiliationsFromText, classifyLooseFact, isVaAffiliation, mergeProfiles, otherOffices, profileFromJson, sameOffice, streetKey, doctorLinks, doctorsByRules, enrichFromResults, priceRange, roleFromText, splitAddress } from '@/lib/care-parse';
import { buildCues, type CueInput } from '@/lib/cues';
import { draftLabRequest } from '@/lib/lab-request';
import { labKeyOrSlug, matchLabName } from '@/lib/lab-name';
import { parseNppes } from '@/lib/npi';
import { contactsByRules, labsByRules, withContext } from '@/lib/said-rules';
import { bmi, bodyLine, bodyRecords, parseHeight, parseWeight, weightChange, withWeight } from '@/lib/body-basics';
import { recentlyAdded } from '@/lib/graph/recent';
import { fromAI } from '@/lib/checkin-ai-parse';
import { buildCandidates, isDue, pickQuestions } from '@/lib/profile-checkin';
import { exchangeGate } from '@/lib/learn-gate';
import { DEFAULT_LEARN, learningAllowed, learnSourceOf, setLearnCache } from '@/lib/learn-prefs';
import { foundKind, foundToValue, valueToFound } from '@/lib/fact-edit';

let fails = 0;
const emptyOffice = () => ({ name: '', address: '', city: '', state: '', zip: '', phone: '', source: '' });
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
{
  // Their own doctor first: once a doctor is saved, visit cues open that doctor, never generic telehealth.
  const withDoc = { ...base, doctors: [{ id: 'd7', name: 'Dr. Rivera', isPrimary: true }], lastVisitOn: '2025-01-02', followUps: [{ on: '2026-11-01', what: 'A1c recheck', doctor: '' }], labsOut: [{ test: 'A1c', date: '2026-12-01' }] } as CueInput;
  const cs = buildCues(withDoc);
  const fu = cs.find((c) => c.id === 'followUp');
  const lab = cs.find((c) => c.id === 'lab');
  check('own doctor: follow-up opens that doctor', fu?.route === '/you/doctor/d7' && fu.vars.doctor === 'Dr. Rivera', fu);
  check('own doctor: lab cue asks that doctor', lab?.route === '/you/doctor/d7' && lab.action === 'care.cue_lab_a2', lab);
  check('own doctor: no cue sends to generic telehealth', cs.every((c) => !c.route.startsWith('/need/doctor')), cs.map((c) => c.route));
  const old = buildCues({ ...withDoc, followUps: [], labsOut: [] }).find((c) => c.id === 'oldVisit');
  check('own doctor: yearly check-up names them', old?.route === '/you/doctor/d7' && old.sub === 'care.cue_oldVisit_s2', old);
  // "In case it was wrong": the visit cue offers "I had a visit" (quick log); no doctor offers "Add my doctor".
  check('old visit: "I had a visit" opens the quick log', old?.alt?.action === 'care.cue_hadVisit_a' && old.alt.route === '/you/visit?quick=1', old?.alt);
  const none = buildCues({ ...withDoc, lastVisitOn: null, followUps: [], labsOut: [] }).find((c) => c.id === 'oldVisit');
  check('no visit saved: same second choice', none?.title === 'care.cue_noVisit_t' && none.alt?.route === '/you/visit?quick=1', none);
  const recentVisit = buildCues({ ...withDoc, lastVisitOn: '2026-10-15', followUps: [], labsOut: [] });
  check('a visit 2 months ago: no visit cue', !recentVisit.some((c) => c.id === 'oldVisit'), recentVisit.map((c) => c.id));
}
{
  const nd = buildCues(base).find((c) => c.id === 'noDoctor');
  check('no doctor: "Add my doctor" next to the video visit', nd?.alt?.action === 'care.cue_addDoctor_a' && nd.alt.route === '/you/doctor-add', nd?.alt);
  check('other cues: one action only', buildCues(base).filter((c) => c.id !== 'noDoctor' && c.id !== 'oldVisit').every((c) => !c.alt));
}

// Check-in: 2 to 6 questions, what's new first, never the same ones back to back
const NOW = Date.parse('2026-12-13T12:00:00');
const plain = { today: '2026-12-13', bloodType: null, doctors: [], followUpsDue: [], meds: [], labs: [], hasPharmacy: false, allergiesKnown: false, lastVisitOn: null, insuranceKnown: false };
const cands = buildCandidates(plain as never);
const first = pickQuestions(cands, {}, NOW);
check('nothing new → a short set (3)', first.length === 3, first.map((q) => q.id));
check('a mix: at least one tap question', first.some((q) => q.kind === 'choice' || q.kind === 'yesno'), first.map((q) => q.kind));
const askedOnce = Object.fromEntries(first.map((q) => [q.id, NOW]));
const second = pickQuestions(cands, askedOnce, NOW + 2 * 86_400_000);
check('next time: different questions', second.length >= 2 && !second.some((q) => askedOnce[q.id]), second.map((q) => q.id));
const recent = {
  flagged: [
    { id: 'l1', label: 'Glucose', flag: 'H', date: '2026-12-10', days: 3 },
    { id: 'l2', label: 'LDL', flag: 'H', date: '2026-12-10', days: 3 },
    { id: 'l3', label: 'TSH', flag: 'L', date: '2026-12-10', days: 3 },
  ],
  meds: [{ id: 'm1', name: 'Lisinopril', days: 7 }],
  conditions: [{ id: 'c1', name: 'High blood pressure', days: 5 }],
  visits: [{ id: 'v1', date: '2026-12-01', days: 12, hasFollowUp: false }],
};
const busy = pickQuestions(buildCandidates({ ...plain, recent } as never), {}, NOW);
check('something new → asked first', busy[0]?.fresh === true && busy[0].id.startsWith('lab:'), busy.map((q) => q.id));
check('never more than 6', busy.length <= 6 && busy.length >= 2, busy.length);
check('at most 2 lab questions', busy.filter((q) => q.id.startsWith('lab:')).length <= 2);
check('new medicine asked with taps', busy.some((q) => q.id === 'newMed:m1' && q.kind === 'choice' && (q.options?.length ?? 0) >= 3), busy.map((q) => q.id));
const stopOpt = busy.find((q) => q.id === 'newMed:m1')?.options?.find((o) => o.stop);
check('"I stopped taking it" marks the medicine stopped', !!stopOpt);
const doneFresh = Object.fromEntries(busy.map((q) => [q.id, NOW]));
const later = pickQuestions(buildCandidates({ ...plain, recent } as never), doneFresh, NOW + 400 * 86_400_000);
check('a question about something new is never asked twice', !later.some((q) => q.fresh && doneFresh[q.id]), later.map((q) => q.id));
const life = cands.find((q) => q.id === 'life:sleep' || q.category === 'lifestyle')!;
const lifeAgain = (days: number) => pickQuestions(cands.filter((q) => q.id === life.id || q.kind === 'text'), { [life.id]: NOW }, NOW + days * 86_400_000).some((q) => q.id === life.id);
check('daily-life question waits ~4 months', !lifeAgain(30) && lifeAgain(121));
const talkPick = pickQuestions(cands, Object.fromEntries(cands.filter((q) => q.kind !== 'talk').slice(0, 3).map((q) => [q.id, NOW])), NOW);
check('talk question takes the last place when due', talkPick.at(-1)?.kind === 'talk' && talkPick.length <= 6, talkPick.map((q) => q.id));
check('fill-in-the-blank: new care providers', cands.some((q) => q.id === 'newProvider' && q.kind === 'text'));

// The AI's questions: tap answers only, nothing sensitive, at most 2
const ai = fromAI({ questions: [
  { q: 'Have you felt more thirsty than usual lately?', options: [{ label: 'Yes', fact: 'Feels more thirsty than usual' }, { label: 'No', fact: '' }] },
  { q: 'Did you get an HIV test recently?', options: [{ label: 'Yes' }, { label: 'No' }] },
  { q: 'No question mark here', options: [{ label: 'a' }, { label: 'b' }] },
  { q: 'Only one answer?', options: [{ label: 'a' }] },
  { q: 'Has the cough gotten better since your visit?', options: [{ label: 'Better' }, { label: 'Same' }, { label: 'Worse', fact: 'Cough is worse since the visit' }] },
  { q: 'A third good one, should be cut?', options: [{ label: 'a' }, { label: 'b' }] },
] });
check('AI: 2 kept (thirst, cough)', ai.length === 2 && ai.every((q) => q.ai && q.kind === 'choice'), ai.map((q) => q.text));
check('AI: sensitive question dropped', !ai.some((q) => /hiv/i.test(q.text)));
check('AI: empty fact left out', ai[0].options?.[1]?.fact === undefined);
check('AI: junk → none', fromAI('nope').length === 0 && fromAI(null).length === 0);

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
check('learn: check-ins off → never due', !isDue({ lastAt: 0, lastIds: [], asked: {}, snoozeUntil: 0, remind: true }));
setLearnCache({ checkins: true });
check('learn: check-ins on → due', isDue({ lastAt: 0, lastIds: [], asked: {}, snoozeUntil: 0, remind: true }));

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

// Build 41: facts that make sense alone, body basics, recently added.
{
  const w = withContext(['Your new primary care doctor: Dr. Jossie McCloud, DO, family medicine.', 'She was assigned to you on Nov 22.', '• Last visit: Nov 22, 2026 at 1:30 PM EST.', 'Her visit summary is in your Circle portal.', 'Call the front desk with questions.']);
  check('context: pronoun and bullet lines join the doctor line', w.length === 2 && /McCloud.*assigned.*Last visit.*visit summary/.test(w[0]), w);
  check('height: 5\'10" and 178 cm', parseHeight(`5'10"`) === 70 && Math.round(parseHeight('178 cm') ?? 0) === 70 && parseHeight('5’9') === 69 && parseHeight('5’10”') === 70, [parseHeight(`5'10"`), parseHeight('178 cm')]);
  check('weight: lb and kg', parseWeight('180') === 180 && parseWeight('82 kg') === 181, [parseWeight('180'), parseWeight('82 kg')]);
  let b = withWeight({ heightIn: 70 }, 190, Date.parse('2026-03-01'));
  b = withWeight(b, 184, Date.parse('2026-12-01'));
  check('weight history and change', weightChange(b)?.lb === -6 && bmi(b) === 26.4, [weightChange(b), bmi(b)]);
  check('body line for the AI', /height 5 ft 10 in/.test(bodyLine({ ...b, smoke: 'never' })) && /-6 lb since 2026-03-01/.test(bodyLine(b)) && /never smoked/.test(bodyLine({ ...b, smoke: 'never' })), bodyLine(b));
  const pt = (ref: string, at: number, sensitive = false) => ({ ref, table: 't', kind: 'condition', person: 'me', label: ref, text: ref, date: null, sensitive, suggested: false, row: { id: ref, created_at: at } }) as never;
  const r = recentlyAdded([pt('a', 1000), pt('b', 3000), pt('c', 2000, true)], 5);
  check('recently added: newest first, private hidden', r.map((x) => x.point.ref).join() === 'b,a', r.map((x) => x.point.ref));
}

// Full doctor profile: offices and affiliations merged across sources (synthetic doctor, synthetic places).
{
  const site = profileFromJson(
    {
      locations: [
        { name: 'Harbor Family Care', address: '1200 West Palm Way, Suite 210', city: 'Lakeview', state: 'FL', zip: '33001', phone: '(555) 010-2000' },
        { address: '88 Orchid Boulevard, Bayside, FL 33002' },
      ],
      affiliations: ['Lakeview Regional Hospital', 'Bayside VA Medical Center'],
      boardCertifications: ['Board Certified in Internal Medicine'],
      languages: ['english', 'Spanish'],
      acceptingNewPatients: true,
      email: 'not an email',
      website: 'https://harbor.example.org',
    },
    'https://harbor.example.org/dr-sample',
  );
  const dir = profileFromJson(
    {
      locations: [
        { address: '1200 W. Palm Way #210', city: 'Lakeview', state: 'fl', zip: '33001-1234', phone: '' },
        { address: '88 Orchid Blvd', city: 'Bayside', state: 'FL', zip: '33002', phone: '555.010.3000' },
      ],
      affiliations: ['Lakeview Regional Hospital', 'U.S. Department of Veterans Affairs Bayside Medical Ctr'],
      boardCertifications: ['American Board of Internal Medicine'],
      languages: ['Spanish', 'Haitian Creole'],
      insurances: ['Medicare', 'medicare'],
    },
    'https://directory.example.com/dr-sample',
  );
  const npiOffice = { ...emptyOffice(), address: '1200 West Palm Way Ste 210', city: 'Lakeview', state: 'FL', zip: '33001', phone: '555-010-2000', source: 'npi' };
  const merged = mergeProfiles([site, dir, { ...site, locations: [npiOffice], affiliations: [], sources: [] }]);
  check('profile: one-line address split into city', site.locations[1].city === 'Bayside' && site.locations[1].zip === '33002', site.locations[1]);
  check('profile: bad email dropped', site.email === '', site.email);
  check('streetKey: suite and abbreviations', streetKey('1200 West Palm Way, Suite 210') === streetKey('1200 W. Palm Way #210'), [streetKey('1200 West Palm Way, Suite 210'), streetKey('1200 W. Palm Way #210')]);
  check('streetKey: "Fl" street name kept', streetKey('5 Flamingo Rd') === '5 flamingo rd', streetKey('5 Flamingo Rd'));
  check('sameOffice: different cities differ', !sameOffice(site.locations[0], { address: '1200 West Palm Way', city: 'Bayside', zip: '33002' }));
  check('merge: two offices in two cities', merged.locations.length === 2 && merged.locations.map((o) => o.city).sort().join() === 'Bayside,Lakeview', merged.locations);
  check('merge: phone filled from the second source', merged.locations.find((o) => o.city === 'Bayside')?.phone === '555-010-3000', merged.locations);
  check('merge: VA affiliation kept once, listed first', merged.affiliations.length === 2 && isVaAffiliation(merged.affiliations[0]), merged.affiliations);
  check('merge: board certification once', merged.boardCertifications.length === 1, merged.boardCertifications);
  check('merge: languages deduped', merged.languages.join() === 'English,Spanish,Haitian Creole', merged.languages);
  check('merge: insurance deduped', merged.insurances.length === 1, merged.insurances);
  check('merge: new patients', merged.acceptingNewPatients === true);
  const others = otherOffices(merged, '1200 W Palm Way Ste 210, Lakeview, FL 33001');
  check('other offices: saved one left out', others.length === 1 && others[0].city === 'Bayside', others);
  check('other offices: saved address in a city with none found', otherOffices(merged, '9 Elm St, Northtown, FL 33003').length === 2);
  const snip = affiliationsFromText(
    [
      { url: 'https://www.va.gov/bayside-health-care/staff-profiles/sample', title: 'Dr. Alex Sample | VA Bayside', description: 'Alex Sample, MD, internal medicine at Bayside VA Medical Center.' },
      { url: 'https://news.example.com/x', title: 'Another doctor', description: 'Dr. Other Person is affiliated with Lakeview Regional Hospital.' },
      { url: 'https://hosp.example.com/x', title: 'Alex Sample, MD', description: 'Dr. Sample is affiliated with Lakeview Regional Hospital and teaches.' },
    ],
    'Dr. Alex Sample',
  );
  check('snippets: VA and hospital for this doctor only', snip.length === 2 && snip.some(isVaAffiliation) && snip.some((x) => /Lakeview Regional Hospital/.test(x)), snip);
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}

{
  // Body basics go into the graph's records: vitals with standard names, one lifestyle fact per topic.
  const first = bodyRecords({}, { heightIn: 70, weights: [{ at: Date.parse('2026-12-15T12:00:00'), lb: 170 }], waistIn: 34, smoke: 'never', drink: 'some', activeDays: 3 }, '2026-12-15');
  check('body → records: height, weight, waist, BMI as vitals', ['Height', 'Waist', 'Weight', 'BMI'].every((n) => first.vitals.some((v) => v.name === n)) && first.vitals.find((v) => v.name === 'Weight')?.value_text === '170' && first.vitals.find((v) => v.name === 'BMI')?.value_text === '24.4', first.vitals);
  check('body → records: smoking, alcohol, activity as facts', first.facts.length === 3 && first.facts.some((f) => f.tag === 'body:smoke' && /never/.test(f.text)), first.facts);
  const prev = { heightIn: 70, weights: [{ at: Date.parse('2026-12-15T12:00:00'), lb: 170 }], waistIn: 34, smoke: 'never' as const, drink: 'some' as const, activeDays: 3 };
  const same = bodyRecords(prev, prev, '2026-12-16');
  check('body → records: nothing changed, nothing written', !same.vitals.length && !same.facts.length && !same.clear.length, same);
  const changed = bodyRecords(prev, { ...prev, weights: [...prev.weights, { at: Date.parse('2026-12-20T12:00:00'), lb: 165 }], smoke: 'current' }, '2026-12-20');
  check('body → records: a new weight and a changed habit update the graph', changed.vitals.some((v) => v.name === 'Weight' && v.value_text === '165' && v.measured_on === '2026-12-20') && changed.vitals.some((v) => v.name === 'BMI') && changed.facts.some((f) => f.tag === 'body:smoke' && /now/.test(f.text)) && !changed.vitals.some((v) => v.name === 'Height'), changed);
  const cleared = bodyRecords(prev, { ...prev, drink: undefined }, '2026-12-20');
  check('body → records: a cleared answer clears its fact', cleared.clear.includes('body:drink'), cleared);
}

{
  // Readings go into each person's record as vitals rows, and come back the same.
  const { readingRows, rowsToReadings } = await import('@/lib/reading-rows');
  const t = Date.parse('2026-12-15T08:00:00');
  const bp = readingRows({ t, kind: 'bp', sys: 132, dia: 84, pulse: 71 });
  check('reading → rows: pressure and the cuff pulse', bp.length === 2 && bp[0].name === 'Blood pressure' && bp[0].value_text === '132/84' && bp[1].name === 'Heart rate', bp);
  const sugar = readingRows({ t, kind: 'glucose', mgdl: 104.4, fasting: true });
  check('reading → rows: fasting sugar', sugar.length === 1 && sugar[0].value_text === '104' && sugar[0].context === 'fasting', sugar);
  const back = rowsToReadings([...bp, ...sugar].map((r, i) => ({ ...r, measured_at: t, measured_on: '2026-12-15', created_at: t + i })));
  check('rows → readings: pulse joins its pressure; fasting kept', back.length === 2 && back.some((r) => r.kind === 'bp' && r.sys === 132 && r.pulse === 71) && back.some((r) => r.kind === 'glucose' && r.fasting === true), back);
  check('reading → rows: an empty reading writes nothing', readingRows({ t, kind: 'bp' }).length === 0);
}
// Chat "learned" facts: a question the person asked is never proposed as a medicine (owner report, Dec 15).
{
  const { parseSummary, factsFromMemoryBlock } = await import('@/lib/ai-summary');
  const fromChat = parseSummary(JSON.stringify({ summary: ['Asked about health'], facts: [{ kind: 'med', text: "What's going on with my overall health" }, { kind: 'med', text: 'Ozempic 0.25 mg' }] }));
  check('chat facts: the question is not a medicine; Ozempic is', !!fromChat && fromChat.facts.map((f) => f.text).join() === 'Ozempic 0.25 mg', fromChat?.facts);
  const block = factsFromMemoryBlock({ profile: { meds: ["What's going on with my overall health", 'vitamin D'] }, facts: [] });
  check('chat memory block: only real medicines', block.map((f) => f.text).join() === 'vitamin D', block);
}
console.log('\nAll care checks passed');
