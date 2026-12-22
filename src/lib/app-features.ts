/**
 * The AI's map of the whole app: every feature in src/lib/features.ts (the same list the Tools
 * screen, src/app/(home,you,map,more,ask)/tools/index.tsx, is built from), with when to suggest it and which promise
 * it serves. Pure (no native modules), so scripts/ai-selftest.ts can check it with bun.
 *
 * - APP_FEATURES: the full catalog (id, route, what it does, when to suggest it, promise).
 * - catalogPrompt(): the compact version put into every engine's system prompt (agent.ts).
 * - suggestFeatures(text, profile): a code-side safety net. The small on-phone model sometimes
 *   forgets its "actions" block, so the chat also adds chips for obvious intents
 *   ("I don't have insurance and need a doctor" → Where to go now; "my Ozempic is too expensive" →
 *   Lower prices for the medicines you take), personalized by the profile (language, medicines).
 */
import { FEATURES, type Feature, type ToolPromise } from '@/lib/features';
import { phoneWords } from '@/lib/platform-words';
import { isSugarFoodQuestion } from '@/lib/sugar-foods';
import { isLabelQuestion } from '@/lib/food-label';
import { isDiabetesPageAsk } from '@/lib/diabetes-words';

/** The three promises, plus Foundation (safety, you, settings) and Extra. Bills count under Doctor (cost of care). */
export type Pillar = 'doctor' | 'medicine' | 'labs' | 'foundation' | 'extra';
export type AppFeature = { id: string; route: string; title: string; what: string; when: string; promise: Pillar };

const PILLAR: Record<ToolPromise, Pillar> = { doctor: 'doctor', bills: 'doctor', medicine: 'medicine', labs: 'labs', safety: 'foundation', you: 'foundation', extra: 'extra' };

/** When the AI should suggest each feature. Every feature has a line; a missing one falls back to its tagline. */
const WHEN: Record<string, string> = {
  va: 'is a veteran or uses the VA (Veterans Affairs): VA medical records or Blue Button download, VA pharmacy copays or refills by mail, VA urgent care or community care, labs through the VA care team, or the Veterans Crisis Line (988 then press 1)',
  triage: 'feeling sick or hurt, no insurance, unsure where to go (video visit, urgent care, clinic, ER) or what it costs',
  nearby: 'needs a clinic, low-cost or sliding-fee clinic, pharmacy or urgent care near them',
  visitprep: 'has a doctor or telehealth visit coming up, wants questions ready',
  translate: 'speaks a language other than English (Spanish, Haitian Creole, Chinese, Vietnamese…) and will talk with a doctor, nurse or pharmacist (live interpreter)',
  call: 'needs to phone a clinic, hospital, insurer or pharmacy and wants exact words',
  visit: 'wants to record and remember what the doctor said',
  vitalskit: 'has a video visit or telehealth call coming up and wants pulse, breathing, temperature, blood pressure or a throat or rash photo ready for the doctor',
  skin: 'has a wound, mole, rash, cut or skin spot and wants to track it with photos over time, or asks if it is getting better or worse',
  report: 'wants a one-page health summary to show a new doctor',
  cheaper: 'any medicine costs too much (brand or generic, Ozempic, insulin, inhalers), no insurance for medicine',
  pillscan: 'has a pill bottle and wants reminders and refills set up from a photo',
  cabinet: 'has many pill bottles, wants to clean out the medicine cabinet, find expired or duplicate medicines, or add all their medicines at once',
  receipt: 'has a pharmacy receipt or price tag and wonders if they paid too much, or wants to see what they could save in a year',
  interactions: 'asks if medicines, supplements or alcohol are safe together',
  refills: 'worried about running out of a medicine or refill timing',
  reminders: 'forgets doses or checkups',
  scan: 'has a medicine or supplement box and wants to know what it is',
  label: 'cannot read or understand a pill bottle label',
  took: 'not sure if they already took today’s dose',
  technique: 'uses an inhaler, spacer, insulin pen, eye drops, nasal spray or EpiPen and wants to learn or check how to use it, or the medicine doesn’t seem to work',
  handsfree: 'wants to talk to the app instead of typing or reading (low vision, hands busy, reads slowly)',
  pharmacy: 'going to the pharmacy and wants to ask for the lowest price',
  labtests: 'wants a blood test or other lab test (cholesterol, A1C, thyroid) at a cash price, maybe without a doctor visit',
  labphoto: 'has a lab report (paper, photo, screenshot, PDF or Word file, even an old one) and wants every result saved and explained',
  labresults: 'wants to see their saved lab results, how a test changed over time, or whether a number is rising or falling',
  insights: 'wants personal picks: which tests, questions and next steps fit them',
  explain: 'has a confusing medical letter, form or notice',
  coverage: 'no insurance, lost Medicaid, wants free or low-cost coverage',
  bill: 'got a medical bill that looks wrong or too high',
  aid: 'cannot pay a hospital bill (charity care, financial aid)',
  appeal: 'insurance said no to a claim, test or medicine',
  card: 'confused by their insurance card, deductible or copay',
  emergency: 'wants an emergency card with allergies and medicines for paramedics',
  alerts: 'heat, storms or bad air could affect their health',
  fall: 'lives alone or worried about falls',
  memory: 'wants to see or fix what the app knows about them',
  interview: 'wants the app to know them better quickly',
  family: 'cares for a child, parent or partner and wants a profile for them',
  health: 'has an Apple Watch, cuff or scale to connect',
  voice: 'would rather say their medicines than type them',
  lock: 'wants the app locked with Face ID',
  persona: 'wants the AI to talk in a different style',
  aisettings: 'wants to change which AI answers or add their own key (Google, Anthropic or Ollama)',
  simple: 'needs bigger buttons and a simpler app (older adult, low vision)',
  motion: 'wants to change the moving backgrounds',
  widgets: 'wants Home Screen widgets or Siri',
  progress: 'wants to see streaks and progress',
  week: 'wants a weekly summary to share',
  weekly: 'wants to know how their health is going overall, what changed (new results, trends), what is coming up (refills, follow-ups, tests due) or what to do next; good after new lab results or a visit',
  wrapped: 'wants their year in health',
  wins: 'wants to see money saved and wins',
  snap: 'has anything to photograph (pill, bill, meal, result) and isn’t sure which tool fits',
  checkin: 'wants a quick daily check-in on how they feel',
  history: 'wants to look back at what they logged',
  meter: 'has a blood pressure or blood sugar reading to save',
  steps: 'wants to walk more or see steps',
  phonechecks: 'wants to see every check the phone can do (heart, breathing, movement, eyes, mind) in one list, or asks what the phone can measure',
  walktest: 'wants a 6-minute walk test for heart or lung fitness',
  outdoors: 'wants to track outdoor walking speed, time outside, how far they get from home (life-space), or daylight exposure',
  pulse: 'wants to check heart rate or heart rate variability (stress and recovery) with the camera; also gives rough camera estimates of blood oxygen and blood pressure that are not reliable',
  facepulse: 'wants to check heart rate without touching the phone, with the front camera looking at their face',
  pupil: 'wants to track how their pupils react to light over time (not for a head injury or a sudden uneven pupil: 911 first)',
  eyecolor: 'wonders if their eyes look yellow (jaundice) or their inner eyelid or nails look pale (anemia); a rough photo estimate that points to a blood test',
  journal: 'wants a simple dated photo journal of anything on the body (for tracking a wound, mole or rash, suggest skin first)',
  mood: 'wants to track mood over time (not for a crisis: 988 first)',
  night: 'worried about coughing or snoring at night',
  voicecheck: 'wants to track their voice over time (hoarseness, a weak or shaky voice, slower speech)',
  lung: 'wants to check their lungs or peak flow (asthma, COPD, short of breath) and has no peak flow meter; an estimate, not spirometry',
  sleepbreath: 'worried about breathing pauses or sleep apnea at night and has no watch or sleep tracker',
  hearing: 'wonders if they need a hearing test',
  vision: 'wonders if their eyesight changed',
  plate: 'wants to know how a meal fits their health',
  sugarfoods: 'has high blood sugar, prediabetes, diabetes or a high A1c and asks what to eat: carbs, zero-sugar or low-sugar foods and snacks (Quest chips or bars), keto, Mediterranean eating, the plate method, or cheap foods that help',
  diabetes: 'has diabetes or prediabetes and wants one place for it: a carb goal (a day, a meal, a snack, keto or low carb, net carbs), eating hours for fasting, reminders for insulin, Ozempic or another diabetes medicine, A1c and time in range, signs to watch (peeing at night, numb toes, swollen feet, foot sores) or the checkups to keep up',
  foodlabel: 'holds a packaged food or drink and wants to know if it is OK for them: the Nutrition Facts (sodium, carbs, sugar, fat), the ingredients, allergens, seed oils or additives',
  menu: 'eating out and wants dishes that fit their health',
  graph: 'wants to see how their health facts connect',
  labday: 'has booked or plans a lab test and wants a fasting reminder, the price, or what to bring',
  prevention: 'asks which screenings, checkups or shots they should get for their age (colon or breast cancer screening, blood pressure, vaccines), or what is recommended at their age, or whether to start earlier because a parent, brother or sister had colon, breast or prostate cancer, diabetes or early heart disease',
  labcorp: 'wants to browse Labcorp OnDemand tests or prices, a full checkup panel (Advanced Health Panel), a genetic risk test (Genetic Health Panel), or a specific test like hormones, allergy, immunity or vitamins they can order themselves',
  hometests: 'wants a test they can buy at a drugstore (CVS, Walgreens, Walmart) and do at home: COVID or flu, pregnancy, ovulation, UTI, HIV self-test, A1C, cholesterol, FIT colon test, blood sugar meter or drug test',
  steady: 'notices hand shaking or trembling, or wonders if a medicine made their hands shaky',
  swelling: 'has swollen ankles, feet or legs and wants to measure or track the swelling week to week (one leg suddenly swollen and painful: call the doctor today; with shortness of breath: 911)',
  breathing: 'wants to count their breaths a minute (breathing rate) with the phone, without a device on the body',
  range: 'wants to measure how far a shoulder, elbow or knee moves (range of motion, after an injury or surgery) or check forward head posture',
  tapping: 'feels their fingers or hands are slower or clumsier, or wants a quick finger tapping speed check to compare each hand over time',
  spiral: 'notices shaky handwriting or a hand tremor and wants to see how steady a drawn line is, each hand, over time',
  thinking: 'worries about memory or thinking (forgetting words or names, feeling foggy, a family member noticed) and wants a quick connect-the-dots and word recall check to compare with their own past results',
  colorvision: 'wonders about color blindness, has trouble telling colors apart, or notices colors or contrast look faded or washed out (glare, night driving)',
  sitstand: 'worried about falling or weak legs, has trouble getting up from a chair, or wants a 30-second chair stand test of leg strength (older adults)',
  tug: 'worried about falling, walks slower or uses a cane or walker, or wants the Timed Up and Go test doctors use for fall risk',
  scg: 'wants to check heart rate or whether the heartbeat is steady without a watch or camera, lying down with the phone on the chest',
  footfeel: 'has diabetes, numb, tingling or burning feet, or wants a rough check of feeling in the toes before asking for a foot exam',
  gait: 'worried about falling, feels unsteady or slower when walking, or wants to check walking speed or balance (an older adult, after an illness, or on a medicine that causes dizziness)',
  reaction: 'feels slowed down, foggy or drowsy (poor sleep, a new medicine, after a concussion) and wants a quick reaction-time check to compare over time',
  triggers: 'thinks weather, pressure changes, heat, humidity, pollen or bad air set off headaches, joint pain, asthma, sinus trouble or low mood',
  fast: 'thinks someone may be having a stroke (face droop, arm weakness, slurred speech): call 911 first, then this check',
  brief: 'wants a short daily brief',
  headsup: 'wants proactive heads-ups',
  sensors: 'asks a question where weather, steps or Apple Health matter',
  lookups: 'asks about recalls, medicine names or finding a licensed doctor',
};

/** Not suggested as a chip: the chat itself. */
const SELF = new Set(['chat', 'ask']);

/** Care team, lab-results request, profile check-in and Premium search (You tab screens). */
const CARE_FEATURES: AppFeature[] = [
  { id: 'requestlabs', route: '/you/request-labs', title: 'Request my lab results', what: 'A ready message asking the doctor’s office for all past results, with the full PDF reports', when: 'has had blood work before, or asks about past results, or their results aren’t in the app yet', promise: 'labs' },
  { id: 'careteam', route: '/you/care-team', title: 'My care team', what: 'Doctors, pharmacy and other contacts with call, email and directions', when: 'mentions their doctor, a specialist, a pharmacy, or a lab or billing contact', promise: 'doctor' },
  { id: 'adddoctor', route: '/you/doctor-add', title: 'Add my doctor', what: 'Find your doctor in the free NPI Registry and save their details', when: 'names a doctor who isn’t saved yet, or wants a doctor’s phone, fax or address', promise: 'doctor' },
  { id: 'profilecheck', route: '/you/checkin', title: 'Quick questions', what: 'Every few days, 2 to 6 quick questions about what is new (tap, fill in, or just talk) to keep the profile up to date', when: 'wants answers that fit them better, their profile looks out of date, or they just added labs, a medicine, a condition or a visit', promise: 'foundation' },
  { id: 'nextsteps', route: '/', title: 'Your next step', what: 'The one thing most worth doing now, from your own record: a follow-up, a result to ask about, a refill, a lower price, a lab test you may be due for or a number that is missing, with why and one button; put it away with Done, Not now or Not for me. Also one true thing from your health map each day', when: 'asks what to do next, what they should do now, or what the app suggests for them', promise: 'foundation' },
  { id: 'bodybasics', route: '/you/profile', title: 'Body basics', what: 'Height, weight over time, waist, smoking, alcohol and exercise, so lab ranges, screenings and answers fit you', when: 'mentions their weight, height, BMI, smoking, drinking or exercise, or wants to track weight', promise: 'foundation' },
  { id: 'yourlife', route: '/you/profile', title: 'Your life', what: 'Partner, kids, pets, who they live with, work and who they look after, all optional, so answers fit their real life', when: 'mentions their partner, spouse, kids, pets, who they live with, their job, or someone they look after, or wants answers to fit their life', promise: 'foundation' },
  { id: 'familyhistory', route: '/you/profile', title: 'Family health history', what: 'Which relative had which illness and at what age, so screenings can start earlier when they should', when: 'mentions an illness a parent, brother, sister, grandparent or child had, or asks about family history or illnesses that run in the family', promise: 'foundation' },
  { id: 'recentlearned', route: '/you', title: 'Recently added', what: 'What Super Health learned most recently and when, and re-reading everything with a bigger AI', when: 'asks whether something was saved, what the app knows now, or switched to a bigger AI model', promise: 'foundation' },
  { id: 'addrecord', route: '/you/tell', title: 'Add a record', what: 'The + at the top of every screen: add any health record by photo, several screenshots from their photos at once, file (PDF, Word, text, a hospital or VA download), pasted text, talking or typing; you pick what to save, or Yes, add all', when: 'has medical records, papers or a file to add, asks where to upload or add a record or screenshots, or downloaded records from a portal or the VA', promise: 'foundation' },
  { id: 'importfiles', route: '/imports', title: 'Add many files', what: 'Pick many health files at once (PDFs, scanned PDFs, Word, text, hospital or VA downloads, photos); each is read on the phone page by page, with progress and Stop, and saved to Documents and photos', when: 'has a lot of records, a long export or a folder of PDFs or scans to add, asks how to upload many files at once, or asks about files still being added', promise: 'foundation' },
  { id: 'findspecialist', route: '/you/find-specialist', title: 'Find a specialist', what: 'Search the web for specialists near your city who take new patients, then add one as your doctor (needs your own Firecrawl key; only the specialty and city are searched)', when: 'needs or was referred to a specialist (endocrinologist, cardiologist, dermatologist, psychiatrist) or has no doctor and wants one nearby', promise: 'doctor' },
  { id: 'webresearch', route: '/you/web-research', title: 'Web research', what: 'Search the web, read a page, list or read a whole site, or send an agent to research a question, with your own Firecrawl key; only what you type is sent, and nothing is saved', when: 'wants to look something up on the web, read a specific page or website, or research a question across many sites (prices, clinics, programs)', promise: 'foundation' },
  // The health graph's own tools (graph-db-v3.md §4, §5): the graph doctor, Check these, Change history.
  // Fall-risk nudge (fall-risk.ts): the phone checks, changes from the person's usual and medicines linked to falls, in plain words.
  { id: 'fallrisk', route: '/tools/gait', title: 'My fall risk signs', what: 'What your walking speed, chair stands, up-and-go and balance checks, and medicines linked to falls, say about your chance of falling, in plain words with what to ask your doctor (CDC STEADI cut-points; never a prediction)', when: 'asks about their chance of falling or fall risk, feels unsteady, or wants to know what their walking, balance, chair stand or up-and-go checks and medicines mean for falls', promise: 'doctor' },
  { id: 'graphdoctor', route: '/graph-doctor', title: 'Check my graph', what: 'Checks on the phone that the links between your records are right (proof for every link, nothing pointing at deleted records, no mix-up between family members, private things kept private, dates that make sense), with live progress, safe fixes and what needs you', when: 'thinks the app linked things wrong, sees a duplicate or a wrong date, or asks whether their records and links are right', promise: 'foundation' },
  { id: 'checkthese', route: '/check-these', title: 'Check these', what: 'One list of what the app is not sure about (AI suggestions, possible duplicates like two copies of the same doctor, links read from visit notes, links that broke a rule), each with where it came from and why; answer Yes, No or Not mine, and undo any answer', when: 'wants to confirm or reject what the app suggested, merge duplicates, or says something in their records is not theirs', promise: 'foundation' },
  { id: 'graphhistory', route: '/change-history', title: 'Change history', what: 'Everything added or changed in the health graph (files, AI reads, your own fixes), newest first, why each thing is there, and Undo', when: 'asks why something is in their records, where it came from, or wants to undo a change or a fix', promise: 'foundation' },
  { id: 'graphlayers', route: '/health-map?focus=you&depth=2', title: 'My health map in rings', what: 'Walk out from yourself in rings: your things, then what each links to, then what those build on (1, 2, 3 or all steps out); every line is a link saved in your records with why it is there, suggested links only when you turn them on and drawn dotted; tap a thing to walk out from it and go back along the trail', when: 'wants to see how their health things connect beyond one step, how a medicine, result or doctor ties to other things, or why two things are linked', promise: 'foundation' },
  { id: 'search_my_health', route: '/search', title: 'Search my health', what: 'The magnifying glass on every screen: one search, on the phone, over your own medicines, health problems, allergies, doctors and pharmacy, lab results with the latest value, readings, visits, documents (with the matching words) and the app\u2019s tools; typos and brand or generic names are fine, and a medicine offers Check price, Refill and Remind me', when: 'wants to find something in their own records (a medicine, a test result, a doctor, a document) or asks where something is in the app', promise: 'foundation' },
  { id: 'backup', route: '/more/backup', title: 'Back up my record', what: 'Save the whole health record, photos and documents to one password-locked file in Files, iCloud Drive or Google Drive, see how big the record is, and bring it back on a new phone', when: 'wants to back up, save, export or copy their record, is getting or lost a phone, asks how much space the record takes, or wants to restore a backup', promise: 'foundation' },
  { id: 'arrangecare', route: '/you?arrange=1', title: 'Arrange My Care', what: 'Move the parts of My Care up or down, fold them to their title, or hide the ones you don’t use; emergency help and urgent alerts always stay on top', when: 'wants to move, reorder, hide or show a part of My Care (medicines, labs, documents, body basics), or says My Care is too long or cluttered', promise: 'foundation' },
  { id: 'premiumsearch', route: '/you/premium-search', title: 'Premium search', what: 'Use your own Firecrawl key for doctor reviews, hours and price ranges', when: 'wants doctor reviews, a website or hours, or a specialist nearby', promise: 'foundation' },
];

export const APP_FEATURES: AppFeature[] = [
  ...FEATURES.filter((f) => f.tier !== 'dev' && !SELF.has(f.id)).map((f) => ({
    id: f.id,
    route: f.route,
    title: f.title,
    what: f.tagline,
    when: phoneWords(WHEN[f.id] ?? f.tagline),
    promise: PILLAR[f.promise],
  })),
  ...CARE_FEATURES,
];

export const appFeature = (id: string) => APP_FEATURES.find((f) => f.id === id);

const PILLAR_NAME: Record<Pillar, string> = {
  doctor: 'Talk to a doctor (and the cost of care)',
  medicine: 'Affordable medicine',
  labs: 'Affordable lab tests',
  foundation: 'Safety, profile and settings',
  extra: 'Extras',
};

/** Every feature, grouped by promise, one short line each: "id: title — suggest when …". */
export function catalogPrompt(focus?: 'doctor' | 'medicine' | 'labs'): string {
  const order: Pillar[] = focus ? [focus, ...(['doctor', 'medicine', 'labs', 'foundation', 'extra'] as Pillar[]).filter((p) => p !== focus)] : ['doctor', 'medicine', 'labs', 'foundation', 'extra'];
  return order
    .map((p) => {
      const xs = APP_FEATURES.filter((f) => f.promise === p);
      return xs.length ? `${PILLAR_NAME[p]}:\n${xs.map((f) => `- ${f.id}: ${f.title} — ${f.when}`).join('\n')}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

// ---- Code-side suggestions for obvious intents ----

export type SuggestProfile = { lang?: string; meds?: string[]; uninsured?: boolean };

const R = {
  noIns: /\b(no|without|don.?t have|lost( my)?|can.?t afford)\b[^.?!]{0,20}\b(insurance|coverage|medicaid)\b|\buninsured\b|sin seguro|no tengo seguro|pa gen asirans|san asirans/i,
  sick: /\b(sick|fever|hurts?|pain|cough|rash|infection|feel (bad|awful|terrible)|need (a|to see a) doctor|see a doctor|urgent care|telehealth|video visit|clinic)\b|enferm[oa]|me duele|fiebre|m(é|e)dico|cl(í|i)nica|malad|doktè|lafyèv/i,
  visit: /\b(appointment|doctor.?s? visit|visit with|telehealth visit|video visit|check-?up|see my doctor)\b|\bcita\b|consulta|randevou|vizit/i,
  medCost: /\b(expensive|afford|pay less|cheaper|cost|price|coupon|discount|too much)\b|caro|precio|pagar menos|cuesta|ch(è|e)|pri\b|peye mwens/i,
  med: /\b(medicine|medication|meds?|pills?|prescription|rx|insulin|inhaler|ozempic|wegovy|mounjaro|eliquis|jardiance|statin|metformin|lisinopril|atorvastatin|rosuvastatin)\b|medicina|medicamento|pastilla|receta|medikaman|grenn/i,
  labTest: /\b(lab tests?|blood tests?|blood work|cholesterol test|a1c|thyroid test|test without a doctor|get tested)\b|an(á|a)lisis|prueba de sangre|laboratorio|tès san|laboratwa/i,
  labcorp: /\b(labcorp|advanced health panel|genetic (health )?(panel|test)|full (blood )?panel|all the (lab )?tests)\b|pruebas? gen(é|e)ticas?|tès jenetik/i,
  homeTest: /\b(home tests?|at-home tests?|tests? (at|from) home|test (myself )?at home|(cvs|walgreens|walmart|drugstore|pharmacy) tests?|over the counter tests?|otc tests?|self-tests?)\b|prueba(s)? (casera|en casa)|prueba de (la )?farmacia|hacerme la prueba en casa|tès lakay|fè tès lakay|tès famasi/i,
  prevent: /\b(screenings?|what (tests|shots|vaccines) should i (get|have)|check-?ups? (for|at) my age|colonoscopy|mammogram|which vaccines)\b|pruebas de detecci(ó|o)n|qu(é|e) vacunas|tès depistaj/i,
  labResult: /\b(lab results?|my results|explain my (labs?|results)|test results?)\b|resultados|rezilta/i,
  bill: /\b(bill|charged|invoice|statement)\b|factura|cuenta del hospital|bòdwo/i,
  denied: /\b(denied|denial|appeal|refused to cover|won.?t cover)\b|negaron|apelar|refize/i,
  card: /\b(insurance card|deductible|copay|coinsurance|out-of-pocket)\b|deducible|copago/i,
  interactions: /\b(together|mix|interact|interaction|with alcohol)\b|juntos|mezclar|ansanm/i,
  refill: /\b(refill|run(ning)? out|ran out)\b|resurtir|se me acab/i,
  remind: /\b(forget|forgot|remind)\b|olvid|bliye/i,
  letter: /\b(letter|form|notice|paperwork)\b|carta|formulario|lèt|fòm/i,
  reading: /\b(blood pressure reading|sugar reading|glucose reading|my (bp|blood pressure|sugar) (is|was))\b/i,
  interpreter: /\b(interpreter|translate|translator|spanish|creole|my english)\b|int(é|e)rprete|traduc|entèprèt|tradui/i,
  phone: /\b(call|phone)\b.{0,20}\b(clinic|hospital|insurance|pharmacy|office)\b|qu(é|e) decir|kisa pou m di/i,
  pillBottle: /\b(pill bottle|bottle label)\b|frasco|bokal/i,
  technique: /\b(inhaler|spacer|insulin pen|eye ?drops?|nasal spray|epipen|auto-?injector)\b.{0,40}\b(use|using|technique|right way|correctly|work)\b|\b(how|right way) (do i |to )?use (my |an? )?(inhaler|insulin pen|eye ?drops?|nasal spray|epipen)\b|c(ó|o)mo (uso|usar) (mi |el |la )?(inhalador|pluma|gotas)|kijan pou m sèvi ak (enalatè|plim)/i,
  skin: /\b(wound|mole|rash|scab|sore|spot on my skin|skin spot)\b|herida|lunar|sarpullido|erupci(ó|o)n|blesi|bouton|gratèl/i,
  videoVisit: /\b(video visit|telehealth|virtual visit|online doctor)\b|videoconsulta|consulta virtual|vizit videyo/i,
  cabinet: /\b(medicine cabinet|all my (pill )?bottles|expired (medicine|pills)|old (medicine|pills)|clean out)\b|botiqu(í|i)n|medicinas vencidas|medikaman ki ekspire/i,
  receipt: /\b(receipt|price tag|paid \$?\d|overpaid|paid too much)\b|recibo|pagu(é|e) demasiado|resi\b/i,
  overall: /\b(how am i doing|how('?s| is) my health|my week in health|weekly (review|summary)|what should i do next)\b|c(ó|o)mo voy|mi semana de salud|kijan m ap fè|semèn sante/i,
};

/**
 * Feature ids to offer for a message, best first (up to 3). Used with the AI's own "actions" block:
 * the AI's choices come first, these fill in. Personalized: Spanish/Creole speakers going to a doctor
 * get the interpreter; someone with saved medicines asking about cost gets "Pay less".
 */
export function suggestFeatures(text: string, profile: SuggestProfile = {}): string[] {
  const t = text.toLowerCase();
  const out: string[] = [];
  const add = (...ids: string[]) => ids.forEach((id) => !out.includes(id) && appFeature(id) && out.push(id));
  const nonEnglish = !!profile.lang && profile.lang !== 'en';
  const aboutVisit = R.visit.test(t) || /\b(doctor|nurse)\b|m(é|e)dico|doktè/i.test(t);
  if (R.sick.test(t) || (R.noIns.test(t) && /\b(doctor|care|clinic|sick)\b|m(é|e)dico|doktè/i.test(t))) add('triage');
  if (R.medCost.test(t) && (R.med.test(t) || (profile.meds ?? []).some((m) => m && t.includes(m.toLowerCase().split(' ')[0])))) add('cheaper');
  if (R.labResult.test(t)) add('labphoto');
  if (R.homeTest.test(t)) add('hometests');
  if (R.prevent.test(t)) add('prevention');
  if (R.labTest.test(t)) add('labtests');
  if (R.labcorp.test(t)) add('labcorp');
  if (R.visit.test(t)) add('visitprep');
  if (nonEnglish && aboutVisit) add('translate');
  if (R.interpreter.test(t)) add('translate');
  if (R.denied.test(t)) add('appeal');
  if (R.bill.test(t)) add('bill', 'aid');
  if (R.card.test(t)) add('card');
  if (R.noIns.test(t)) add('coverage');
  if (R.interactions.test(t) && R.med.test(t)) add('interactions');
  if (R.refill.test(t)) add('refills');
  if (R.remind.test(t) && R.med.test(t)) add('reminders');
  if (R.pillBottle.test(t)) add('pillscan');
  if (R.letter.test(t)) add('explain');
  if (R.reading.test(t)) add('meter');
  if (R.phone.test(t)) add('call');
  if (R.sick.test(t) && profile.uninsured) add('nearby');
  if (R.technique.test(t)) add('technique');
  if (R.overall.test(t)) add('weekly');
  if (isSugarFoodQuestion(text)) add('sugarfoods');
  if (isDiabetesPageAsk(text)) add('diabetes');
  if (isLabelQuestion(text)) add('foodlabel');
  if (R.skin.test(t)) add('skin');
  if (R.videoVisit.test(t)) add('vitalskit');
  if (R.cabinet.test(t)) add('cabinet');
  if (R.receipt.test(t) && (R.med.test(t) || R.medCost.test(t))) add('receipt');
  return out.slice(0, 3);
}

/** Merge the AI's chosen features with the code-side ones: the AI's first, no repeats, at most 3. */
export function mergeActions(fromAI: Feature[], ids: string[]): Feature[] {
  const out = [...fromAI];
  for (const id of ids) {
    if (out.length >= 3) break;
    const f = FEATURES.find((x) => x.id === id);
    if (f && !out.some((x) => x.id === id)) out.push(f);
  }
  return out.slice(0, 3);
}
