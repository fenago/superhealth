/**
 * The chat's commands (typed or spoken). ONE RULE: a question goes to the AI with the person's whole
 * record. Only a short, plain command ("call my doctor", "find a cheaper price for metformin") is run by
 * code, so it works offline and the same way every time. A medicine's name or the word "doctor" inside a
 * question ("is metformin safe with alcohol?") is never a command.
 *
 * Order matters:
 * 1. Emergency and crisis words (red-flags.ts): the 911/988 card, always first.
 * 2. Short replies: yes / no only while the app has asked something; repeat, slower, stop.
 * 3. Commands, each with its own plain shape and length.
 * 4. Everything else: ask the AI. With no AI on, `offlineIntent` uses the keyword routes (route-words.ts).
 *
 * English, Spanish and Haitian Creole. Pure (no React Native): scripts/voice-coach-selftest.ts and
 * scripts/chat-routing-selftest.ts.
 */
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';
import { looksLikeMedicine } from '@/lib/med-name';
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
const HELP = /^(what can you (do|help( me)? with)|what can i (say|ask)|how does this (app )?work|help|help me|que puedes hacer|en que (me )?puedes ayudar(me)?|que puedo (decir|preguntar)|ayuda|ayudame|kisa ou ka fe|kisa m ka di|ede m)( (for me|here|please|por favor|souple))?$/;

const TOOK = /\b(did i (already )?take|have i (already )?taken|did i already take|already took|ya (me )?tome|(eske )?(m|mwen) (te|deja) pran)\b/;
const RESULTS = /\b(results?|resultados?|rezilta|lab values|mis analisis|my labs?|last labs?|latest labs?)\b/;
/** "Read / show / what are my results": never why, what they mean, or whether they are bad. */
const READ_OUT = /^(please )?(read|show|tell|give|list|see|open|lee|leeme|muestra|muestrame|dime|ver|li|montre)\b|^(what (are|were)|what s|what did|cuales (son|fueron)|ki)\b/;
/** A price is really being asked about (not "how much water" or "cost of living"). */
const PRICE = /\b(cheap|cheaper|cheapest|affordable|price|prices|cost|costs|how much (is|are|does|do|for)|pay less|lower price|best price|discount|coupon|coupons|barato|barata|economico|economica|precio|precios|cuesta|cuestan|cuanto (cuesta|cuestan|vale|valen|sale|salen)|pagar menos|descuento|cupon|bon mache|pi bon mache|pri|konbyen .*(koute|vann)|koute|peye mwens)\b/;
const MED_WORD = /\b(medicines?|medications?|meds|pills?|prescriptions?|drugs?|medicinas?|medicamentos?|pastillas?|recetas?|medikaman|grenn|preskripsyon)\b/;
const CALL = /^(please |can you |could you |i (want|need|would like) to |por favor |quiero |necesito |tanpri |mwen vle |m vle )?(call|phone|dial|ring|llama|llamar|llamame|marca|marcar|telefonea|rele|relem|telefone)\b|\b(phone )?number (for|of)\b|\b(telefono|numero) de(l)?\b/;
const DOCTOR = /\b(doctor|doc|physician|my provider|medico|medica|doctora|dokte|dokte m)\b/;
const VIDEO = /\b(video visit|video call|video appointment|video doctor|telehealth|telemedicine|virtual visit|virtual appointment|online doctor|consulta (por |de )?video|cita (por |de )?video|cita virtual|videollamada|videoconsulta|vizit (pa |sou )?videyo|vizit videyo|randevou videyo)\b/;
const OVER_TIME = /\b(over (the )?(years?|time|months)|trend|history|chart|graph|going (up|down)|changed?|a lo largo|con el tiempo|historial|grafica|tendencia|sou tan|istorik)\b/;
const DO_IT = /\b(book|schedule|start|open|get|find|set up|make|want|need|would like|order|buy|show|reserva|reservar|agenda|agendar|quiero|necesito|busca|buscar|abre|compra|comprar|pran|vle|bezwen|chache|jwenn|louvri)\b/;
const BLOOD = /\b(my blood type|my blood group|mi tipo de sangre|mi grupo sanguineo|tip san (mwen|m)|ki tip san)\b/;
const LABEL = /\b((read|scan) (this |the |my |a )?(label|bottle|box|prescription label)|whats on (this|the) (label|bottle)|lee (esta |la |el |este )?(etiqueta|frasco|caja)|leeme (la |esta )?etiqueta|li (etiket|bwat|bokal)( sa| la)?)\b/;
const HOWTO = /\b(how (do|should|can) i use|how to use|show me how|teach me|technique|como (uso|se usa|usar)|ensename|kijan pou m (sevi|itilize)|montre m kijan)\b/;
/** The words of someone asking for advice or telling what happened: always for the AI. */
const ADVICE = /\b(why|should|shouldnt|safe|ok to|okay to|can i|could i|may i|worried|worry|mean|means|meaning|explain|understand|normal|high|low|bad|good|too much|too many|twice|double|by (mistake|accident)|late|missed|forgot|stop|stopped|quit|switch|instead|with food|side effects?|interact|because|por que|debo|deberia|puedo|seguro|segura|significa|explica|normal|alto|alta|bajo|baja|malo|mala|dejar|olvide|doble|efectos|poukisa|eske m ka|dwe|vle di|nomal|two|three|dos|tres)\b/;
const ASKING = /^(what|whats|which|who|when|where|why|how|is|are|am|do|does|did|can|could|should|will|would|que|cual|cuales|quien|cuando|donde|por que|como|es|son|puedo|debo|ki|kisa|kiles|kiyes|kile|ki kote|poukisa|kijan|eske)\b/;

const words = (t: string) => (t ? t.split(' ').length : 0);

/**
 * The intent of one phrase. `meds`: the person's own medicines (matched first for a price).
 * `waiting`: the app has asked a yes/no question, so short replies count as answers; otherwise "yes" is an
 * answer to what the AI said, and goes to the AI.
 */
export function voiceIntent(text: string, opts: { meds?: string[]; waiting?: boolean } = {}): VoiceIntent {
  const flag = detectRedFlags(text);
  const t = fold(text);
  if (flag.level) return { kind: 'emergency', flag };
  // 911 as digits or spoken words ("nine one one", "nueve uno uno", "nèf en en" folded to "nef en en").
  if (/\b(call|llama|llamar|rele) (a |al )?911\b|^911$|\b9 1 1\b|\bnine one one\b|\bnueve uno uno\b|\bnef en en\b/.test(t)) return { kind: 'emergency', flag: { level: '911', reason: null, poison: false, crisis: false } };
  const ask: VoiceIntent = { kind: 'ask', text: text.trim() };
  if (!t) return ask;
  const n = words(t);

  if (n <= 5) {
    if (opts.waiting && YES.test(t)) return { kind: 'yes' };
    if (opts.waiting && NO.test(t)) return { kind: 'no' };
    if (REPEAT.test(t)) return { kind: 'repeat' };
    if (STOP.test(t)) return { kind: 'stop' };
    if (SLOWER.test(t)) return { kind: 'slower' };
    if (FASTER.test(t)) return { kind: 'faster' };
  }
  if (n <= 9 && HELP.test(t)) return { kind: 'help' };

  // From here: short, plain commands only. Advice, worries and long messages are for the AI.
  if (n > 14 || ADVICE.test(t)) return ask;
  const asking = ASKING.test(t);

  if (BLOOD.test(t) && n <= 8) return { kind: 'bloodType' };
  if (CALL.test(t) && DOCTOR.test(t) && n <= 10) return { kind: 'callDoctor' };
  if (VIDEO.test(t) && (n <= 3 || PRICE.test(t) || (DO_IT.test(t) && !asking))) return { kind: 'bookVideo' };
  if (TOOK.test(t) && n <= 10) return { kind: 'took' };
  if (LABEL.test(t) && n <= 7) return { kind: 'readLabel' };

  const device = deviceFromText(t);
  if (device && (HOWTO.test(t) || n <= 2)) return { kind: 'technique', device };
  if (HOWTO.test(t) && /\b(spacer|inhal|pen|drops?|gotas|spray|epipen)/.test(t)) return { kind: 'technique' };

  const routes = routeWords(text, { meds: opts.meds });
  const named = spanishMed(t) ?? routes.find((r) => r.kind === 'cheaper' && r.q)?.q;
  const lab = routes.find((r) => r.kind === 'labs');
  if (PRICE.test(t) && !RESULTS.test(t)) {
    if (named) return { kind: 'cheaper', med: named };
    if (lab) return { kind: 'route', route: lab };
    if (deviceFromText(t)) return { kind: 'cheaper', med: inhalerWord(t) };
    if (MED_WORD.test(t)) return { kind: 'cheaper' };
    return ask;
  }
  if (RESULTS.test(t) && READ_OUT.test(t) && n <= 9) return { kind: 'results' };
  // "Book a blood test", "get labs near me".
  // "Show me my A1c over the years" wants their numbers (an answer with a chart), not the page that books a test.
  if (lab && DO_IT.test(t) && !asking && !OVER_TIME.test(t) && n <= 8) return { kind: 'route', route: lab };
  // A medicine's name alone ("metformin", "lisinopril 10 mg") → its price.
  if (named && n <= 4 && !asking && looksLikeMedicine(text) && t.replace(/\b\d+( ?(mg|mcg|ml|units?))?\b/g, '').trim().split(' ').length <= 2) return { kind: 'cheaper', med: named };
  return ask;
}

/**
 * With no AI on: the closest keyword route, or null (the chat then answers from the records alone).
 * Never the price screen for a question about taking a medicine: that needs a pharmacist, not a price.
 */
export function offlineIntent(text: string, meds: string[] = []): WordRoute | null {
  const t = fold(text);
  return routeWords(text, { meds }).find((r) => r.kind !== 'cheaper' || PRICE.test(t) || /\b(afford|pay|pagar|peye|refill|coupon)\b/.test(t)) ?? null;
}

/**
 * "Which medicine?" was asked: the name in the reply, or null when the reply is something else (a new
 * question, "never mind", "my knee hurts"), which is then handled as its own message. sure: a medicine we
 * know; otherwise only one or two unknown words, for the caller to look up before believing it.
 */
export function medReply(text: string, meds: string[] = []): { med: string; sure: boolean } | null {
  const raw = text.trim().replace(/[.!]+$/, '');
  if (!raw || /[?¿]/.test(raw)) return null;
  const all = fold(raw);
  if (ASKING.test(all) || ADVICE.test(all)) return null;
  const bare = raw
    .replace(/^(it'?s|its|it is|i'?m on|i (take|need|use|want)|tomo|uso|es|son|se|mwen pran|m pran)\s+/i, '')
    .replace(/^(my|the|for|la|el|mi|para|pou)\s+/i, '')
    .replace(/\s+(please|por favor|souple|tanpri|prices?|medicine|pills?)$/i, '');
  const t = fold(bare);
  const n = words(t);
  if (!t || n > 6 || ASKING.test(t)) return null;
  const known = spanishMed(t) ?? routeWords(bare, { meds }).find((r) => r.kind === 'cheaper' && r.q)?.q;
  if (known) {
    // The reply is the name, with a strength or form at most ("metformin 500 mg er"), not a sentence about it.
    const name = new Set(fold(known).split(' '));
    const rest = t.split(' ').filter((w) => !name.has(w) && !/^\d/.test(w) && !/^(mg|mcg|ml|units?|er|xr|sr|hcl|hct|tablets?|capsules?|pen|cream|generic|metformina|medicine)$/.test(w));
    return rest.length <= 1 ? { med: known, sure: true } : null;
  }
  return n <= 2 && looksLikeMedicine(bare) ? { med: bare, sure: false } : null;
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
