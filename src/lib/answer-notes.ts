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

/** The notes that fit what was asked. `about` is the earlier question a follow-up leans on. */
export function answerNotes(text: string, about: string | null, flagged: boolean): string {
  if (flagged) return '';
  const t = normalize(text);
  const both = about ? `${normalize(about)} ${t}` : t;
  const out: string[] = [];
  if (FEEL.test(both))
    out.push(
      'They describe a symptom. The app checked their words and found no emergency sign: do not start with 911 unless they really describe one from the safety rules. Help with the symptom first: what it often comes from in general, 2 or 3 safe things that can ease it, and how long is too long. Then one line on which signs mean call 911. Ask one short question that would help. At most one line about where to go and cost.',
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
