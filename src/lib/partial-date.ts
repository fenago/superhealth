/**
 * Clinical dates are partial ISO text (docs/schema-edge-cases.md §18): YYYY, YYYY-MM or YYYY-MM-DD.
 * They sort correctly as text and the length says how precise they are. Every writer uses
 * partialDate(); the schema self-test checks the rules. Pure (no app imports).
 *
 * Relative words are resolved against when they were said, not when they are read: "last July" said
 * on 2026-12-13 is 2026-07. The original words stay in provenance.quote. Vague phrases ("when I was
 * a kid") give null: no made-up dates.
 */
const PARTIAL = /^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/;

/** True for YYYY, YYYY-MM or YYYY-MM-DD with a real month and day. */
export function isPartialISO(s: unknown): boolean {
  const m = PARTIAL.exec(String(s ?? ''));
  if (!m) return false;
  if (!m[3]) return true;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCDate() === +m[3];
}

const MONTHS: Record<string, number> = {};
[
  ['january jan enero ene janvye', 1],
  ['february feb febrero fevriye', 2],
  ['march mar marzo mas', 3],
  ['april apr abril avril', 4],
  ['may mayo me', 5],
  ['june jun junio jen', 6],
  ['july jul julio jiyè jiye', 7],
  ['august aug agosto out', 8],
  ['september sep sept septiembre septanm', 9],
  ['october oct octubre oktòb oktob', 10],
  ['november nov noviembre novanm', 11],
  ['december dec diciembre dic desanm', 12],
].forEach(([w, n]) => String(w).split(' ').forEach((x) => (MONTHS[x] = n as number)));

const pad = (n: number) => String(n).padStart(2, '0');
const ym = (y: number, m: number) => `${y}-${pad(m)}`;

/**
 * Words or a typed date → partial ISO, or null when it can't be told. `saidAt` is when the person
 * said or wrote it (default: now).
 */
export function partialDate(input: unknown, saidAt: Date = new Date()): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (isPartialISO(raw)) return raw;
  const s = raw.toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  const Y = saidAt.getFullYear();
  const M = saidAt.getMonth() + 1;
  // 2024-3-5, 2024/03/05
  let m = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/.exec(s);
  if (m) return check(m[3] ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : ym(+m[1], +m[2]));
  // 3/5/2024 (US order), 3/2024
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return check(`${m[3]}-${pad(+m[1])}-${pad(+m[2])}`);
  m = /^(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return check(ym(+m[2], +m[1]));
  // Bare 4-digit year anywhere: "around 2015", "in 2019"
  // "March 2019", "March 5, 2019", "5 de marzo de 2019"
  const words = s.split(' ');
  const mi = words.findIndex((w) => MONTHS[w] != null);
  const year = /\b(19|20)\d{2}\b/.exec(s)?.[0];
  if (mi >= 0) {
    const mon = MONTHS[words[mi]];
    const day = words.map((w) => /^(\d{1,2})(st|nd|rd|th)?$/.exec(w)?.[1]).find(Boolean);
    if (year) return check(day ? `${year}-${pad(mon)}-${pad(+day)}` : ym(+year, mon));
    // "last July" / "in July": the most recent July not after when it was said.
    if (/\b(last|pasado|pase|dènye)\b/.test(s) || words.length <= 2) return ym(mon <= M ? Y : Y - 1, mon);
    return null;
  }
  if (year) return year;
  if (/^(today|hoy|jodi a)$/.test(s)) return iso(saidAt);
  if (/^(yesterday|ayer|yè)$/.test(s)) return iso(new Date(saidAt.getTime() - 86_400_000));
  if (/^last (month|mes)$|^el mes pasado$/.test(s)) return ym(M === 1 ? Y - 1 : Y, M === 1 ? 12 : M - 1);
  if (/^this (month)$|^este mes$/.test(s)) return ym(Y, M);
  if (/^last year$|^el año pasado$|^ane pase$/.test(s)) return String(Y - 1);
  if (/^this year$|^este año$/.test(s)) return String(Y);
  m = /^(\d+) (years?|años?|ane) ago$|^hace (\d+) años?$/.exec(s);
  if (m) return String(Y - +(m[1] ?? m[3]));
  return null;
}

const check = (s: string) => (isPartialISO(s) ? s : null);
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** First and last day a partial date can mean: '2024-03' → 2024-03-01 to 2024-03-31. Null when it isn't a date. */
export function partialRange(date: string | null | undefined): { from: string; to: string } | null {
  if (!isPartialISO(date)) return null;
  const [y, m, d] = String(date).split('-').map(Number);
  if (d) return { from: date!, to: date! };
  if (m) return { from: `${date}-01`, to: `${date}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}` };
  return { from: `${date}-01-01`, to: `${date}-12-31` };
}

/** A date for a clinical column: partial ISO when it can be read, else the words as given (nothing is lost). */
export const clinicalDate = (input: unknown, saidAt?: Date): string | null => {
  const raw = String(input ?? '').trim();
  return raw ? (partialDate(raw, saidAt) ?? raw) : null;
};
