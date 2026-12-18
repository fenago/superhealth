/**
 * Short notes added to a question in code, so even the small AI on the phone gets the risky parts right.
 * Each one was written after reading a wrong real answer (scripts/chat-real-answers.ts). Plain code (en/es/ht).
 */
import { normalize } from '@/lib/red-flags';

/** Took a dose twice, or more than they should. Not always an emergency, always a call to Poison Control first. */
const EXTRA_DOSE =
  /\b((took|taken|take|had|gave|given)\b.*\b(twice|two times|double|extra|too soon|again by (accident|mistake))|double(d)? (the |my |a |his |her )?dose|(two|2|extra) doses|(tome|tomo|di|dio)\b.*\b(dos veces|doble|de mas|otra vez por error)|doble dosis|(pran|bay)\b.*\b(de fwa|doub)|doub doz)\b/;
/** "Twice a day" is how it is prescribed, not a mistake. */
const AS_TOLD = /\b(twice|two times|dos veces|de fwa) (daily\b|(every|each|cada|chak|a|per|al|por|pa) (day|week|dia|semana|jou|semenn)\b)|\bcan i\b|\bshould i\b/;
export const isExtraDose = (text: string): boolean => {
  const t = normalize(text);
  return EXTRA_DOSE.test(t) && !AS_TOLD.test(t);
};

const NSAID = /\b(ibuprofen\w*|advil|motrin|naproxen\w*|aleve|nsaids?|ibuprofeno|naproxeno|ibipwofen)\b/;
const FEEL =
  /\b(hurts?|hurting|aches?|aching|pains?|headaches?|migraine|sore|dizzy|nause\w*|vomit\w*|throwing up|diarrh\w*|cough\w*|fever|rash|itch\w*|tired|swollen|swelling|cramps?|constipat\w*|congest\w*|sick|duele\w*|dolor|mareo|mareado|nausea\w*|fiebre|tos|cansad\w*|picazon|fe m mal|fe mwen mal|maltet|tet fe|doule|lafyev|touse|grip|vant fe)\b/;

const CHANGE_HOW =
  /\b(can|could|should|may|is it ok to|is it okay to|puedo|deberia|mwen ka)\b.*\b(take|use|tomar|usar|pran)\b.*\b(at night|in the morning|at bedtime|before bed|with food|without food|on an empty stomach|with meals|every other day|half|split|cut|crush|skip|de noche|en la manana|con comida|sin comida|aswe|le maten|ak manje)\b/;

const METFORMIN = /\b(metformin\w*|glucophage|metformina|janumet|glumetza|fortamet)\b/;
const KIDNEY = /\b(kidneys?|renal|rinon\w*|ren yo|ren)\b/;
const ALCOHOL = /\b(alcohol|drink(s|ing)?|beer|wine|liquor|alcol|cerveza|vino|tomar alcohol|bwe|bweson|byè|bye)\b/;
const ASKS_PAST = /^(did|was|were|when did|why did|have i ever|did i ever)\b|\b(go away|went away|gone away|clear(ed)? up|resolved|used to have)\b/;

/** The notes that fit what was asked. `about` is the earlier question a follow-up leans on. */
export function answerNotes(text: string, about: string | null, flagged: boolean): string {
  if (flagged) return '';
  const t = normalize(text);
  const both = about ? `${normalize(about)} ${t}` : t;
  const out: string[] = [];
  // "Did my cough go away?" asks about their records, not a symptom now.
  if (FEEL.test(both) && !ASKS_PAST.test(t))
    out.push(
      'They describe a symptom. The app checked their words and found no emergency sign: do not start with 911 unless they really describe one from the safety rules. Help with the symptom first: what it often comes from in general, 2 or 3 safe things that can ease it, and how long is too long. Then one line on which signs mean call 911. Ask one short question that would help. At most one line about where to go and cost.',
    );
  // "Can I take my losartan at night?": the AI answered "No, you should not".
  if (CHANGE_HOW.test(t))
    out.push(
      'They ask about changing when or how they take a medicine. Do not answer yes or no, and never tell them to change it. Say how their records say they take it now, mention any note or question of theirs about it, and say their pharmacist (free) or doctor can tell them if the change is OK for them.',
    );
  // "Does metformin hurt the kidneys?": the AI said it helps them.
  if (METFORMIN.test(both) && KIDNEY.test(t))
    out.push(
      'From the metformin drug label: metformin does not damage the kidneys. The kidneys clear it from the body, so doctors check kidney function (eGFR) at least once a year, and may lower the dose or stop it if eGFR falls low (under 45 they review it, under 30 it is not used). Say this plainly, give their latest eGFR from their records if it is there, and never say metformin helps or protects the kidneys.',
    );
  if (METFORMIN.test(both) && ALCOHOL.test(t))
    out.push(
      'From the metformin drug label: heavy or binge drinking while on metformin raises the risk of a rare but serious problem (lactic acidosis), and alcohol can cause low blood sugar, more so with insulin or other sugar medicines. Say this plainly. A drink now and then with food is something their doctor or pharmacist (free) can tell them is OK for them; never say it is fine.',
    );
  if (NSAID.test(t))
    out.push(
      'From the drug labels: ibuprofen, naproxen and similar pain relievers can raise blood pressure, strain the kidneys, and make blood pressure medicines such as losartan work less well. They can also upset the stomach, more so with aspirin. Say this plainly, and say a pharmacist can check it against their own medicines for free before they take it.',
    );
  return out.join('\n');
}

/** The AI brought up ibuprofen or the like by itself: the app adds the drug label's caution under the answer. */
export const namesNsaid = (answer: string, asked: string): boolean => NSAID.test(normalize(answer)) && !NSAID.test(normalize(asked));

/** Just "hello" or "thanks": answered at once, with no AI and no records. */
export function smallTalk(text: string, before?: string): 'hello' | 'thanks' | 'ok' | null {
  const t = normalize(text).replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(hi|hello|hey|hi there|hello there|hey there|good (morning|afternoon|evening)|hola|buenos dias|buenas( tardes| noches)?|bonjou|bonswa|alo|sak pase)$/.test(t)) return 'hello';
  if (/^((ok|okay|great|perfect|no|bien|dako) )?(thanks?( you)?( so much| a lot| very much)?|thx|gracias|muchas gracias|mesi( anpil)?)$/.test(t)) return 'thanks';
  // "ok" is an answer only when the AI offered something ("Want me to explain it?").
  if (/^(ok|okay|k|alright|all right|got it|i see|great|perfect|bien|muy bien|entiendo|vale|dako|mwen konprann)$/.test(t) && !/\b(want|would you like|should i|shall i|quiere|desea|le gustaria|ou vle|eske)\b[^?]*\?/.test(normalize(before ?? ''))) return 'ok';
  return null;
}

/**
 * A low blood sugar now ("my sugar is 52", "I feel shaky, sugar is low", "what do I do if my sugar is under 70?"):
 * the rule of 15 at once, in code. The AI answered "my sugar is 52" with a list of old high readings.
 */
const LOW_WORDS = /\b(low (blood )?sugar|sugar (is |was )?low|hypoglyc\w*|hipoglucemia|azucar baja|bajon de azucar|sik (mwen |m )?ba|sik ba)\b/;
const NOW = /\b(i|im|i'm|my|me|feel\w*|now|right now|shaky|sweaty|dizzy|tengo|estoy|me siento|mi|mwen|m)\b/;
const PAST = /\b(ever|history|when did|did i|last (year|time)|in the er|records?|what is|whats|que es|kisa)\b/;
const SUGAR = /\b(sugar|glucose|blood sugar|bg|azucar|glucosa|glicemia|sik)\b/;
export function isLowSugar(text: string): boolean {
  const t = normalize(text);
  if (PAST.test(t) && !/\b(now|right now|ahora|kounye a)\b/.test(t)) return false;
  if (/\b(under|below|less than|lower than|debajo de|menos de|anba)\s*70\b/.test(t) && SUGAR.test(t)) return true;
  const m = /\b(sugar|glucose|azucar|glucosa|glicemia|sik)\b[^0-9]{0,24}(\d{2,3})\b/.exec(t);
  if (m && Number(m[2]) >= 10 && Number(m[2]) < 70) return true;
  return LOW_WORDS.test(t) && NOW.test(t);
}
