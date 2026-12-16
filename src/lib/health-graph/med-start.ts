/**
 * Is a medicine's date a real start? `medications.started_on` is one column for several meanings: the day the person
 * or a prescription says it began, but also a fill date read off a receipt, or the day a hospital's order was written.
 * Only the source's own words tell them apart: a start, restart or dose-change word right next to that same date.
 * Anything else is "not known to be a start" (the safe answer: nothing is ruled out by it). Pure.
 */
import { partialDate } from '@/lib/partial-date';

/** A start in words, in the app's languages (a new dose or a restart with its own date is a start too). */
const START =
  /(?<!\p{L})(?:(?:re-?)?start(?:ed|ing|s)?|since|began|begun|first (?:taken|dose)|resumed|dose (?:was )?(?:changed|increased|raised|lowered|decreased|reduced)|desde|empec[eé]|empez[oó]|comenc[eé]|comenz[oó]|inici(?:o|ó|é|ado|ada)|reinici(?:o|ó|é|ado|ada)|dosis (?:cambiada|aumentada|reducida)|depi|k[oò]manse|rek[oò]manse)(?!\p{L})/giu;
/** Words that make the date after them something else. */
const OTHER =
  /(?<!\p{L})(?:re-?fill\w*|fill\w*|dispens\w*|order\w*|added|import\w*|written|issued|authored|expire\w*|end(?:ed|s)?|stop\w*|discontinu\w*|picked up|sold|surtid\w*|agregad\w*|escrit\w*|recetad\w*|suspendid\w*|ranpli|ajoute|sispann|kanpe)(?!\p{L})/iu;
const DATE =
  /\d{4}-\d{1,2}(?:-\d{1,2})?|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\/\d{4}|\p{L}{3,10}\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}|\d{1,2} (?:de )?\p{L}{3,10}\.?(?: de)?,? \d{4}|\p{L}{3,10}\.?(?: de)?,? \d{4}|(?:19|20)\d{2}/u;
/** "last July", "in July", "2 years ago": read against the day it was said. */
const SAID = /(?:last|in|en) \p{L}{3,10}|\d+ years? ago|hace \d+ años?|\p{L}{3,10} pasado|today|yesterday|hoy|ayer/iu;

/** Two partial dates say the same day, month or year, as far as both go. */
const agree = (a: string, b: string) => {
  const n = Math.min(a.length, b.length);
  return a.slice(0, n) === b.slice(0, n);
};
/** `a` is earlier than `b` even at the coarser of the two precisions ('2024-03' is not clearly before '2024-03-20'). */
export const clearlyBefore = (a: string, b: string): boolean => {
  const n = Math.min(a.length, b.length);
  return a.slice(0, n) < b.slice(0, n);
};

/** Do these words state that something started on `date` (partial ISO)? `saidAt`: when they were said. */
export function saysStarted(text: string, date: string, saidAt?: Date): boolean {
  for (const m of text.matchAll(START)) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 80).split(/[\n;]/)[0];
    const d = DATE.exec(after) ?? SAID.exec(after);
    if (!d || d.index > 40 || OTHER.test(after.slice(0, d.index))) continue;
    const iso = partialDate(d[0], saidAt);
    if (iso && agree(iso, date)) return true;
  }
  return false;
}

type Row = Record<string, unknown>;
/**
 * Is this medicine row's started_on a stated start? `said`: its provenance rows; `textOf`: a document's whole text, in lower case.
 * The saved quote is read first, then the document's own lines that name the medicine.
 */
export function startStated(med: Row, said: readonly Row[], textOf: (documentId: string) => string): boolean {
  const date = typeof med.started_on === 'string' ? med.started_on.slice(0, 10) : '';
  if (!/^\d{4}/.test(date)) return false;
  const name = /\p{L}{4,}/u.exec(String(med.display || med.raw_text || ''))?.[0].toLowerCase();
  for (const p of said) {
    if (p.decision === 'rejected' || p.decision === 'declined') continue;
    const at = typeof p.created_at === 'number' ? new Date(p.created_at) : undefined;
    if (p.quote && saysStarted(String(p.quote), date, at)) return true;
    if (!name || !p.document_id) continue;
    // only the words around each place that names it, on the same line (a long file is never read whole here)
    const text = textOf(String(p.document_id));
    for (let k = text.indexOf(name); k >= 0; k = text.indexOf(name, k + name.length)) {
      const from = Math.max(text.lastIndexOf('\n', k) + 1, k - 40);
      const end = text.indexOf('\n', k);
      if (saysStarted(text.slice(from, Math.min(end < 0 ? text.length : end, k + 160)), date, at)) return true;
    }
  }
  return false;
}
