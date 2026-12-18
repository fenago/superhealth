/**
 * Keeping the graph trustworthy (docs/architecture/graph-core.md §0d): the habits a real graph
 * database has, done on the phone over one person's SQLite rows.
 *
 * 1. Link rules: each link type may only join certain kinds ("prescribed by" goes to a doctor or
 *    clinic, "filled at" to a pharmacy). Stored links that break a rule are not walked.
 * 2. Standard codes: LOINC for lab tests, RxNorm for medicines, NPI for doctors and pharmacies.
 *    The same thing is matched by code first, then by name.
 * 3. Same thing twice (entity resolution): duplicates get a "same as" link, so the walk sees one thing,
 *    and the graph doctor lists them for the person to merge.
 * 4. Time on links: a link has a valid-until (a doctor you stopped seeing, a medicine you stopped).
 *    Ended links still count, but less, and say so.
 * 5. The graph doctor: links to missing records, links that break the rules, duplicates, impossible
 *    values and stale facts. Safe fixes (a link the app made that points at nothing) are made at once;
 *    everything else is listed for the person.
 *
 * Pure: runs on the phone (graph.ts graphCheck) and in scripts/graph-integrity-selftest.ts.
 */
import { CATALOG_LOINC } from '@/lib/lab-words-core';
import { matchTest, testById, LAB_TESTS } from '@/data/lab-catalog';
import { staleNoDoctor } from '@/lib/stale-facts';
import { isHrv } from '@/lib/camera-estimates';
import { APPROVED_REF, FK_LINKS, nameWords, type Edge } from '@/lib/graph/links';
import type { Point, Row, Snapshot } from '@/lib/graph/points';

// ---------- 1. link rules ----------

type Kinds = readonly string[] | '*';
const CARE = ['doctor', 'clinic', 'lab', 'pharmacy'] as const;
const DOCTORISH = ['doctor', 'clinic'] as const;
const NOTE_LIKE = ['document', 'chat_summary', 'fact', 'visit_summary', 'visit', 'order', 'lab_report'] as const;

/** For each link type: the kinds allowed at its start (a) and end (b). '*' = any kind. */
export const LINK_RULES: Record<string, { a: Kinds; b: Kinds }> = {
  // Database links (FK_LINKS) and text links.
  'prescribed by': { a: ['medicine', 'supplement'], b: DOCTORISH },
  'written by': { a: ['prescription'], b: DOCTORISH },
  'filled at': { a: ['medicine', 'supplement', 'prescription'], b: ['pharmacy', 'clinic'] },
  'price of': { a: ['price'], b: ['medicine', 'supplement'] },
  'prescription for': { a: ['prescription'], b: ['medicine', 'supplement'] },
  with: { a: ['visit', 'visit_summary'], b: CARE },
  'summary of': { a: ['visit_summary'], b: ['visit'] },
  'tested at': { a: ['lab_result', 'lab_report'], b: ['lab', 'clinic', 'doctor'] },
  'in report': { a: ['lab_result'], b: ['lab_report'] },
  'ordered by': { a: ['order', 'lab_report'], b: DOCTORISH },
  'sent to': { a: ['order'], b: CARE },
  'from visit': { a: ['order', 'procedure', 'vital'], b: ['visit_summary', 'visit'] },
  'done by': { a: ['procedure'], b: DOCTORISH },
  'given at': { a: ['vaccine'], b: ['pharmacy', 'clinic'] },
  fulfils: { a: ['visit', 'lab_report'], b: ['order'] },
  corrects: { a: ['lab_result'], b: ['lab_result'] },
  'family member': { a: ['condition', 'family_history'], b: ['person'] },
  'covered by': { a: ['person'], b: ['coverage'] },
  tracks: { a: ['series', 'vital'], b: ['condition', 'symptom'] },
  'billed by': { a: ['bill'], b: CARE },
  'for visit': { a: ['bill'], b: ['visit'] },
  'under coverage': { a: ['bill'], b: ['coverage'] },
  'card photo': { a: ['coverage'], b: ['document'] },
  'came from': { a: '*', b: ['document'] },
  // Rule links.
  'earlier result': { a: ['lab_result'], b: ['lab_result'] },
  'doses of': { a: ['series'], b: ['medicine', 'supplement'] },
  about: { a: '*', b: ['approved'] },
  'can use': { a: ['person'], b: ['approved'] },
  // Stored links (people and the builder).
  // 'vital': a measurement taken for something, e.g. a wound's size (mm²) for that skin spot (depth checks).
  for: { a: ['medicine', 'supplement', 'prescription', 'order', 'procedure', 'bill', 'vaccine', 'lab_result', 'visit', 'visit_summary', 'vital'], b: ['condition', 'symptom', 'visit', 'visit_summary', 'order'] },
  mentions: { a: NOTE_LIKE, b: '*' },
  'same as': { a: '*', b: '*' }, // and both ends the same kind (checked below)
  // Reasons (REASON_LINKS): a visit, a test or a referral for a condition or symptom, in the person's words.
  'visit for': { a: ['visit', 'visit_summary', 'procedure'], b: ['condition', 'symptom'] },
  'test for': { a: ['lab_result', 'lab_report', 'order'], b: ['condition', 'symptom'] },
  'referral for': { a: ['order'], b: ['condition', 'symptom'] },
  'follow up for': { a: ['visit', 'order', 'lab_result', 'procedure', 'visit_summary'], b: ['visit', 'visit_summary', 'condition', 'symptom', 'lab_result', 'order', 'procedure'] },
};
const MEDS: readonly string[] = ['medicine', 'supplement'];
const CARE_K: readonly string[] = CARE;
const SAME_FAMILY = (a: string, b: string) => a === b || (MEDS.includes(a) && MEDS.includes(b)) || (CARE_K.includes(a) && CARE_K.includes(b));

/** Does a link of this type fit the kinds at its two ends? Unknown link types never fit. */
export function linkFits(rel: string, aKind: string, bKind: string): boolean {
  const r = LINK_RULES[rel];
  if (!r) return false;
  const ok = (k: Kinds, kind: string) => k === '*' || k.includes(kind);
  if (!ok(r.a, aKind) || !ok(r.b, bKind)) return false;
  return rel !== 'same as' || SAME_FAMILY(aKind, bKind);
}

/** The kind of a ref: from its point, or 'approved' for the approved layer. */
export const kindOf = (ref: string, byRef: Map<string, Point>) => (APPROVED_REF.test(ref) ? 'approved' : byRef.get(ref)?.kind);

// ---------- 2. standard codes ----------

export type Code = { system: 'loinc' | 'rxnorm' | 'npi' | 'name'; code: string };

/** A lab result's LOINC: the saved one, else from the catalog test it matches. */
export function loincOf(r: Row): string | null {
  if (r.loinc) return String(r.loinc);
  const t = (r.catalog_id && testById(String(r.catalog_id))) || (r.test_key ? LAB_TESTS.find((x) => x.engine === r.test_key) || testById(String(r.test_key)) : null) || (r.name ? matchTest(String(r.name)) : null);
  return t ? CATALOG_LOINC[t.id] ?? null : null;
}

const SALT = new Set(['hcl', 'hydrochloride', 'sodium', 'potassium', 'calcium', 'er', 'xr', 'sr', 'dr', 'tab', 'tabs', 'tablet', 'tablets', 'cap', 'caps', 'capsule', 'capsules', 'mg', 'mcg', 'ml', 'oral', 'daily', 'once', 'twice', 'take', 'by', 'mouth', 'iu', 'units', 'unit']);
/** The medicine's name without dose, form or salt ("Metformin HCl 500 mg tablet" → "metformin"). */
export const medName = (r: Row) =>
  nameWords(`${r.display || r.raw_text || ''}`)
    .filter((w) => !SALT.has(w) && !/^\d/.test(w))
    .slice(0, 2)
    .join(' ');

/** The code that says what a point is, best first: a standard code, else a cleaned name. */
export function codeOf(p: Point): Code | null {
  const r = p.row;
  if (!r || !p.person) return null;
  switch (p.table) {
    case 'lab_results': {
      const c = loincOf(r);
      return c ? { system: 'loinc', code: c } : null;
    }
    case 'medications':
    case 'allergies':
      if (r.rxcui) return { system: 'rxnorm', code: String(r.rxcui) };
      return p.table === 'medications' ? (medName(r) ? { system: 'name', code: `med:${medName(r)}` } : null) : r.substance ? { system: 'name', code: `allergy:${nameWords(r.substance).join(' ')}` } : null;
    case 'care_contacts':
      if (r.npi && /^\d{10}$/.test(String(r.npi))) return { system: 'npi', code: String(r.npi) };
      return nameWords(r.name).length ? { system: 'name', code: `${r.kind}:${nameWords(r.name).sort().join(' ')}` } : null;
    case 'conditions':
      return r.label ? { system: 'name', code: `${r.category}:${nameWords(r.label).sort().join(' ')}` } : null;
    case 'vaccines':
      return r.name ? { system: 'name', code: `vx:${nameWords(r.name).join(' ')}:${String(r.given_on ?? '')}` } : null;
    default:
      return null;
  }
}

// ---------- 3. same thing twice ----------

/**
 * Groups of points that are the same thing (two rows for metformin, the same doctor typed twice,
 * a lab result imported twice). Lab results are the same only with the same test, day and value.
 * Matched by standard code first; a name match only joins rows that have no codes that disagree.
 */
export function sameThings(points: Point[]): Point[][] {
  const groups = new Map<string, Point[]>();
  const add = (k: string, p: Point) => groups.set(k, [...(groups.get(k) ?? []), p]);
  for (const p of points) {
    if (!p.person || p.row?.merged_into || p.row?.status === 'rejected') continue;
    const c = codeOf(p);
    if (!c) continue;
    if (p.table === 'lab_results') add(`${p.person}|lab|${c.code}|${p.row?.observed_on}|${p.row?.value ?? p.row?.value_text}`, p);
    else if (p.table === 'medications' && p.row?.stopped_on) continue; // an old course of the same medicine is history, not a duplicate
    else add(`${p.person}|${p.table}|${c.system}|${c.code}`, p);
    // A medicine with an RxNorm code also joins rows that only have its name.
    if (c.system === 'rxnorm' && p.table === 'medications' && medName(p.row!)) add(`${p.person}|medications|name|med:${medName(p.row!)}`, p);
  }
  // Merge overlapping groups (a row can be in its code group and its name group).
  const parent = new Map<string, string>();
  const find = (r: string): string => (parent.get(r) === r || !parent.has(r) ? r : find(parent.get(r)!));
  for (const g of groups.values()) {
    for (const p of g) if (!parent.has(p.ref)) parent.set(p.ref, p.ref);
    for (let i = 1; i < g.length; i++) parent.set(find(g[i].ref), find(g[0].ref));
  }
  const byRoot = new Map<string, Point[]>();
  const byRef = new Map(points.map((p) => [p.ref, p]));
  for (const ref of parent.keys()) {
    const root = find(ref);
    byRoot.set(root, [...(byRoot.get(root) ?? []), byRef.get(ref)!]);
  }
  // Two different RxNorm codes are two different medicines, whatever the names say.
  return [...byRoot.values()].filter((g) => g.length > 1 && new Set(g.map((p) => p.row?.rxcui).filter(Boolean)).size <= 1);
}

/** "same as" links for each group, to its first (oldest) member, so the walk treats them as one. */
export function sameAsEdges(points: Point[]): Edge[] {
  return sameThings(points).flatMap((g) => {
    const s = [...g].sort((x, y) => Number(x.row?.created_at ?? 0) - Number(y.row?.created_at ?? 0));
    return s.slice(1).map((p) => ({ a: p.ref, rel: 'same as', b: s[0].ref, by: 'rule' as const }));
  });
}

// ---------- 4. time on links ----------

/**
 * The day a link stopped being true, if it did: a link's own valid_until, a medicine's stopped_on
 * for its prescriber and pharmacy, a care contact who is no longer theirs (active = 0, ended_on).
 */
export function linkUntil(e: Edge, byRef: Map<string, Point>, stored?: Row): string | null {
  if (stored?.valid_until) return String(stored.valid_until);
  const a = byRef.get(e.a)?.row;
  const b = byRef.get(e.b)?.row;
  if (a && byRef.get(e.a)?.table === 'medications' && a.stopped_on && ['prescribed by', 'filled at'].includes(e.rel)) return String(a.stopped_on);
  if (b && byRef.get(e.b)?.table === 'care_contacts' && (b.active === 0 || b.ended_on)) return String(b.ended_on ?? 'ended');
  return null;
}
export const linkEnded = (until: string | null | undefined, today: string) => !!until && (until === 'ended' || until.slice(0, 10) < today);

// ---------- 5. the graph doctor ----------

export type IssueType = 'broken_link' | 'bad_link' | 'duplicate' | 'impossible' | 'stale';
export type Issue = {
  type: IssueType;
  /** The points it is about (labels are shown; refs open them). */
  refs: string[];
  /** What is wrong, in English, for logs and tests. The screen uses its own words per type. */
  why: string;
  /** A safe fix made without asking: a link the app made (never one the person made). */
  fix?: { table: 'graph_links'; id: string };
};
export type CheckResult = { issues: Issue[]; checked: { points: number; links: number }; codes: { coded: number; codable: number } };

const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
const future = (d: unknown, today: string) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d) && d.slice(0, 10) > addDays(today, 1);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Values that cannot be right (a typo, a misread photo): checked against wide human limits. */
function impossible(p: Point, today: string): string | null {
  const r: Row = p.row ?? { id: "" };
  for (const col of ['observed_on', 'measured_on', 'given_on', 'done_on', 'visited_on', 'collected_on', 'started_on'])
    if (future(r[col], today)) return `${col} is in the future (${r[col]})`;
  if (p.table === 'lab_results') {
    const v = num(r.value);
    if (v != null && (v < 0 || !Number.isFinite(v))) return `result value ${v}`;
    if (r.test_key === 'a1c' && v != null && (v < 2 || v > 25)) return `A1c of ${v}%`;
  }
  if (p.table === 'vitals') {
    const name = String(r.name ?? '').toLowerCase();
    const [s, d] = String(r.value_text ?? '').split('/').map(Number);
    if (/pressure/.test(name) && Number.isFinite(s) && Number.isFinite(d) && (s <= d || s > 300 || d < 20)) return `blood pressure ${r.value_text}`;
    const v = num(r.value_num) ?? Number(r.value_text);
    if (/heart rate|pulse/.test(name) && !isHrv(name) && Number.isFinite(v) && (v < 20 || v > 300)) return `heart rate ${v}`;
    if (/weight/.test(name) && Number.isFinite(v) && (v <= 0 || v > 1500)) return `weight ${v}`;
    if (/oxygen|spo2/.test(name) && Number.isFinite(v) && (v < 50 || v > 100)) return `oxygen ${v}`;
  }
  if (p.table === 'medications' && r.started_on && r.stopped_on && String(r.stopped_on) < String(r.started_on)) return `stopped (${r.stopped_on}) before it started (${r.started_on})`;
  if (p.table === 'people') {
    const y = num(r.birth_year);
    if (y != null && (y < 1900 || y > Number(today.slice(0, 4)))) return `born in ${y}`;
  }
  return null;
}

/** Facts that were true once and may not be now. */
function stale(p: Point, points: Point[], today: string, hasDoctor: boolean): string | null {
  const r: Row = p.row ?? { id: "" };
  if ((p.kind === 'fact' || p.kind === 'chat_summary') && staleNoDoctor(p.label, hasDoctor)) return 'says there is no regular doctor, but a doctor is saved';
  if (p.table === 'medications' && r.stopped_on && (r.taking === 'yes' || r.taking === 'as_needed')) return 'marked as taking, but has a stop date';
  if (p.table === 'coverages' && r.end_on && String(r.end_on).slice(0, 10) < today) {
    const newer = points.some((x) => x.table === 'coverages' && x.person === p.person && x.ref !== p.ref && (!x.row?.end_on || String(x.row.end_on) >= today));
    if (!newer) return `insurance ended ${r.end_on}`;
  }
  if (p.table === 'care_orders' && r.state === 'open' && r.due_by && addDays(String(r.due_by).slice(0, 10), 90) < today) return `still open, due ${r.due_by}`;
  return null;
}

/**
 * Check one person's graph. `snap` gives the stored links (graph_links rows, with ids for fixes);
 * `points` and `edges` are what buildPoints and buildEdges made from it.
 */
export function checkGraph(snap: Snapshot, points: Point[], edges: Edge[], today: string): CheckResult {
  const issues: Issue[] = [];
  const byRef = new Map(points.map((p) => [p.ref, p]));
  const exists = (ref: string) => APPROVED_REF.test(ref) || byRef.has(ref);

  // Stored links: both ends must exist, and the link must fit its rule.
  const stored = (snap.graph_links ?? []).filter((l) => !l.deleted_at && l.status !== 'rejected');
  for (const l of stored) {
    const madeByApp = l.made_by !== 'person';
    if (!exists(l.a_ref) || !exists(l.b_ref)) {
      issues.push({ type: 'broken_link', refs: [l.a_ref, l.b_ref].filter(exists), why: `"${l.rel}" link to a record that is gone`, fix: madeByApp ? { table: 'graph_links', id: l.id } : undefined });
      continue;
    }
    const ak = kindOf(l.a_ref, byRef)!;
    const bk = kindOf(l.b_ref, byRef)!;
    if (!linkFits(l.rel, ak, bk)) issues.push({ type: 'bad_link', refs: [l.a_ref, l.b_ref], why: `"${l.rel}" can't join a ${ak} to a ${bk}`, fix: madeByApp ? { table: 'graph_links', id: l.id } : undefined });
  }
  // Database links: a row pointing at a doctor who is saved as a pharmacy, and so on.
  for (const e of edges) {
    if (e.by !== 'db' && e.by !== 'rule') continue;
    if (e.rel === 'same as' || e.rel === 'about' || e.rel === 'can use') continue;
    const ak = kindOf(e.a, byRef);
    const bk = kindOf(e.b, byRef);
    if (ak && bk && LINK_RULES[e.rel] && !linkFits(e.rel, ak, bk)) issues.push({ type: 'bad_link', refs: [e.a, e.b], why: `"${e.rel}" joins a ${ak} to a ${bk}` });
  }
  // Rows whose saved id points at a record that is gone (a deleted doctor still named as prescriber).
  // Every saved id the graph links by (links.ts FK_LINKS), each target table indexed once.
  const ids = new Map<string, Map<unknown, Row>>();
  const idsOf = (t: string) => {
    let m = ids.get(t);
    if (!m) ids.set(t, (m = new Map((snap[t] ?? []).map((x) => [x.id, x]))));
    return m;
  };
  const FK: [string, string, string][] = [...FK_LINKS.map((l) => [l.table, l.col, l.to] as [string, string, string]), ['visit_summaries', 'event_id', 'contact_events']];
  const seenFk = new Set<string>();
  for (const [t, col, to] of FK) {
    if (seenFk.has(`${t}.${col}`)) continue;
    seenFk.add(`${t}.${col}`);
    for (const r of snap[t] ?? []) {
      if (r.deleted_at || !r[col]) continue;
      const target = idsOf(to).get(r[col]);
      if (!target || target.deleted_at) issues.push({ type: 'broken_link', refs: [`${t}:${r.id}`].filter(exists), why: `${col} points at a ${to} row that is gone` });
    }
  }

  // Same thing twice.
  for (const g of sameThings(points)) issues.push({ type: 'duplicate', refs: g.map((p) => p.ref), why: `${g.length} records look like the same ${g[0].kind}` });

  // Impossible values and stale facts.
  const hasDoctor = points.some((p) => p.kind === 'doctor' && !p.suggested);
  for (const p of points) {
    if (!p.person) continue;
    const bad = impossible(p, today);
    if (bad) issues.push({ type: 'impossible', refs: [p.ref], why: bad });
    const old = stale(p, points, today, hasDoctor);
    if (old) issues.push({ type: 'stale', refs: [p.ref], why: old });
  }

  // How many things that can carry a standard code do.
  const codable = points.filter((p) => p.person && ['lab_results', 'medications', 'care_contacts'].includes(p.table) && !(p.table === 'care_contacts' && p.kind === 'clinic'));
  const coded = codable.filter((p) => codeOf(p)?.system !== 'name' && !!codeOf(p)).length;
  return { issues, checked: { points: points.length, links: edges.length }, codes: { coded, codable: codable.length } };
}
