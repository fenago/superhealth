/**
 * Lab results and contacts said in words, without the AI (pure; scripts/care-selftest.ts):
 * "my A1c was 7.0 last July", "cholesterol 237", "hep C test was negative", and a signature block in
 * a pasted email (name, job, company, phone with extension, email).
 */
import type { Found } from '@/lib/extract';

const LAB_NAMES =
  "a1c|hba1c|hemoglobin a1c|ldl|hdl|total cholesterol|cholesterol|triglycerides|glucose|blood sugar|fasting sugar|vitamin d|vit d|b12|tsh|thyroid|psa|creatinine|egfr|ferritin|hemoglobin|potassium|sodium|alt|ast|crp|testosterone|hep(?:atitis)? [bc](?: test)?|hiv(?: test)?|colesterol|glucosa|az[uú]car|vitamina d|triglic[eé]ridos";
const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
function saidDate(s: string): string | undefined {
  const iso = /\b(20\d{2}-\d{2}(?:-\d{2})?)\b/.exec(s);
  if (iso) return iso[1];
  const m = /\b(jan(?=uary\b|\.?\b)|feb(?=ruary\b|\.?\b)|mar(?=ch\b|\.?\b)|apr(?=il\b|\.?\b)|may\b(?=\s+\d|\s+20\d\d)|jun(?=e\b|\.?\b)|jul(?=y\b|\.?\b)|aug(?=ust\b|\.?\b)|sep(?=t\b|tember\b|\.?\b)|oct(?=ober\b|\.?\b)|nov(?=ember\b|\.?\b)|dec(?=ember\b|\.?\b))[a-z]*\.?\s*(?:(\d{1,2})\b,?\s*)?(20\d{2})?/i.exec(s);
  if (!m) return undefined;
  const now = new Date();
  const mm = MONTHS[m[1].toLowerCase()];
  let yy = m[3] ? Number(m[3]) : now.getFullYear();
  // "last July" in December is this year; "in July" said in March means last year.
  if (!m[3] && Number(mm) > now.getMonth() + 1) yy--;
  return m[2] ? `${yy}-${mm}-${m[2].padStart(2, '0')}` : `${yy}-${mm}`;
}

/** "my A1c was 7.0 last July", "cholesterol 237", "vitamin D is low", "hep C test was negative". */
export function labsByRules(text: string): Omit<Found, 'key' | 'on'>[] {
  const out: Omit<Found, 'key' | 'on'>[] = [];
  const num = new RegExp(`\\b(${LAB_NAMES})\\b(?:\\s+(?:level|levels|number|test|result))?\\s*(?:was|is|were|came back|of|at|:|=|fue|es|sali[oó])?\\s*(?:about|around|like)?\\s*(\\d{1,4}(?:[.,]\\d{1,2})?)\\s*(%|mg\\/dl|mmol\\/l|ng\\/ml|pg\\/ml|miu\\/l|uiu\\/ml|meq\\/l|u\\/l|mg\\/l)?`, 'gi');
  for (const m of text.matchAll(num)) {
    const tail = text.slice(m.index ?? 0, (m.index ?? 0) + m[0].length + 40);
    out.push({ type: 'lab', name: m[1], value: m[2].replace(',', '.'), detail: m[3] || (/a1c/i.test(m[1]) ? '%' : undefined), date: saidDate(tail) });
  }
  const word = new RegExp(`\\b(${LAB_NAMES})\\b(?:\\s+(?:level|levels|test|result|screen))?\\s*(?:was|is|were|came back|fue|sali[oó]|es)\\s+(?:a little |a bit |very |slightly )?(negative|positive|normal|low|high|borderline|negativ[oa]|positiv[oa]|baj[oa]|alt[oa])\\b`, 'gi');
  for (const m of text.matchAll(word)) out.push({ type: 'lab', name: m[1], value: m[2].toLowerCase(), date: saidDate(text.slice(m.index ?? 0, (m.index ?? 0) + m[0].length + 40)) });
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
