/**
 * Scoring for the reader test set (scripts/reader-bench-selftest.ts). A reader's output is turned into
 * records ({kind, name, fields}); each case lists the records a careful person would copy out.
 *
 * - A record MATCHES a wanted one when the kind is the same and the name is the same after
 *   normalizing (case, spaces, punctuation), or is one of the wanted record's aliases. One to one.
 * - precision = matched / records the reader produced   (are the rows it pulled right?)
 * - recall    = matched / records wanted               (did it find the right rows?)
 * - value     = matched records whose every stated field is exact / matched
 *               (value, unit, flag, date, and range where the case states one; '' means "must be empty")
 * Synthetic data only.
 */
export type Kind = 'lab' | 'vital' | 'med' | 'condition' | 'allergy' | 'vaccine' | 'procedure' | 'none' | 'bottle' | 'other';
export type Rec = { kind: Kind; name: string; fields: Record<string, string | undefined> };
/**
 * aiOnly: only an AI reader is expected to find it (no rule reads "I take metformin…").
 * optional: right if found (not an extra), not a miss if left out (a doctor named in passing).
 */
export type Want = { kind: Kind; name: string; aliases?: string[]; fields: Record<string, string>; aiOnly?: boolean; optional?: boolean };

export const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9%+]+/g, ' ')
    .trim();

const FLAG: Record<string, string> = { h: 'H', hh: 'H', high: 'H', 'critical high': 'H', ch: 'H', l: 'L', ll: 'L', low: 'L', 'critical low': 'L', cl: 'L', a: 'A', aa: 'A', abnormal: 'A', abn: 'A', '': '' };
export function normField(key: string, v: string | undefined): string {
  const t = String(v ?? '')
    .trim()
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ');
  if (key === 'flag') return FLAG[t.toLowerCase()] ?? t.toUpperCase();
  // "< 0.5" = "<0.5", "135 - 145" = "135-145", "x10E3/uL" = "x10e3/ul".
  return t
    .replace(/\s*([-/<>=])\s*/g, '$1')
    .replace(/,(?=\d{3}\b)/g, '')
    .toLowerCase();
}

export type Miss = { kase: string; what: 'missed' | 'extra' | 'wrong'; name: string; detail?: string };
export type Score = { cases: number; produced: number; wanted: number; matched: number; exact: number; misses: Miss[] };

export const emptyScore = (): Score => ({ cases: 0, produced: 0, wanted: 0, matched: 0, exact: 0, misses: [] });

/** Score one case's output against what it should be, adding to `s`. */
export function scoreCase(s: Score, kase: string, got: Rec[], want: Want[]): void {
  s.cases++;
  s.produced += got.length;
  const used = new Set<number>();
  for (const w of want) {
    const names = [w.name, ...(w.aliases ?? [])].map(normName);
    // Same name: prefer the record whose stated fields all match (a test on two dates is two rows).
    const same = (g: Rec, k: number) => !used.has(k) && g.kind === w.kind && names.includes(normName(g.name));
    const exactly = (g: Rec) => Object.keys(w.fields).every((f) => normField(f, g.fields[f]) === normField(f, w.fields[f]));
    let i = got.findIndex((g, k) => same(g, k) && exactly(g));
    if (i < 0) i = got.findIndex(same);
    if (i < 0 && w.optional) continue;
    s.wanted++;
    if (i < 0) {
      s.misses.push({ kase, what: 'missed', name: `${w.kind} ${w.name}`, detail: fmt(w.fields) });
      continue;
    }
    used.add(i);
    s.matched++;
    const bad = Object.keys(w.fields).filter((k) => normField(k, got[i].fields[k]) !== normField(k, w.fields[k]));
    if (!bad.length) s.exact++;
    else s.misses.push({ kase, what: 'wrong', name: `${w.kind} ${w.name}`, detail: bad.map((k) => `${k}: got "${got[i].fields[k] ?? ''}" want "${w.fields[k]}"`).join('; ') });
  }
  got.forEach((g, k) => {
    if (!used.has(k)) s.misses.push({ kase, what: 'extra', name: `${g.kind} ${g.name}`, detail: fmt(g.fields) });
  });
}

const fmt = (f: Record<string, string | undefined>) =>
  Object.entries(f)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');

export const ratio = (a: number, b: number) => (b ? a / b : 1);
export const metrics = (s: Score) => ({ precision: ratio(s.matched, s.produced), recall: ratio(s.matched, s.wanted), value: ratio(s.exact, s.matched) });
