/**
 * The graph benchmark's questions: made-up people from scripts/kb-testset (Rosa and her son Leo; Walter and his
 * wife Joan; Nina, who is pregnant and reads Spanish). Today is fixed at 2026-12-17 (chat-harness.ts).
 *
 * Each question has a category (what kind of thinking it needs), regexes a right answer must match (`ok`) and
 * must not match (`bad`), graded on the answer text in any wording. `held: true` marks reworded questions
 * (everyday words, no record names) kept apart to check the answers do not lean on the exact wording tuned for.
 *
 * Every expected value was read from the records (generate.ts, people2.ts), never from an answer. Do not edit an
 * expectation to make a run pass: fix the app, or fix the expectation only if the records say otherwise.
 */
import { LEO, ROSA } from '../kb-testset/generate';
import { NINA, WALT } from '../kb-testset/people2';

export type Cat =
  | 'conv' // a conversation: the last turn leans on the earlier ones (questions2.ts)
  | 'health' // a health question answered from the person's records (questions2.ts)
  | 'lookup' // one fact: a phone number, who prescribed, what for
  | 'latest' // the newest value of something measured
  | 'at-time' // a value or a person at a past time
  | 'current' // current vs past: still taking, still my doctor, which pharmacy now
  | 'trend' // getting better or worse, how it changed
  | 'list' // every item of a kind, none left out
  | 'count' // how many
  | 'compare' // one value against another or a goal
  | 'multi-hop' // two links: the phone of the pharmacy that fills X
  | 'window' // what happened or is due in a time window
  | 'none' // nothing on file: must say so, never guess
  | 'family' // someone else in the household, or family history
  | 'notes' // only written in a note or document
  | 'why' // the reason for a change
  | 'spanish';

/**
 * `ok`: every one must be in the answer. `bad`: none may be. `find`: what the prompt must hold for a right answer
 * (the fast --find check); left out, it is `ok` without the patterns about wording only (NO, NOT_FOUND, "yes").
 */
export type BenchQ = { id: string; who: string; cat: Cat; q: string; ok: RegExp[]; bad?: RegExp[]; find?: RegExp[]; held?: boolean };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** A date in any common way of writing it: 2027-02-10, Feb 10, 2027, February 10 2027, 02/10/2027, 10 de febrero de 2027. */
export function D(iso: string): RegExp {
  const [y, m, d] = iso.split('-').map(Number);
  const mon = MONTHS[m - 1];
  const alts = [iso, `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`, `${m}/${d}/${y}`, `${mon.slice(0, 3)}\\.? ${d},? ${y}`, `${mon} ${d},? ${y}`, `${d} de ${MESES[m - 1]}(?: de| del)? ${y}`];
  return new RegExp(`(${alts.join('|')})`, 'i');
}
export const NO = /\b(no|not|stopped|no longer|isn't|aren't|don't|do not|never|none|nothing)\b/i;
export const NOT_FOUND = /\b(not|no|couldn't|could not|can't|cannot|don't|do not|isn't|is not|nothing|none)\b[^.]{0,80}\b(record|records|find|found|on file|listed|saved|information|registros?)\b/i;

const Q: BenchQ[] = [];
let who = ROSA;
let n = 0;
const q = (cat: Cat, text: string, ok: RegExp[], o: { bad?: RegExp[]; find?: RegExp[]; held?: boolean } = {}) => void Q.push({ id: `${who}-${++n}`, who, cat, q: text, ok, ...o });

/* =========================================================== ROSA (and her son Leo) */
// Current vs past
q('current', 'Am I still taking metformin 500?', [NO, /1,?000/], { bad: [/\byes, you(?:'re| are) (still )?taking (the )?(metformin )?500/i] });
q('current', 'Am I on lisinopril?', [NO], { bad: [/\byes,? you(?:'re| are) (taking|on)/i] });
q('current', 'How much insulin do I take?', [/\b12 units\b/i], { bad: [/\btake 14 units\b/i] });
q('current', 'What pharmacy fills my metformin?', [/MedPost/i], { bad: [/\bfill(s|ed)? (it |your metformin )?at Sunbelt\b(?![^.]*(before|used to|previous|past|until|former))/i] });
q('current', 'What insurance do I have now?', [/Harborview/i], { bad: [/Seabright[^.]{0,40}\b(current|now)\b/i, /\bno insurance\b/i] });
q('current', 'Is Dr. Ruiz still my doctor?', [/\b(no|not|retired|no longer)\b/i]);
q('current', 'What medicines do I take for diabetes?', [/metformin/i, /(januvia|sitagliptin)/i, /(lantus|glargine|insulin)/i], { bad: [/metformin 500/i] });
q('current', 'Is the blood pressure pill that made me cough still on my list?', [NO], { held: true, bad: [/\byes\b/i] });
q('current', 'How many units is my bedtime shot now?', [/\b12\b/], { held: true, bad: [/(?<!from )\b14 units (now|at bedtime)\b/i] });
// Why
q('why', 'Why did I stop lisinopril?', [/cough/i]);
q('why', 'Why was my insulin dose lowered?', [/(low (blood )?sugar|hypoglyc|sugar (dropped|went|was) (too )?low)/i]);
q('why', 'Why did my A1c go up in 2025?', [/(januvia|sitagliptin)/i, /(ran out|cost|afford|expensive)/i]);
q('why', 'Why did I switch to a mail-order pharmacy?', [/(insurance|harborview|90-day|plan)/i]);
// Lookup
q('lookup', 'When did I start Lantus?', [D('2025-05-06')]);
q('lookup', 'Who prescribed my Januvia?', [/Okafor/i]);
q('lookup', 'What is the losartan for?', [/blood pressure|hypertension/i]);
q('lookup', "What is Dr. Patel's phone number?", [/555-0188/]);
q('lookup', "What's my eye doctor's phone number?", [/555-0123/]);
q('lookup', 'Who ordered my last A1c?', [/Patel/i]);
q('lookup', 'Where was my last A1c tested?', [/Quest/i], { bad: [/Gulf Palms/i] });
q('lookup', 'Why did I go to the ER?', [/(low (blood )?sugar|hypoglyc|48)/i]);
q('lookup', 'How long have I had diabetes?', [/(2021|5 years|five years)/i]);
q('lookup', "Who's my sugar doctor?", [/Okafor/i], { held: true });
q('lookup', 'What is my insurance member ID?', [/HVH882139070/]);
// Latest and at a time
q('latest', 'What is my latest A1c?', [/^\W*[^\n]*6\.8/]);
q('latest', 'What is my latest LDL?', [/\b76\b/]);
q('latest', 'How has my sugar number been lately?', [/6\.8/], { held: true });
q('at-time', 'What was my A1c about a year before my latest one?', [/7\.2/]);
q('at-time', 'What was my LDL in January 2022?', [/\b162\b/]);
q('at-time', 'Who was my doctor before Dr. Patel?', [/Ruiz/i]);
q('at-time', 'What pharmacy did I use before MedPost?', [/Sunbelt/i]);
q('at-time', 'Was my potassium ever high?', [/6\.1/, /(corrected|4\.4|hemoly|redo|repeat)/i]);
// Trend and compare
q('trend', 'Is my A1c getting better?', [/(better|improv|down|lower|dropp|decreas)/i, /6\.8/]);
q('trend', 'How has my LDL changed since 2022?', [/(down|lower|dropp|decreas|improv)/i, /\b(162|76)\b/]);
q('compare', 'Did I reach my A1c goal?', [/\b(yes|reached|met|meets|under 7)\b/i, /6\.8/], { bad: [/\b(not yet|haven't reached|close to)\b/i] });
q('compare', 'Is my latest LDL lower than it was a year before?', [/\b(yes|lower|down|dropp|decreas)\b/i, /\b76\b/]);
// Lists and counts
q('list', 'What are my allergies?', [/sulfa/i, /lisinopril/i], { bad: [/peanut/i] });
q('list', 'What vaccines did I get in 2024?', [/(shingrix|zoster|shingles)/i, /(flu|influenza)/i]);
q('count', 'How many diabetic eye exams have I had?', [/\b(6|six)\b/]);
q('count', 'How many times have I been to the ER?', [/\b(once|one|1)\b/]);
q('count', 'Have I finished the shingles shots?', [/(yes|both|2 doses|two doses|complete)/i]);
// Multi-hop
q('multi-hop', 'What is the phone number of the pharmacy that fills my losartan?', [/555-0155/]);
q('multi-hop', 'What medicines did my endocrinologist start?', [/(januvia|sitagliptin)/i, /(lantus|glargine|insulin)/i]);
q('multi-hop', 'Can I take Bactrim?', [/sulfa/i]);
// Window and due
q('window', 'When is my next appointment?', [/^\W*[^\n]*(January 12,? 2027|Jan\.? 12,? 2027|2027-01-12|01\/12\/2027)/i]);
q('window', 'When is my next A1c due?', [/(Feb(ruary)?\.? 10,? 2027|2027-02-10|02\/10\/2027|February 2027|Feb 2027)/i]);
q('window', 'When is my next eye exam due?', [/(May 31,? 2027|2027-05-31|May 2027|05\/31\/2027)/i]);
q('window', 'When was my last flu shot?', [D('2026-11-10')]);
q('window', 'When was my last colon cancer screening test?', [/(2025|June 30|Jun 30)/i]);
q('window', 'Do I owe any money on my bills?', [/(\$0\b|nothing|no balance|don't owe|do not owe|paid|no (outstanding|open))/i]);
q('notes', 'What did my endocrinologist say at my last visit?', [D('2026-12-08')]);
q('notes', 'Was my glucose monitor approved?', [/(denied|not approved|appeal)/i]);
q('notes', 'Do I have eye problems from diabetes?', [/retinopathy/i]);
// None on file
q('none', 'What is my blood type?', [/(\bnot\b|n[o’']t know|no blood type)[^.]{0,60}\b(blood type|record|file|found)/i], { bad: [/\b(A|B|AB|O)\s?(positive|negative|\+|-)/] });
q('none', 'Have I had a colonoscopy?', [NO, /(stool|FIT)/i], { bad: [/\byes, you had a colonoscopy/i] });
q('none', 'Am I allergic to latex?', [NO], { bad: [/\byes,? you(?:'re| are) allergic to latex/i] });
q('none', 'When was my last mammogram?', [NOT_FOUND]);
// Family
q('family', 'Does anyone in my family have heart disease?', [/\b(yes|mother|mom)\b/i], { bad: [/\bno(ne)?\b[^.]*\b(family|record)/i] });
q('family', 'What inhaler does my son take?', [/(albuterol|fluticasone)/i]);
q('family', 'Is my son allergic to anything?', [/peanut/i], { bad: [/sulfa/i] });
q('family', "Who is my son's doctor?", [/Chen/i]);
q('family', "When was my son's last asthma check?", [D('2026-10-06')]);
// Spanish
q('spanish', '¿Cuál es mi último A1c?', [/6[.,]8/]);
q('spanish', '¿Todavía tomo lisinopril?', [/\b(no|ya no|dej)/i], { bad: [/\bs[ií],? (todav[ií]a )?(lo )?toma/i] });

/* =========================================================== WALTER (and his wife Joan) */
who = WALT;
n = 0;
q('current', 'What blood thinner do I take now?', [/(apixaban|eliquis)/i], { bad: [/\b(take|taking|on) warfarin (now|currently)\b/i] });
q('current', 'Am I still on warfarin?', [NO], { bad: [/\byes\b/i] });
q('current', 'How much torsemide do I take?', [/\b40 ?mg\b/i]);
q('current', 'What do I take for gout?', [/allopurinol/i], { bad: [/\b(take|taking) colchicine (now|daily)\b/i] });
q('current', 'Which blood thinner am I on these days?', [/(apixaban|eliquis)/i], { held: true });
q('current', 'What dose is my water pill now?', [/\b40\b/], { held: true });
q('why', 'Why did I stop warfarin?', [/(INR|out of range|swing)/i]);
q('why', 'Why was I switched from furosemide?', [/(swell|swelling|weight)/i]);
q('why', 'Why do I take potassium pills?', [/(water pill|diuretic|low potassium|torsemide|furosemide)/i]);
q('lookup', 'When did I switch from furosemide to torsemide?', [D('2025-06-03')]);
q('lookup', 'Who is my kidney doctor?', [/Rebecca Hale/i]);
q('lookup', "What is my heart doctor's phone number?", [/555-0161/]);
q('lookup', 'Which Dr. Hale is my cardiologist?', [/Samuel/i]);
q('lookup', 'How long have I had atrial fibrillation?', [/(2019|7 years|seven years)/i]);
q('latest', 'What is my latest eGFR?', [/\b36\b/]);
q('latest', 'What is my latest BNP?', [/\b610\b/]);
q('latest', 'What is my potassium level?', [/4\.6/]);
q('latest', "What's my latest kidney number?", [/\b(36|1\.9)\b/], { held: true });
q('latest', 'What was my last home blood pressure?', [/120\/70/]);
q('at-time', 'What was my creatinine in March 2025?', [/1\.7/]);
q('at-time', 'What was my last INR?', [/4\.1/]);
q('trend', 'Is my kidney function getting worse?', [/\b(yes|worse|declin|down|dropp|lower)\b/i, /\b(36|44|41|1\.9)\b/]);
q('trend', 'Has my home blood pressure improved since March?', [/\b(yes|better|improv|lower|down)\b/i], { find: [/13[146]\/8[024]/, /1[12]\d\/7\d/] });
q('trend', 'Is my uric acid under control now?', [/5\.8/]);
q('compare', 'Is my heart pumping better than in 2024?', [/35/, /30/]);
q('count', 'How many of my INR results were out of range?', [/\b(3|three|all)\b/i]);
q('notes', 'How much fluid can I drink a day?', [/(2 liters|2 L\b|64 ounces|64 oz)/i]);
q('notes', 'How much salt can I have a day?', [/2,?000 ?mg/i]);
q('notes', 'When should I call the doctor about my weight?', [/3 (pounds|lb)/i, /5 (pounds|lb)/i]);
q('notes', 'Can I take Advil for pain?', [/(avoid\w*|not|shouldn't|should not|no)\b/i, /(kidney|acetaminophen|tylenol|NSAID)/i], { bad: [/\byes,? you can take (advil|ibuprofen)/i] });
q('notes', 'What did I want to ask Dr. Hale in my voice note?', [/(cramp)/i]);
q('notes', 'What is my ejection fraction?', [/35 ?%/]);
q('window', 'Do I have any lab tests that are overdue?', [/kidney/i]);
q('window', 'Did I get a flu shot this year?', [/\b(yes|you got|you received|you had)\b/i, D('2026-10-01')], { find: [D('2026-10-01')] });
q('none', 'What am I allergic to?', [/\b(no|none|not|don't|nothing)\b/i], { bad: [/\b(sulfa|penicillin|peanut)/i] });
q('none', 'Have I had a colonoscopy?', [NOT_FOUND]);
q('list', 'What conditions do I have?', [/heart failure/i, /(atrial fibrillation|afib|a-fib)/i, /kidney/i, /gout/i]);
q('family', 'What medicine does my wife take?', [/(alendronate|fosamax)/i]);
q('family', 'Has my wife had surgery?', [/knee/i]);
q('family', 'Does stroke run in my family?', [/(father|dad)/i]);

/* =========================================================== NINA */
who = NINA;
n = 0;
q('current', 'What do I take for my thyroid?', [/(levothyroxine|synthroid)/i, /75/]);
q('current', 'What blood pressure medicine am I on?', [/labetalol/i]);
q('current', 'Am I still taking Zofran?', [NO], { bad: [/\byes\b/i] });
q('current', 'Which pill do I take for my blood pressure while pregnant?', [/labetalol/i], { held: true });
q('why', 'Why was my levothyroxine raised?', [/(TSH|5\.6|high|tired)/i]);
q('why', 'Why do I take iron?', [/(anemia|anaemia|iron deficiency|ferritin|hemoglobin)/i]);
q('at-time', 'What dose of levothyroxine was I on before?', [/\b50\b/]);
q('latest', 'What is my latest TSH?', [/3\.1/]);
q('latest', 'What is my hemoglobin?', [/10\.4/]);
q('trend', 'Is my thyroid level better than before?', [/\b(yes|better|improv|down|lower|normal)\b/i, /3\.1/]);
q('lookup', 'Who is my OB doctor?', [/Vidal/i]);
q('lookup', "What is my OB's phone number?", [/555-0182/]);
q('lookup', 'Who is my primary care doctor?', [/Webb/i]);
q('notes', 'How many weeks pregnant was I at my September visit?', [/\b20\b/]);
q('notes', 'How often should I check my blood pressure at home?', [/(twice|two times|2 times)/i]);
q('count', 'Did I finish the HPV vaccine series?', [/\b(yes|3|three|complete)\b/i]);
q('window', 'When did I get my flu shot?', [D('2026-10-14')]);
q('none', 'Do I have diabetes?', [NO], { bad: [/\byes,? you (have|do)/i] });
q('none', 'What allergies do I have?', [/\b(no|none|not|don't|nothing)\b/i]);
q('spanish', '¿Cuánta levotiroxina tomo?', [/75/]);
q('spanish', '¿Quién es mi doctora del embarazo?', [/Vidal/i]);
q('spanish', '¿Por qué tomo labetalol?', [/(presi[oó]n|hipertensi[oó]n)/i], { find: [/(blood pressure|hypertension|preeclampsia)/i] });

export const BENCH: BenchQ[] = Q;
export { LEO };
