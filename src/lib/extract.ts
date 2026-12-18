import { aiReady, aiState, parseJSON, runAI, usingCloud } from '@/lib/ai';
import { contactsByRules, labsByRules, lastHeading, parseItems, privateLabLines, SIGNATURE_ROLE, withContext } from '@/lib/said-rules';
import { parseBloodType } from '@/lib/blood-type';
import { doctorsByRules, isLooseCategory } from '@/lib/care-parse';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';
import { phoneWindow } from '@/lib/ai-context';
import { partialDate } from '@/lib/partial-date';
import { clinicalByRules, dayOf, NOTE_DATE, PROVIDER_LINE } from '@/lib/reader/clinical';
import { appointmentsByRules, billByRules, familyByRules, ordersByRules, priorAuthByRules, vaccinesByRules } from '@/lib/reader/care-items';
import { recordsByRules } from '@/lib/reader/records';

/**
 * Paste or talk → facts. Any text (a pasted summary of health emails, a visit note, what someone
 * said into the mic) is read by the AI the person chose (Gemma on the phone first, or their own
 * Google / Anthropic key; never a Super Health server) and turned into:
 * - structured items: conditions, medicines with dose, allergies, procedures and surgeries,
 *   doctors and clinics, insurance, vaccines, family history and vitals, plus "none" answers
 *   ("I don't have allergies"), and
 * - loose facts: anything else worth remembering, with a date when the text gives one.
 * Long text is read in chunks. Nothing is saved here: the screen shows "I found these. Save?" with
 * a switch on each item, and only what stays on is saved (you.ts saveFound).
 * Without an AI, simple rules still catch the obvious ("no known allergies", "allergic to…",
 * a blood pressure) and each remaining sentence is offered as a loose fact.
 */
export type FoundType =
  | 'condition'
  | 'medication'
  | 'allergy'
  | 'procedure'
  | 'provider'
  | 'insurance'
  | 'vaccine'
  | 'family'
  | 'vital'
  | 'fact'
  | 'none'
  // A lab result said or pasted ("my A1c was 7.0 last July", "hep C test negative") → lab_results.
  | 'lab'
  // Someone who isn't a doctor: a lab's patient services rep, billing, front desk → care_contacts.
  | 'contact'
  // A doctor visit that happened (date of service, office visit) → visit_summaries. name: the reason;
  // detail: the doctor or clinic; date: the day of the visit (never guessed); notes: its assessment and plan.
  | 'visit'
  // A visit or lab draw booked for a later day → contact_events (state scheduled). name: the reason or clinic;
  // detail: the clinic or doctor; date: the day; at: where; phone.
  | 'appointment'
  // Something a doctor asked for that is not done yet → care_orders: a recheck, a return visit, a referral, a
  // prior authorization. name: what; detail: the kind (lab, follow_up, referral, imaging, prior_auth); date: the
  // day it was ordered; due: when it is due; by: who ordered it; state: open, denied, approved, appealed.
  | 'order'
  // A bill or an explanation of benefits → bills. name: who billed; detail: bill or eob; date: the day of service;
  // due: pay by; money: the amounts in cents; state: owed, paid or info (an EOB).
  | 'bill';
export const FOUND_ORDER: FoundType[] = [
  'none',
  'medication',
  'condition',
  'allergy',
  'procedure',
  'visit',
  'appointment',
  'order',
  'bill',
  'vaccine',
  'vital',
  'lab',
  'family',
  'provider',
  'contact',
  'insurance',
  'fact',
];
export type NoneWhat = 'allergies' | 'meds' | 'conditions';

export type Found = {
  /** Stable id for the switch. */
  key: string;
  type: FoundType;
  /** The main words, as the text said them (a name, or the fact itself). */
  name: string;
  /** Strength ("10 mg"), reaction, role, unit… whatever fits the type. */
  detail?: string;
  /** How and when a medicine is taken, as said. */
  how?: string;
  /** YYYY-MM-DD, YYYY-MM or YYYY when the text gave one. */
  date?: string;
  /** Family history: who ("mother"). */
  relation?: string;
  /** Vitals: the reading ("128/82"). */
  value?: string;
  phone?: string;
  /** Contacts: the company ("Labcorp"), department, phone extension and email. */
  org?: string;
  dept?: string;
  ext?: string;
  email?: string;
  /** For type 'none'. */
  none?: NoneWhat;
  /** Switched on in the confirm list. */
  on: boolean;
  /** Set when the person fixed it (FactEditor): the words as found, kept in provenance. */
  quote?: string;
  /** Lab results: the catalog test the person picked. */
  testId?: string;
  /** Conditions: the person said it is over. */
  resolved?: boolean;
  /** Medicines: a past or discontinued medicine is not one they take now. */
  status?: 'active' | 'stopped';
  /** Lab results: the usual range and the flag as written ("70-99", "H"). */
  range?: string;
  flag?: string;
  /** Medicines and labs: who prescribed or ordered it, as written. */
  by?: string;
  /** Medicines: what it is for, as written ("high blood pressure"). */
  for?: string;
  /** Medicines: the pharmacy that filled it, as printed on the label. */
  at?: string;
  /** The exact words of the document this came from (kept as its source, so it can be checked). */
  said?: string;
  /** Two readers (rules and AI, reader/said.ts) read this differently: the other reading, to check. */
  check?: string;
  /** Only the AI found this (its words are in the text): offered to confirm, "possibly missed". */
  suggested?: boolean;
  /** Medicines: why it was stopped, as the note says it ("side_effect: cough"). */
  why?: string;
  /** Visits: the assessment, plan and follow-up lines of the note. */
  notes?: string;
  /** Orders and bills: when it is due (YYYY-MM-DD). */
  due?: string;
  /** Orders: open, denied, approved, appealed. Bills: owed, paid, info. */
  state?: string;
  /** Bills: amounts in cents. */
  money?: { billed?: number; plan?: number; owe?: number };
  /** The date is the note's own date, not one written next to the item (a result repeated in a later note). */
  dated?: 'note';
};

const clip = (s: unknown, n = 160) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
const lower = (s: string) => s.toLowerCase().replace(/[^a-z0-9áéíóúñèòàç/]+/g, ' ').trim();
const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const cleanDate = (d: unknown) => {
  const s = clip(d, 10);
  return DATE.test(s) ? s : undefined;
};

/** "Dr. Ruiz" must not end a sentence: protect common short titles before splitting on periods. */
const ABBR = /\b(Dr|Dra|Mr|Mrs|Ms|Sr|Sra|Jr|St|Mt|vs|approx|Dept|No)\.\s+/g;
const protect = (s: string) => s.replace(ABBR, '$1.\u0001');
const restore = (s: string) => s.replace(/\u0001/g, ' ');

/** Split long text on paragraph, then sentence, boundaries into pieces of about `size` characters. */
export function chunkText(text: string, size: number): string[] {
  const t = text.replace(/\r/g, '').trim();
  if (t.length <= size) return t ? [t] : [];
  // Sentence ends become line breaks (no lookbehind: older JS engines lack it).
  const pieces = protect(t)
    .replace(/([.!?])\s+(?=[A-ZÁÉÍÓÚÑ0-9"“(])/g, '$1\n')
    .split(/\n+/)
    .map(restore);
  const out: string[] = [];
  let cur = '';
  for (const raw of pieces) {
    const p = raw.trim();
    if (!p) continue;
    // A single piece longer than a chunk is cut hard.
    if (p.length > size) {
      if (cur) out.push(cur);
      cur = '';
      for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size));
      continue;
    }
    if (cur && cur.length + p.length + 1 > size) {
      out.push(cur);
      cur = p;
    } else cur = cur ? `${cur}\n${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}

const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

const PROMPT = (chunk: string, part: string, o: { heading?: string; quotes?: boolean } = {}) => `Read the text below about one person's health${part}. List every health fact it states about them. Do not guess, explain or add anything that is not in the text.${o.heading ? `\nThis part continues the section headed "${o.heading}".` : ''}
Today is ${today()}. Write dates as YYYY-MM-DD, YYYY-MM or YYYY, only when the text gives one.
${ANY_INPUT_LANGUAGE}
Reply with JSON only, in this shape (leave out types you do not find):
{"items":[
{"t":"condition","name":"","since":"","status":"active or resolved, as written"},
{"t":"medication","name":"medicine name","strength":"like 10 mg","how":"how and when they take it","status":"active, or stopped when listed as discontinued, expired or past","start":"","prescriber":""},
{"t":"allergy","name":"","reaction":""},
{"t":"no_allergies"},{"t":"no_medications"},{"t":"no_conditions"},
{"t":"procedure","name":"surgery or procedure","date":""},
{"t":"visit","date":"the date of the doctor visit or encounter (date of service, visit date), only as written","doctor":"doctor or clinic seen","reason":"why they went, short"},
{"t":"provider","name":"doctor, clinic or hospital name","role":"specialty or kind","phone":"","last_visit":"","note":"other details about them, like where visit notes are or when they started seeing them"},
{"t":"contact","name":"a person who is not a doctor (lab patient services, billing, front desk, insurance agent)","role":"their job","org":"company like Labcorp","dept":"","phone":"","ext":"","email":""},
{"t":"lab","name":"test name as written","value":"the number, or a word like negative or low","unit":"","range":"usual range as written","flag":"H, L or abnormal as written","date":"the collection or result date written for it","ordered_by":""},
{"t":"insurance","name":"plan name, or none"},
{"t":"vaccine","name":"","date":""},
{"t":"family","relation":"like mother","name":"their condition"},
{"t":"vital","name":"like blood pressure or weight","value":"","unit":"","date":""},
{"t":"blood_type","value":"like O+ or A-"},
{"t":"fact","text":"anything else worth remembering about their health or care, one short sentence","category":"fear|preference|lifestyle|caregiving|access|goal|other","date":""}
]}
Facts include personal things that change how to help them: fears (like needles), preferences (a woman doctor, language, video or in person, mornings), lifestyle (works nights, diet, smoking), caring for family, access (no car, money is tight, no internet, disability) and goals.
Use no_allergies, no_medications or no_conditions only when the text says they have none.
Lab tables and medicine lists: one item for EVERY row, even if there are many. A test done on several dates is one item per date. A medicine under a heading like discontinued, expired, inactive or past has status stopped.
Dates: use the date written for that item or its section (collection date, visit date, fill date), never today unless the text says today.${o.quotes ? '\nGive every item a "said" field: the exact words of the text it comes from, up to 150 characters.' : ''}
Every item must make sense on its own months from now. Name who and what: never "he", "she", "her", "they", "it" or "this" (write "Dr. Ana Ruiz's visit summary is in the Circle portal", not "Her visit summary is in your portal"). Put details about the same doctor or thing in ONE item (name, specialty, visit date and portal go in one provider item), not one item per line.
Text:
"""
${chunk}
"""`;

/** Race a promise against a timer, and clear the timer either way. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, no) => (timer = setTimeout(() => no(new Error('timeout')), ms)))]).finally(() => clearTimeout(timer));
}

const SYSTEM = 'You pull health facts out of text a person gives you. You reply with JSON only. You never invent facts. List only facts stated in the given text; use what you already know about the person only to spell names the same way, never to add items.';

type RawItem = Record<string, unknown>;

function fromAI(x: RawItem): Omit<Found, 'key' | 'on'> | null {
  const f = fromAIItem(x);
  const said = clip(x.said, 200);
  return f && said ? { ...f, said } : f;
}

function fromAIItem(x: RawItem): Omit<Found, 'key' | 'on'> | null {
  const t = String(x.t ?? x.type ?? '').toLowerCase();
  const name = clip(x.name ?? x.text, 200);
  switch (t) {
    case 'no_allergies':
      return { type: 'none', name: '', none: 'allergies' };
    case 'no_medications':
    case 'no_medicines':
      return { type: 'none', name: '', none: 'meds' };
    case 'no_conditions':
      return { type: 'none', name: '', none: 'conditions' };
    case 'condition':
      return name ? { type: 'condition', name, date: cleanDate(x.since ?? x.date), resolved: /^(resolved|inactive|past|historical)$/i.test(clip(x.status, 20)) || undefined } : null;
    case 'medication':
    case 'medicine':
      return name
        ? {
            type: 'medication',
            name,
            detail: clip(x.strength, 60) || undefined,
            how: clip(x.how, 160) || undefined,
            date: cleanDate(x.start),
            by: clip(x.prescriber, 80) || undefined,
            status: /^(stopped|discontinued|expired|inactive|past)$/i.test(clip(x.status, 20)) ? 'stopped' : undefined,
          }
        : null;
    case 'allergy':
      return name ? { type: 'allergy', name, detail: clip(x.reaction, 120) || undefined } : null;
    case 'procedure':
    case 'surgery':
      return name ? { type: 'procedure', name, date: cleanDate(x.date) } : null;
    case 'visit':
    case 'encounter': {
      // A visit without its date is not saved as a visit (never today by default).
      const date = cleanDate(x.date);
      const doctor = clip(x.doctor ?? x.provider, 80);
      const reason = clip(x.reason, 160);
      return date ? { type: 'visit', name: reason || VISIT_NAME, detail: doctor || undefined, date } : null;
    }
    case 'provider':
    case 'doctor':
      return name
        ? { type: 'provider', name, detail: clip(x.role, 80) || undefined, phone: clip(x.phone, 30) || undefined, date: cleanDate(x.last_visit), how: clip(x.note, 160) || undefined }
        : null;
    case 'insurance':
      return name ? { type: 'insurance', name } : null;
    case 'contact': {
      const email = clip(x.email, 80).toLowerCase();
      return name || clip(x.org, 80)
        ? {
            type: 'contact',
            name: name || clip(x.org, 80),
            detail: clip(x.role, 80) || undefined,
            org: clip(x.org, 80) || undefined,
            dept: clip(x.dept, 80) || undefined,
            phone: clip(x.phone, 30) || undefined,
            ext: clip(x.ext, 10).replace(/\D/g, '') || undefined,
            email: /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) ? email : undefined,
          }
        : null;
    }
    case 'lab':
    case 'lab_result': {
      const value = clip(x.value, 40);
      return name && value
        ? { type: 'lab', name, value, detail: clip(x.unit, 20) || undefined, date: cleanDate(x.date), range: clip(x.range, 40) || undefined, flag: clip(x.flag, 12) || undefined, by: clip(x.ordered_by, 80) || undefined }
        : null;
    }
    case 'vaccine':
      return name ? { type: 'vaccine', name, date: cleanDate(x.date) } : null;
    case 'family':
      return name ? { type: 'family', name, relation: clip(x.relation, 40) || undefined } : null;
    case 'vital': {
      const value = clip(x.value, 40);
      return name && value ? { type: 'vital', name, value, detail: clip(x.unit, 20) || undefined, date: cleanDate(x.date) } : null;
    }
    case 'blood_type':
    case 'blood': {
      const b = parseBloodType(`blood type ${clip(x.value ?? x.name, 20)}`);
      return b ? { type: 'vital', name: BLOOD_NAME, value: b } : null;
    }
    case 'fact': {
      const cat = clip(x.category, 20).toLowerCase();
      return name ? { type: 'fact', name, date: cleanDate(x.date), detail: isLooseCategory(cat) ? cat : undefined } : null;
    }
    default:
      return null;
  }
}

/** A blood type is found as a vital with this name; saveFound moves it to the profile field. */
export const BLOOD_NAME = 'Blood type';
/** A visit found without a reason. */
export const VISIT_NAME = 'Doctor visit';

/* ---------------- doctor visits: a dated header says one happened ---------------- */

/** "Date of Service: 11/20/2026", "Visit date - Nov 20, 2026", "Visit: 05/20/2026", "Seen on 2026-11-20", "Fecha de la visita: …". */
const VISIT_HEAD =
  /\b(?:date of service|service date|dos|visit date(?:\/time)?|date of (?:the )?visit|encounter date|date of encounter|office visit(?: date)?|visit(?=[ \t]*:)|seen on|appointment date|fecha de (?:la )?(?:visita|consulta|servicio)|dat vizit(?: la)?)\b[ \t]*(?:[:#\-–—][ \t]*)?(?:on[ \t]+)?(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|[A-Za-záéíóúñ]{3,10}\.?[ \t]+\d{1,2}(?:st|nd|rd|th)?,?[ \t]+\d{4}|\d{1,2}[ \t]+(?:de[ \t]+)?[A-Za-záéíóúñ]{3,10}\.?[ \t]+(?:de[ \t]+)?\d{4})/gi;
const VISIT_HEAD_ONE = new RegExp(VISIT_HEAD.source, 'i');
const VISIT_DOCTOR = /^\s*(?:provider|physician|seen by|rendering provider|attending(?: physician)?|doctor|m[eé]dico|doct(?:or|è))\s*:\s*(.{2,80})$/im;
const VISIT_REASON = /^\s*(?:reason for (?:the )?visit|chief complaint|reason|motivo de (?:la )?(?:visita|consulta))\s*:\s*(.{2,160})$/im;
/** An EOB's or bill's "Service: Eye exam with dilation (92014)": what the visit was. */
const VISIT_SERVICE = /^\s*(?:service|services|description of service|service description|procedure|servicio)\s*:\s*(.{3,120})$/im;
/** A report's title line ("DIABETIC EYE EXAM REPORT  Date: 05/19/2022", "Cardiology Consultation"). */
const TITLE = /\b(exam|examination|visit|consult(?:ation)?|evaluation|progress note|follow[- ]?up|check-?up|physical|procedure note|well[- ]child|wellness)\b/i;
/** Words of a note that say a doctor saw the person (not a letter, an order or a bill). */
const CLINICAL_WORDS = /\b(assessment|impression|plan|exam(?:ination)?|hpi|subjective|objective|diagnos[ie]s|chief complaint|findings|evaluaci[oó]n|impresi[oó]n|examen)\b\s*:?/i;
/** Lines of a section that says what was found and what happens next. */
const SUMMARY_HEAD = /^\s*(?:\d+\.\s*)?(assessment(?:\s*(?:and|&|\/)\s*plan)?|a\/p|impression|plan|follow[- ]?up|recommendations?|diagnos[ie]s|evaluaci[oó]n|impresi[oó]n|plan de tratamiento|seguimiento)\b\s*:?\s*(.*)$/i;
const ANY_HEAD = /^\s*(?:\d+\.\s*)?([A-Z][A-Za-z /&-]{2,40}:|[A-Z][A-Z /&(),-]{3,60})\s*(.*)$/;

/** "11/20/26" → "11/20/2026"; then a full date, YYYY-MM-DD only (a visit needs its day). */
function visitDay(raw: string): string | null {
  const s = raw.trim().replace(/^(\d{1,2}\/\d{1,2}\/)(\d{2})$/, (_, a: string, y: string) => `${a}20${y}`).replace(/(\d{1,2}) de /i, '$1 ').replace(/ de (\d{4})$/i, ' $1');
  const d = partialDate(s.replace(/^(\d{4})-(\d)-/, '$1-0$2-').replace(/-(\d)$/, '-0$1'));
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

/** A note's assessment, impression, plan and follow-up lines, as one summary (up to 8 lines). */
export function visitNotes(text: string): string | undefined {
  const out: string[] = [];
  let inSum = false;
  for (const raw of text.split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const sh = SUMMARY_HEAD.exec(line);
    if (sh) {
      inSum = true;
      if (sh[2]?.trim()) out.push(sh[2].trim());
      continue;
    }
    if (ANY_HEAD.test(line) && /^[A-Z]/.test(line) && (/:\s*$/.test(line) || line === line.toUpperCase())) inSum = false;
    // A signature ends the note.
    if (/\b(signed|\/es\/)\b|,\s*(?:MD|DO|NP|PA-C|OD)\b/i.test(line)) inSum = false;
    else if (inSum) out.push(line.replace(/^\s*(?:\d+[.)]|[-•*])\s*/, ''));
    if (out.length >= 8) break;
  }
  const s = out.join(' ').replace(/\s+/g, ' ').trim();
  return s ? clip(s, 600) : undefined;
}

/** "DIABETIC EYE EXAM REPORT  Date: 05/19/2022" → "Diabetic eye exam"; "Endocrinology Progress Note" → "Endocrinology follow-up". */
function titleOf(text: string): string | undefined {
  for (const raw of text.split(/\n/).slice(0, 8)) {
    const l = raw.split(/\s{2,}|\s+(?:date|fecha)\s*:/i)[0].trim();
    if (l.length < 6 || l.length > 60 || /:/.test(l) || !TITLE.test(l) || /\b(patient|dob|clinic|center|associates|group|health|care)\b/i.test(l)) continue;
    const t = l.replace(/\b(report|note|summary|form)\b/gi, '').replace(/\bprogress\b/i, 'follow-up').replace(/\s+/g, ' ').trim();
    if (t.length >= 4) return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
  }
  return undefined;
}

/**
 * Doctor visits a text dates plainly, without the AI: one per date, past days only (an upcoming
 * appointment is not a visit). The doctor and reason come from "Provider:" and "Reason for visit:" lines; a
 * bill's "Service:" or the report's title name it when there is no reason. A signed note with no visit header
 * ("CARDIOLOGY CONSULT  Date: 03/04/2025 … Assessment … Jane Roe, MD") is a visit on its own date. When the text
 * has one visit, its assessment and plan are its notes.
 */
export function visitsByRules(text: string, today = new Date()): Omit<Found, 'key' | 'on'>[] {
  const now = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const dates = new Set<string>();
  for (const m of text.matchAll(VISIT_HEAD)) {
    const d = visitDay(m[1]);
    if (d && d <= now) dates.add(d);
    if (dates.size >= 5) break;
  }
  if (!dates.size) {
    // A signed note, not a message: its own date near the top.
    const top = text.split(/\n/).slice(0, 8).join('\n');
    if (/^\s*(from|to|subject|sent|de|para|asunto)\s*:/im.test(text) || !PROVIDER_LINE.test(text) || !CLINICAL_WORDS.test(text)) return [];
    const d = dayOf(NOTE_DATE.exec(top)?.[1] ?? '') ?? noteDayLine(top);
    if (!d || d > now) return [];
    dates.add(d);
  }
  const doctor = clip(VISIT_DOCTOR.exec(text)?.[1], 80) || undefined;
  const reason = clip(VISIT_REASON.exec(text)?.[1], 160) || clip(VISIT_SERVICE.exec(text)?.[1], 160) || titleOf(text);
  const notes = dates.size === 1 ? visitNotes(text) : undefined;
  return [...dates].map((date) => ({ type: 'visit' as const, name: reason || VISIT_NAME, detail: doctor, date, ...(notes ? { notes } : {}) }));
}

/* ---------------- without the AI: simple, safe rules ---------------- */

const NO_ALLERGY =
  /\b(no (known )?(drug |food )?allergies|nkda|nka|not allergic to anything|no tengo (ninguna )?alergias?|sin alergias|no soy al[eé]rgic[oa]|pa gen (okenn )?al[eè]ji|mwen pa gen al[eè]ji)\b|\b(i )?(don'?t|do not) have (any )?allergies\b|\bnot allergic\b|\ballergies:\s*(none|no)\b/i;
const NO_MEDS =
  /\b(no (regular |daily )?(medications?|medicines?)|(don'?t|do not) take any (medications?|medicines?|pills)|not on any (medications?|medicines?)|no tomo (ning[uú]n )?medicamentos?|mwen pa pran (okenn )?medikaman)\b/i;
const NO_CONDITIONS = /\b(no (known |chronic )?(health )?(conditions|medical problems|medical conditions)|(don'?t|do not) have any (health )?(conditions|problems))\b/i;

/** Date lines that start a note or a section ("Date of service: …", "Date/Time: …", an email's "Date: …"). */
const DAY_HEAD = /\b(?:visit date|date of (?:visit|service)|visit|dos|seen on|encounter date|report date|date(?:\/time)?|sent|fecha(?: de la visita)?)\s*:\s*([^\n]{6,32})/gi;
/** Dates that are not the note's own ("Due date", "Issue date", "Date of birth" is never matched). */
const NOT_NOTE_DAY = /\b(due|issue|issued|expiration|expiry|expires|stop|start|end|birth|entered|filled|last|next|onset|received|collection|collected)\s*$/i;

/**
 * The day each part of a text was written: the nearest note, report or letter date before a position, else the
 * first one, else `docDate` (the document's own day). Results, loose facts and "given today" are dated by it,
 * and "in 3 months" counts from it, never from today.
 */
export function dayFinder(text: string, docDate?: string): (pos: number) => string | undefined {
  const heads: { at: number; day: string }[] = [];
  for (const m of text.matchAll(DAY_HEAD)) {
    if (NOT_NOTE_DAY.test(text.slice(Math.max(0, (m.index ?? 0) - 16), m.index))) continue;
    const day = dayOf(m[1]);
    if (day && (!docDate || day <= docDate)) heads.push({ at: m.index ?? 0, day });
  }
  const first = heads[0]?.day ?? noteDayLine(text.split(/\n/).slice(0, 8).join('\n')) ?? docDate;
  return (pos: number) => {
    let d: string | undefined;
    for (const h of heads) if (h.at <= pos) d = h.day;
    return d ?? first;
  };
}

/** A line near the top that is only a date ("03/03/2026", "March 3, 2026"): a note's own day under its title. */
function noteDayLine(top: string): string | undefined {
  for (const l of top.split(/\n/)) {
    const t = l.trim();
    if (t.length >= 6 && t.length <= 20 && /^[\d/A-Za-z ,.-]+$/.test(t) && /\d{4}/.test(t)) {
      const d = dayOf(t);
      if (d) return d;
    }
  }
  return undefined;
}

/** The doctor a note is from ("Dr. Jane Roe"), from the clinical reader's items. */
const noteDoctor = (items: Omit<Found, 'key' | 'on'>[]) => items.find((x) => x.type === 'provider' && /^Dr\. /.test(x.name))?.name;

/** Filing fields of a record or note header: who wrote it, where, when, its status, an address. */
const ADMIN_KEY = /^(date(?:\/time)?|time|author|location|status|street|city|state|zip|home phone|cell phone|work phone|phone|email|signed|note title|local title|standard title|facility|provider|entered|entry date|clinic|division|cosigner|expected cosigner|urgency)$/i;
/** A sentence of two or more "Key: value" fields, all of them filing fields. */
function adminOnly(s: string): boolean {
  const keys = [...s.matchAll(/(?:^|[.;]\s+|\s{2,})([A-Za-z][A-Za-z /]{1,24}):\s/g)].map((m) => m[1].trim());
  return keys.length >= 2 && keys.every((k) => ADMIN_KEY.test(k));
}

/** At most this many loose sentences from one section of a text (an export's hundreds of lines are not all facts). */
const LOOSE_PER_SECTION = 25;

function byRules(text: string, docDate?: string): { items: Omit<Found, 'key' | 'on'>[]; looseSkipped: number } {
  const out: Omit<Found, 'key' | 'on'>[] = [];
  const dayAt = dayFinder(text, docDate);
  // Record exports first ("Immunization: … Date Received: …"): each record read whole, its lines not read again.
  const rec = recordsByRules(text, dayAt(0));
  out.push(...rec.items);
  const body = rec.rest;
  if (NO_ALLERGY.test(body)) out.push({ type: 'none', name: '', none: 'allergies' });
  if (NO_MEDS.test(body)) out.push({ type: 'none', name: '', none: 'meds' });
  if (NO_CONDITIONS.test(body)) out.push({ type: 'none', name: '', none: 'conditions' });
  for (const m of body.matchAll(/\b(?:allergic to|allergy to|allergies?:)\s+([^.;\n]+)/gi)) {
    for (const a of m[1].split(/,|\band\b/i).map((x) => clip(x, 80))) {
      if (a.length <= 1 || /^(none|no|nothing|anything)$/i.test(a)) continue;
      // "Sulfa (rash)": the substance, and the reaction in brackets.
      const r = /^(.+?)\s*\(([^)]{2,40})\)\s*$/.exec(a);
      out.push(r ? { type: 'allergy', name: r[1], detail: r[2] } : { type: 'allergy', name: a });
    }
  }
  for (const m of body.matchAll(/\b(?:blood pressure|bp|presi[oó]n)\b[^0-9\n]{0,20}(\d{2,3}\s*\/\s*\d{2,3})/gi))
    out.push({ type: 'vital', name: 'Blood pressure', value: m[1].replace(/\s+/g, ''), detail: 'mmHg' });
  const blood = parseBloodType(body);
  if (blood) out.push({ type: 'vital', name: BLOOD_NAME, value: blood });
  out.push(...labsByRules(body, dayAt));
  out.push(...contactsByRules(body));
  // A whole export is not one visit: its notes' dates are read as sections, not visits.
  if (!rec.items.length) out.push(...visitsByRules(body));
  // A doctor's note or a records summary: its medicines (started, stopped, kept), conditions and doctor.
  const clin = clinicalByRules(body);
  out.push(...clin);
  // What the note asks for (rechecks, return visits, referrals, prior authorizations), counted from its own day.
  out.push(...ordersByRules(body, dayAt, noteDoctor(clin)));
  out.push(...priorAuthByRules(body, dayAt(0)));
  const bill = billByRules(body);
  if (bill) out.push(bill);
  out.push(...familyByRules(body));
  out.push(...vaccinesByRules(body, dayAt));
  out.push(...appointmentsByRules(body, dayAt));
  // Every other sentence that says something is offered as a loose fact (the person picks), dated by its section.
  const caught = out.length;
  // What the rules above already read (an order, a shot, a family illness, a bill, a booked visit) is not offered again.
  const read = out
    .filter((x) => ['order', 'vaccine', 'family', 'appointment', 'bill'].includes(x.type) && x.said)
    .flatMap((x) => protect(x.said!).split(/(?<=[.!?])\s+|\n/).map((p) => lower(restore(p)).replace(/[^a-z0-9]+/g, ' ').trim()))
    .filter((x) => x.length >= 10);
  const readAlready = (s: string) => {
    const t = lower(s).replace(/[^a-z0-9]+/g, ' ').trim();
    return read.some((r) => t.includes(r) || (r.includes(t) && t.length >= 10));
  };
  let looseSkipped = 0;
  // Sections: split at headings in capitals ("LIPID PANEL"), which are not facts themselves.
  const sections: string[][] = [[]];
  for (const p of protect(body).replace(/([.!?])\s+/g, '$1\n').split(/\n+/)) {
    const s = clip(restore(p), 240);
    if (s.length >= 4 && s === s.toUpperCase() && /[A-Z]{3}/.test(s)) sections.push([]);
    else if (s.length >= 12 && /[a-záéíóúñ]{3}/i.test(s)) sections[sections.length - 1].push(s);
  }
  let cursor = 0;
  const loose: { s: string; at: number; first: boolean }[] = [];
  for (const sec of sections)
    withContext(sec).forEach((s, i) => {
      // Where it is in the text, for its section's day.
      const at = body.indexOf(s.slice(0, 24), cursor);
      if (at >= 0) cursor = at;
      loose.push({ s, at: Math.max(0, at < 0 ? cursor : at), first: i === 0 });
    });
  let perSection = 0;
  for (const { s, at, first } of loose) {
    if (first) perSection = 0;
    // Already caught above as a "none", an allergy or a reading: don't offer it twice.
    if (caught && (NO_ALLERGY.test(s) || NO_MEDS.test(s) || /allergic to|allergy to/i.test(s))) continue;
    if (/\b(blood pressure|bp|presi[oó]n)\b[^0-9\n]{0,20}\d{2,3}\s*\/\s*\d{2,3}/i.test(s) || labsByRules(s).length) continue;
    if (blood && parseBloodType(s)) continue;
    // A dated visit header is the visit itself, not a loose fact.
    if (VISIT_HEAD_ONE.test(s)) continue;
    // Email headers, signatures and addresses are kept with the original message, not as facts. A sentence with a
    // phone in it is kept when it says something ("Call (555) 201-3344 to book your eye exam"); a bare phone or
    // address line is not.
    if (/^\s*(from|to|cc|subject|date|sent|de|para|asunto|fecha)\s*:/i.test(s) || /@[a-z0-9.-]+\.[a-z]{2,}/i.test(s)) continue;
    const phone = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.exec(s);
    if (phone && (/^\s*(tel|phone|ph|fax|office|p|f)\b/i.test(s) || s.replace(phone[0], ' ').replace(/[^A-Za-záéíóúñ ]+/g, ' ').trim().split(/\s+/).filter((w) => w.length > 2).length < 5 || /\b(suite|ste|blvd|ave|avenue|street|st|road|rd|drive|dr|fl|ca|ny|tx)\b\.?,?\s+\d{5}/i.test(s))) continue;
    if (/^(thanks|thank you|best|regards|sincerely|hi|hello|dear)\b/i.test(s) || SIGNATURE_ROLE.test(s)) continue;
    // An e-signature ("/es/ JANE ROE, MD", "Signed: …") or a header made only of filing fields (author, location,
    // status, address) says nothing about the person's health.
    if (/^\s*(\/es\/|signed\s*:|electronically signed)/i.test(s) || adminOnly(s)) continue;
    // A heading ("Assessment and plan:") or a sentence the rules above already read.
    if ((/:\s*$/.test(s) && s.length <= 40) || readAlready(s)) continue;
    if (++perSection > LOOSE_PER_SECTION) {
      looseSkipped++;
      continue;
    }
    const own = /\b(dob|birth|born)\b/i.test(s) ? undefined : dayOf(s);
    const date = own ?? dayAt(at);
    out.push({ type: 'fact', name: s, ...(date ? { date } : {}) });
  }
  return { items: out, looseSkipped };
}

const keyOf = (f: Omit<Found, 'key' | 'on'>) =>
  // A lab or reading taken on two dates is two results, not one.
  `${f.type}:${f.none ?? ''}:${lower(f.name)}:${lower(f.relation ?? '')}:${lower(f.value ?? '')}:${['lab', 'vital', 'visit', 'vaccine', 'appointment', 'bill'].includes(f.type) ? (f.date ?? '') : ''}`;

/** Merge items from several chunks: one per thing; later chunks fill in missing details. */
function mergeItems(items: Omit<Found, 'key' | 'on'>[]): Found[] {
  const map = new Map<string, Found>();
  for (const it of items) {
    const k = keyOf(it);
    const had = map.get(k);
    if (had) {
      for (const f of ['detail', 'how', 'date', 'phone', 'org', 'dept', 'ext', 'email', 'range', 'flag', 'by', 'for', 'at', 'why', 'notes', 'due', 'said'] as const) if (!had[f] && it[f]) had[f] = it[f];
      // A date written next to it wins over the note's own day.
      if (had.dated && !it.dated) delete had.dated;
      // "Stop warfarin" said anywhere in the text wins over the same medicine named in passing.
      if (it.status === 'stopped' && had.status !== 'stopped') Object.assign(had, { status: 'stopped', ...(it.date ? { date: it.date } : {}), ...(it.why ? { why: it.why } : {}) });
      else if (!had.status && it.status) had.status = it.status;
      continue;
    }
    map.set(k, { ...it, key: `${map.size}-${k}`.slice(0, 120), on: true });
  }
  // "No medicines" next to a medicine contradicts itself: keep the medicine, drop the "none".
  const list = [...map.values()];
  const has = (t: FoundType) => list.some((x) => x.type === t);
  return list
    .filter(
      (x) =>
        x.type !== 'none' ||
        !((x.none === 'meds' && has('medication')) || (x.none === 'allergies' && has('allergy')) || (x.none === 'conditions' && has('condition'))),
    )
    .sort((a, b) => FOUND_ORDER.indexOf(a.type) - FOUND_ORDER.indexOf(b.type));
}

export type ExtractResult = {
  items: Found[];
  usedAI: boolean;
  chunks: number;
  failedChunks: number;
  /** Parts past what the AI reads in one go: kept, searchable, and scanned with the exact rules only. */
  skippedChunks?: number;
  /** Lines naming a private test, read on the phone and kept from a cloud AI (0 when the person let their cloud AI see them). */
  privateLines?: number;
  /** Replies that were cut off (too many facts at once); those parts were read again in smaller pieces. */
  rescued?: number;
  /** Rules only: sentences past the per-section limit of loose facts (the text is kept whole and searchable). */
  looseSkipped?: number;
};

/**
 * Read any amount of text and return what it says, for the person to confirm.
 * `onProgress(done, total)` is called after each chunk (long pastes take a while on the phone).
 */
export async function extractFacts(
  text: string,
  opts: {
    onProgress?: (done: number, total: number) => void;
    rulesOnly?: boolean;
    signal?: AbortSignal;
    /** The document's own day (YYYY-MM-DD: when it was written or received), for what the text itself does not date. */
    docDate?: string;
  } = {},
): Promise<ExtractResult> {
  const t = text.trim();
  if (!t) return { items: [], usedAI: false, chunks: 0, failedChunks: 0 };
  const s = aiState();
  // rulesOnly: the instant read with no AI (reader/said.ts shows it first, then checks it with the AI).
  if (opts.rulesOnly || !aiReady(s)) {
    const r = byRules(t, opts.docDate);
    return { items: mergeItems([...privateLabLines(t.split(/\n/)), ...r.items]), usedAI: false, chunks: 1, failedChunks: 0, ...(r.looseSkipped ? { looseSkipped: r.looseSkipped } : {}) };
  }
  // Gemma on the phone reads short pieces best; a cloud model (own key) takes much longer ones.
  const cloud = usingCloud(s);
  // On the phone, a bigger window (phones with more memory) reads bigger pieces: fewer, faster passes.
  const size = cloud ? 9000 : phoneWindow() >= 32768 ? 4000 : phoneWindow() >= 16384 ? 3000 : 1800;
  const maxChunks = cloud ? 40 : 30;
  // Private tests (STD, HIV, pregnancy, drug screens) are read here with exact rules; a cloud AI (own key)
  // sees those lines only if the person turned on "Let my own cloud AI see sensitive results" (sensitive-cloud.ts).
  const lines = t.split(/\n/);
  const hide = hideSensitiveFor(cloud);
  const privateLines = lines.filter((l) => isSensitiveName(l)).length;
  const all: Omit<Found, 'key' | 'on'>[] = [...privateLabLines(lines)];
  const forAI = hide && privateLines ? lines.filter((l) => !isSensitiveName(l)).join('\n') : t;
  const every = chunkText(forAI, size);
  const chunks = every.slice(0, maxChunks);
  // Past the limit: nothing is dropped silently. The text is saved whole (search finds it), and the
  // exact rules still read it for results; the screen says how much the AI read.
  for (const rest of every.slice(maxChunks)) all.push(...byRules(rest, opts.docDate).items);
  let failed = 0;
  let rescued = 0;
  // Ask about one piece; a reply cut off mid-list keeps its whole items and the piece is read again in halves.
  const readPiece = async (piece: string, part: string, heading: string | undefined, depth: number): Promise<void> => {
    const out = await withTimeout(
      // profile: true, so the AI lists only what this text says, not what the app already knows.
      runAI([{ type: 'text', text: PROMPT(piece, part, { heading, quotes: cloud }) }], undefined, undefined, SYSTEM, { profile: true, tools: false, longOutput: true, signal: opts.signal }),
      cloud ? 90_000 : 120_000,
    );
    const r = parseItems(out);
    if (!r) throw new Error('no json');
    for (const x of r.items) {
      const f = x && typeof x === 'object' ? fromAI(x as RawItem) : null;
      if (f) all.push(f);
    }
    if (r.cut) {
      rescued++;
      if (depth < 2 && piece.length > 600) {
        const halves = chunkText(piece, Math.ceil(piece.length / 2) + 50);
        let h = heading;
        for (const half of halves) {
          await readPiece(half, part, h, depth + 1);
          h = lastHeading(half) ?? h;
        }
      }
    }
  };
  let heading: string | undefined;
  for (let i = 0; i < chunks.length; i++) {
    if (opts.signal?.aborted) break;
    const part = chunks.length > 1 ? ` (part ${i + 1} of ${chunks.length})` : '';
    try {
      await readPiece(chunks[i], part, heading, 0);
    } catch (e) {
      console.warn('extract chunk failed', e);
      failed++;
      // That piece still counts: read it with the simple rules.
      all.push(...byRules(chunks[i], opts.docDate).items);
    }
    heading = lastHeading(chunks[i]) ?? heading;
    opts.onProgress?.(i + 1, chunks.length);
  }
  // The rules are good at "no known allergies"; add it if the AI missed it.
  if (NO_ALLERGY.test(t) && !all.some((x) => x.type === 'allergy' || x.none === 'allergies')) all.push({ type: 'none', name: '', none: 'allergies' });
  return { items: mergeItems(all), usedAI: true, chunks: chunks.length, failedChunks: failed, skippedChunks: every.length - chunks.length, privateLines: cloud && !hide ? 0 : privateLines, rescued };
}

/* ---------------- doctor visit summary ---------------- */

export type VisitSummary = {
  summary: string;
  found: string[];
  medChanges: { name: string; change: 'new' | 'stop' | 'dose change' | 'keep'; how?: string }[];
  tests: string[];
  followUp?: { what: string; date?: string };
  doctor?: string;
};

const VISIT_PROMPT = (text: string) => `Below is what a person said or wrote about a doctor visit (their own words; it may have mistakes).
Today is ${today()}.
${ANY_INPUT_LANGUAGE}
Reply with JSON only:
{"summary":"2 or 3 short, plain sentences","found":["what the doctor found or said is going on"],
"med_changes":[{"name":"","change":"new|stop|dose change|keep","how":"how to take it, if said"}],
"tests":["tests, scans or referrals ordered"],
"follow_up":{"what":"","date":"YYYY-MM-DD if a date or a time like 'in 3 months' was said, else empty"},
"doctor":"the doctor's or clinic's name, if said"}
Only include what was said. Leave lists empty when nothing fits. Do not add advice.
Text:
"""
${text.slice(0, 9000)}
"""`;

function addDays(n: number) {
  const d = new Date(Date.now() + n * 86_400_000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
/** "in 3 months", "2 weeks", "en 6 meses" → a date, without the AI. */
export function followUpDate(text: string): string | undefined {
  const m = /\b(?:in|en|nan)\s+(\d{1,2}|one|two|three|four|six|a|un|una)\s+(day|days|week|weeks|month|months|year|d[ií]as?|semanas?|mes(?:es)?|a[nñ]os?|jou|semèn|mwa|ane)\b/i.exec(text);
  if (!m) return undefined;
  const words: Record<string, number> = { one: 1, a: 1, un: 1, una: 1, two: 2, three: 3, four: 4, six: 6 };
  const n = Number(m[1]) || words[m[1].toLowerCase()] || 1;
  const u = m[2].toLowerCase();
  const days = /^(day|d[ií]a|jou)/.test(u) ? 1 : /^(week|semana|semèn)/.test(u) ? 7 : /^(month|mes|mwa)/.test(u) ? 30 : 365;
  return addDays(n * days);
}

/** Turn what someone said about a visit into a short summary. Without an AI, their own words are kept. */
export async function summarizeVisit(text: string): Promise<{ visit: VisitSummary; usedAI: boolean }> {
  const t = text.trim();
  const plainFollow = followUpDate(t);
  const fallback: VisitSummary = {
    summary: clip(t, 600),
    found: [],
    medChanges: [],
    tests: [],
    followUp: plainFollow ? { what: '', date: plainFollow } : undefined,
  };
  if (!t || !aiReady(aiState())) return { visit: fallback, usedAI: false };
  try {
    const out = await withTimeout(
      runAI([{ type: 'text', text: VISIT_PROMPT(t) }], undefined, undefined, 'You write short, plain summaries of doctor visits from what the patient said. JSON only. Never invent.', {
        profile: true,
        tools: false,
      }),
      120_000,
    );
    const j = parseJSON<Record<string, unknown>>(out);
    if (!j || !clip(j.summary)) return { visit: fallback, usedAI: false };
    const list = (x: unknown) => (Array.isArray(x) ? x.map((y) => clip(y, 200)).filter(Boolean).slice(0, 12) : []);
    const changes = Array.isArray(j.med_changes)
      ? (j.med_changes as RawItem[])
          .map((m) => ({
            name: clip(m?.name, 80),
            change: (['new', 'stop', 'dose change', 'keep'].includes(String(m?.change)) ? m.change : 'keep') as VisitSummary['medChanges'][number]['change'],
            how: clip(m?.how, 160) || undefined,
          }))
          .filter((m) => m.name)
      : [];
    const fu = (j.follow_up ?? {}) as RawItem;
    const fuDate = cleanDate(fu.date) ?? plainFollow;
    const fuWhat = clip(fu.what, 160);
    return {
      usedAI: true,
      visit: {
        summary: clip(j.summary, 800),
        found: list(j.found),
        medChanges: changes,
        tests: list(j.tests),
        followUp: fuWhat || fuDate ? { what: fuWhat, date: fuDate } : undefined,
        doctor: clip(j.doctor, 80) || undefined,
      },
    };
  } catch (e) {
    console.warn('visit summary failed', e);
    return { visit: fallback, usedAI: false };
  }
}

/* ---------------- after each AI answer: a light pass ---------------- */

const EXCHANGE_PROMPT = (q: string, a: string) => `A person asked a health helper a question. Read what the PERSON said, and list only facts about themselves that the PERSON stated (not suggestions from the helper).
Look especially for: their doctors (name, kind of doctor, practice, phone), medicines they take, health conditions, allergies, blood type, and appointments.
${ANY_INPUT_LANGUAGE}
Reply with JSON only (leave out what you do not find; an empty list is fine):
{"items":[
{"t":"provider","name":"doctor or clinic name as said","role":"like cardiologist or primary care","phone":""},
{"t":"medication","name":"","strength":"","how":""},
{"t":"condition","name":""},
{"t":"allergy","name":"","reaction":""},
{"t":"blood_type","value":"like O+"},
{"t":"lab","name":"a lab test they mention","value":"the number, or a word like negative or low","unit":"","date":"YYYY-MM-DD, YYYY-MM or YYYY if said"},
{"t":"contact","name":"a person who is not a doctor (lab, billing, front desk)","role":"","org":"","phone":"","ext":"","email":""},
{"t":"fact","text":"an appointment, or a personal thing that changes how to help them (a fear, a preference, work schedule, diet, caring for family, no car, money is tight, a goal), one short sentence","category":"fear|preference|lifestyle|caregiving|access|goal|other","date":""}
]}
The person said:
"""
${q.slice(0, 1500)}
"""
The helper answered (for context only; never list the helper's ideas as facts):
"""
${a.slice(0, 700)}
"""`;

/**
 * The light pass after each answer (learn-exchange.ts): the person's message, with the answer as
 * context. Rules always run (doctors, blood type, "no allergies"); the AI adds medicines,
 * conditions and appointments when it is ready. Nothing is saved here.
 */
export async function extractExchange(question: string, answer: string, opts: { useAI: boolean }): Promise<Found[]> {
  const q = question.trim();
  if (!q) return [];
  const items: Omit<Found, 'key' | 'on'>[] = [...doctorsByRules(q), ...labsByRules(q), ...contactsByRules(q)];
  const blood = parseBloodType(q);
  if (blood) items.push({ type: 'vital', name: BLOOD_NAME, value: blood });
  if (opts.useAI && aiReady(aiState())) {
    try {
      // Low priority: waits until the AI is free and stops the moment the person asks something (ai.ts runAI),
      // so learning from an answer never makes the next question wait. runAI has its own time limit.
      const out = await runAI([{ type: 'text', text: EXCHANGE_PROMPT(q, answer) }], undefined, undefined, SYSTEM, { profile: true, tools: false, low: true });
      const j = parseJSON<{ items?: unknown }>(out);
      if (j && Array.isArray(j.items))
        for (const x of j.items) {
          const f = x && typeof x === 'object' ? fromAI(x as RawItem) : null;
          if (f) items.push(f);
        }
    } catch (e) {
      console.warn('exchange extract failed', e);
    }
  }
  return mergeItems(items);
}
