/**
 * What the app checks in code before Gemma on the phone answers, so it reads the real numbers with the question.
 *
 * Why code: the small model almost never asks for a tool. With all 30 described, the two tuned models asked for the
 * right one in 0 of 11 plain questions ("How many steps did I take today?") and made up a number instead
 * (docs/audits/2026-12-21-usability-and-ai.md). So when the words clearly call for a check, the app runs it and
 * hands the result over: one pass, no guess. When a check fails, the model is told so, never left to invent it.
 *
 * Nothing here goes to a cloud model. Looking up a medicine's recalls or a clinic uses the same public services the
 * tools always used, and only for a question that asks for it.
 */
import { TOOL_ANSWER_MAX, recordChecks } from '@/lib/ai-tools';
import { knownMedicine, medicinesIn } from '@/lib/med-names';

/** `quiet`: extra for a brief nobody asked for, so a failure is left out instead of told. */
export type Check = { name: string; args: Record<string, unknown>; quiet?: boolean };

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** Checks that need nothing but the words (en/es/ht, accents off). */
const RULES: { re: RegExp; tools: string[] }[] = [
  { re: /\bsteps?\b(?! (?:to|for|in|should|do|can)\b)|\bwalk(ed|ing)?\b|\bpasos\b|\bcaminad?o\b|\bmache\b/, tools: ['get_steps'] },
  {
    re: /\bblood pressure\b|\bbp\b|\bblood sugar\b|\bglucose\b|\bpresion\b|\bazucar\b|\btansyon\b/,
    tools: ['get_saved_readings', 'get_health_data'],
  },
  { re: /\bsleep|\bslept|heart ?rate|\bpulse\b|\bweigh|\boxygen\b|apple health|health connect|\bsueno\b|\bpeso\b|\bdomi\b|\bpwa\b/, tools: ['get_health_data', 'get_health_trends'] },
  { re: /weather|\bpollen\b|air quality|\b(go|run|walk|exercise|be|safe) outside\b|\bheat (index|wave|today)\b|\bclima\b|\bcalidad del aire\b|\btan an\b/, tools: ['get_weather'] },
  { re: /\breadings?\b|\blecturas?\b/, tools: ['get_saved_readings'] },
  { re: /\breminders?\b|\brecordatorios?\b|\brapel\b/, tools: ['get_reminders'] },
  { re: /\b(qualify|eligible)\b|\bcalifico\b|\bmedicaid\b|\bobamacare\b|\bmarketplace\b|\b(get|need|have no|don't have|without|low.cost) (health )?(insurance|coverage)\b|\bno tengo seguro\b|\bpa gen asirans\b/, tools: ['check_coverage'] },
  {
    re: /\b(vaccines?|shots?|screenings?|check-?ups?|tests?)\b.*\b(due|need|should|recommended)\b|\b(due|need|should|recommended)\b.*\b(vaccines?|screenings?|check-?ups?|shots)\b|\bque (vacunas|pruebas|chequeos)\b|\bki (vaksen|tes)\b/,
    tools: ['recommended_screenings'],
  },
];

const PRICE = /\b(price|prices|cost|costs|cheap|cheaper|cheapest|afford|expensive|pay less|save|coupon|how much is|precio|cuesta|cuestan|barat\w*|car[oa]|pagar menos|ahorrar|pri|koute|bon mache|che)\b/;
const RECALL = /\brecall|\bcontaminat|\bretirad[oa]\b|\bretiro\b|\brapele\b/;
const ELSE_MED = /\b(alternative|instead of|same (class|family)|another (medicine|drug|pill)|other options?|alternativa|en vez de|ranplase)\b/;

const SPECIALTY: [RegExp, string][] = [
  [/cardiolog|kadyolog/, 'cardiology'], [/dermatolog/, 'dermatology'], [/neurolog/, 'neurology'], [/psychiatr|psiquiatr|sikyat/, 'psychiatry'], [/pediatric|pediatra|pedyat/, 'pediatrics'],
  [/gynecolog|obgyn|ob-gyn|ginecolog|jinekolog/, 'obstetrics & gynecology'], [/endocrin|andokrin/, 'endocrinology'], [/orthop|ortop|otoped/, 'orthopaedic surgery'], [/urolog|iwolog/, 'urology'],
  [/gastroenterolog/, 'gastroenterology'], [/pulmonolog|neumolog/, 'pulmonary disease'], [/rheumatolog|reumatolog/, 'rheumatology'], [/nephrolog|nefrolog/, 'nephrology'], [/oncolog|onkolog/, 'oncology'],
  [/podiatr|podolog/, 'podiatrist'], [/optometr/, 'optometrist'], [/ophthalmolog|oftalmolog|oftalmoloj/, 'ophthalmology'], [/primary care|family (doctor|medicine)|medico de cabecera|dokte fanmi/, 'family medicine'],
];
const LOOKING = /\b(find|near|nearby|closest|nearest|where|looking for|need an?|recommend|around here|encontrar|busco|buscar|cerca|donde|necesito|jwenn|kote|bezwen|pre m)\b/;

/** The care a question is looking for, and which search fits it. Only when they are looking for a place or a person. */
function careCheck(q: string): Check | null {
  if (!LOOKING.test(q)) return null;
  const zip = /\b\d{5}\b/.exec(q)?.[0];
  const z = zip ? { zip } : {};
  for (const [re, specialty] of SPECIALTY) if (re.test(q)) return { name: 'find_doctor', args: { specialty, ...z } };
  if (/\burgent care\b|\batencion urgente\b/.test(q)) return { name: 'find_care_nearby', args: { kind: 'urgent care' } };
  if (/\bpharmac|\bfarmacia|\bfamasi/.test(q)) return { name: 'find_care_nearby', args: { kind: 'pharmacy' } };
  if (/\bdentist|\bdentista|\bdantis/.test(q)) return { name: 'find_care_nearby', args: { kind: 'dentist sliding scale' } };
  if (/\brehab|\baddict|\bdetox|\badiccion|\balcoholi|\bsubstance/.test(q)) return { name: 'find_care', args: { need: 'addiction', ...z } };
  if (/\btherap|\bcounsel|\bmental health|\bterap|\bsalud mental|\bsikolog|\bpsycholog|\bpsicolog/.test(q)) return { name: 'find_care', args: { need: 'mental_health', ...z } };
  if (/\bhospital|\blopital/.test(q)) return { name: 'find_care', args: { need: 'hospital', ...z } };
  if (/\bclinic|\bklinik|\bhealth center|\bcentro de salud|\bsant sante|\b(need|find) (a |me a )?doctor|\bdoctor near|\bnecesito un (medico|doctor)|\bbezwen yon dokte/.test(q)) return { name: 'find_care', args: { need: 'doctor', ...z } };
  return null;
}

/** Prices and recalls of a medicine the question names (or the question before it, for a follow-up). */
function medicineChecks(question: string, about: string | null | undefined): Check[] {
  const q = plain(question);
  const recall = RECALL.test(q);
  const paid = /\$ ?(\d+(?:\.\d{1,2})?)|\b(\d+(?:\.\d{1,2})?) (?:dollars|dolares|dola)\b/.exec(q);
  const price = PRICE.test(q) || (!!paid && /\b(pa(id|y)|charged?|quoted|fair|too much|a lot|cobraron|pague|justo|demasiado)\b/.test(q));
  const other = ELSE_MED.test(q);
  if (!recall && !price && !other) return [];
  const meds = medicinesIn(question);
  const named = meds.length ? meds : about ? medicinesIn(about) : [];
  const n = /\b(\d{1,3})[ -]?(?:pills?|tablets?|tabs?|capsules?|count|day|pastillas?|tabletas?|grenn)\b/.exec(q)?.[1];
  const out: Check[] = [];
  for (const m of named.slice(0, recall || price ? 2 : 1)) {
    const base = { medicine: m.medicine, ...(m.strength ? { strength: m.strength } : {}), ...(n ? { quantity: Number(n) } : {}) };
    if (recall) out.push({ name: 'check_drug_recalls', args: { medicine: m.medicine } });
    if (price) out.push(paid ? { name: 'fair_price', args: { ...base, charged: Number(paid[1] ?? paid[2]) } } : { name: 'price_lookup', args: base });
  }
  if (other && named[0]) out.push({ name: 'cheaper_in_family', args: { medicine: named[0].medicine } });
  return out;
}

/**
 * "What should I do next?", "what's next?", "what should I watch for?": the on-phone graph model's hints (graph_model_hints),
 * which the small model almost never asks for itself. Quiet: with no model on the phone, nothing is said about it.
 */
const NEXT =
  /\bwhat (should|do|can) i (do|work on|focus on|change)( (next|now|first|today|this (week|month)|about my health))?[?.! ]*$|\bwhat'?s next\b|\bwhat is next\b|\bnext steps?\b|\bwhat should i (watch|keep an eye on|look out for|ask (my doctor )?about)\b|\bque (debo|tengo que|puedo) hacer( ahora| primero| despues)?[?.! ]*$|\bque sigue\b|\bproximos? pasos?\b|\bque (debo )?vigilar\b|\bkisa (pou )?(m|mwen) (ta )?(dwe )?fe( kounye a| apre)?[?.! ]*$|\bki pwochen etap\b/;
export const wantsNext = (question: string) => NEXT.test(plain(question)) && !/\b(my|mi|mis) (husband|wife|son|daughter|mom|mother|dad|father|esposo|esposa|hijo|hija|mama|papa)\b|\bif\b|\bsi\b/.test(plain(question));

/** Everything the question clearly calls for, most telling first (at most 3). */
export function checksFor(question: string, o: { about?: string | null; isTest?: (name: string) => boolean; spanish?: boolean } = {}): Check[] {
  const q = plain(question);
  const out: Check[] = [...recordChecks(question, o.isTest ?? (() => false)), ...medicineChecks(question, o.about)];
  const care = careCheck(q);
  if (care) out.push(care);
  for (const r of RULES)
    if (r.re.test(q)) for (const name of r.tools) if (!out.some((x) => x.name === name)) out.push({ name, args: name === 'recommended_screenings' && o.spanish ? { spanish: true } : {} });
  if (wantsNext(question) && !out.some((x) => x.name === 'graph_model_hints')) out.push({ name: 'graph_model_hints', args: {}, quiet: true });
  return out.slice(0, 3);
}

/** A check that found nothing in a list it can't be sure is complete is not passed on as a "no". */
function skip(c: Check, r: { found?: boolean }): boolean {
  if (c.name !== 'find_in_records' || r.found !== false) return false;
  // "Do I have an appointment?" is not a condition, and "am I on a diet?" is not a medicine.
  return c.args.kind === 'condition' || (c.args.kind === 'medicine' && !knownMedicine(String(c.args.name)));
}

/** How to read a result, where the small models read it wrong. */
const HOW: Record<string, string> = {
  recommended_screenings: ' (a general list for their age and sex, split into what may be due and what their records show is already done)',
  get_saved_readings: ' (newest first)',
};

/** Run them and return one text block for the prompt ('' when there is nothing to say). `done` gets the tools that ran. */
export async function prefetch(
  checks: readonly Check[],
  run: (name: string, args: Record<string, unknown>) => Promise<unknown>,
  onTool?: (name: string) => void,
  waitMs = 8000,
): Promise<string> {
  if (!checks.length) return '';
  /** The most one result may take: all of them together must leave room for the person's records. */
  const each = Math.min(TOOL_ANSWER_MAX, Math.floor(ALL_MAX / checks.length));
  const results = await Promise.all(
    checks.map(async (c) => {
      onTool?.(c.name);
      // Never a long wait: a slow lookup is left out, and the model is told it could not be checked.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise((r) => (timer = setTimeout(() => r({ error: 'It took too long.' }), waitMs)));
      const r = (await Promise.race([run(c.name, c.args).catch((e: Error) => ({ error: e?.message ?? 'It failed.' })), late])) as { error?: string; found?: boolean; answer?: string } | null;
      clearTimeout(timer);
      if (c.quiet && (!r || r.error)) return {};
      if (!r) return { failed: `${what(c)}: nothing came back` };
      if (typeof r === 'object' && r.error) return { failed: `${what(c)}: ${r.error}` };
      if (skip(c, r)) return {};
      if (Array.isArray(r) && !r.length) return { line: `- ${what(c)}: none saved.` };
      if (typeof r.answer === 'string') return { line: `- ${what(c)}: ${r.answer}` };
      return { line: `- ${what(c)}${HOW[c.name] ?? ''}: ${short(r, each)}` };
    }),
  );
  const lines = results.flatMap((r) => (r.line ? [r.line] : []));
  const failed = results.flatMap((r) => (r.failed ? [r.failed] : []));
  return [
    lines.length ? `Just checked by the app for this question. These are right: use them, and copy the numbers exactly.\n${lines.join('\n')}` : '',
    failed.length ? `The app could not check: ${failed.join('; ')}. If the answer is not in the facts you were given, say it could not be checked and why. Never make up a number or a place.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Letters all results together may take. */
const ALL_MAX = 5400;

const WHAT: Record<string, string> = {
  get_steps: 'Steps', get_health_data: 'Health app', get_health_trends: 'This week and last week', get_weather: 'Weather and air', get_saved_readings: 'Saved readings', get_reminders: 'Reminders',
  check_coverage: 'Low-cost coverage', recommended_screenings: 'Recommended screenings and shots', find_care: 'Places near them', find_care_nearby: 'Map search', find_doctor: 'Licensed clinicians',
  graph_model_hints: 'Patterns in their health graph',
  check_drug_recalls: 'FDA recalls', price_lookup: 'Medicine price', fair_price: 'Is the price fair', cheaper_in_family: 'Same-family medicines', find_in_records: 'In their records', check_result_range: 'Their result',
};
const what = (c: Check) => {
  const about = c.args.medicine ?? c.args.name ?? c.args.test ?? c.args.specialty ?? c.args.kind;
  return `${WHAT[c.name] ?? c.name}${about ? ` (${about})` : ''}`;
};
/** Results as text, within the room one may take. A ready-made picture block is kept whole. */
function short(r: unknown, max: number): string {
  const visual = r && typeof r === 'object' && typeof (r as { visual?: unknown }).visual === 'string' ? (r as { visual: string }).visual : '';
  const { visual: _v, ...rest } = (r && typeof r === 'object' && !Array.isArray(r) ? r : { result: r }) as { visual?: unknown };
  if (visual.length > max - 400) return JSON.stringify(rest).slice(0, max);
  if (!visual) return JSON.stringify(r).slice(0, max);
  return `${JSON.stringify(rest).slice(0, max - visual.length)}\n  Put this block in your answer exactly as it is:\n${visual}`;
}
