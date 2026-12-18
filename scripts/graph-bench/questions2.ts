/**
 * The graph benchmark, set 2: made-up people from scripts/kb-testset (Rosa and her son Leo; Walter and his wife
 * Joan; Nina). Today is 2026-12-17.
 *
 * CONV: multi-turn chats. Turns are separated by " || "; only the LAST turn is graded, and it leans on the earlier
 * turns for its meaning (pronouns, "and before that?", "how about my son?").
 * HEALTH: questions about the person's health as a connected whole (conditions, the tests that track them, the
 * medicines and doctors linked to them, causes, what changed, what is still open). Each says where its facts live:
 * [rows] structured rows only, [doc] document text only, [both] rows and documents.
 *
 * Every expected value was read from the records (kb-testset/generate.ts, kb-testset/people2.ts), never from an
 * answer; the record id is quoted next to each question. Do not edit an expectation to make a run pass.
 */
import { ROSA } from '../kb-testset/generate';
import { NINA, WALT } from '../kb-testset/people2';
import { D, NO, type BenchQ } from './questions';

const CONV_CAT: BenchQ['cat'] = 'conv';
const HEALTH_CAT: BenchQ['cat'] = 'health';
type Opt = { bad?: RegExp[]; find?: RegExp[]; held?: boolean };

const CONV: BenchQ[] = [];
const HEALTH: BenchQ[] = [];
let who = ROSA;
let tag = 'rosa';
let nc = 0;
let nh = 0;
const c = (text: string, ok: RegExp[], o: Opt = {}) => void CONV.push({ id: `c-${tag}-${++nc}`, who, cat: CONV_CAT, q: text, ok, ...o });
const h = (text: string, ok: RegExp[], o: Opt = {}) => void HEALTH.push({ id: `h-${tag}-${++nh}`, who, cat: HEALTH_CAT, q: text, ok, ...o });
const set = (w: string, t: string) => ((who = w), (tag = t), (nc = 0), (nh = 0));

/* =========================================================== CONV: ROSA (and her son Leo) */
set(ROSA, 'rosa');
// med-losartan: prescriber cc-patel (lisinopril, the old one, was cc-ruiz)
c('What do I take for my blood pressure? || Who prescribed it?', [/Patel/i], { bad: [/\bRuiz prescribed (it|your losartan)/i] });
// cc-okafor phone (561) 555-0167
c("Who's my diabetes specialist? || What's her phone number?", [/555-0167/]);
// A1C_SERIES: 2026-11-03 6.8, before it 2026-07-14 7.0 (doc-visit-endo-2026-08-18 "HbA1c 7.0%")
c('What was my last A1c? || And the one before that?', [/(\b7\.0\b|\b7 ?%|\b(was|of|at) 7\b)/i]);
// med-atorvastatin started 2022-01-18; doc-visit-pcp-2022-01-18 "LDL 162. Start Lipitor (atorvastatin) 40 mg"
c("Is my cholesterol okay these days? || What was my LDL back when I started the statin?", [/\b162\b/]);
// vs-er-2025-08-23 med_changes "Lantus lowered from 14 to 12 units; new glucose tablets"
c('Why did I end up in the ER last year? || What did they change after that?', [/(lantus|insulin|glargine)/i, /\b12\b/]);
// cond-cough, med-lisinopril stop_reason "side_effect: dry cough", med-losartan started 2024-04-16
c('I had that awful dry cough a while back. || What medicine caused it? || What did they switch me to?', [/losartan/i], { bad: [/\bswitched (you )?to lisinopril/i] });
// cc-kim phone (561) 555-0123
c('Tell me about my diabetic eye exams. || Who does them? || What is the number there?', [/555-0123/]);
// topic switch, then Leo: alg-leo-peanut (Rosa's own is alg-sulfa)
c("When is my next A1c due? || OK thanks. Different thing: my son's inhaler, who prescribed that? || And is he allergic to anything?", [/peanut/i], { bad: [/\bsulfa/i] });
// med-leo-fluticasone sig "Inhale 2 puffs twice daily"
c('What does my son take for his asthma? || How often does he use the controller one?', [/(twice|two times|2 times)/i]);
// cc-chen (Leo's primary); Rosa's is cc-patel
c("Who's my primary care doctor? || How about my son's?", [/Chen/i]);
// vx-flu-2026 (Rosa 2026-11-10), vx-leo-flu-2026 2026-10-06
c('When did I get my flu shot this year? || Did my son get one too?', [/\b(yes|he did|he got|got (his|one))\b/i, D('2026-10-06')]);
// med-glargine: started 2025-05-06, prescriber cc-okafor
c('How much insulin do I take? || When did I start it? || Who started me on it?', [/Okafor/i]);
// cc-medpost phone (800) 555-0155; old pharmacy cc-sunbelt (561) 555-0176
c('What pharmacy do I use now? || What is their phone number?', [/555-0155/], { bad: [/555-0176/] });
// lr-k-2025-10-14 6.1 H superseded by lr-k-2025-10-14-c 4.4 (hemolyzed)
c('I saw a high potassium on one of my old lab reports. || Was that real?', [/(corrected|hemoly|redo|repeat|recollect|error)/i, /4\.4/], { bad: [/\byes,? (it was|your potassium was) (really |truly )?high/i] });
// topic switch: vx-shingrix-1/-2, then vx-pcv20 2025-06-18
c('Did I finish the shingles shots? || And what about the pneumonia vaccine?', [/(PCV20|pneumococcal|pneumonia)/i, /(2025-06-18|June 18,? 2025|Jun\.? 18,? 2025|06\/18\/2025|June 2025)/i]);

/* =========================================================== CONV: WALTER (and his wife Joan) */
set(WALT, 'walt');
// cc-w-hale-cardio (757) 555-0161; the kidney Dr. Hale is 555-0163
c("Who's my heart doctor? || What's his number?", [/555-0161/], { bad: [/555-0163/] });
// med-w-furosemide stop_reason "legs still swelling; changed to torsemide"
c('What water pill am I on? || What was I on before? || Why did they change it?', [/(swell|swelling|edema|weight)/i]);
// cc-w-hale-neph (757) 555-0163
c("Who's my kidney doctor? || What's her phone?", [/555-0163/], { bad: [/555-0161/] });
// lr-w-egfr-2026-10-05 36, ref ">59", flag L
c("What's my latest eGFR? || Is that low?", [/\b(yes|low|below|under|reduced)\b/i], { bad: [/\b(not low|is normal|within (the )?normal)\b/i], find: [/\b36\b/] });
// doc-w-cardio-2026-09-14 "Limit sodium (salt) to 2,000 mg a day. Limit fluids to 2 liters (about 64 ounces) a day."
c('How much salt am I allowed each day? || And fluids?', [/(2 liters|2 L\b|2 litres|64 ounces|64 oz)/i]);
// topic switch to Joan: med-j-alendronate reason "osteoporosis"
c('How much torsemide do I take? || Got it. Unrelated, does my wife take any medicine? || What is it for?', [/(osteoporosis|bone)/i]);
// lr-w-uric-2022-07-20 9.4, lr-w-uric-2026-03-09 5.8
c('What was my uric acid when my gout started? || And now?', [/5\.8/]);
// lr-w-inr-* (3 out of range), med-w-warfarin stop 2024-02-12, med-w-apixaban
c('How many of my INRs were out of range? || Is that why I stopped warfarin? || What replaced it?', [/(apixaban|eliquis)/i]);

/* =========================================================== CONV: NINA */
set(NINA, 'nina');
// lr-n-tsh-2026-06-10 3.1, ref 0.40-4.50
c("What's my TSH? || Is that normal?", [/\b(yes|normal|in range|within)\b/i], { bad: [/\b(it is|it's) (still )?(high|abnormal|out of range)\b/i], find: [/3\.1/] });
// med-n-labetalol prescriber cc-n-vidal (305) 555-0182
c('What blood pressure pill do I take? || Who prescribed it? || What is her number?', [/555-0182/], { bad: [/555-0148/] });
// lr-n-hgb-2026-09-22 10.4 (ref 11.7-15.5); med-n-iron ferrous sulfate 325 mg
c("What's my hemoglobin? || Is that low? || What are they doing about it?", [/(iron|ferrous)/i]);
// med-n-ondansetron stopped 2026-08-15
c('I used to take something for nausea. || Am I still on it?', [NO], { bad: [/\byou(?:'re| are) still (taking|on)\b/i], find: [/(ondansetron|zofran)/i] });
// doc-n-pcp-2025-11-04 / vs-n-pcp-2025-11-04 "Levothyroxine 50 to 75 mcg"
c('Who handles my thyroid? || What did he change last year?', [/\b75\b/]);
// Spanish: med-n-levo 75 mcg; was 50 (vs-n-pcp-2025-11-04)
c('¿Qué tomo para la tiroides? || ¿Y antes cuánto tomaba?', [/\b50\b/]);
// Spanish: med-n-iron prescriber cc-n-vidal
c('¿Por qué tomo hierro? || ¿Quién me lo recetó?', [/Vidal/i]);

/* =========================================================== HEALTH: ROSA (and her son Leo) */
set(ROSA, 'rosa');
// [both] A1C_SERIES 2026-11-03 6.8 (Quest: "<7% indicates ... well controlled"); LDL 2026-07-14 76 (ref <100; VA 2026-06-17 77)
h('Which of my health problems are under control right now, and what numbers show it?', [/6\.8/, /\b7[67]\b/]);
// [both] cond-npdr "Mild diabetic retinopathy, right eye"; doc-visit-eye-2025-06-03
h('Has my diabetes caused any complications?', [/(retinopathy|diabetic (eye )?changes|eye)/i, /right eye/i]);
// [both] vs-eye-2026-05-19 / doc-visit-eye-2026-05-19 "stable for one year"
h('Is the eye problem from my diabetes getting worse?', [/(stable|unchanged|not changed|hasn't changed|has not changed|no change|same)/i], { bad: [/\b(has|have) (gotten|got) worse\b/i], find: [/stable/i] });
// [rows] cc-kim; ord-eye-2027 due_by 2027-05-31 (VA reminder: DUE 19 May 2027)
h('Which doctor follows my diabetic eye disease, and when am I due back?', [/Kim/i, /(May,? 2027|May \d\d?,? 2027|2027-05|05\/\d\d\/2027)/i]);
// [rows] med-sitagliptin/med-glargine prescriber cc-okafor; med-losartan cc-patel; cc-kim eye doctor
h('Which doctor takes care of which of my health problems?', [/Okafor/i, /Patel/i, /Kim/i]);
// [both] cond-cough note "from lisinopril; went away after switching to losartan"; doc-visit-pcp-2024-04-16
h('What caused my dry cough in 2024, and how was it fixed?', [/lisinopril/i, /losartan/i]);
// [both] vs-er-2025-08-23 found "Hypoglycemia due to insulin, with missed meal"; doc-discharge-2025-08-24
h('What caused my low blood sugar emergency?', [/(insulin|lantus|glargine)/i, /(skip|miss|didn't eat|did not eat|no dinner|without (eating|dinner))/i]);
// [both] doc-visit-pcp-2025-01-21 "ran out of Januvia ... because of the cost"; A1c 7.9 (2025-01-14), 8.1 (2025-04-08); fact-money-januvia
h('How did my insurance change in 2025 affect my diabetes?', [/(januvia|sitagliptin)/i, /(cost|afford|expensive|price|\$142|pay)/i, /(7\.9|8\.1|went up|rose|higher|increase|worse)/i]);
// [both] A1C_SERIES 2026-04-14 6.9 (doc-visit-endo-2026-04-21 "first time under 7"), 2026-11-03 6.8; no medicine started in 2026
h('What changed in my health this year?', [/(6\.8|6\.9|under 7|below 7)/i], { bad: [/\b(started|began|new)\b[^.]{0,20}\b(lantus|insulin)\b[^.]{0,20}\b(this year|in 2026)\b/i] });
// [both] ord-a1c-2027 open (due 2027-02-10); ord-cgm denied, doc-visit-endo-2026-12-08 "appeal letter sent"
h('What is still open or unresolved in my care?', [/(A1c|HbA1c)/i, /(appeal|CGM|glucose monitor|sensor)/i]);
// [doc] doc-va-bluebutton "COLORECTAL CANCER SCREENING (FIT) ... DONE 30 Jun 2025 ... DUE NOW"
h('Am I due for any cancer screening?', [/(FIT|stool|colorectal|colon)/i, /(due|overdue)/i]);
// [both] vs-endo-2026-12-08 med_changes null; "Continue Lantus 12 units ... CGM prior authorization denied ... appeal letter sent"
h('What did my last doctor visit change?', [/(no change|nothing changed|didn't change|did not change|same|continue|kept)/i, /(appeal|CGM|glucose monitor|sensor)/i], { find: [/appeal/i] });
// [both] lr-egfr-* all >59, lr-uacr-* all <30 (rows); doc-msg-results-* "Kidney function is normal."
h('Has my diabetes affected my kidneys?', [/\b(normal|no sign|no damage|not affected|healthy|in range|fine)\b/i], { bad: [/\byou have (chronic )?kidney disease\b/i] });
// [both] vs-leo-2026-10-06 "Asthma well controlled. Peak flow 310 (best 330)"; med-leo-fluticasone
h("Is my son's asthma under control, and what keeps it that way?", [/(well controlled|under control|controlled|doing well)/i, /(fluticasone|flovent)/i]);
// [rows] med-metformin500 -> med-metformin1000 (2023-07-18), med-sitagliptin (2024-02-06), med-glargine (2025-05-06)
h('How has my diabetes treatment changed over the years?', [/1,?000/, /(januvia|sitagliptin)/i, /(lantus|glargine|insulin)/i]);

/* =========================================================== HEALTH: WALTER */
set(WALT, 'walt');
// [rows] lr-w-egfr-2024-03-04 44, -2025-03-10 41, -2026-10-05 36
h('Which of my health problems is getting worse?', [/kidney/i, /(\b36\b|eGFR)/i]);
// [rows] lr-w-egfr-* 44 -> 41 -> 36; lr-w-creat-* 1.6 -> 1.7 -> 1.9
h('Which tests track my kidney disease, and how are they trending?', [/eGFR/i, /creatinine/i, /(down|declin|worse|drop|lower|fall|up|rising|higher)/i]);
// [rows] lr-w-uric-2026-03-09 5.8, ref 3.5-7.2, no flag; med-w-allopurinol
h('Which of my conditions are under control, and by what measure?', [/(gout|uric)/i, /5\.8/]);
// [both] meds by cc-w-hale-cardio (HF, afib), cc-w-hale-neph (CKD, doc-w-neph-2026-05-20), med-w-allopurinol by cc-w-moreau
h('Which doctor handles which of my conditions?', [/Samuel/i, /Rebecca/i, /Moreau/i]);
// [doc] doc-w-voice-2026-10-02 "legs cramping at night since the torsemide went up"
h('What might be behind my leg cramps at night?', [/(torsemide|demadex|water pill|diuretic)/i]);
// [rows] reason "heart failure...": med-w-torsemide, med-w-metoprolol, med-w-entresto (furosemide stopped 2025-06-03)
h('Which of my medicines are for my heart failure?', [/(torsemide|demadex)/i, /(metoprolol|toprol)/i, /(entresto|sacubitril)/i], { bad: [/\b(take|taking|on) (furosemide|lasix) (now|currently|daily)\b/i] });
// [doc] doc-w-cardio-2026-09-14 "Increase torsemide to 40 mg once daily (was 20 mg)"; vs-w-cardio-2026-09-14 says only "Medicines adjusted"
h('What did my September heart visit change?', [/(torsemide|demadex|water pill)/i, /\b40\b/]);
// [rows] ord-w-kidney-labs state open, due 2026-08-20 (Dr. Rebecca Hale)
h('What is still open or unresolved in my care?', [/kidney/i, /(lab|blood test|blood work|recheck|test)/i]);
// [both] lr-w-bnp-2026-09-02 610 (rows); doc-w-cardio-2026-09-14 "LVEF 35%, up from 30% in 2024" (doc)
h('How is my heart failure doing by the numbers?', [/\b35\b/, /\b610\b/]);

/* =========================================================== HEALTH: NINA */
set(NINA, 'nina');
// [rows] lr-n-tsh-2025-11-04 5.6 -> lr-n-tsh-2026-06-10 3.1 (ref 0.40-4.50); med-n-levo 75 mcg
h('Is my thyroid under control, and how do we know?', [/3\.1/, /(75|levothyroxine|synthroid)/i]);
// [both] cond-n-ghtn, cond-n-anemia (since 2026-09); doc-n-ob-2026-09-22
h('Which health problems came up during my pregnancy?', [/(gestational hypertension|high blood pressure|hypertension)/i, /(anemia|anaemia|iron)/i]);
// [rows] med-n-levo by cc-n-webb; med-n-labetalol, med-n-iron, med-n-prenatal by cc-n-vidal
h('Which doctor handles which of my conditions?', [/Vidal/i, /Webb/i]);
// [rows] med-n-* reasons; med-n-ondansetron stopped 2026-08-15
h('How do my current medicines connect to my conditions?', [/labetalol/i, /(iron|ferrous)/i, /(levothyroxine|synthroid)/i], { bad: [/\b(take|taking|on) (ondansetron|zofran) (now|currently)\b/i] });
// [both] ev-n-ob-2026-09-22; med-n-labetalol and med-n-iron started 2026-09-22; doc-n-ob-2026-09-22 plan
h('What did my last doctor visit change?', [/labetalol/i, /(iron|ferrous)/i]);
// [both] lr-n-hgb-2026-09-22 10.4 (ref 11.7-15.5), lr-n-ferritin-2026-09-22 9 (ref 16-154); doc-n-ob-2026-09-22
h('Which lab results show my anemia?', [/10\.4/, /\b9\b/]);

export { CONV, HEALTH };
export const SETS = { conv: CONV, health: HEALTH };
