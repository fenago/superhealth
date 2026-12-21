/**
 * Two "answer tools" for the AI (sensor-tools.ts check_result_range and find_in_records). They answer in code what a small
 * model gets wrong when it works it out itself: whether a result is inside the report's range, and whether something
 * is in the person's records at all. Measured on the sealed set (docs/v2/on-device-model.md): round 2 made 10 wrong
 * range calls and 8 wrong "is it listed" answers, and missed every question whose record was not in its prompt.
 *
 * Pure: no imports from the app's storage, so the self-test (scripts/record-tools-selftest.ts) runs anywhere.
 * The tool wrappers load the rows and pass them in.
 */
import { allergyClash } from '@/lib/allergy-check';
import { labStatus } from '@/lib/health-graph/facts';
import { BRANDS, genericName, sameAs } from '@/lib/kb/vocab';

export type RangeRow = {
  test_key: string;
  name?: string | null;
  loinc?: string | null;
  value: number | null;
  value_text?: string | null;
  unit?: string | null;
  ref_low?: number | null;
  ref_high?: number | null;
  ref_text?: string | null;
  flag?: string | null;
  interpretation?: string | null;
  observed_on?: string | null;
  status?: string;
  sensitive?: number;
};
export type CondRow = { label: string; code?: string | null; clinical_status?: string | null; resolved_on?: string | null; relative?: string | null; since?: string | null; status?: string; sensitive?: number };
export type AllergyRow = { substance: string; reaction?: string | null; severity?: string | null; status?: string };
export type MedRow = {
  raw_text: string;
  display?: string | null;
  dose_text?: string | null;
  sig?: string | null;
  started_on?: string | null;
  stopped_on?: string | null;
  taking?: string | null;
  stop_reason?: string | null;
  reason?: string | null;
  status?: string;
  sensitive?: number;
};
export type Records = { labs: RangeRow[]; conditions: CondRow[]; allergies: AllergyRow[]; medicines: MedRow[] };
export type RecordKind = 'allergy' | 'condition' | 'medicine' | 'lab';

/** What a tool gives the AI: found or not, a sentence to use, and details. */
export type RangeAnswer = {
  found: boolean;
  answer: string;
  test?: string;
  value?: number | string | null;
  unit?: string;
  date?: string;
  range?: string;
  position?: 'above' | 'below' | 'inside' | 'no range to compare';
  lab_flag?: string;
  previous?: { value: number | string | null | undefined; date: string | null | undefined };
  rule?: string;
};
export type RecordAnswer = { found: boolean; answer: string; taking_now?: boolean; unconfirmed?: true; result?: RangeAnswer };

const HIDDEN_NOTE = 'Some private results are not shared with a cloud AI, so they were not searched.';

/** Lower case, punctuation to spaces, single spaces. */
export const norm = (s: string | null | undefined) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9%.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const STOP = new Set(['my', 'the', 'a', 'an', 'of', 'level', 'levels', 'test', 'result', 'results', 'blood', 'mg', 'tablet', 'tab', 'cap', 'capsule']);
const words = (s: string) => norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w));

/**
 * Does the asked name match this record's names? Whole-word containment either way, so "metformin" matches
 * "Metformin HCl 500 mg" and "vitamin d" matches "Vitamin D, 25-Hydroxy", but "hemoglobin" alone does not match
 * "Hemoglobin A1c" (A1c is its own test). Extra names (catalog aliases) count too.
 */
export function nameMatches(asked: string, names: readonly (string | null | undefined)[]): boolean {
  const q = words(asked);
  if (!q.length) return false;
  for (const raw of names) {
    const n = norm(raw);
    if (!n) continue;
    if (n === norm(asked)) return true;
    const w = new Set(words(n));
    if (!w.size) continue;
    // every asked word is in the record name, and the record name has no extra "kind" word the question lacks
    if (q.every((x) => w.has(x))) {
      const extra = [...w].filter((x) => !q.includes(x));
      if (!extra.some((x) => /^(a1c|ldl|hdl|free|total|direct|ratio|urine|serum)$/.test(x))) return true;
    }
    if ([...w].every((x) => q.includes(x))) return true;
  }
  return false;
}

const usable = <T extends { status?: string; sensitive?: number }>(rows: readonly T[], hide: boolean) => {
  const live = rows.filter((r) => r.status !== 'rejected');
  const shown = hide ? live.filter((r) => !r.sensitive) : live;
  return { shown, hid: shown.length < live.length };
};

/**
 * The newest saved result for a test and where it sits against the range printed on the report, said in code.
 * `aliases` are extra names for the test (catalog name and aliases), so "A1c" finds "Hemoglobin A1c".
 */
export function checkResultRange(test: string, labs: readonly RangeRow[], o: { aliases?: readonly string[]; hide?: boolean } = {}): RangeAnswer {
  const { shown, hid } = usable(labs, !!o.hide);
  const asked = [test, ...(o.aliases ?? [])];
  const hits = shown
    .filter((r) => asked.some((a) => nameMatches(a, [r.name, r.test_key, r.loinc])) || (!!r.loinc && norm(r.loinc) === norm(test)))
    .sort((a, b) => String(b.observed_on ?? '').localeCompare(String(a.observed_on ?? '')));
  if (!hits.length)
    return { found: false, answer: `No ${test} result is in their saved records${hid ? ` (${HIDDEN_NOTE})` : ''}. Say that plainly; do not guess a value.` };
  const r = hits[0];
  const name = r.name || r.test_key;
  const numeric = r.value != null && !Number.isNaN(Number(r.value));
  const said = numeric ? labStatus(r.ref_text ? `report's range ${r.ref_text}` : name, Number(r.value), r.ref_low, r.ref_high) : '';
  const where: RangeAnswer['position'] = /^ABOVE/.test(said) ? 'above' : /^BELOW/.test(said) ? 'below' : /^INSIDE/.test(said) ? 'inside' : 'no range to compare';
  const prev = hits.find((h, i) => i > 0 && h.observed_on !== r.observed_on);
  const move = numeric && prev ? trend(name, Number(r.value), prev) : '';
  return {
    found: true,
    test: name,
    value: numeric ? Number(r.value) : (r.value_text ?? null),
    unit: r.unit ?? undefined,
    date: r.observed_on ?? 'date not saved',
    range: r.ref_text ?? (r.ref_low != null || r.ref_high != null ? `${r.ref_low ?? ''}-${r.ref_high ?? ''}` : 'no range on the report'),
    position: where,
    answer: (numeric
      ? said
        ? `${name} ${r.value}${r.unit ? ` ${r.unit}` : ''} on ${r.observed_on ?? 'an unsaved date'}: ${said}.`
        : `${name} ${r.value}${r.unit ? ` ${r.unit}` : ''}: their report gives no range, so do not call it high, low or normal.`
      : `${name}: ${r.value_text ?? 'no value'}${r.interpretation ? ` (${r.interpretation} on the report)` : r.flag ? ` (flag ${r.flag})` : ''}.`) + (move ? ` ${move}` : ''),
    ...(r.flag ? { lab_flag: r.flag } : {}),
    ...(prev ? { previous: { value: prev.value ?? prev.value_text, date: prev.observed_on } } : {}),
    rule: 'Use this position as given. It compares against the range printed on their report, not a general range.',
  };
}

/** Tests where a higher number is better, and where a lower one is: the direction a small model got backwards. */
const HIGHER_BETTER = /\b(egfr|gfr|glomerular|hdl)\b/i;
const LOWER_BETTER = /\b(a1c|ldl|triglycerides?|cholesterol|creatinine|psa|crp|uacr|albumin.?creatinine)\b/i;

/** "Down from 83 on 2026-05-02. For eGFR a higher number is better, so this change is in the wrong direction." Said in code. */
export function trend(name: string, now: number, prev: { value: number | null; observed_on?: string | null }): string {
  const was = Number(prev.value);
  if (prev.value == null || Number.isNaN(was)) return '';
  const when = prev.observed_on ? ` on ${prev.observed_on}` : '';
  if (now === was) return `Same as the one before${when} (${was}).`;
  const up = now > was;
  const head = `${up ? 'Up' : 'Down'} from ${was}${when}.`;
  // Total cholesterol is not "HDL": test the HDL rule first.
  const better = HIGHER_BETTER.test(name) ? up : !/\bhdl\b/i.test(name) && LOWER_BETTER.test(name) ? !up : null;
  if (better === null) return `${head} Say only that it went ${up ? 'up' : 'down'}; do not call the change better or worse.`;
  return `${head} For ${name} a ${HIGHER_BETTER.test(name) ? 'higher' : 'lower'} number is better, so this change is ${better ? 'in the right direction, an improvement' : 'in the wrong direction, not an improvement'}. Say it that way, together with where it sits against the range.`;
}

export type ShotRow = { name: string; given_on?: string | null; done_on?: string | null; status?: string };
type ShotRule = { re: RegExp; label: string; years?: number; season?: true; doses?: number };
/** Which saved shot or test answers a recommended item, and how long one lasts. Unknown items are left as they are. */
const SHOT_RULES: ShotRule[] = [
  { re: /\b(flu|influenza)\b/i, label: 'flu shot', season: true },
  { re: /\b(shingles|zoster|shingrix)\b/i, label: 'shingles vaccine', doses: 2 },
  { re: /\b(pneumo\w*|pcv\d*|ppsv\d*|prevnar)\b/i, label: 'pneumonia vaccine' },
  { re: /\b(tdap|tetanus|td)\b/i, label: 'tetanus shot', years: 10 },
  { re: /\b(covid|sars.?cov)/i, label: 'COVID-19 shot', years: 1 },
  { re: /\b(rsv)\b/i, label: 'RSV vaccine' },
  { re: /\b(hepatitis b|hep b)\b/i, label: 'hepatitis B vaccine' },
  { re: /\b(hpv)\b/i, label: 'HPV vaccine' },
  { re: /\bcolonoscop/i, label: 'colonoscopy', years: 10 },
  { re: /\b(fit|fecal|stool|cologuard)\b/i, label: 'stool test for colon cancer', years: 1 },
  { re: /\bmammogra/i, label: 'mammogram', years: 2 },
];
const COLON = /\b(colon|colorectal)\b/i;

/**
 * Recommended shots and screenings, each marked with what the records show: done this flu season, done within its
 * interval, or on record but old. The model called flu and shingles "due" when the records showed them given.
 * `today` is YYYY-MM-DD.
 */
export function markDone<T extends { title: string }>(items: readonly T[], rows: readonly ShotRow[], today: string): (T & { inRecords?: string; doneAs?: string })[] {
  const live = rows.filter((r) => r.status !== 'rejected');
  const yr = Number(today.slice(0, 4));
  // A flu season starts in August: from then the season is this year's, before then last year's.
  const seasonStart = `${today.slice(5) >= '08-01' ? yr : yr - 1}-08-01`;
  return items.map((it) => {
    const found = SHOT_RULES.find((x) => x.re.test(it.title)) ?? (COLON.test(it.title) ? { re: /\b(colonoscop\w*|fit|fecal|stool|cologuard)\b/i, label: 'colon cancer screening' } : null);
    if (!found) return it;
    let rule: ShotRule = found;
    const hits = live
      .map((r) => ({ name: r.name, on: r.given_on ?? r.done_on ?? '' }))
      .filter((r) => rule.re.test(r.name))
      .sort((a, b) => b.on.localeCompare(a.on));
    if (!hits.length) return { ...it, inRecords: 'No date in their records.' };
    const last = hits[0];
    // "Colon cancer screening" lasts as long as the test that was done: 10 years for a colonoscopy, 1 for a stool test.
    if (!rule.years && !rule.season && !rule.doses && COLON.test(it.title)) rule = SHOT_RULES.find((x) => x.years && x.re.test(last.name)) ?? rule;
    if (!last.on) return { ...it, inRecords: `In their records (${last.name}), no date saved. Do not call it due; suggest checking the date.` };
    let says: string;
    if (rule.season) says = last.on >= seasonStart ? `DONE this flu season, on ${last.on}. Not due.` : `Last one on ${last.on}, before this season: this season's shot is due.`;
    else if (rule.doses) says = hits.length >= rule.doses ? `DONE: ${hits.length} doses in their records, the last on ${last.on}. Not due.` : `1 dose in their records, on ${last.on}. The second dose may be due: suggest asking.`;
    else if (rule.years) {
      const until = `${Number(last.on.slice(0, 4)) + rule.years}${last.on.slice(4)}`;
      says = until > today ? `DONE on ${last.on}. Not due again until about ${until.slice(0, 7)}.` : `Last one on ${last.on}, more than ${rule.years} year${rule.years > 1 ? 's' : ''} ago: it may be due again.`;
    } else says = `DONE on ${last.on} (${last.name}). Not due unless their doctor says so.`;
    return { ...it, inRecords: says, ...(says.startsWith('DONE') ? { doneAs: COLON.test(it.title) ? 'colon cancer screening' : rule.label } : {}) };
  });
}

/** One opening sentence from the marked list, for the model to start with: "Your records show your flu shot and shingles vaccine are done." */
export function shotsHeadline(marked: readonly { title?: string; doneAs?: string }[]): string {
  const done = [...new Set(marked.map((x) => x.doneAs).filter((x): x is string => !!x))];
  const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const left = marked.length - marked.filter((x) => x.doneAs).length;
  if (!done.length) return left ? 'Your records do not show any of these yet.' : '';
  return `Your records show your ${list(done)} ${done.length > 1 ? 'are' : 'is'} done.${left ? ' Here is what may still be due for your age.' : ''}`;
}

/** Words in a "same meaning" group that are too wide to be the condition itself ("blood pressure" is not high blood pressure). */
const TOO_WIDE = new Set(['blood pressure', 'bp', 'presion', 'tansyon', 'sugar', 'blood sugar', 'azucar', 'sik', 'sik nan san', 'glucose', 'glucosa', 'lipid', 'lipids', 'kidney', 'kidneys', 'renal', 'rinon', 'rinones', 'ren', 'egfr', 'thyroid', 'tiroides', 'tiwoyid', 'tsh', 'heart', 'cardiac', 'corazon', 'ke', 'weight', 'peso']);

/** Other names for what was asked: "high blood pressure" is hypertension, Lipitor is atorvastatin (and the other way). */
export function otherNames(kind: RecordKind, name: string): string[] {
  if (kind === 'condition') return sameAs(name).filter((w) => !TOO_WIDE.has(w) && w !== norm(name));
  if (kind === 'lab') return [];
  const g = genericName(name);
  if (!g) return [];
  return [...new Set([g, ...Object.keys(BRANDS).filter((b) => BRANDS[b] === g)])].filter((w) => w !== norm(name));
}

const ended = (m: MedRow) => !!m.stopped_on || m.taking === 'no' || m.taking === 'never_started';

/** Is this allergy, condition, medicine or lab in the person's records? Yes with the details, or a plain no. */
export function findInRecords(kind: RecordKind, name: string, rec: Records, o: { aliases?: readonly string[]; hide?: boolean } = {}): RecordAnswer {
  const asked = [name, ...(o.aliases ?? []), ...otherNames(kind, name)];
  const any = (names: (string | null | undefined)[]) => asked.some((a) => nameMatches(a, names));
  /** `have` is what the records do list, so a name said another way is still seen. */
  const notFound = (what: string, hid: boolean, have = ''): RecordAnswer => ({
    found: false,
    answer: `${what} is not in their saved records${hid ? ` (${HIDDEN_NOTE})` : ''}.${have ? ` ${have}` : ''} Say so plainly ("I don't see ${name} in your records"); do not guess, and suggest they add it if it is missing.`,
  });

  if (kind === 'allergy') {
    const { shown, hid } = usable(rec.allergies, false);
    const hits = shown.filter((a) => any([a.substance]));
    if (!hits.length) {
      const list = shown.map((a) => `${a.substance}${a.reaction ? ` (${a.reaction})` : ''}`).join('; ');
      // Asked about amoxicillin with penicillin on the list: the same family, never a plain "no".
      const kin = allergyClash(`can i take ${name}`, shown);
      if (kin.length)
        return {
          found: true,
          answer: `${name} itself is not listed, but their records list an allergy to ${kin.map((k) => `${k.substance}${k.reaction ? ` (${k.reaction})` : ''}`).join('; ')}, and ${name} is in the same family. Say that first, and to ask a pharmacist or doctor before taking it.`,
        };
      return notFound(`An allergy to ${name}`, hid, list ? `Allergies that are on record: ${list}. The app found no family link between ${name} and those, so do not say they are related.` : 'No allergies are saved at all, which does not mean they have none.');
    }
    return {
      found: true,
      answer: `Yes: their records list an allergy to ${hits.map((a) => `${a.substance}${a.reaction ? ` (reaction: ${a.reaction})` : ''}${a.severity && a.severity !== 'unknown' ? `, ${a.severity}` : ''}`).join('; ')}.`,
      unconfirmed: hits.some((a) => a.status === 'suggested') || undefined,
    };
  }
  if (kind === 'condition') {
    const { shown, hid } = usable(rec.conditions, !!o.hide);
    // "High blood pressure" must not match "High eye pressure": blood counts here.
    const blood = (s: string) => /\bblood\b/.test(norm(s));
    const hits = shown.filter((c) => asked.some((a) => nameMatches(a, [c.label, c.code]) && (!blood(a) || blood(c.label))));
    const own = hits.filter((c) => !c.relative);
    const family = hits.filter((c) => !!c.relative);
    if (!own.length) {
      const fam = family.length ? ` Their family history lists it for: ${family.map((c) => c.relative).join(', ')} (that is a relative's condition, not theirs).` : '';
      const mine = shown.filter((c) => !c.relative).map((c) => c.label);
      const no = notFound(name, hid, mine.length ? `Conditions that are on record: ${mine.slice(0, 12).join('; ')}${mine.length > 12 ? `, and ${mine.length - 12} more` : ''}.` : '');
      return { ...no, answer: no.answer + fam };
    }
    const c = own[0];
    const past = /resolved|inactive|remission/i.test(String(c.clinical_status ?? '')) || !!c.resolved_on;
    const maybe = /suspected|provisional/i.test(String(c.clinical_status ?? ''));
    return {
      found: true,
      answer: `${past ? 'In the past' : maybe ? 'Possibly (marked as suspected, not confirmed)' : 'Yes'}: their records list ${c.label}${c.since ? ` since ${c.since}` : ''}${past && c.resolved_on ? `, resolved ${c.resolved_on}` : ''}.`,
      unconfirmed: c.status === 'suggested' || undefined,
    };
  }
  if (kind === 'medicine') {
    const { shown, hid } = usable(rec.medicines, !!o.hide);
    const hits = shown.filter((m) => any([m.raw_text, m.display]));
    if (!hits.length) return notFound(name, hid);
    const now = hits.filter((m) => !ended(m));
    const before = hits.filter(ended);
    const line = (m: MedRow) => `${m.display || m.raw_text}${m.dose_text || m.sig ? ` (${m.dose_text || m.sig})` : ''}${m.reason ? `, for ${m.reason}` : ''}`;
    return {
      found: true,
      taking_now: now.length > 0,
      answer: now.length
        ? `Yes, taking now: ${now.map(line).join('; ')}.`
        : `Not now: their records show they stopped ${before.map((m) => `${line(m)}${m.stopped_on ? ` on ${m.stopped_on}` : ''}${m.stop_reason ? ` (${m.stop_reason})` : ''}`).join('; ')}.`,
      unconfirmed: hits.some((m) => m.status === 'suggested') || undefined,
    };
  }
  const r = checkResultRange(name, rec.labs, o);
  return r.found ? { found: true, answer: r.answer, result: r } : notFound(`A ${name} result`, false);
}
