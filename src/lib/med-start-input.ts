/**
 * "When did you start taking this?": the person's own words → a partial ISO date (YYYY, YYYY-MM or YYYY-MM-DD).
 * Always optional: blank means "not sure" and nothing is assumed. Words it can't read are never guessed at. Pure.
 */
import { isPartialISO, partialDate } from '@/lib/partial-date';

export type StartInput = { date: string | null; problem?: 'unreadable' | 'future' | 'after_stop' };

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** "not sure", in the app's languages: the same as leaving it blank. */
const UNSURE = /^(?:i'?m )?(?:not sure|unsure|don'?t know|i don'?t (?:know|remember)|no s[eé]|no estoy segur[oa]|no recuerdo|m ?pa k?o?n?n?en|mwen pa (?:konnen|s[eè]ten))\.?$/i;
/** "3 months ago", "hace 2 semanas", "sa gen 3 mwa": kept to the month, which is as exact as those words are. */
const AGO = /^(?:about |around )?(\d{1,3}) (month|week)s? ago$|^hace (?:unos |unas )?(\d{1,3}) (mes|semana)(?:es|s)?$|^sa (?:gen|f[eè]) (\d{1,3}) (mwa|sem[eè]n)$/i;

export function readStart(text: string, now: Date = new Date(), stoppedOn?: string | null): StartInput {
  const s = text.trim().replace(/’/g, "'").replace(/\s+/g, ' ');
  if (!s || UNSURE.test(s)) return { date: null };
  const ago = AGO.exec(s);
  let date: string | null;
  if (ago) {
    const n = Number(ago[1] ?? ago[3] ?? ago[5]);
    const unit = (ago[2] ?? ago[4] ?? ago[6]).toLowerCase();
    const d = /^s|^w/.test(unit) ? new Date(now.getTime() - n * 7 * 86_400_000) : new Date(now.getFullYear(), now.getMonth() - n, 1);
    date = ymd(d).slice(0, 7);
  } else date = partialDate(s, now);
  if (!date || !isPartialISO(date) || date < '1900') return { date: null, problem: 'unreadable' };
  if (date > ymd(now).slice(0, date.length)) return { date: null, problem: 'future' };
  if (stoppedOn && isPartialISO(stoppedOn)) {
    const n = Math.min(date.length, stoppedOn.length);
    if (date.slice(0, n) > stoppedOn.slice(0, n)) return { date: null, problem: 'after_stop' };
  }
  return { date };
}

/** The words kept as the source of a start the person gave (health-graph/med-start.ts reads them as a real start). */
export const startQuote = (date: string) => `Started: ${date}`;

/** A saved date as the words to edit ("March 2024"), only when those words read back as the same date. */
export function editText(date: string, locale?: string): string {
  const words = showPartial(date, locale);
  return readStart(words).date === date ? words : date;
}

/** '2024-03' → "March 2024"; only as exact as it is. Anything that isn't a date is shown as it is. */
export function showPartial(date: string, locale?: string): string {
  if (!isPartialISO(date)) return date;
  const [y, m, d] = date.split('-').map(Number);
  if (!m) return String(y);
  return new Date(Date.UTC(y, m - 1, d || 1)).toLocaleDateString(locale, { timeZone: 'UTC', year: 'numeric', month: 'long', ...(d ? { day: 'numeric' } : {}) });
}
