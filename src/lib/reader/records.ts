/**
 * Record exports read with rules (no AI): the "Key: value" blocks that portals print when someone downloads their
 * records (VA Blue Button, many patient portals, CCD-to-text, clinic printouts):
 *
 *   Immunization: TDAP              Lab Test: LIPASE                  Medication: ENALAPRIL 10MG TAB
 *     Date Received: 03 Feb 2020      Result: 88  Units: U/L            Status: DISCONTINUED 02 Mar 2021
 *     Location: MAIN ST CLINIC        Collected: 14 Aug 2023 @ 0745     Prescribed By: OSEI, KWAME
 *
 * A record starts at a known first key (immunization, lab test, problem, medication, allergy, appointment,
 * reminder) and runs to the next blank line or the next record with the same first key. Each record becomes one
 * item with its own date, so a 3,000-line export is read whole, not as its first 40 sentences. The lines of every
 * record read are blanked out of `rest` (same length, so positions still match), so the sentence rules don't read the same fields again as loose facts.
 * Pure; tested by scripts/record-rules-selftest.ts.
 */
import type { Found } from '@/lib/extract';
import { cap, conditionsIn, dayOf } from '@/lib/reader/clinical';
import { genericName } from '@/lib/kb/vocab';
import { isDrugWord } from '@/lib/med-name';

type Item = Omit<Found, 'key' | 'on'>;

const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "15 JUN 2022", "Jun 15, 2022 @ 0800", "06/15/2022", "Mar 2021", "03/2021", "2018" → partial ISO. */
export function recordDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  // Months in capitals ("15 JUN 2022") read like "15 Jun 2022".
  const s = raw.replace(/\b([A-Za-z])([A-Za-z]{2,8})\b/g, (w, a: string, b: string) => (MON.includes(w.slice(0, 3).toLowerCase()) ? a.toUpperCase() + b.toLowerCase() : w));
  const d = dayOf(s);
  if (d) return d;
  let m = /\b([A-Za-z]{3,9})\.?,?\s+((?:19|20)\d{2})\b/.exec(s);
  if (m && MON.includes(m[1].slice(0, 3).toLowerCase())) return `${m[2]}-${String(MON.indexOf(m[1].slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}`;
  m = /\b(\d{1,2})\/((?:19|20)\d{2})\b/.exec(s);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = /^\s*((?:19|20)\d{2})\s*$/.exec(s);
  return m ? m[1] : undefined;
}

/** "ZOSTER RECOMBINANT (SHINGRIX)" → "Zoster Recombinant (Shingrix)"; short codes stay ("HIV", "PCV20", "COVID-19"). */
export function niceName(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t !== t.toUpperCase()) return t;
  return t
    .split(' ')
    .map((w) => (/\d/.test(w) || /^\(?[A-Z]{2,4}\)?[,.]?$/.test(w) && !/[AEIOU]/.test(w.replace(/[^A-Z]/g, '').slice(1)) ? w : w.charAt(0) === '(' ? `(${w.charAt(1)}${w.slice(2).toLowerCase()}` : w.charAt(0) + w.slice(1).toLowerCase()))
    .join(' ');
}

type Rec = { first: string; value: string; fields: Map<string, string>; lines: number[] };

/** One field per "Key: value"; a line may hold several ("Result: 8.5 H   Units: %   Ref Range: 4.0-5.6"). */
const FIELD = /^([A-Za-z][A-Za-z0-9 /#()&'.-]{0,38}?)\s*:\s*(.*)$/;
function fieldsOf(line: string): [string, string][] {
  const out: [string, string][] = [];
  for (const part of line.trim().split(/\s{2,}(?=[A-Za-z][A-Za-z0-9 /#()&'.-]{0,38}:\s)/)) {
    const m = FIELD.exec(part.trim());
    if (m && !/^https?$/i.test(m[1])) out.push([m[1].trim().toLowerCase(), m[2].trim()]);
  }
  return out;
}

/** The first keys that start a record, by what the record is. */
const STARTS: [RegExp, Item['type'] | 'reminder'][] = [
  [/^(immunization|immunisation|vaccine|vaccination|vaccine name|immunization name|vacuna|vaksen)$/, 'vaccine'],
  [/^(lab test|test|test name|component|lab|prueba|examen|t[eè]s)$/, 'lab'],
  [/^(problem|diagnosis|condition|health issue|problema|diagn[oó]stico|condici[oó]n)$/, 'condition'],
  [/^(medication|medicine|drug|medication name|prescription|medicamento|medikaman)$/, 'medication'],
  [/^(allergy name|allergen|allergy|substance|alergia|al[eè]ji)$/, 'allergy'],
  [/^(date\/time|appointment|appointment date|appointment date\/time|appt date|date and time|fecha\/hora|cita|randevou)$/, 'appointment'],
  [/^(reminder|health reminder|wellness reminder|screening|recordatorio)$/, 'reminder'],
];
const typeOf = (key: string) => STARTS.find(([re]) => re.test(key))?.[1];

/** The records of a text: blocks of "Key: value" lines that start with a known first key. */
function recordsOf(lines: string[]): Rec[] {
  const out: Rec[] = [];
  let cur: Rec | null = null;
  // At the start of a block: after a blank line, a line that is not a field, or a record of another kind.
  let blockStart = true;
  const close = () => {
    if (cur && cur.fields.size >= 2) out.push(cur);
    cur = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      close();
      blockStart = true;
      continue;
    }
    const fs = fieldsOf(line);
    if (!fs.length) {
      // A line that is not a field ends the record (a note's own words follow).
      close();
      blockStart = true;
      continue;
    }
    const [k0, v0] = fs[0];
    const start = blockStart;
    blockStart = false;
    // A new record: a known first key at the start of a block ("Date/Time:" under "Note Title:" is not one), or the
    // same first key again (exports with no blank line between records).
    if (typeOf(k0) && (start || (cur && (cur as Rec).first === k0))) {
      close();
      cur = { first: k0, value: v0, fields: new Map(), lines: [] };
    }
    if (!cur) continue;
    for (const [k, v] of fs) if (!(cur as Rec).fields.has(k)) (cur as Rec).fields.set(k, v);
    (cur as Rec).lines.push(i);
  }
  close();
  return out;
}

const get = (r: Rec, re: RegExp): string | undefined => {
  for (const [k, v] of r.fields) if (re.test(k) && v) return v;
  return undefined;
};
const NO_VALUE = /^(none|n\/a|na|unknown|not recorded|-+|\(none\))$/i;
/**
 * "OSEI, KWAME (NON-VA)" → "OSEI, KWAME". Exports print a person as "LAST, FIRST" (or with MD, DO, NP); anything else
 * ("CITY HOSPITAL ED", "MAIN ST CLINIC") is a place, not a doctor, and is not kept as who prescribed or ordered it.
 */
const person = (s: string | undefined) => {
  const t = s ? s.replace(/\((?:non-va|outside|historical)\)/gi, '').replace(/\s+/g, ' ').trim() : '';
  return t && (/^[A-Za-z'’-]{2,},\s*[A-Za-z'’-]{2,}/.test(t) || /\b(MD|DO|NP|PA-C|M\.D\.)\b|^Dr\.?\s/.test(t)) ? t : undefined;
};

/** Word results a lab prints instead of a number. */
const WORD_RESULT = /^(not detected|detected|non-?reactive|reactive|negative|positive|indeterminate|equivocal|normal|abnormal|present|absent|neg|pos)\b/i;

function vaccineOf(r: Rec): Item | null {
  const raw = r.value.replace(/\s+/g, ' ').trim();
  if (raw.length < 2 || NO_VALUE.test(raw)) return null;
  // Declined, refused or only due: not given.
  if (/\b(declin|refus|not given|contraindicat|due\b|overdue|rechaz)/i.test(`${raw} ${get(r, /^(status|estado)$/) ?? ''}`)) return null;
  const dose = /\bdose\s*#?\s*(\d)\b|\b(\d)(?:st|nd|rd|th)\s+dose\b|\((\d)\s*of\s*\d\)/i.exec(raw);
  const name = niceName(raw.replace(/,?\s*\bdose\s*#?\s*\d\b.*$/i, '').replace(/\(\d\s*of\s*\d\)/i, '').replace(/[,;\s]+$/, ''));
  const date = recordDate(get(r, /^(date received|date given|date administered|administered(?: on| date)?|given(?: on)?|date|administration date|fecha(?: de)? (?:aplicaci[oó]n|administraci[oó]n)?|dat)$/));
  const place = get(r, /^(location|facility|given at|administered at|site name|lugar)$/);
  return {
    type: 'vaccine',
    name,
    ...(date ? { date } : {}),
    ...(dose ? { detail: `dose ${dose[1] ?? dose[2] ?? dose[3]}` } : {}),
    ...(place && !/outside|historical|unknown|patient reported/i.test(place) ? { at: niceName(place) } : {}),
    said: raw.slice(0, 200),
  };
}

function labOf(r: Rec, ctxDate: string | undefined): Item | null {
  const result = get(r, /^(result|value|result value|resultado|rezilta)$/);
  if (!result || NO_VALUE.test(result)) return null;
  const num = /^([<>]=?)?\s*(-?\d+(?:\.\d+)?)\s*(?:(H|L|HH|LL|A|High|Low|Abnormal)\b)?\s*(.*)$/i.exec(result);
  const word = WORD_RESULT.exec(result);
  if (!num && !word) return null;
  const unit = get(r, /^(units?|unidades?)$/) ?? (num?.[4] && /^[a-z%µ/0-9.^]+$/i.test(num[4].trim()) ? num[4].trim() : undefined);
  const range = get(r, /^(ref(?:erence)? range|normal range|range|reference interval|ref interval|rango(?: de referencia)?)$/);
  const flag = num?.[3] ?? get(r, /^(flag|abnormal flag|interpretation)$/);
  const date = recordDate(get(r, /^(collected|collection date|date collected|specimen collected|collected on|collection date\/time|result date|date|fecha)$/)) ?? ctxDate;
  const by = person(get(r, /^(ordering provider|ordered by|provider|ordering physician|m[eé]dico)$/));
  const name = niceName(r.value.replace(/\s+/g, ' ').trim());
  if (name.length < 2) return null;
  return {
    type: 'lab',
    name,
    value: num ? `${num[1] ?? ''}${num[2]}` : word![1].toLowerCase().replace(/^neg$/, 'negative').replace(/^pos$/, 'positive'),
    ...(unit && !NO_VALUE.test(unit) ? { detail: unit } : {}),
    ...(range && !NO_VALUE.test(range) ? { range } : {}),
    ...(flag && /^(h|l|hh|ll|a|high|low|abnormal|critical)$/i.test(flag) ? { flag: /^h/i.test(flag) ? 'high' : /^l/i.test(flag) ? 'low' : 'abnormal' } : {}),
    ...(date ? { date } : {}),
    ...(by ? { by } : {}),
    said: `${r.value} ${result}`.slice(0, 200),
  };
}

function conditionsOfRec(r: Rec): Item[] {
  const raw = r.value.replace(/\s+/g, ' ').trim();
  if (raw.length < 3 || NO_VALUE.test(raw)) return [];
  const since = recordDate(get(r, /^(date of onset|onset(?: date)?|onset|date onset|diagnosed(?: on)?|date diagnosed|fecha de inicio|since)$/));
  const status = get(r, /^(status|clinical status|estado)$/) ?? '';
  const resolved = /\b(inactive|resolved|historical|remission|inactivo|resuelto)\b/i.test(status) || undefined;
  // The problem as written up to its first comma or qualifier ("Type 2 diabetes mellitus without complications" →
  // "Type 2 diabetes mellitus", "Essential (primary) hypertension" → "Essential hypertension", "Cough due to ACE
  // inhibitor" → "Cough"), and the known conditions it says it comes "with" ("… with … diabetic retinopathy").
  const plain = raw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const head = plain.split(/,|;| - | with | without | due to | secondary to | associated with | con | sin /i)[0].trim();
  const withPart = / with (.*?)(?: without |,|;|$)/i.exec(plain)?.[1] ?? '';
  const real = !!get(r, /^(status|clinical status|code|icd(?:-?10)?(?: code)?|date of onset|onset(?: date)?|date entered|estado)$/);
  // A name the code list does not know is kept only from a real problem record (a status, code or onset).
  if (!conditionsIn(head).length && !real) return [];
  // The name the code list knows wins ("Essential hypertension" is the same thing as "High blood pressure" said in a note).
  // "Type 2 diabetes mellitus" is type 2 diabetes (the code list's word "diabetes mellitus" drops the type);
  // "Essential (primary) hypertension" is hypertension.
  const typed = /\btype\s*(1|2|i{1,2})\s+diabetes\b/i.exec(head);
  const knownHead = typed ? [`Type ${typed[1].replace(/^ii$/i, '2').replace(/^i$/i, '1')} diabetes`] : conditionsIn(head.replace(/^(?:essential|primary|benign|unspecified)\s+/i, '')).map((c) => cap(c));
  const names = [...new Set([...(knownHead.length ? knownHead : [niceName(head)]), ...conditionsIn(withPart).map((c) => cap(c))])];
  return names
    .filter((n) => n.length >= 3 && n.length <= 70 && /[a-z]/i.test(n))
    .map((name) => ({ type: 'condition' as const, name, ...(since ? { date: since } : {}), ...(resolved ? { resolved } : {}), said: raw.slice(0, 200) }));
}

/** Vitamins by the name people use, as notes write them (one thing, not "Cholecalciferol" beside "Vitamin D3"). */
const VITAMIN: Record<string, string> = { cholecalciferol: 'Vitamin D3', ergocalciferol: 'Vitamin D2', cyanocobalamin: 'Vitamin B12', 'ascorbic acid': 'Vitamin C' };

/** The medicine a record names ("LISINOPRIL 20MG TAB" → Lisinopril, 20 mg), or null for a supply (strips, lancets). */
export function medicineOf(raw: string): { name: string; dose?: string } | null {
  const words = raw.replace(/\(([^)]*)\)/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[^A-Za-z-]/g, '');
    if (w.length < 4 || !isDrugWord(w)) continue;
    const name: string[] = [w];
    for (let j = i + 1; j < words.length && name.length < 3; j++) {
      const n = words[j].replace(/[^A-Za-z-]/g, '');
      if (n.length < 4 || !isDrugWord(n) || /^(tablet|capsule|solution|injection)s?$/i.test(n)) break;
      name.push(n);
    }
    const next = words[i + name.length]?.replace(/[^A-Za-z]/g, '') ?? '';
    if (/^(test|strips?|meter|monitor|sensor|lancets?|needles?|syringes?|supplies)$/i.test(next) || /\b(strips?|lancets?|needles?|syringes?|supplies|meter)\b/i.test(raw)) return null;
    const dose = /(\d+(?:[.,]\d+)?)\s?(mg|mcg|g|units?|unit\/ml|meq|ml|iu)\b/i.exec(raw);
    const base = name.join(' ').toLowerCase();
    const g = genericName(base) || base;
    return { name: VITAMIN[g] ?? cap(g), ...(dose ? { dose: `${dose[1].replace(',', '')} ${dose[2].toLowerCase()}` } : {}) };
  }
  return null;
}

function medicationOf(r: Rec): (Item & { expired?: boolean }) | null {
  const med = medicineOf(r.value);
  if (!med) return null;
  const status = get(r, /^(status|estado)$/) ?? '';
  const stopped = /\b(discontinued|stopped|inactive|cancel(?:l)?ed|suspendido|sispann)\b/i.test(status);
  const expired = /\bexpired\b/i.test(status);
  const stopDay = stopped ? recordDate(status) ?? recordDate(get(r, /^(stop date|end date|date discontinued|discontinued(?: on| date)?|fecha de fin)$/)) : undefined;
  const start = recordDate(get(r, /^(start date|date started|started|issue date|start|fecha de inicio)$/));
  const by = person(get(r, /^(prescribed by|outside prescriber|prescriber|ordering provider|ordered by|provider|recetado por)$/));
  const pharmacy = get(r, /^(pharmacy|filled at|farmacia|famasi)$/);
  const how = get(r, /^(instructions|sig|directions|how to take|indicaciones)$/);
  const why = get(r, /^(indication|reason|for|used for|para)$/);
  return {
    type: 'medication',
    name: med.name,
    ...(med.dose ? { detail: med.dose } : {}),
    ...(how ? { how: how.toLowerCase().slice(0, 160) } : {}),
    ...(stopped ? { status: 'stopped' as const, ...(stopDay ? { date: stopDay } : {}) } : expired ? {} : { status: 'active' as const, ...(start ? { date: start } : {}) }),
    ...(by ? { by } : {}),
    ...(pharmacy && !NO_VALUE.test(pharmacy) ? { at: pharmacy } : {}),
    ...(why && !NO_VALUE.test(why) ? { for: why.toLowerCase().slice(0, 80) } : {}),
    ...(expired ? { expired: true } : {}),
    said: r.value.slice(0, 200),
  };
}

function allergyOf(r: Rec): Item | null {
  const name = niceName(r.value.trim());
  if (name.length < 2 || NO_VALUE.test(name) || /no known/i.test(name)) return null;
  const reaction = get(r, /^(reaction|reactions|reacci[oó]n|reyaksyon)$/);
  return { type: 'allergy', name, ...(reaction && !NO_VALUE.test(reaction) ? { detail: reaction.toLowerCase() } : {}), said: r.value.slice(0, 200) };
}

function appointmentOf(r: Rec, anchor: string | undefined): Item | null {
  const date = recordDate(/^date|^appointment|^appt|^fecha|^cita|^randevou/.test(r.first) ? r.value : get(r, /^(date|date\/time|fecha)$/));
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const status = get(r, /^(status|estado)$/) ?? '';
  if (/\b(cancel|no[- ]show|missed|checked out|completed|kept|arrived|attended|cancelad)/i.test(status)) return null;
  // Booked: the record says so, or the day is after the export's own date.
  if (!/\b(scheduled|booked|confirmed|pending|upcoming|future|programad|confirmad)/i.test(status) && !(anchor && date > anchor)) return null;
  const clinic = get(r, /^(clinic|department|provider|with|doctor|cl[ií]nica)$/);
  const reason = get(r, /^(reason|type|appointment type|visit type|purpose|motivo)$/);
  const where = get(r, /^(location|facility|address|lugar)$/);
  const phone = get(r, /^(phone|telephone|tel|tel[eé]fono)$/);
  const name = niceName(reason ?? clinic ?? 'Appointment');
  return {
    type: 'appointment',
    name,
    date,
    ...(clinic ? { detail: niceName(clinic) } : {}),
    ...(where ? { at: niceName(where) } : {}),
    ...(phone ? { phone } : {}),
    said: r.lines.length ? `${r.first}: ${r.value}`.slice(0, 200) : undefined,
  };
}

function reminderOf(r: Rec): Item | null {
  const last = get(r, /^(last done|last completed|completed|date done|last|done)$/);
  const day = recordDate(last);
  if (!day) return null;
  const due = get(r, /^(status|next due|due|due date)$/);
  const dueDay = recordDate(due);
  const what = niceName(r.value);
  return { type: 'fact', name: `${what}: last done ${day}${dueDay ? `, next due ${dueDay}` : ''}`, date: day, said: `${r.value} ${last}`.slice(0, 200) };
}

/**
 * The items in the record blocks of a text, and the text left once those blocks are taken out. `anchor` is the
 * export's own date (an appointment after it is booked, not kept). A medicine listed several times is one item:
 * active if any record of it is active; stopped (with the latest stop day) only when none is.
 */
export function recordsByRules(text: string, anchor?: string): { items: Item[]; rest: string } {
  const lines = text.split(/\n/);
  const recs = recordsOf(lines);
  if (!recs.length) return { items: [], rest: text };
  const items: Item[] = [];
  const used = new Set<number>();
  const meds = new Map<string, (Item & { expired?: boolean })[]>();
  // "Collection Date: 15 Jun 2022" on a block of its own dates the lab records under it.
  let ctxDate: string | undefined;
  let ri = 0;
  for (let i = 0; i < lines.length; i++) {
    const rec = recs[ri];
    if (rec && rec.lines[0] === i) {
      ri++;
      const t = typeOf(rec.first);
      const got: (Item | null)[] =
        t === 'vaccine' ? [vaccineOf(rec)]
        : t === 'lab' ? [labOf(rec, ctxDate)]
        : t === 'condition' ? conditionsOfRec(rec)
        : t === 'allergy' ? [allergyOf(rec)]
        : t === 'appointment' ? [appointmentOf(rec, anchor)]
        : t === 'reminder' ? [reminderOf(rec)]
        : [];
      if (t === 'medication') {
        const m = medicationOf(rec);
        if (m) meds.set(m.name.toLowerCase(), [...(meds.get(m.name.toLowerCase()) ?? []), m]);
      }
      for (const g of got) if (g) items.push(g);
      // The record's lines are not loose sentences once it is read: when an item came out of it, or when it is a
      // full export record (3 fields or more: a past appointment, a test strip, an expired prescription).
      if (got.some(Boolean) || (t === 'medication' && meds.size) || rec.fields.size >= 3) for (const l of rec.lines) used.add(l);
      continue;
    }
    const c = /^\s*(?:collection date|date collected|collected|specimen collected)\s*:\s*(.+)$/i.exec(lines[i]);
    if (c) ctxDate = recordDate(c[1]) ?? ctxDate;
  }
  for (const list of meds.values()) {
    const active = list.filter((m) => m.status === 'active');
    if (active.length) {
      // The newest active record (latest start), with the others' details where it has none.
      const best = [...active].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))[0];
      const merged: Item = { ...best };
      for (const o of active) for (const f of ['detail', 'how', 'by', 'at', 'for'] as const) if (!merged[f] && o[f]) merged[f] = o[f];
      // The earliest start of the active records is when they began taking it.
      const starts = active.map((m) => m.date).filter(Boolean).sort() as string[];
      if (starts.length) merged.date = starts[0];
      delete (merged as { expired?: boolean }).expired;
      items.push(merged);
      continue;
    }
    const stopped = list.filter((m) => m.status === 'stopped').sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
    // Only expired prescriptions and nothing else: not known to be taken or stopped, so left out.
    if (stopped.length) {
      const s = { ...stopped[0] };
      delete (s as { expired?: boolean }).expired;
      items.push(s);
    }
  }
  // Read lines become blanks of the same length, so a place in `rest` is the same place in `text` (its dates).
  return { items, rest: lines.map((l, i) => (used.has(i) ? ' '.repeat(l.length) : l)).join('\n') };
}
