/**
 * Hands-free voice mode: what a spoken request is asking for. Checked by code first, so the common
 * requests work offline and the same way every time; anything else goes to the AI (askAI: Gemma on
 * the phone, then the person's own Google key, then their own Anthropic key, profile on).
 *
 * Order matters:
 * 1. Emergency and crisis words (red-flags.ts): the 911/988 card, always first.
 * 2. Short replies while a question is waiting: yes, no, repeat, slower, stop.
 * 3. App requests: "Did I take my pill?", "Read my last results", "Find a cheaper price for
 *    metformin", "Call my doctor", "Book a video visit", "What's my blood type?", "Read this label",
 *    "How do I use my inhaler?".
 * 4. The offline word routing (route-words.ts): symptoms → where to go, lab words → labs, …
 * 5. Everything else: ask the AI.
 *
 * English, Spanish and Haitian Creole. Pure (no React Native): scripts/voice-coach-selftest.ts.
 */
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';
import { COMMON_MEDS, fold, routeWords, type WordRoute } from '@/lib/route-words';
import { deviceFromText, type DeviceId } from '@/lib/technique';

export type VoiceIntent =
  | { kind: 'emergency'; flag: RedFlag }
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'repeat' }
  | { kind: 'slower' }
  | { kind: 'faster' }
  | { kind: 'stop' }
  | { kind: 'help' }
  | { kind: 'took' }
  | { kind: 'results' }
  | { kind: 'cheaper'; med?: string }
  | { kind: 'callDoctor' }
  | { kind: 'bookVideo' }
  | { kind: 'bloodType' }
  | { kind: 'readLabel' }
  | { kind: 'technique'; device?: DeviceId }
  | { kind: 'route'; route: WordRoute }
  | { kind: 'ask'; text: string };

export type VoiceIntentKind = VoiceIntent['kind'];

// Whole-utterance replies (folded: lowercase, no accents, no punctuation).
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|ok yes|yes please|please|do it|go ahead|call|call them|call now|open it|correct|right|si|si por favor|claro|dale|hazlo|llama|llamalo|llamala|abrelo|correcto|wi|wi souple|dako|oke|fe l|rele|rele l|louvri l)$/;
const NO = /^(no|nope|nah|not now|dont|do not|no thanks|no thank you|cancel|no gracias|ahora no|cancela|cancelar|non|non mesi|pa kounye a|anile)$/;
const REPEAT = /^(repeat|repeat that|say (that|it) again|again|one more time|what did you say|what|pardon|repite|repitelo|repitelo por favor|otra vez|dilo otra vez|que dijiste|como|repete|repete sa|anko|kisa ou di)$/;
const SLOWER = /\b(slower|slow down|more slowly|speak slow(ly)?|talk slow(ly)?|mas despacio|habla despacio|mas lento|pi dousman|pale dousman|dousman)\b/;
const FASTER = /\b(faster|speed up|normal speed|mas rapido|velocidad normal|pi vit|vites nomal)\b/;
const STOP = /^(stop|stop listening|goodbye|good bye|bye|bye bye|thats all|that is all|im done|close|exit|quit|end|para|parar|detente|adios|eso es todo|ya termine|cierra|salir|kanpe|fini|orevwa|se tout|mwen fini|fèmen|femen)$/;
const HELP = /\b(what can you do|what can i say|help me use|how does this work|que puedes hacer|que puedo decir|ayuda|kisa ou ka fe|kisa m ka di|ede m)\b|^(help)$/;

const TOOK = /\b(did i (already )?take|have i (already )?taken|did i already|i took|took my|already took|taken my|ya (me )?tome|me tome|tome mi|tome mis|tome la|tome las|tome el|tome los|ya tome|m te pran|mwen te pran|eske m te pran|eske mwen te pran|te pran grenn|te pran medikaman)\b/;
const RESULTS = /\b(results?|resultados?|rezilta|lab values|mis analisis|my labs|my lab)\b/;
const PRICE = /\b(cheap|cheaper|cheapest|price|prices|cost|costs|how much|pay less|lower price|best price|discount|coupon|barato|barata|mas barato|mas barata|precio|precios|cuesta|cuanto cuesta|pagar menos|descuento|bon mache|pi bon mache|pri|konbyen|peye mwens)\b/;
const CALL = /\b(call|phone|dial|ring|llama|llamar|llamame|marca|marcar|telefonea|rele|relem|telefone)\b/;
const DOCTOR = /\b(doctor|doc|physician|my provider|medico|medica|doctora|dokte|dokte m)\b/;
const VIDEO = /\b(video visit|video call|video appointment|video doctor|telehealth|telemedicine|virtual visit|virtual appointment|online doctor|book (a |an )?(visit|appointment|video)|consulta (por |de )?video|cita (por |de )?video|cita virtual|videollamada|videoconsulta|vizit (pa |sou )?videyo|vizit videyo|randevou videyo|videyo)\b/;
const BLOOD = /\b(blood type|blood group|tipo de sangre|grupo sanguineo|tip san|ki tip san)\b/;
const LABEL = /\b(read (this|the|my|a)? ?(label|bottle|box|prescription label)|whats on (this|the) (label|bottle)|lee (esta |la |el |este )?(etiqueta|frasco|caja)|leeme (la |esta )?etiqueta|li (etiket|bwat|bokal)|etiket sa|etiket la|label)\b/;
const HOWTO = /\b(how (do|should|can) i use|how to use|show me how|teach me|technique|como (uso|se usa|usar)|ensename|kijan pou m (sevi|itilize)|montre m kijan)\b/;

const words = (t: string) => (t ? t.split(' ').length : 0);

/**
 * The intent of one spoken phrase. `meds`: the person's own medicines (matched first for "cheaper").
 * `waiting`: a yes/no question is open, so short replies count as answers.
 */
export function voiceIntent(text: string, opts: { meds?: string[]; waiting?: boolean } = {}): VoiceIntent {
  const flag = detectRedFlags(text);
  const t = fold(text);
  if (flag.level) return { kind: 'emergency', flag };
  // 911 as digits or spoken words ("nine one one", "nueve uno uno", "nèf en en" folded to "nef en en").
  if (/\b(call|llama|llamar|rele) (a |al )?911\b|\b911\b|\b9 1 1\b|\bnine one one\b|\bnueve uno uno\b|\bnef en en\b/.test(t)) return { kind: 'emergency', flag: { level: '911', reason: null, poison: false, crisis: false } };
  if (!t) return { kind: 'ask', text: '' };

  // Short control words. Yes/no only count as answers when something is waiting (or alone).
  if (words(t) <= 5) {
    if (YES.test(t)) return { kind: 'yes' };
    if (NO.test(t)) return { kind: 'no' };
    if (REPEAT.test(t)) return { kind: 'repeat' };
    if (STOP.test(t)) return { kind: 'stop' };
  }
  if (SLOWER.test(t) && words(t) <= 6) return { kind: 'slower' };
  if (FASTER.test(t) && words(t) <= 6) return { kind: 'faster' };
  if (HELP.test(t)) return { kind: 'help' };

  if (BLOOD.test(t)) return { kind: 'bloodType' };
  if (CALL.test(t) && DOCTOR.test(t)) return { kind: 'callDoctor' };
  if (VIDEO.test(t)) return { kind: 'bookVideo' };
  if (TOOK.test(t)) return { kind: 'took' };

  const routes = routeWords(text, { meds: opts.meds });
  const named = routes.find((r) => r.kind === 'cheaper' && r.q)?.q ?? spanishMed(t);
  if (PRICE.test(t) && !RESULTS.test(t)) {
    if (named) return { kind: 'cheaper', med: named };
    const lab = routes.find((r) => r.kind === 'labs');
    if (lab) return { kind: 'route', route: lab };
    if (deviceFromText(t)) return { kind: 'cheaper', med: inhalerWord(t) };
    return { kind: 'cheaper' };
  }
  if (LABEL.test(t)) return { kind: 'readLabel' };
  const device = deviceFromText(t);
  if (device && (HOWTO.test(t) || words(t) <= 4)) return { kind: 'technique', device };
  if (HOWTO.test(t) && /\b(spacer|inhal|pen|drops?|gotas|spray|epipen)/.test(t)) return { kind: 'technique' };
  if (RESULTS.test(t)) return { kind: 'results' };

  // A medicine named alone ("metformin") → its prices. A general medicine word in a question
  // ("is it safe with my medicine?") is for the AI, not the price screen.
  const first = routes.find((r) => !(r.kind === 'cheaper' && !r.q));
  if (first) {
    if (first.kind === 'cheaper' && first.q) return { kind: 'cheaper', med: first.q };
    return { kind: 'route', route: first };
  }
  return { kind: 'ask', text: text.trim() };
}

const MED_SET = new Set(COMMON_MEDS);
/** Spanish spellings of common medicines: "metformina" → metformin, "omeprazol" → omeprazole. */
function spanishMed(t: string): string | undefined {
  for (const w of t.split(' ')) {
    if (w.length < 6) continue;
    if (w.endsWith('a') && MED_SET.has(w.slice(0, -1))) return w.slice(0, -1);
    if (MED_SET.has(w + 'e')) return w + 'e';
    if (w.endsWith('o') && MED_SET.has(w.slice(0, -1) + 'e')) return w.slice(0, -1) + 'e';
  }
  return undefined;
}

/** The device word said ("inhaler"), for a price search when no medicine name was said. */
function inhalerWord(t: string): string | undefined {
  const m = /\b(albuterol|ventolin|proair|symbicort|advair|flovent|insulin|lantus|humalog|novolog|flonase|epipen)\b/.exec(t);
  return m?.[1];
}

/**
 * Text that sounds right out loud: no chart or diagram blocks, no markdown marks, links read as
 * their words, at most about `max` characters, cut at the end of a sentence.
 */
export function speakable(text: string, max = 700): string {
  let s = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/```[\s\S]*$/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_`>|~]+/g, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.(\s*\.)+/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > max) {
    const cut = s.slice(0, max);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    s = end > max * 0.4 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
  }
  return s;
}

/** A phone number to dial (digits and a leading +), or null when there aren't enough digits. */
export function dialable(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').replace(/[^\d+]/g, '');
  const digits = d.replace(/\D/g, '');
  return digits.length >= 7 ? d : null;
}

/** "5 5 5, 1 2 3, 4 5 6 7": a US number read in groups, so speech says each digit. */
export function sayPhone(phone: string): string {
  const d = phone.replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  if (ten.length === 10) return [ten.slice(0, 3), ten.slice(3, 6), ten.slice(6)].map((g) => g.split('').join(' ')).join(', ');
  return d.split('').join(' ');
}
