/**
 * What a note, letter or bill asks for or charges, read with rules (no AI), plus family history and shots said in
 * words. Pure; extract.ts byRules adds these to the other rules' items. Tested by scripts/care-items-selftest.ts.
 *
 * - orders: "Recheck kidney labs in 3 months", "Return to clinic in 6 weeks", "Refer to cardiology", a prior
 *   authorization denied or approved. Due dates count from the note's own date, never from today.
 * - bills: a statement or an explanation of benefits with an amount owed and a day of service.
 * - family history: "mother had heart disease at 61", "FH: father with type 2 diabetes".
 * - vaccines: "Flu shot given today", "Received Tdap on 3/2/2021", "Shingrix dose 2 of 2".
 * Safe by design: each needs its own clear words (an interval, an amount, a relative and a known condition, a shot
 * word with a past "given"); "if", "due", "declined", "no family history" give nothing.
 */
import type { Found } from '@/lib/extract';
import { cap, conditionsIn, dayOf } from '@/lib/reader/clinical';
import { recordDate } from '@/lib/reader/records';

type Item = Omit<Found, 'key' | 'on'>;

/* ---------------- dates ---------------- */

/** YYYY-MM-DD plus n days, weeks, months or years (calendar months: 05-20 + 3 months = 08-20). */
export function addInterval(day: string, n: number, unit: 'd' | 'w' | 'm' | 'y'): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (unit === 'd') dt.setUTCDate(dt.getUTCDate() + n);
  else if (unit === 'w') dt.setUTCDate(dt.getUTCDate() + 7 * n);
  else if (unit === 'm') {
    dt.setUTCDate(1);
    dt.setUTCMonth(dt.getUTCMonth() + n);
    const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
    dt.setUTCDate(Math.min(d, last));
  } else dt.setUTCFullYear(dt.getUTCFullYear() + n);
  return dt.toISOString().slice(0, 10);
}

const NUM_WORD: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, nine: 9, ten: 10, twelve: 12, un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, seis: 6, de: 2, twa: 3, kat: 4, sis: 6 };
/** "in 3 months", "6 weeks", "about 3-4 months", "1 year", "en 6 meses", "nan 3 mwa". */
const INTERVAL =
  /\b(?:in|en|nan|within|after|for|dentro de)?\s*(?:about|approximately|approx\.?|around|~|unos|unas|anviwon)?\s*(\d{1,2}|one|two|three|four|five|six|eight|nine|ten|twelve|a|an|un|una|uno|dos|tres|cuatro|seis|de|twa|kat|sis)\s*(?:(?:-|to|–|a)\s*\d{1,2}\s*)?(days?|d[ií]as?|jou|weeks?|wks?|semanas?|sem[eè]n|months?|mos?|meses|mes|mwa|years?|yrs?|a[nñ]os?|ane)\b/i;
export function intervalOf(s: string): { n: number; unit: 'd' | 'w' | 'm' | 'y'; at: number } | null {
  const m = INTERVAL.exec(s);
  if (!m) return null;
  // "3 months ago", "hace 3 meses": a time in the past, not when something is due.
  if (/^\s*(ago|before|prior|earlier|back)\b/i.test(s.slice((m.index ?? 0) + m[0].length)) || /\bhace\s*$/i.test(s.slice(0, m.index))) return null;
  const n = Number(m[1]) || NUM_WORD[m[1].toLowerCase()] || 0;
  if (!n) return null;
  const u = m[2].toLowerCase();
  const unit = /^(d|jou)/.test(u) ? 'd' : /^(w|sem)/.test(u) ? 'w' : /^(mo|mes|mwa)/.test(u) ? 'm' : 'y';
  return { n, unit, at: m.index ?? 0 };
}

/* ---------------- orders and follow-ups ---------------- */

const ORDER_VERB =
  /\b(recheck|re-check|repeat|return(?!\s+to\s+(?:work|school|normal|usual|activit|exercise|sport|driving|the gym))(?:\s+to\s+(?:clinic|the office))?|rtc|follow[- ]?up|f\/u|come back|see (?:me|us|you) (?:again|back)|refer(?:red|ral)?(?:\s+to)?|recommend(?:ed)? (?:a )?referral|regres(?:ar|e)|vuelva|volver|control en|retounen|tounen)\b/i;
const LAB_WORDS = /\b(labs?|blood ?work|blood tests?|a1c|bmp|cmp|cbc|lipids?|lipid panel|potassium|creatinine|kidney (?:labs?|function|tests?|panel)|egfr|urine|tsh|inr|psa|ferritin|vitamin d|panel|an[aá]lisis|laboratorio|ex[aá]menes de sangre|tès san)\b/i;
const IMAGING = /\b(x-?ray|mri|ct scan|ct\b|ultrasound|mammogram|echo(?:cardiogram)?|scan|imaging|radiograf[ií]a|ecograf[ií]a)\b/i;
/** Words that make the order only a maybe ("if not better", "as needed") or something already past. */
const NOT_AN_ORDER = /\b(if|unless|as needed|prn|si no|si|lè w bezwen|no need|not needed|no follow|don'?t need|does not need|was|were|last|previous|had)\b/i;

/** "4. Return in 4 months." → "Return in 4 months". */
const cleanClause = (s: string) =>
  s
    .replace(/^\s*(?:\d+[.)]|[-•*])\s*/, '')
    .replace(/^(?:plan|follow[- ]?up|recommendations?|plan de tratamiento)\s*:\s*/i, '')
    .replace(/[.;]+\s*$/, '')
    .trim();

/**
 * Orders and follow-ups a note asks for: one per clause with an order verb and an interval or a referral.
 * `day` is the note's own date (ordered on; due counts from it); `by` the note's doctor.
 */
export function ordersByRules(text: string, dayAt: (pos: number) => string | undefined, by: string | undefined): Item[] {
  const out: Item[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  // Sentences, not split after a title ("Referral to cardiology: Dr. Mensah").
  for (const piece of text.split(/\n|(?<=[.!?])(?<!\b(?:Dr|Mr|Mrs|Ms|St|Sr|Jr|Dra)\.)\s+(?=[A-Z0-9])|;\s+/)) {
    const raw = piece.trim();
    if (!raw) continue;
    // "Referred by Dr. Mensah", "referred here for": who sent the person to this visit, not a new order.
    if (/\b(referred|sent)\s+(?:by|here|from)\b|\breferido por\b/i.test(raw)) continue;
    const at = text.indexOf(raw, cursor);
    if (at >= 0) cursor = at;
    const day = dayAt(Math.max(0, at));
    const v = ORDER_VERB.exec(raw);
    if (!v) continue;
    // What comes before the verb must not make it a maybe or the past ("If worse, return", "Last follow-up was").
    if (NOT_AN_ORDER.test(raw.slice(0, v.index))) continue;
    if (/\b(no need|not needed|no follow-?up)\b/i.test(raw)) continue;
    // "Follow-up: about 3 months" keeps its verb: "Follow-up in about 3 months".
    const fuHead = /^\s*(?:\d+[.)]\s*)?(follow[- ]?up|f\/u|seguimiento)\s*:\s*(?!.*\b(?:recheck|repeat|return|rtc|come back|follow[- ]?up)\b)/i.exec(raw);
    const clause = fuHead ? `Follow-up ${/^\s*(in|en)\b/i.test(raw.slice(fuHead[0].length)) ? '' : 'in '}${cleanClause(raw.slice(fuHead[0].length)).replace(/^(\w)/, (x) => x.toLowerCase())}` : cleanClause(raw);
    if (clause.length < 8 || clause.length > 200) continue;
    const after = raw.slice(v.index);
    // The interval belongs to the verb: within the next 80 characters.
    const iv = intervalOf(after.slice(0, 80 + v[0].length));
    const refer = /^refer|referral/i.test(v[1]);
    // A referral is ordered when the clause starts with it or says it is placed ("Refer to …", "Referral placed to
    // …", "Will refer to …"), not when a sentence mentions one ("seen for counseling (weight program referral)").
    if (refer && !/^\s*(?:\d+[.)]\s*|[-•*]\s*)?(?:(?:plan|recommendations?)\s*:\s*)?(?:\w+\s*:\s*)?(?:will |please |we will |i will |placed |place |order(?:ed)? |send |recommend(?:ed)? (?:a )?)?$/i.test(raw.slice(0, v.index))) continue;
    if (!iv && !refer) continue;
    // A return visit is a follow-up even when labs come before it ("Return in 3 months with labs 1 week before");
    // "recheck A1c", "repeat labs" are lab orders.
    const visit = /^(return|rtc|follow|f\/u|come back|see |regres|vuelva|volver|control|retounen|tounen)/i.test(v[1]) && !LAB_WORDS.test(after.slice(v[0].length, v[0].length + 14));
    const kind = refer ? 'referral' : visit ? 'follow_up' : IMAGING.test(clause) ? 'imaging' : LAB_WORDS.test(clause) ? 'lab' : 'follow_up';
    const key = clause.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      type: 'order',
      name: clause.charAt(0).toUpperCase() + clause.slice(1),
      detail: kind,
      state: 'open',
      ...(day ? { date: day } : {}),
      ...(day && iv ? { due: addInterval(day, iv.n, iv.unit) } : {}),
      ...(by ? { by } : {}),
      said: raw.slice(0, 200),
    });
  }
  return out;
}

const AUTH = /\b(prior auth(?:orization)?|pre-?auth(?:orization)?|preauthorization|precertification|coverage (?:request|decision|determination)|autorizaci[oó]n previa|otorizasyon davans)\b/i;
/**
 * A prior authorization (or coverage decision) a letter or note reports: what it is for, and denied, approved or
 * appealed. One item per text.
 */
export function priorAuthByRules(text: string, day: string | undefined): Item[] {
  const t = text.replace(/\s+/g, ' ');
  const a = AUTH.exec(t);
  if (!a) return [];
  const denied = /\b(denied|not approved|declined|was not covered|denegad[ao]|rechazad[ao]|negad[ao]|refize)\b/i.test(t);
  const approved = !denied && /\b(approved|aprobad[ao]|apwouve)\b/i.test(t);
  const appealed = /\bappeal(?: letter)?\b[^.]{0,40}\b(sent|submitted|filed|mailed|faxed)\b|\b(sent|submitted|filed|mailed|faxed)\b[^.]{0,20}\bappeal\b|apelaci[oó]n\b[^.]{0,30}\b(enviad|present)/i.test(t);
  if (!denied && !approved && !appealed) return [];
  // What it is for: "for a continuous glucose monitor", or the subject line after its colon.
  const forWhat =
    /\b(?:prior auth(?:orization)?|pre-?auth(?:orization)?|request|coverage (?:request|decision))\b[^.]{0,40}?\bfor (?:a |an |the |your )?([a-z][a-z0-9 /-]{2,50}?)(?=[.,;]| because| was| is| has| due|$)/i.exec(t)?.[1] ??
    /^\s*subject\s*:\s*[^:\n]*:\s*(.{3,60})$/im.exec(text)?.[1];
  // Else the words just before it ("3. CGM prior authorization denied" → "cgm").
  const before = /(?:^|[\s.:;(])((?:[A-Za-z][A-Za-z0-9-]*\s+){0,2}[A-Za-z][A-Za-z0-9-]*)\s+(?=prior auth|pre-?auth|precert)/i.exec(t)?.[1];
  const what = forWhat ?? (before && !/^(the|a|an|your|for|of|and|no|request(?:ed)?|sent|submitted)$/i.test(before.trim()) ? before.replace(/^(?:the|a|an|your|their|for)\s+/i, '') : undefined);
  if (!what) return [];
  const thing = what.trim().toLowerCase();
  return [
    {
      type: 'order',
      name: `Prior authorization: ${thing}`,
      detail: 'prior_auth',
      state: appealed ? 'appealed' : denied ? 'denied' : 'approved',
      ...(day ? { date: day } : {}),
      said: t.slice(Math.max(0, (a.index ?? 0) - 60), (a.index ?? 0) + 140),
    },
  ];
}

/* ---------------- bills and explanations of benefits ---------------- */

const cents = (s: string | undefined) => (s ? Math.round(Number(s.replace(/[$,\s]/g, '')) * 100) : undefined);
const MONEY = '\\$\\s?(-?[\\d,]+(?:\\.\\d{2})?)';
const amount = (t: string, words: string) => cents(new RegExp(`\\b(?:${words})\\b[^$\\n]{0,40}?${MONEY}`, 'i').exec(t)?.[1]);

/** A statement or an EOB: who billed, the day of service, what is owed and by when. Null when it is neither. */
export function billByRules(text: string): Item | null {
  const owe = amount(text, 'amount due|total due|balance due|you owe|amount you owe|you may owe|amount you may owe|your share|patient responsibility|your responsibility|pay this amount|new balance|monto a pagar|saldo pendiente|usted debe|ou dwe');
  if (owe === undefined || Number.isNaN(owe)) return null;
  const service = dayOf(/\b(?:date of service|service date|dos|dates? of service|fecha de servicio)\b\s*:?\s*([^\n]{6,24})/i.exec(text)?.[1] ?? '');
  const statement = dayOf(/\b(?:statement date|bill date|date of statement|fecha del estado de cuenta)\b\s*:?\s*([^\n]{6,24})/i.exec(text)?.[1] ?? '');
  if (!service && !statement) return null;
  const eob = /\b(explanation of benefits|this is not a bill|esto no es una factura)\b/i.test(text);
  const lines = text.split(/\n/).map((l) => l.trim()).filter(Boolean);
  // Who billed: an EOB's "Provider:" line; a statement's first line, without "- Billing Office".
  const prov = /^\s*(?:provider|rendering provider|billing provider|proveedor)\s*:\s*(.{3,80})$/im.exec(text)?.[1];
  const head = lines[0]?.split(/\s+[-–—|]\s+/)[0].replace(/\b(billing(?: office)?|patient financial services|statement)\b.*$/i, '').trim();
  const from = (eob ? prov : prov ?? head)?.trim();
  if (!from || from.length < 3) return null;
  const due = dayOf(/\b(?:please pay by|pay by|due date|payment due(?: date)?|due by|pague antes del?)\b\s*:?\s*([^\n]{6,24})/i.exec(text)?.[1] ?? '');
  const paid = owe === 0 || /\b(paid in full|thank you for your payment|pagado en su totalidad)\b/i.test(text);
  const billed = amount(text, 'amount billed|total charges|billed amount|charges|cargos totales');
  const plan = amount(text, 'plan paid|insurance paid|paid by (?:your )?plan|plan payment');
  return {
    type: 'bill',
    name: from.replace(/\s+/g, ' ').slice(0, 80),
    detail: eob ? 'eob' : 'bill',
    ...(service ? { date: service } : statement ? { date: statement } : {}),
    ...(due ? { due } : {}),
    state: eob ? 'info' : paid ? 'paid' : 'owed',
    money: { owe, ...(billed !== undefined ? { billed } : {}), ...(plan !== undefined ? { plan } : {}) },
    // The lines that say what is owed and by when (what the person reads to check it).
    said: (lines.filter((l) => /\b(owe|due|balance|responsibility|pay by|debe|ou dwe)\b/i.test(l)).join(' ') || lines.slice(0, 3).join(' ')).slice(0, 200),
  };
}

/* ---------------- family history ---------------- */

const RELATIVE =
  'maternal grandmother|maternal grandfather|paternal grandmother|paternal grandfather|grandmother|grandfather|grandma|grandpa|mother|father|mom|dad|sister|brother|aunt|uncle|son|daughter|madre|padre|mam[aá]|pap[aá]|hermana|hermano|abuela|abuelo|t[ií]a|t[ií]o|hija|hijo|manman|papa|grann|granpapa|s[eè]|fr[eè]';
const REL_EN: Record<string, string> = { mom: 'mother', dad: 'father', grandma: 'grandmother', grandpa: 'grandfather', madre: 'mother', mamá: 'mother', mama: 'mother', padre: 'father', papá: 'father', papa: 'father', hermana: 'sister', hermano: 'brother', abuela: 'grandmother', abuelo: 'grandfather', tía: 'aunt', tia: 'aunt', tío: 'uncle', tio: 'uncle', hija: 'daughter', hijo: 'son', manman: 'mother', grann: 'grandmother', granpapa: 'grandfather', sè: 'sister', se: 'sister', frè: 'brother', fre: 'brother' };
/** Illnesses people name in family history that the code list words differently. */
const FH_MORE = ['heart disease', 'heart attack', 'stroke', 'breast cancer', 'colon cancer', 'prostate cancer', 'ovarian cancer', 'lung cancer', 'cancer', 'dementia', "alzheimer's", 'high blood pressure', 'high cholesterol', 'diabetes', 'kidney disease', 'enfermedad del coraz[oó]n', 'ataque al coraz[oó]n', 'derrame', 'diabetes', 'presi[oó]n alta', 'maladi k[eè]', 'sik', 'tansyon'];
const FH_NAME: Record<string, string> = { 'enfermedad del corazon': 'heart disease', 'enfermedad del corazón': 'heart disease', 'ataque al corazon': 'heart attack', 'ataque al corazón': 'heart attack', derrame: 'stroke', 'presion alta': 'high blood pressure', 'presión alta': 'high blood pressure', 'maladi ke': 'heart disease', 'maladi kè': 'heart disease', sik: 'diabetes', tansyon: 'high blood pressure' };
const FH_NEG = /\b(no|denies|negative|non-?contributory|unknown|not known|sin|ninguna|pa gen)\b/i;

/**
 * Family history said in words: a relative and a known illness in the same clause, joined by had/has/with/died
 * of, a colon or a dash; the age when said ("at 61", "a los 61"). "No family history of …" and "denies" give none.
 */
export function familyByRules(text: string): Item[] {
  const out: Item[] = [];
  const seen = new Set<string>();
  const illness = (s: string): string[] => {
    const known = conditionsIn(s);
    const more = FH_MORE.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(s)).map((w) => new RegExp(`\\b${w}\\b`, 'i').exec(s)![0].toLowerCase());
    const all = [...known, ...more];
    // The longest names only ("breast cancer", not also "cancer").
    return [...new Set(all)].filter((x, _, a) => !a.some((y) => y !== x && y.includes(x))).map((x) => FH_NAME[x] ?? x);
  };
  const lines = text.split(/\n/);
  let fhSection = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const head = /^(?:family (?:medical )?history|family hx|fhx?|fh|antecedentes (?:familiares|heredofamiliares)|istwa fanmi)\b\s*:?\s*(.*)$/i.exec(line);
    if (head) fhSection = true;
    else if (/^[A-Z][A-Z /&-]{3,40}:?$/.test(line) || /^[A-Z][A-Za-z /&-]{2,30}:\s*$/.test(line)) fhSection = false;
    const body = head ? head[1] : line;
    for (const clause of body.split(new RegExp(`;|(?<=\\.)\\s+|,\\s+(?=(?:and\\s+)?(?:his|her|my|maternal|paternal)?\\s*(?:${RELATIVE})\\b)`, 'i'))) {
      // Not \\b: "papá" ends in a letter \\b does not know.
      const rel = new RegExp(`(?<![a-zà-ÿ])(${RELATIVE})(?![a-zà-ÿ])`, 'i').exec(clause);
      if (!rel) continue;
      const rest = clause.slice((rel.index ?? 0) + rel[0].length);
      // Outside a family-history section the link words must be there: "mother had …", "father: …".
      const linked = /^\s*(?:'s\s+)?(?:\([^)]*\)\s*)?(?::|-|–|—|had|has|with|died of|died from|passed away from|was diagnosed with|diagnosed with|suffered|suffers from|tuvo|tiene|con|muri[oó] de|gen|te gen|te mouri ak)\b/i.test(rest) || /^\s*[:–—-]/.test(rest);
      if (!fhSection && !head && !linked) continue;
      if (FH_NEG.test(clause.slice(0, (rel.index ?? 0) + 30)) && !/\bno longer\b/i.test(clause)) continue;
      if (/\b(alive and well|healthy|a&w)\b/i.test(rest)) continue;
      const age = /\b(?:at|age|aged|at age|a los|a la edad de|nan laj)\s+(\d{2})\b/i.exec(rest)?.[1];
      const relation = REL_EN[rel[1].toLowerCase()] ?? rel[1].toLowerCase();
      for (const c of illness(rest)) {
        const k = `${relation}|${c}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ type: 'family', name: cap(c), relation, ...(age && Number(age) >= 10 && Number(age) <= 110 ? { value: age } : {}), said: clause.trim().slice(0, 200) });
      }
    }
  }
  return out;
}

/* ---------------- shots said in words ---------------- */

const VACCINES: [RegExp, string][] = [
  [/\b(?:flu(?![- ]like)|influenza|gripe|grip)\b/i, 'Flu vaccine'],
  [/\b(?:tdap|boostrix|adacel)\b/i, 'Tdap'],
  [/\btd\b|\btetanus\b|t[eé]tanos/i, 'Tetanus (Td)'],
  [/\b(?:shingrix|shingles|zoster|culebrilla)\b/i, 'Shingles vaccine (Shingrix)'],
  [/\b(?:pcv\s?\d{2}|prevnar(?:\s?\d{2})?|pneumovax|ppsv\s?23|pneumococcal|pneumonia|neumon[ií]a|neumococo)\b/i, 'Pneumonia vaccine'],
  [/\b(?:covid(?:-19)?|coronavirus|moderna|pfizer|novavax)\b/i, 'COVID-19 vaccine'],
  [/\b(?:hpv|gardasil)\b/i, 'HPV vaccine'],
  [/\b(?:hep(?:atitis)?\s?b|heplisav|engerix)\b/i, 'Hepatitis B vaccine'],
  [/\b(?:hep(?:atitis)?\s?a|havrix)\b/i, 'Hepatitis A vaccine'],
  [/\b(?:mmr|measles)\b/i, 'MMR vaccine'],
  [/\b(?:rsv|arexvy|abrysvo)\b/i, 'RSV vaccine'],
  [/\b(?:varicella|chickenpox|varivax)\b/i, 'Chickenpox vaccine'],
  [/\b(?:meningococcal|menactra|menveo|bexsero)\b/i, 'Meningococcal vaccine'],
];
/** A shot word: "shot", "vaccine", "booster", "dose", or a vaccine-only brand. */
const SHOT = /\b(shot|vaccine|vaccinated|vaccination|immuniz\w*|booster|jab|vacuna|vacunad[ao]|vaksen|piki|shingrix|tdap|prevnar|pneumovax|gardasil|pcv\s?\d{2}|arexvy|abrysvo|boostrix|adacel|heplisav)\b/i;
/** Given, not planned: a past verb or "today". */
const GIVEN = /\b(given|received|got|had|administered|done|completed|today|yesterday|ayer|recib[ií]|me (?:pusieron|dieron)|puesta|aplicad[ao]|pran|te pran|bay)\b/i;
const NOT_GIVEN = /\b(due|overdue|recommend\w*|declined|refused|will|plan(?:s|ned)? to|next|should|consider|offered|needs?|schedule[d]?|pending|not given|not received|never|no (?:flu |covid )?(?:shot|vaccine)s?|rechaz\w*|pr[oó]xim[ao]|debe|pa t)\b/i;

/** Shots the text says were given, with the day ("today" is the note's day). */
export function vaccinesByRules(text: string, dayAt: (pos: number) => string | undefined): Item[] {
  const out: Item[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  for (const clause of text.split(/\n|(?<=[.!?])\s+|;\s+/)) {
    const c = clause.trim();
    const at = c ? text.indexOf(c, cursor) : -1;
    if (at >= 0) cursor = at;
    const day = dayAt(Math.max(0, at));
    if (c.length < 6 || !SHOT.test(c) || !GIVEN.test(c) || NOT_GIVEN.test(c)) continue;
    // The vaccine named nearest a shot word ("flu-like aches after the COVID booster" is the COVID shot).
    const shotAt = [...c.matchAll(new RegExp(SHOT.source, 'gi'))].map((m) => m.index ?? 0);
    const hit = VACCINES.map(([re, n]) => {
      const m = re.exec(c);
      return m ? { n, d: Math.min(...shotAt.map((x) => Math.abs(x - (m.index ?? 0)))) } : null;
    })
      .filter((x): x is { n: string; d: number } => !!x)
      .sort((a, b) => a.d - b.d)
      .map((x) => [null, x.n] as const)[0];
    if (!hit) continue;
    const own = dayOf(c) ?? recordDate(/\b(?:on|el|le)\s+([A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{2,4}|[A-Za-z]{3,9} \d{4})/i.exec(c)?.[1]);
    // "today" is the note's day, "yesterday" the day before it; a shot with no day is not saved (no guessing).
    const date = own ?? (/\b(today|hoy|jodi a)\b/i.test(c) ? day : /\b(yesterday|ayer|y[eè])\b/i.test(c) && day ? addInterval(day, -1, 'd') : undefined);
    if (!date) continue;
    const dose = /\bdose\s*#?\s*(\d)\b|\b(\d)(?:st|nd|rd|th)\s+(?:dose|shot)\b|\b(first|second|third)\s+(?:dose|shot)\b/i.exec(c);
    const dn = dose ? dose[1] ?? dose[2] ?? { first: '1', second: '2', third: '3' }[dose[3]!.toLowerCase()] : undefined;
    const k = `${hit[1]}|${date ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: 'vaccine', name: hit[1], ...(date ? { date } : {}), ...(dn ? { detail: `dose ${dn}` } : {}), said: c.slice(0, 200) });
  }
  return out;
}

/* ---------------- appointments said in words ---------------- */

/** "Your appointment is on 01/14/2027 at 9:30 AM with Dr. Sato", "Next appointment: Feb 3, 2027". Days after `day` only. */
export function appointmentsByRules(text: string, dayAt: (pos: number) => string | undefined): Item[] {
  const out: Item[] = [];
  const re = /\b(?:next appointment|upcoming appointment|your appointment|appointment(?: is)? scheduled|scheduled appointment|appt|su cita|pr[oó]xima cita|randevou ou)\b[^.\n]{0,30}?(?:\bon\b|\bfor\b|:|\bis\b|\bel\b)\s*((?:[A-Za-z]+,?\s+)?(?:[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2} [A-Za-z]{3,9} \d{4}))((?:\b(?:Dr|Mr|Mrs|Ms|St|Dra)\.|[^.\n]){0,80})/gi;
  for (const m of text.matchAll(re)) {
    const day = dayAt(m.index ?? 0);
    const d = recordDate(m[1]);
    if (!day || !d || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d <= day) continue;
    if (/\b(cancel+ed|cancelad|missed)\b/i.test(m[0])) continue;
    const who = /\bwith\s+((?:Dr\.?\s+)?[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2})/.exec(m[2])?.[1];
    const why = /\bfor\s+(?:your\s+|a\s+|an\s+)?([a-z][a-z0-9 -]{3,40})/i.exec(m[2])?.[1];
    out.push({ type: 'appointment', name: why ? why.trim() : 'Appointment', date: d, ...(who ? { detail: who } : {}), said: m[0].slice(0, 200) });
  }
  return out;
}

/** One name per kind of vaccine ("INFLUENZA (FLU) VACCINE", "flu shot" → "flu"), for matching a shot saved before. */
export function vaccineKind(name: string): string {
  const hit = VACCINES.find(([re]) => re.test(name));
  return hit ? hit[1].toLowerCase() : name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
