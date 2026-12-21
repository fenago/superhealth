/**
 * Which tools Gemma on the phone is told about, for one question.
 *
 * All 30 tools (sensor-tools.ts) used to be fixed when the model loaded, so their descriptions (about 14,000
 * letters) went with every question. On a phone with an 8K window that pushed the person's own records out:
 * "Am I allergic to penicillin?" found 10 facts and none reached the model. Now at most MAX_TOOLS that fit the
 * question are described, as text in the instructions, and the model asks for one with a ```tool block (the way
 * Gemma through Google's API already does). Every tool still exists: runTool runs any of them by name.
 *
 * Checks with one right answer (is it above the range, is it in the records) are worked out by code before the
 * model writes a word: recordChecks. Pure (no app imports): scripts/ai-tools-selftest.ts.
 */
import type { SensorTool } from '@/lib/sensor-tools';

export const MAX_TOOLS = 5;
/** Letters kept free for what the tools answer, when any are offered. */
export const TOOL_ROOM = 1800;
/** The longest one tool's answer may be in the phone's window. */
export const TOOL_ANSWER_MAX = 3000;

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** Words that call for each tool (English, Spanish, Haitian Creole; accents already taken off). Higher weight first. */
const RULES: [tool: string, weight: number, re: RegExp][] = [
  ['get_date_time', 2, /\b(what day|what time|today'?s date|what is the date|que dia|que hora|que fecha|ki jou|ki le li ye|ki dat)\b/],
  ['get_location', 2, /\bwhere am i\b|\bmy location\b|\bwhat (city|state) am i\b|\bdonde estoy\b|\bmi ubicacion\b|\bki kote m ye\b/],
  ['get_weather', 3, /\bweather\b|\boutside\b|\bpollen\b|\bair quality\b|\bsmoke\b|\btoo hot\b|\bheat\b|\bhumid|\bclima\b|\bafuera\b|\bcalor\b|\bpolen\b|\bcalidad del aire\b|\btan an\b|\bdeyo\b|\bchale\b/],
  ['find_care', 4, /\b(hospital|health center|clinic|therap|counsel|mental health|rehab|addiction|substance|emergency room|see a doctor|need a doctor|doctor near|centro de salud|clinica|terapia|salud mental|adiccion|sant sante|klinik|lopital|terapi)/],
  ['find_care_nearby', 3, /\b(near me|nearby|closest|nearest|urgent care|pharmac|dentist|free clinic|cerca|farmacia|dentista|pre m|pre lakay|famasi|dantis)/],
  ['find_doctor', 3, /\b(find (me )?an? |licensed|specialist|cardiolog|dermatolog|neurolog|psychiatr|pediatric|gynecolog|endocrin|orthoped|urolog|primary care|family medicine|especialista|encontrar un|medico de cabecera|espesyalis|jwenn yon dokte)/],
  ['get_steps', 4, /\bsteps?\b|\bwalk(ed|ing)?\b|\bpasos\b|\bcaminad?o\b|\bmache\b/],
  ['get_motion', 2, /\bam i (moving|still)\b|\bright now\b.*\bmov|\bme estoy moviendo\b/],
  ['get_health_data', 3, /\bsleep|\bslept|\bheart ?rate|\bpulse\b|\boxygen\b|\bapple (health|watch)\b|\bhealth connect\b|\bweigh|\bcalories burned\b|\bworkout|\bsueno\b|\bdormi|\bpulso\b|\bpeso\b|\bdomi\b|\bpwa\b/],
  ['get_health_trends', 3, /\btrend|\bthis week\b|\blast week\b|\bgetting (better|worse)\b|\bimprov|\bhow am i doing\b|\btendencia|\besta semana\b|\bmejorando\b|\bsemen sa\b/],
  ['get_saved_readings', 4, /\bblood pressure\b|\bbp\b|\bblood sugar\b|\bglucose\b|\breadings?\b|\bpresion\b|\bazucar\b|\bglucosa\b|\blecturas?\b|\btansyon\b|\bsik\b/],
  ['get_medicines', 3, /\b(medicines?|medications?|meds|pills?|prescriptions?|supplements?|vitamins?|medicinas?|medicamentos?|pastillas?|suplementos?|medikaman|grenn)\b/],
  ['get_reminders', 4, /\bremind|\brecordatorio|\brecuerd|\brapel/],
  ['check_drug_recalls', 5, /\brecall|\bcontaminat|\bis .{2,30} safe\b|\bretirad[oa]\b|\bretiro\b|\brapele\b/],
  ['price_lookup', 5, /\b(price|prices|cost|costs|cheap|cheaper|cheapest|afford|expensive|pay less|save money|coupon|precio|cuesta|cuestan|barat|car[oa]s?\b|pagar menos|ahorrar|pri|koute|bon mache|che)\b/],
  ['fair_price', 5, /\b(overcharg|too much|fair price|rip ?off|charged me|quoted|paid \$?\d|precio justo|me cobraron|demasiado|twop kob)/],
  ['cheaper_in_family', 5, /\b(cheaper|alternative|instead of|switch|another (medicine|drug|pill)|same (class|family)|generic|mas barat|alternativa|generico|en vez de|ranplase|jenerik)/],
  ['lookup_medicine', 3, /\b(what is|what's|que es|kisa)\b.{0,30}\b(mg|pill|medicine|drug|medicina|medikaman)\b|\bbrand name|\bgeneric (for|name)|\bactive ingredient|\bingredients? (in|of)\b/],
  ['health_topic', 2, /\b(what is|what's|what are|what causes|symptoms?|treatment|explain|tell me about|learn|how do (you|i) (treat|prevent)|que es|sintomas|tratamiento|causa|explica|kisa .* ye|sentom|tretman)\b/],
  ['explain_lab_test', 4, /\b(what does .* (mean|test|measure)|what is (an? |my )?(a1c|ldl|hdl|egfr|tsh|psa|cbc|cmp|creatinine|ferritin|triglycerides?|alt|ast)|lab test|blood test|blood work|que significa|examen de sangre|prueba de|tes san)\b/],
  ['explain_condition', 3, /\bicd|\bdiagnosis code\b|\b[a-tv-z]\d{2}(\.\d{1,4})?\b|\bcodigo de diagnostico\b/],
  ['recommended_screenings', 4, /\bscreening|\bcheck-?ups?\b|\bvaccin|\bshots?\b|\bmammogram|\bcolonoscop|\bpap\b|\bdue for\b|\btests? .*\b(need|should|due)\b|\b(need|should|due)\b.* tests?\b|\bvacunas?\b|\bchequeo|\bmamograf|\bque pruebas\b|\bvaksen|\bki tes\b/],
  ['lab_tests_for_me', 4, /\b(which|what) (labs?|blood tests?|lab tests?|tests?)\b|\b(order|get|buy|need) .{0,20}\b(labs?|blood ?work|blood tests?)\b|\bque (analisis|examenes)\b|\bki (tes|egzamen)\b/],
  ['family_screenings', 5, /\bruns? in (my|the) family\b|\bfamily history\b|\bmy (mom|mother|dad|father|sister|brother|grand\w+)('s)? (had|has|died)\b|\bhistoria familiar\b|\bmi (mama|madre|papa|padre|herman[oa]) (tuvo|tiene|murio)\b|\bnan fanmi/],
  ['check_coverage', 5, /\binsur|\bmedicaid\b|\bmedicare\b|\bobamacare\b|\bmarketplace\b|\bcoverage\b|\bqualify\b|\bfinancial aid\b|\bcharity care\b|\bcan'?t (pay|afford)\b|\bbills?\b|\bseguro\b|\bcobertura\b|\bcalifico\b|\bfactura|\basirans\b|\bbodwo\b/],
  ['search_health_history', 3, /\b(last|when did|previous|earlier|history|visit|appointment|told me|said|bill from|changed|ultima vez|cuando fue|cita|historial|visita|denye|randevou|vizit)\b/],
  ['check_result_range', 5, /\b(normal|high|low|in range|too high|too low|okay?|good|bad|alto|alta|bajo|baja|bien|wo|ba|nomal)\b.*|\bresults?\b|\bresultados?\b|\brezilta\b/],
  ['find_in_records', 4, /\ballerg|\balergi|\bale[jg]i|\b(do i have|have i|am i taking|do i take|did i stop|am i on|on record|in my records|tengo|tomo|estoy tomando|eske m (gen|pran)|m ap pran)\b/],
  ['graph_model_hints', 3, /\bwhat should i (do|ask|worry|watch)\b|\bmissing\b|\bnext steps?\b|\bat risk\b|\bmy risk\b|\bwhat else\b|\bque debo\b|\bmi riesgo\b|\bkisa pou m fe\b/],
  ['phone_check_changes', 4, /\b(balance|reaction time|my voice|tremor|breathing rate|peak flow|walking speed|finger tap|equilibrio|temblor|balans)\b/],
];
/** "Is it normal?" is about a result only when a test is named. */
const TEST_WORD = /\b(a1c|ldl|hdl|cholesterol|triglycerides?|glucose|egfr|creatinine|tsh|thyroid|vitamin|ferritin|iron|hemoglobin|potassium|sodium|psa|inr|platelets?|wbc|labs?|tests?|results?|blood|kidneys?|liver|colesterol|glucosa|analisis|examen\w*|resultados?|tiroides|rinon\w*|tes|rezilta|kolestewol)\b/;

/** What a question that names nothing gets: looking in the person's own past, and trusted health pages. */
const DEFAULTS = ['search_health_history', 'health_topic'];

/**
 * The tools to describe for this question, best first (at most `max`). `about` is the earlier question a
 * follow-up leans on; `done` are tools already run for it.
 */
export function pickTools(question: string, o: { about?: string | null; done?: readonly string[]; max?: number } = {}): string[] {
  const max = o.max ?? MAX_TOOLS;
  const now = plain(question);
  const before = plain(o.about ?? '');
  const score = new Map<string, number>();
  RULES.forEach(([tool, w, re]) => {
    const fits = (t: string) => re.test(t) && (tool !== 'check_result_range' || TEST_WORD.test(t));
    const n = (now && fits(now) ? w * 2 : 0) + (before && fits(before) ? w : 0);
    if (n) score.set(tool, n);
  });
  // A place to go needs the search that knows real places, and the one for everything else.
  if (score.has('find_care_nearby') && !score.has('find_care')) score.set('find_care', 1);
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  for (const d of DEFAULTS) if (ranked.length < 2 && !ranked.includes(d)) ranked.push(d);
  const done = new Set(o.done ?? []);
  return ranked.filter((t) => !done.has(t)).slice(0, max);
}

/** Every tool name the picker can offer (the self-test checks none was forgotten). */
export const PICKABLE_TOOLS = [...new Set(RULES.map(([t]) => t))];

/** The instructions for the picked tools: how to ask for one, and what each does. '' when none. */
export function toolBlock(tools: readonly Pick<SensorTool, 'name' | 'description' | 'parameters'>[]): string {
  if (!tools.length) return '';
  const line = (t: (typeof tools)[number]) => {
    const args = Object.entries(t.parameters.properties).map(([k, p]) => {
      const need = t.parameters.required?.includes(k);
      return `${k}${need ? '' : '?'}: ${p.enum ? p.enum.join('|') : p.type}`;
    });
    return `- ${t.name}(${args.join(', ')}): ${shortWords(t.description)}`;
  };
  return `Tools on this phone. Use one only when the facts you were given do not already answer. To use one, reply with ONLY this, nothing before or after:
\`\`\`tool
{"name":"${tools[0].name}","args":{}}
\`\`\`
You get the result back, then you answer. Never write about tools to the person. Available:
${tools.map(line).join('\n')}`;
}

/** The first sentence or two of a description, up to about 200 letters, never cut inside a word. */
export function shortWords(s: string, max = 200): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return stop > 60 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** Put the tool instructions before the profile block, which is the part that may be shortened. */
export function withTools(system: string, block: string, profileHeader: string): string {
  if (!block) return system;
  const at = system.indexOf(profileHeader);
  return at < 0 ? `${system}\n\n${block}` : `${system.slice(0, at).trimEnd()}\n\n${block}\n\n${system.slice(at)}`;
}

/** The chat's last line before the model answers (ai-ask.ts). */
const LAST_LINE = '\n\nAnswer this now, and only this:';
/**
 * Put what the app just checked right before the question, after the records: a small model answers what it read
 * last. With the checks on top, both phone models said "I could not find a cardiologist" with one in hand.
 */
export function withChecks(text: string, block: string): string {
  if (!block) return text;
  const at = text.lastIndexOf(LAST_LINE);
  return at < 0 ? `${block}\n\n${text}` : `${text.slice(0, at)}\n\n${block}${text.slice(at)}`;
}

/** What to show while the answer is being written: never the tool request, whole or half written. */
export function hideToolText(text: string): string {
  return text
    .replace(/```\s*tool(_code)?\b[\s\S]*?(```|$)/gi, '')
    .replace(/(^|\n)\s*`{1,3}\s*(t(o(ol?)?)?)?$/i, '')
    .trimStart();
}

// ---------- checks with one right answer ----------

export type RecordCheck = { name: 'check_result_range'; args: { test: string } } | { name: 'find_in_records'; args: { kind: 'allergy' | 'condition' | 'medicine'; name: string } };

/** The words after the verb, without the question's small words: "to penicillin or anything like it?" → "penicillin". */
const thing = (s: string | undefined): string =>
  (s ?? '')
    .replace(/[?!.,;:].*$/, '')
    .replace(/\b(or|and|still|right now|now|anymore|any more|today|in my|on my|according|o|y|todavia|ahora|oswa|ak|toujou)\b.*$/, '')
    .replace(/^(an?|the|any|my|el|la|los|las|mi|un|una|yon)\s+/, '')
    .trim();
/** Too wide to look up as one name: those questions get the whole list from the records. */
const WIDE = /^(|it|this|that|them|these|those|something|anything|any|everything|medicines?|medications?|meds|pills?|allerg\w*|conditions?|food|foods|drugs?|eso|esto|algo|medicinas?|medicamentos?|sa|li|anyen|medikaman)$/;
const good = (s: string) => s.length >= 3 && s.split(' ').length <= 4 && !WIDE.test(s);

/** A part of the body asked about, and its main blood test. */
const PART_TEST: [RegExp, string][] = [
  [/^(kidneys?|kidney (health|function|numbers?)|rinon\w*|ren)$/, 'eGFR'],
  [/^(thyroid|tiroides|tiwoyid)$/, 'TSH'],
  [/^(cholesterol|colesterol|kolestewol)$/, 'LDL'],
  [/^(diabetes|dyabet)$/, 'A1c'],
];

/**
 * The checks a question clearly asks for, by its words: "am I allergic to X", "am I taking X", "do I have X",
 * "is my X normal". Code answers them and the model is handed the answer. At most two.
 */
export function recordChecks(question: string, isTest: (name: string) => boolean): RecordCheck[] {
  const q = plain(question);
  const out: RecordCheck[] = [];
  const rec = (kind: 'allergy' | 'condition' | 'medicine', name: string) => good(name) && out.push({ name: 'find_in_records', args: { kind, name } });
  const first = (...res: RegExp[]) => {
    for (const re of res) {
      const m = q.match(re);
      if (m) return thing(m.slice(1).find(Boolean));
    }
    return '';
  };
  const allergy = first(
    /\ballergic to (.+)/, /\ballergy to (.+)/, /\b(?:have|has) an? ([a-z -]+?) allergy\b/, /\balergic[oa] a (.+)/, /\balergia a (.+)/, /\bale[jg]i(?:k)? (?:a|ak|pou|nan) (.+)/,
  );
  if (allergy) rec('allergy', allergy);
  const med = allergy
    ? ''
    : first(
        /\b(?:am i|was i|have i been) (?:still |currently |now )?(?:taking|on) (.+)/, /\b(?:do|did) i (?:still )?(?:take|stop taking|stop|quit) (.+)/, /\bestoy tomando (.+)/, /\b(?:tomo|deje de tomar) (.+)/, /\beske m (?:ap )?pran (.+)/,
      );
  if (med) rec('medicine', med);
  if (!allergy && !med) {
    const has = first(/\bdo i have (.+)/, /\bhave i (?:ever )?(?:had|been diagnosed with) (.+)/, /^(?:yo )?tengo (.+)/, /\beske m gen (.+)/);
    // "Do I have an appointment?" is not a condition: the caller only passes on a condition that was found.
    if (has) rec('condition', has);
  }
  const range = first(
    /\b(?:is|was|are|were) my (?:last |latest |newest )?(.+?) (?:level |levels |result |results |test )?(?:still |too |very |a little )*(?:normal|high|low|ok|okay|good|bad|fine|in range|in the range|above|below|elevated)\b/,
    /\besta (?:mi |el |la )?(.+?) (?:muy |demasiado )?(?:normal|alt[oa]|baj[oa]|bien)\b/,
    /\bmi (.+?) (?:esta|es) (?:muy |demasiado )?(?:normal|alt[oa]|baj[oa]|bien)\b/,
    /\beske (.+?) (?:mwen|m) (?:nomal|wo|ba|bon)\b/,
  );
  if (range && isTest(range)) out.push({ name: 'check_result_range', args: { test: range } });
  if (!range) {
    // "How are my kidneys?": the one result that answers it, compared by code (the model called 77 "below 60").
    const how = first(/\bhow(?:'s| is| are| was| were) my (?:last |latest )?(.+)/, /\bcomo esta[n]? (?:mis?|el|la|los|las) (.+)/, /\bkijan (.+?) (?:mwen|m)\b/);
    const test = PART_TEST.find(([re]) => re.test(how))?.[1] ?? (how && isTest(how) ? how : '');
    if (test) out.push({ name: 'check_result_range', args: { test } });
  }
  return out.slice(0, 2);
}
