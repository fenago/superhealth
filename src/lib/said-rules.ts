/**
 * Lab results and contacts said in words, without the AI (pure; scripts/care-selftest.ts):
 * "my A1c was 7.0 last July", "cholesterol 237", "hep C test was negative", and a signature block in
 * a pasted email (name, job, company, phone with extension, email).
 */
import { isSensitiveName } from '@/lib/sensitive';
import type { Found } from '@/lib/extract';

const LAB_NAMES =
  "a1c|hba1c|hemoglobin a1c|ldl|hdl|total cholesterol|cholesterol|triglycerides|glucose|blood sugar|fasting sugar|vitamin d|vit d|b12|tsh|thyroid|psa|creatinine|egfr|ferritin|hemoglobin|potassium|sodium|alt|ast|crp|testosterone|hep(?:atitis)? [bc](?: test)?|hiv(?: test)?|colesterol|glucosa|az[uú]car|vitamina d|triglic[eé]ridos";
const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
/**
 * A date said next to a result: ISO, m/d/yyyy, or a month with or without a day and year ("last July", "Nov 3,
 * 2026"). A month with no year is read against `anchor` (the note's own day, YYYY-MM-DD), never against today
 * unless there is no anchor: "in July" in a note from March 2025 is July 2024.
 */
export function saidDate(s: string, anchor?: string): string | undefined {
  const iso = /\b(20\d{2}-\d{2}(?:-\d{2})?)\b/.exec(s);
  if (iso) return iso[1];
  const us = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/.exec(s);
  if (us && Number(us[1]) <= 12 && Number(us[2]) <= 31) return `${us[3].length === 2 ? `20${us[3]}` : us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  const m = /\b(jan(?=uary\b|\.?\b)|feb(?=ruary\b|\.?\b)|mar(?=ch\b|\.?\b)|apr(?=il\b|\.?\b)|may\b(?=\s+\d|\s+20\d\d)|jun(?=e\b|\.?\b)|jul(?=y\b|\.?\b)|aug(?=ust\b|\.?\b)|sep(?=t\b|tember\b|\.?\b)|oct(?=ober\b|\.?\b)|nov(?=ember\b|\.?\b)|dec(?=ember\b|\.?\b))[a-z]*\.?\s*(?:(\d{1,2})\b,?\s*)?(20\d{2})?/i.exec(s);
  if (!m) return undefined;
  const now = anchor && /^\d{4}-\d{2}/.test(anchor) ? new Date(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)) - 1, 15) : new Date();
  const mm = MONTHS[m[1].toLowerCase().slice(0, 3)];
  let yy = m[3] ? Number(m[3]) : now.getFullYear();
  // "last July" in December is this year; "in July" said in March means last year.
  if (!m[3] && Number(mm) > now.getMonth() + 1) yy--;
  return m[2] ? `${yy}-${mm}-${m[2].padStart(2, '0')}` : `${yy}-${mm}`;
}

/** "my A1c was 7.0 last July", "cholesterol 237", "vitamin D is low", "hep C test was negative". */
/**
 * One row of a lab table, as portals and screenshots print it: "LDL Cholesterol 138 mg/dL (0-99) H".
 * The whole name is kept ("LDL Cholesterol", not "Cholesterol"), with the range and the flag.
 */
const ROW = /^\s*([A-Za-z][A-Za-z0-9 ,'()/.+-]{1,48}?)[\s:]+(<|>)?\s*(\d{1,5}(?:\.\d{1,3})?)\s*(%|mg\/dl|mmol\/l|ng\/ml|ng\/dl|pg\/ml|miu\/l|uiu\/ml|meq\/l|u\/l|iu\/l|mg\/l|g\/dl|ml\/min(?:\/1\.73m2)?|x?10\^?\d\/[uµ]l|k\/[uµ]l|fl|pg|mcg\/dl|umol\/l|µmol\/l)\s*(\(?\s*(?:[<>]\s*\d[\d.]*|\d[\d.]*\s*[-–]\s*\d[\d.]*)\s*\)?)?\s*(H|L|HH|LL|High|Low|A|Abnormal)?\s*$/i;
export function labRowsByRules(text: string): { found: Omit<Found, 'key' | 'on'>[]; rest: string } {
  const found: Omit<Found, 'key' | 'on'>[] = [];
  const rest = text
    .split('\n')
    .map((line) => {
      const m = ROW.exec(line);
      if (!m) return line;
      // Said, not printed ("my vitamin d was 18 ng/ml"): the test is "vitamin d", not "my vitamin d was".
      const name = m[1]
        .replace(/[\s,:]+$/, '')
        .replace(/^(?:my|mi|the|her|his|their)\s+/i, '')
        .replace(/\s+(?:was|is|were|are|came back(?:\s+(?:at|as))?|fue|es|sali[oó])$/i, '')
        .trim();
      if (name.length < 2 || /^(page|date|collected|ordered|phone|fax|age)\b/i.test(name)) return line;
      const range = m[5]?.replace(/[()\s]/g, '');
      const flag = m[6] ? (/^h/i.test(m[6]) ? 'high' : /^l/i.test(m[6]) ? 'low' : 'abnormal') : undefined;
      found.push({ type: 'lab', name, value: `${m[2] ?? ''}${m[3]}`, detail: m[4], ...(range ? { range } : {}), ...(flag ? { flag } : {}) } as Omit<Found, 'key' | 'on'>);
      return '';
    })
    .join('\n');
  return { found, rest };
}

/** Words before a date that make it a plan, not when the result was taken ("recheck in April", "if still over 8 in May"). */
const FUTURE_BEFORE = /\b(if|by|until|before|next|due|recheck|repeat|again|goal|target|plan|will|in \d+)\b/i;
/** "results from 11/03/2026", "Labs 04/09/2024:", "drawn on Oct 14, 2026": the day of the results that follow. */
const RESULTS_DATE = /\b(?:results?|labs?|lab work|bloodwork|blood work|tests?)\s+(?:from|of|dated|drawn on|collected on|on)?\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2,8}\.? \d{1,2},? \d{4})|\b(?:drawn|collected)\s+on\s+(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2,8}\.? \d{1,2},? \d{4})/g;

/**
 * The day a result said in words was taken: a date in its own sentence after it ("A1c 7.0 last July"), then one
 * before it in the same line ("Labs 04/09/2024: HbA1c 7.3%"), then the day of results named just before ("Your
 * results from 11/03/2026 are back. Your A1c is 6.8"). Else `dayAt` (the note's or section's own day), marked
 * dated: 'note' so a later step can tell it from a date written for it.
 */
function resultDay(text: string, at: number, end: number, dayAt?: (pos: number) => string | undefined): { date?: string; dated?: 'note' } {
  const anchor = dayAt?.(at);
  // Its own sentence, after it.
  const tailEnd = text.slice(end).search(/[.;](?:\s|$)|\n/);
  const tail = text.slice(end, end + (tailEnd < 0 ? 60 : Math.min(tailEnd, 60)));
  const td = saidDate(tail, anchor);
  if (td) {
    const where = tail.search(/\b(20\d{2}-|\d{1,2}\/\d{1,2}\/|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i);
    if (!FUTURE_BEFORE.test(tail.slice(0, Math.max(0, where)))) return { date: td };
  }
  // Its own line, before it.
  const lineStart = text.lastIndexOf('\n', at) + 1;
  const head = text.slice(lineStart, at);
  const dates = [...head.matchAll(/\b(\d{1,2}\/\d{1,2}\/(?:20)?\d{2}|20\d{2}-\d{2}-\d{2}|[A-Z][a-z]{2,8}\.? \d{1,2},? 20\d{2})\b/g)];
  if (dates.length && !/\b(dob|birth|born|nacimiento)\b/i.test(head.slice(0, dates[dates.length - 1].index))) {
    const d = saidDate(dates[dates.length - 1][1], anchor);
    if (d) return { date: d };
  }
  // "results from <date>" not long before.
  let named: string | undefined;
  for (const m of text.slice(Math.max(0, at - 300), at).matchAll(RESULTS_DATE)) named = saidDate(m[1] ?? m[2], anchor) ?? named;
  if (named) return { date: named };
  return anchor ? { date: anchor, dated: 'note' } : {};
}

export function labsByRules(text: string, dayAt?: (pos: number) => string | undefined): Omit<Found, 'key' | 'on'>[] {
  const rows = labRowsByRules(text);
  const out: Omit<Found, 'key' | 'on'>[] = [...rows.found];
  text = rows.rest;
  const num = new RegExp(`\\b(${LAB_NAMES})\\b(?:\\s+(?:level|levels|number|test|result))?\\s*(?:was|is|were|came back(?:\\s+(?:at|as))?|of|at|:|=|fue|es|sali[oó])?\\s*(?:about|around|like)?\\s*(\\d{1,4}(?:[.,]\\d{1,2})?)\\s*(%|mg\\/dl|mmol\\/l|ng\\/ml|pg\\/ml|miu\\/l|uiu\\/ml|meq\\/l|u\\/l|mg\\/l)?`, 'gi');
  for (const m of text.matchAll(num)) {
    const at = m.index ?? 0;
    // A medicine's salt and strength, not a result: "LOSARTAN POTASSIUM 50 MG", "magnesium oxide 400 mg".
    if (!m[3] && /^\s*(mg|mcg|meq\b|g\b|units?|iu\b|tab|cap|ml\b)/i.test(text.slice(at + m[0].length, at + m[0].length + 8))) continue;
    out.push({ type: 'lab', name: m[1], value: m[2].replace(',', '.'), detail: m[3] || (/a1c/i.test(m[1]) ? '%' : undefined), ...resultDay(text, at, at + m[0].length, dayAt) });
  }
  const word = new RegExp(`\\b(${LAB_NAMES})\\b(?:\\s+(?:level|levels|test|result|screen))?\\s*(?:was|is|were|came back|fue|sali[oó]|es)\\s+(?:a little |a bit |very |slightly )?(negative|positive|normal|low|high|borderline|negativ[oa]|positiv[oa]|baj[oa]|alt[oa])\\b`, 'gi');
  for (const m of text.matchAll(word)) out.push({ type: 'lab', name: m[1], value: m[2].toLowerCase(), ...resultDay(text, m.index ?? 0, (m.index ?? 0) + m[0].length, dayAt) });
  return out;
}

/** Job titles seen in email signatures. */
export const SIGNATURE_ROLE = /^(?:[\w ]{0,30})(patient services|customer service|billing|front desk|coordinator|representative|specialist|manager|assistant|technician|navigator)\b[\w ]{0,30}$/i;

/** A signature block in a pasted email: a name, a job, a company, a phone with extension, an email. */
export function contactsByRules(text: string): Omit<Found, 'key' | 'on'>[] {
  const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(text)?.[0];
  const phone = /\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b(?:\s*(?:ext\.?|extension|x)\s*(\d{1,6}))?/i.exec(text);
  if (!email || !phone) return [];
  let org = /\b(labcorp|quest diagnostics|quest|cvs|walgreens|walmart|kaiser|bioreference|sonic healthcare|baptist health|memorial|mount sinai|adventhealth|humana|aetna|cigna|united ?healthcare|blue cross|ambetter|molina|sunshine health)\b/i.exec(text)?.[1];
  // The name: a line of two capitalized words near the email or phone (a signature).
  const lines = text.split(/\n/).map((l) => l.trim());
  // The signature is the last place the email or phone appears (not the "From:" line at the top).
  let at = -1;
  lines.forEach((l, i) => {
    if (!/^\s*(from|de|to|para)\s*:/i.test(l) && (l.includes(email) || l.includes(phone[0]))) at = i;
  });
  if (at < 0) at = lines.length - 1;
  let name = '';
  let role = '';
  for (let i = Math.max(0, at - 5); i < Math.min(lines.length, at + 1); i++) {
    if (!name && /^[A-Z][a-z'-]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z'-]+,?$/.test(lines[i]) && !/^(dear|hello|hi|thank|best|regards|sincerely)/i.test(lines[i])) name = lines[i].replace(/,$/, '');
    if (!role && SIGNATURE_ROLE.test(lines[i])) role = lines[i].slice(0, 80);
  }
  // "From: Jane Doe <jane@labcorp.com>" names the sender when the signature doesn't.
  if (!name) name = /^\s*(?:from|de)\s*:\s*"?([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+)+)"?\s*</m.exec(text)?.[1] ?? '';
  const ORG: Record<string, string> = { labcorp: 'Labcorp', quest: 'Quest Diagnostics', 'quest diagnostics': 'Quest Diagnostics', cvs: 'CVS', walgreens: 'Walgreens', walmart: 'Walmart', bioreference: 'BioReference' };
  if (org) org = ORG[org.toLowerCase()] ?? org.replace(/\b\w/g, (ch) => ch.toUpperCase());
  if (!name && !org) return [];
  return [{ type: 'contact', name: name || org!, detail: role || undefined, org: org ?? undefined, phone: `${phone[1]}-${phone[2]}-${phone[3]}`, ext: phone[4], email: email.toLowerCase() }];
}

/** A line that leans on the one before it ("Her visit summary…", "It starts…", "• Last visit: Nov 22"). */
const LEANS = /^(?:[•*\-–·]\s*|(?:he|she|her|his|him|they|their|them|it|its|this|that|these|those|él|ella|su|sus|li|yo)\b|[A-Z][a-z]+(?: [a-z]+){0,2}:\s)/i;

/**
 * Without the AI, sentences are offered one by one, so "Her visit summary is in your portal" lost
 * who "her" was. Lines that lean on the one before are kept with it, so each fact makes sense alone.
 */
export function withContext(sentences: string[]): string[] {
  const out: string[] = [];
  for (const raw of sentences) {
    const s = raw.replace(/^[•*\-–·]\s*/, '').trim();
    if (!s) continue;
    const prev = out[out.length - 1];
    if (prev && LEANS.test(raw.trim()) && prev.length + s.length < 320) out[out.length - 1] = `${prev.replace(/[.:]?$/, '.')} ${s}`;
    else out.push(s);
  }
  return out;
}

const RESULT_WORD = /\b(not detected|detected|non-?reactive|reactive|negative|positive|indeterminate|equivocal|normal|abnormal)\b/i;

/**
 * Lab results written as report lines ("CHLAMYDIA TRACHOMATIS RNA ... NOT DETECTED", or the result
 * on the next line), for lines that name a private test. Read here, on the phone, with no AI.
 */
export function privateLabLines(lines: string[]): Omit<Found, 'key' | 'on'>[] {
  const out: Omit<Found, 'key' | 'on'>[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!isSensitiveName(line)) continue;
    const here = RESULT_WORD.exec(line);
    const next = here ? null : lines.slice(i + 1, i + 3).map((l) => RESULT_WORD.exec(l)).find(Boolean);
    const m = here ?? next;
    if (!m) continue;
    const name = (here ? line.slice(0, here.index) : line)
      .replace(/^\s*(test( name)?|lab( test)?|component)\s*:\s*/i, '')
      .replace(/[:\-–|]+\s*$/, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 80);
    if (name.length < 3) continue;
    const date = /\b(20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2})\b/.exec(lines.slice(Math.max(0, i - 3), i + 3).join(' '))?.[1];
    const iso = date && date.includes('/') ? (([mo, d, y]) => `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`)(date.split('/')) : date;
    out.push({ type: 'lab', name, value: m[1].toLowerCase(), date: iso || undefined });
  }
  return out;
}

/**
 * The items of the AI's JSON reply. A reply cut off mid-list (the model ran out of room) still gives
 * every complete item before the cut, with cut: true so the caller reads that part again in halves.
 */
export function parseItems(out: string): { items: unknown[]; cut: boolean } | null {
  const m = out.match(/\{[\s\S]*\}/);
  try {
    const whole = m ? (JSON.parse(m[0]) as { items?: unknown }) : null;
    if (whole && Array.isArray(whole.items)) return { items: whole.items, cut: false };
  } catch {}
  const at = out.indexOf('"items"');
  if (at < 0) return null;
  const items: unknown[] = [];
  // Flat objects one after another; nested braces don't occur in this format.
  for (const m of out.slice(at).matchAll(/\{[^{}]*\}/g)) {
    try {
      items.push(JSON.parse(m[0]));
    } catch {}
  }
  return { items, cut: true };
}

/** The last section heading in a piece of a report ("ACTIVE MEDICATIONS", "Lab results:"), for the next piece. */
export function lastHeading(text: string): string | undefined {
  const lines = text.split(/\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.length < 4 || l.length > 60) continue;
    if ((/^[A-Z][A-Z0-9 /&(),-]+$/.test(l) && /[A-Z]{3}/.test(l)) || /^[A-Z][A-Za-z /&(),-]{2,50}:$/.test(l)) return l.replace(/:$/, '');
  }
  return undefined;
}

/** "70-99" → ref_low 70, ref_high 99; "<200" → ref_high 200; ">40" → ref_low 40. */
export function rangeOf(r: string): { ref_low?: number; ref_high?: number } {
  const t = r.replace(/,/g, "");
  const both = /(-?\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(-?\d+(?:\.\d+)?)/.exec(t);
  if (both) return { ref_low: Number(both[1]), ref_high: Number(both[2]) };
  const lt = /(?:<|≤|under|below)\s*=?\s*(\d+(?:\.\d+)?)/i.exec(t);
  if (lt) return { ref_high: Number(lt[1]) };
  const gt = /(?:>|≥|over|above)\s*=?\s*(\d+(?:\.\d+)?)/i.exec(t);
  return gt ? { ref_low: Number(gt[1]) } : {};
}

/** Words that name a list, not a medicine ("medicines", "my meds", "vitamins"): never saved or drawn as one. */
const GENERIC_MED = /^(my\s+|the\s+|all\s+|other\s+)?(medicines?|medications?|meds|drugs?|pills?|prescriptions?|rx|vitamins?|supplements?|tablets?|capsules?)$/i;
export const isGenericMed = (name: string): boolean => GENERIC_MED.test(name.trim().replace(/[.:;,]+$/, ''));

/**
 * A medicine's name as people write it: "ozempic" or "OZEMPIC" becomes "Ozempic" (a name with mixed
 * case is kept as written, like "NovoLog"), and the person's own name, which pill-bottle labels print
 * next to the drug ("ROSUVASTATIN LEE"), is taken off.
 */
export function niceMedName(name: string, personNames: string[] = []): string {
  const drop = new Set(personNames.flatMap((n) => n.toLowerCase().split(/[\s,]+/)).filter((w) => w.length >= 2));
  let words = name.trim().split(/\s+/);
  if (drop.size) {
    const kept = words.filter((w) => !drop.has(w.toLowerCase().replace(/[^a-z'-]/g, '')));
    if (kept.length) words = kept;
  }
  const s = words.join(' ');
  const letters = s.replace(/[^A-Za-z]/g, '');
  const oneCase = letters === letters.toLowerCase() || letters === letters.toUpperCase();
  if (!oneCase) return s;
  // Units and short codes stay as they are written in dose text: mg, mcg, mL, IU, ER, XR.
  return s
    .split(' ')
    .map((w) => (/^(mg|mcg|ml|iu|g|units?)$/i.test(w) ? w.toLowerCase().replace('ml', 'mL').replace('iu', 'IU') : /^(er|xr|sr|xl|dr|hcl|odt)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}
