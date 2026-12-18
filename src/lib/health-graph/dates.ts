/**
 * The day a passage is about, from its words (graph-db-v3.md §11 B1).
 *
 * Lab reports and visit notes print the date of birth first ("DOB: 05/06/1972"), so "the first date written"
 * dated those passages 1972. Now:
 *  - a date right after a label that is never the day of care (date of birth, printed, expires…) is skipped;
 *  - a date after a label that is the day of care (collected, drawn, date of service, visit date…) wins, in the
 *    order of CARE_LABELS;
 *  - otherwise the first other date;
 *  - a date equal to the person's birth date, or before it, is never a passage's day.
 * English, Spanish and Haitian Creole labels.
 */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Labels whose date is never the day of the passage. */
const SKIP_LABELS = [
  'date of birth',
  'birth date',
  'birthdate',
  'd\\.?\\s?o\\.?\\s?b\\.?',
  'born',
  'fecha de nacimiento',
  'f\\.? ?nac\\.?',
  'fn',
  'dat nesans',
  'dat ou fet',
  'page printed',
  'printed(?: on)?',
  'print date',
  'expires?(?: on)?',
  'expiration(?: date)?',
  'exp\\.?',
  'valid (?:through|thru|until)',
  'vence',
  'fecha de vencimiento',
];
/** Labels whose date is the day of care, best first. */
const CARE_LABELS = [
  'collected(?: on| date)?',
  'collection date',
  'date collected',
  'drawn(?: on)?',
  'specimen(?: collected| date)?',
  'visit date',
  'date of visit',
  'date of service',
  'service date',
  'dos',
  'seen on',
  'encounter(?: date)?',
  'admit(?:ted)?(?: on| date)?',
  'fecha de (?:la )?(?:visita|toma|recoleccion|recolección|servicio)',
  'dat vizit',
  'reported(?: on)?',
  'resulted(?: on)?',
  'report date',
  'fecha del informe',
];
const SKIP_RE = new RegExp(`\\b(?:${SKIP_LABELS.join('|')})\\s*[:#-]?\\s*$`, 'i');
const CARE_RES = CARE_LABELS.map((l) => new RegExp(`\\b(?:${l})\\s*[:#-]?\\s*$`, 'i'));

/** Every day written in a text, in order, with where it starts: 06/15/2022, 2022-06-15, 15 Jun 2022, June 15, 2022, Jun 2022. */
export function daysIn(text: string): { at: number; day: string }[] {
  const pad = (n: number | string) => String(n).padStart(2, '0');
  const mon = (m: string) => MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
  const found: { at: number; day: string }[] = [];
  const add = (i: number, y: string, m: number, dd?: string) => {
    if (m >= 1 && m <= 12 && +y >= 1900 && +y <= 2100 && (!dd || (+dd >= 1 && +dd <= 31))) found.push({ at: i, day: dd ? `${y}-${pad(m)}-${pad(dd)}` : `${y}-${pad(m)}` });
  };
  const M = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) add(m.index!, m[3], +m[1], m[2]);
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(m.index!, m[1], +m[2], m[3]);
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2}) ${M} (\\d{4})\\b`, 'gi'))) add(m.index!, m[3], mon(m[2]), m[1]);
  for (const m of text.matchAll(new RegExp(`\\b${M} (\\d{1,2}),? (\\d{4})\\b`, 'gi'))) add(m.index!, m[3], mon(m[1]), m[2]);
  for (const m of text.matchAll(new RegExp(`\\b${M} (\\d{4})\\b`, 'gi'))) add(m.index!, m[2], mon(m[1]));
  found.sort((a, b) => a.at - b.at);
  // A month-year inside a full date ("June 15, 2022" also matches "June … 2022"?) is the same place: keep the first at each spot.
  return found.filter((x, i) => i === 0 || x.at !== found[i - 1].at);
}

/** The words just before a date, on its own line (where its label is). */
const labelBefore = (text: string, at: number) => {
  const line = text.lastIndexOf('\n', at - 1) + 1;
  return text.slice(Math.max(line, at - 48), at);
};

/**
 * The day a text is about: a day-of-care label first, else the first date not after a skip label; never the
 * person's birth date or a day before it. Null when none.
 */
export function dayIn(text: string, o: { birth?: string | null } = {}): string | null {
  const all = daysIn(text);
  const birth = o.birth ? o.birth.slice(0, 10) : null;
  const ok = all.filter((x) => {
    if (birth && (x.day === birth || x.day < birth.slice(0, x.day.length))) return false;
    // Before 1950 is a birth year, not a day of care, unless it says so (kept as before: 1950 and later).
    if (+x.day.slice(0, 4) < 1950) return false;
    return !SKIP_RE.test(labelBefore(text, x.at));
  });
  for (const re of CARE_RES) {
    const hit = ok.find((x) => re.test(labelBefore(text, x.at)));
    if (hit) return hit.day;
  }
  return ok[0]?.day ?? null;
}

/** The first day written in a text, with no labels considered (the old rule; kept for comparison in tests). */
export function firstDayIn(text: string): string | null {
  const d = daysIn(text).find((x) => +x.day.slice(0, 4) >= 1950);
  return d?.day ?? null;
}
