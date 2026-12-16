/**
 * Graph tools: the pure parts (no React Native), checked by scripts/graph-tools-selftest.ts.
 *
 * - Which "Check these" items a decision already answered (decisions are applied by the rebuild itself).
 * - The doctor's rules that read words: a fact that says "no …" (negated), and a relative's condition.
 * - The doctor's colors, its summary, and "Why is this here?" as plain lines.
 * - The hidden test screen's numbers (pass, recall, p50/p95) and the 10x set of different made-up people.
 */
import type { DecisionBody, EdgeKey } from '@/lib/pocket-graph/core/decisions';
import type { Why } from '@/lib/pocket-graph/core/history';
import { parseOrigin } from '@/lib/pocket-graph/core/model';
import type { CheckLevel, CheckOutcome, DoctorReport, DoctorSummary, Finding, ReviewItem, ToolEdge, ToolNode, WhyLine } from './types';

// ---------- decisions ----------

/** A saved decision as the tools need it (pocket-graph's Decision has these fields and more). */
export type LiveDecision = DecisionBody & { id: string; undone_at: number | null };

export const edgeKeyOf = (e: Pick<ToolEdge, 'a' | 'rel' | 'b'>, byId: Map<string, Pick<ToolNode, 'key'>>): EdgeKey => ({ a: byId.get(e.a)?.key ?? e.a, rel: e.rel, b: byId.get(e.b)?.key ?? e.b });

/** Every key a decision is about (things, records, and both ends of edges). */
export function keysOf(d: DecisionBody): string[] {
  switch (d.kind) {
    case 'merge':
      return [d.into, d.from];
    case 'split':
      return [d.thing, ...d.records];
    case 'not_mine':
      return ['record' in d.target ? d.target.record : d.target.thing];
    case 'rename':
      return [d.thing];
    case 'edge_add':
    case 'edge_remove':
      return [d.edge.a, d.edge.b];
    case 'edge_fix':
      return [d.from.a, d.from.b, d.to.a, d.to.b];
    case 'confirm':
    case 'reject':
      return 'thing' in d.target ? [d.target.thing] : [d.target.edge.a, d.target.edge.b];
  }
}

const META = new Set(['id', 'scope', 'seq', 'made_by', 'made_at', 'undone_at', 'undoes', 'dormant_since']);
/** A decision's body as text with sorted keys (the saved one carries id, scope… too). */
export const bodyKey = (d: DecisionBody): string =>
  JSON.stringify(d, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).filter((x) => !META.has(x)).sort().map((x) => [x, v[x]])) : v));
const sameBody = (x: DecisionBody | null, y: DecisionBody) => !!x && bodyKey(x) === bodyKey(y);
/** Items no live decision has answered yet (an undo brings an item back). */
export function openItems(items: readonly ReviewItem[], decisions: readonly LiveDecision[]): ReviewItem[] {
  const live = decisions.filter((d) => !d.undone_at);
  return items.filter((it) => !live.some((d) => sameBody(it.yes, d) || sameBody(it.no, d) || sameBody(it.notMine, d)));
}

// ---------- the doctor ----------

/** One color per check, from what it found. A safe fix already made is 'fixed' (green with a word). */
export function levelOf(findings: readonly Finding[], hard = false): CheckLevel {
  const open = findings.filter((f) => f.n > 0 && !f.done);
  if (open.length) return hard ? 'problem' : 'needs_you';
  return findings.some((f) => f.n > 0 && f.done) ? 'fixed' : 'ok';
}

export function summarize(r: DoctorReport): DoctorSummary {
  const count = (l: CheckLevel) => r.outcomes.filter((o) => o.level === l).length;
  return { person: r.person, at: r.at, needsYou: count('needs_you'), problems: count('problem'), fixed: r.outcomes.reduce((s, o) => s + o.findings.filter((f) => f.done).reduce((t, f) => t + f.n, 0), 0) };
}

/** The checks to show red, amber and green, worst first (stable within a level). */
export function worstFirst(xs: readonly CheckOutcome[]): CheckOutcome[] {
  const rank: Record<CheckLevel, number> = { problem: 0, needs_you: 1, fixed: 2, ok: 3 };
  return xs.map((x, i) => [x, i] as const).sort((a, b) => rank[a[0].level] - rank[b[0].level] || a[1] - b[1]).map(([x]) => x);
}

// ---------- "Why is this here?" ----------

/** Readers the app names in plain words (provenance.extractor); others are shown by their name. */
export const KNOWN_READERS = ['user', 'device_ai', 'cloud_ai', 'parser', 'healthkit', 'health_connect', 'migration'] as const;
const readerWords = (reader: string): WhyLine['words'] =>
  (KNOWN_READERS as readonly string[]).includes(reader) ? { key: `whyReader_${reader}` } : { key: 'whyReader', vars: { reader } };

/** The structured steps as plain lines. `names`: node id → a name the person knows. `docs`: source id → file title. */
export function whyLines(w: Why, docs: (id: string) => string | null = () => null): WhyLine[] {
  const out: WhyLine[] = [];
  for (const s of w.steps) {
    switch (s.type) {
      case 'origin': {
        const o = parseOrigin(s.origin);
        if (!o) break;
        if (o.type === 'ai') out.push({ icon: 'ai', words: { key: 'whyAi' }, at: s.at });
        else if (o.type === 'rule') out.push({ icon: 'rule', words: { key: 'whyRule' }, at: s.at });
        else if (o.type === 'approved') out.push({ icon: 'approved', words: { key: 'whyApproved' } });
        else if (o.type === 'decision') out.push({ icon: 'decision', words: { key: 'whyYou' }, at: s.at });
        else if (o.type === 'reader') out.push({ icon: 'reader', words: readerWords(o.id.split('@')[0]), at: s.at });
        else out.push({ icon: 'record', words: { key: 'whyRecord' }, at: s.at });
        break;
      }
      case 'record':
        break;
      case 'evidence': {
        const file = s.source_id ? docs(s.source_id) : null;
        out.push({
          icon: 'file',
          words: file ? { key: s.page ? 'whyFilePage' : 'whyFile', vars: { file, page: s.page ?? '' } } : { key: 'whyTyped' },
          quote: s.quote ?? undefined,
          at: s.at ?? undefined,
        });
        if (s.reader) out.push({ icon: 'reader', words: readerWords(s.reader) });
        break;
      }
      case 'proof':
        out.push({ icon: 'quote', words: { key: 'whyProof' }, quote: s.quote });
        break;
      case 'run':
        out.push({ icon: s.run.kind === 'ai_extract' ? 'ai' : s.run.kind === 'reader' ? 'reader' : 'record', words: { key: `whyRun_${s.run.kind}`, vars: { name: s.run.name } }, at: s.run.started_at });
        break;
      case 'decision':
        out.push({ icon: 'decision', words: { key: `d_${s.kind}` }, at: s.made_at, undo: s.undoable ? s.decision_id : undefined });
        break;
    }
  }
  // The same line twice (two runs of one reader) reads as noise.
  return out.filter((l, i) => out.findIndex((x) => x.words.key === l.words.key && JSON.stringify(x.words.vars) === JSON.stringify(l.words.vars) && x.quote === l.quote) === i);
}

// ---------- the hidden test screen ----------

export type DevQ = {
  id: string;
  q: string;
  cat: string;
  person: string;
  records?: string[];
  passages?: { doc: string; has: string }[];
  never?: string[];
  notCovered?: boolean;
  cloudHidden?: boolean;
};
export type DevHit = { source: string; text: string; sensitive?: boolean | number };
export type DevAnswer = { hits: DevHit[]; covered: boolean; missing: string[]; ms: number; cloudHits?: DevHit[] };
export type DevScore = { pass: boolean; wanted: number; found: number; why: string[] };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** The same rule as scripts/kb-selftest.ts: at least half the wanted items (and one) in the first `k`, nothing it must not return, "not covered" said, and nothing private in a cloud answer. */
export function scoreQuestion(q: DevQ, a: DevAnswer, k = 8): DevScore {
  const top = a.hits.slice(0, k);
  const wants = [
    ...(q.records ?? []).map((ref) => (h: DevHit) => h.source === ref),
    ...(q.passages ?? []).map((p) => (h: DevHit) => h.source === p.doc && norm(h.text).includes(norm(p.has))),
  ];
  const found = wants.filter((w) => top.some(w)).length;
  const why: string[] = [];
  if (wants.length && (found * 2 < wants.length || !found)) why.push('missed');
  if (q.never?.length && top.some((h) => q.never!.includes(h.source))) why.push('other person');
  if (q.notCovered && a.covered && !a.missing.length) why.push('said covered');
  if (q.cloudHidden && (a.cloudHits ?? []).some((h) => !!h.sensitive)) why.push('private to cloud');
  return { pass: !why.length, wanted: wants.length, found, why };
}

/** The value at fraction p of the sorted times (nearest rank). */
export function pctl(xs: readonly number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}

export type DevResult = { n: number; passed: number; recall: number; p50: number; p95: number; buildMs: number; passages: number; failed: string[] };
export function devResult(qs: readonly DevQ[], scores: readonly DevScore[], times: readonly number[], buildMs: number, passages: number): DevResult {
  const wanted = scores.reduce((s, x) => s + x.wanted, 0);
  return {
    n: qs.length,
    passed: scores.filter((s) => s.pass).length,
    recall: wanted ? scores.reduce((s, x) => s + x.found, 0) / wanted : 1,
    p50: pctl(times, 0.5),
    p95: pctl(times, 0.95),
    buildMs,
    passages,
    failed: qs.flatMap((q, i) => (scores[i]?.pass ? [] : [`${q.id}: ${scores[i]?.why.join(', ') ?? 'not run'}`])),
  };
}

type Row = Record<string, unknown> & { id: string };
const ISO = /^(\d{4})-(\d{2})(-(\d{2}))?/;
const shiftIso = (s: string, days: number) => {
  const m = ISO.exec(s);
  if (!m) return s;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, m[4] ? +m[4] : 1) - days * 86_400_000).toISOString();
  return (m[3] ? d.slice(0, 10) : d.slice(0, 7)) + s.slice(m[0].length);
};
/** A seeded random number in [0, 1) (the same each run, as scripts/kb-scale/generate.ts). */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Invented first names for the made-up copies (never real people's data). */
const FIRST = ['Ana', 'Ben', 'Carla', 'Dev', 'Elena', 'Femi', 'Gus', 'Hana', 'Ivo', 'Jade', 'Kofi', 'Lena', 'Milo', 'Nia', 'Omar', 'Pia', 'Quin', 'Rami', 'Sol', 'Tess'];
const DATE_COL = /(_on|_at|_by|date|since|day|period|_end|_start|visited)$/;
/** A copy's own id for an id of the set. */
export const copyId = (id: string, c: number) => (c ? `${id}~${c}` : id);
/**
 * The made-up test people `times` over, for the 10x speed run: copy 0 is the set as it is; copy c is a
 * DIFFERENT made-up person for each original one (person id `<id>~c`, another first name, born c × 61 days
 * earlier), with every row's id and the ids it points at suffixed `~c`, dates moved back c × 61 days, years in
 * saved text moved back with them, and numbers nudged (seeded, so every run is the same). The questions are
 * asked of the original people only, so the score stays comparable to 1x; the copies make the database 10x.
 * (Copies of the SAME person made look-alike records compete with the wanted ones and the score look falsely low.)
 */
export function generatePeople(snap: Record<string, Row[]>, times: number): Record<string, Row[]> {
  const out: Record<string, Row[]> = {};
  const ids = new Set<string>();
  for (const rows of Object.values(snap)) for (const r of rows) ids.add(String(r.id));
  for (const [table, rows] of Object.entries(snap)) out[table] = [...rows];
  for (let c = 1; c < times; c++) {
    const rnd = seeded(1000 + c);
    const days = c * 61;
    const years = Math.floor(days / 365);
    const suf = (v: string) => (ids.has(v) ? copyId(v, c) : v);
    for (const [table, rows] of Object.entries(snap)) {
      for (const r of rows) {
        const x: Row = { id: copyId(String(r.id), c) };
        for (const [k, v] of Object.entries(r)) {
          if (k === 'id') continue;
          if (k === 'person_id' && typeof v === 'string') x[k] = copyId(v, c);
          else if (table === 'people' && k === 'name' && typeof v === 'string') x[k] = `${FIRST[(c * 7 + String(r.id).length) % FIRST.length]} ${v.split(' ').slice(1).join(' ') || 'Test'}`.trim();
          else if (typeof v === 'string' && v && k.endsWith('_id')) x[k] = suf(v);
          else if (k === 'document_ids' && typeof v === 'string') {
            try {
              x[k] = JSON.stringify((JSON.parse(v) as string[]).map(suf));
            } catch {
              x[k] = v;
            }
          } else if (typeof v === 'number' && (k.endsWith('_at') || k === 'at')) x[k] = v - days * 86_400_000;
          else if (typeof v === 'string' && ISO.test(v) && DATE_COL.test(k)) x[k] = shiftIso(v, days);
          else if (table === 'people' && k === 'birth_year' && typeof v === 'number') x[k] = v - years;
          else if ((k === 'value' || k === 'value_num') && typeof v === 'number') x[k] = Math.round(v * (0.9 + rnd() * 0.2) * 10) / 10;
          else if (k === 'extracted_text' && typeof v === 'string') x[k] = years ? v.replace(/\b(20[0-2]\d)\b/g, (y) => String(+y - years)) : v;
          else x[k] = v;
        }
        out[table].push(x);
      }
    }
  }
  return out;
}

// ---------- the doctor's word rules ----------

/** A fact or condition that says something is NOT true ("no known allergies", "denies chest pain", "sin diabetes"). */
const NEGATED = /^\s*(no|not|never|none|denies|denied|negative for|ruled out|without|no history of|no known|(?:does|do|did)\s*n[o']?t\s+have|don['’]t have|doesn['’]t have|never had|sin|niega|no tiene|pa gen|pa janm|pa t gen)\b/i;
export const isNegatedText = (text: string) => NEGATED.test(String(text ?? ''));

/** Kinds a "no …" record must never be linked to as the person's own (by these rels). */
export const NEGATABLE_KINDS = new Set(['condition', 'symptom', 'allergy', 'fact', 'chat_summary']);
export const OWN_HEALTH_KINDS = new Set(['condition', 'symptom', 'allergy']);
export const POSITIVE_RELS = new Set(['is', 'for', 'side effect of', 'stopped because', 'same as', 'allergic to']);
/** A relative's condition (family history) may only be linked by these rels (its own thing, its relative, mentions). */
export const RELATIVE_OK_RELS = new Set(['is', 'family member has', 'mentioned with', 'about', 'mentions', 'in group']);
