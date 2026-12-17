/**
 * The walk (docs/architecture/graph-core.md §8): how the super brain answers from a person's graph.
 *
 * 1. Start points: names in the question, the kind of thing asked about ("my medicines"), meaning
 *    (EmbeddingGemma 2 vectors) and the screen the person is on.
 * 2. Walk out along links, up to 2 steps between the person's own points. Approved points (lab tests,
 *    supplements, drug groups, topics) are bridges: biotin → "can affect test" → TSH → their TSH result.
 * 3. Facts worked out in code: next fill, days left, cheapest price and yearly savings, the result
 *    against the range on their own report, the change since the last result, a series trend.
 * 4. Pack at most 25 numbered facts (about 2,000 tokens). The AI cites [n]; the app shows chips.
 * 5. Not covered: when nothing in their records matches, say so and don't guess.
 *
 * Pure: runs on the phone (graph.ts) and on the laptop test set (scripts/graph-walk-selftest.ts).
 * Only one person's points are ever walked. Sensitive rows are left out for a cloud AI.
 */
import { staleNoDoctor } from '@/lib/stale-facts';
import type { Edge } from '@/lib/graph/links';
import { linkEnded } from '@/lib/graph/integrity';
import { APPROVED_REF } from '@/lib/graph/links';
import type { Point, Row } from '@/lib/graph/points';
import { showEntry } from '@/lib/graph/points';
import type { Passage } from '@/lib/graph/store';
import { isSensitiveName } from '@/lib/sensitive';
import { isCameraEstimate, isHrv } from '@/lib/camera-estimates';
import type { VectorIndex } from '@/lib/graph/vectors';

export type WalkInput = {
  question: string;
  person: string;
  points: Point[];
  approved: Point[];
  edges: Edge[];
  passages?: Passage[];
  /** The question's vector (already fit to the index's size), and the index. Optional: names still work. */
  qvec?: Float32Array | null;
  index?: VectorIndex | null;
  /** Refs of what is on screen (the medicine page adds that medicine). */
  screen?: string[];
  /** A cloud AI will read the facts: leave out sensitive rows (and notes, unless allowed). */
  cloud?: boolean;
  /**
   * Leave out sensitive rows and passages. Defaults to `cloud`. graph.ts passes hideSensitiveFor(cloud)
   * (sensitive-cloud.ts): false when the person let their own cloud AI see sensitive results.
   */
  hideSensitive?: boolean;
  notesAllowed?: boolean;
  today: string;
  maxFacts?: number;
};

/** A card built by code from the record (never from the AI's text), shown when the answer cites the fact. */
export type Card =
  | { type: 'range'; title: string; value: number; unit?: string; usual: [number, number]; date?: string }
  | { type: 'prices'; title: string; items: { label: string; dollars: number; date?: string }[] };
export type Fact = { n: number; ref: string; kind: string; label: string; text: string; source?: string; suggested: boolean; score: number; card?: Card };
export type Start = { ref: string; score: number; why: 'name' | 'kind' | 'meaning' | 'screen' };
export type WalkResult = { covered: boolean; missing: string[]; starts: Start[]; facts: Fact[]; background: Fact[]; refs: string[]; passages: Passage[]; prompt: string };

/**
 * Vectors (measured on the test set, §14): EmbeddingGemma 2 gives every question a best match of
 * 0.70–0.85, whether or not the answer is in the records. So vectors never decide "covered"; they
 * add start points close to the best match only, at a modest score that names and kinds outrank.
 */
export const VEC_FLOOR = 0.6;
export const VEC_NEAR = 0.05;

// ---------- words ----------

const STOP = new Set(
  'the a an and or of to in on for at by with from my me i am is are was were be been do does did done have has had what which who whom whose when where why how this that these those it its they them their he his she her him you your we our can could should would will shall may might must not no yes any all some much many more most last next about into over under than then there here so if as also just get got take taking took tell say said give show know need want like lately still ever before after since year years month months week weeks day days time times name names thing things one two dr doctor’s s t cost costs price prices cheap cheaply cheaper cheapest free low help find near pay paying'.split(
    ' ',
  ),
);
/** Other names for the same test, so "HbA1c" on a report and "A1C" in a question match. */
const SAME: Record<string, string> = { hba1c: 'a1c', glycohemoglobin: 'a1c' };
const stem = (w: string) => SAME[w] ?? (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
export const words = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .split(/[^a-z0-9.]+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map(stem);

/** Questions about a whole kind of thing ("my medicines", "my supplements"). English, Spanish, Haitian Creole. */
const KIND_WORDS: { re: RegExp; kinds: string[]; also?: (p: Point) => boolean }[] = [
  { re: /\b(medicines?|medications?|meds|pills?|prescriptions?|medicinas?|medicamentos?|medikaman|grenn)\b/i, kinds: ['medicine'] },
  { re: /\b(vitamins?|supplements?|vitaminas?|suplementos?|vitamin|sipleman)\b/i, kinds: ['supplement'] },
  { re: /\b(allerg\w*|al[eé]rgic\w*|alerg\w*|al[eè]ji)\b/i, kinds: ['allergy'] },
  { re: /\b(lab (results?|tests?)|blood (work|tests?)|test results?|resultados?|rezilta)\b/i, kinds: ['lab_result'] },
  { re: /\b(tests|labs?|laboratorio|laboratwa)\b/i, kinds: ['lab_report', 'lab'] },
  { re: /\b(goals?|metas?|objektif)\b/i, kinds: ['fact'], also: (p) => /goal/i.test(String(p.row?.kind ?? '')) },
  { re: /\b(conditions?|diagnos\w*|condiciones|kondisyon)\b/i, kinds: ['condition'] },
  { re: /\b(bills?|owe|debt|facturas?|deuda|bòdwo)\b/i, kinds: ['bill'] },
  { re: /\b(shots?|vaccines?|vaccinations?|vacunas?|vaksen)\b/i, kinds: ['vaccine'] },
  { re: /\b(blood pressure|presi[oó]n|tansyon)\b/i, kinds: ['series'], also: (p) => p.ref.startsWith('series:reading') || p.ref.startsWith('series:vital.blood-pressure') },
  // Device readings (Apple Health, Health Connect): one series point per reading (points.ts vitalRows).
  { re: /\b(blood sugar|sugar|glucose|az[uú]car|glucosa|sik)\b/i, kinds: ['series'], also: (p) => p.ref.startsWith('series:vital.blood-sugar') || p.ref.startsWith('series:reading') },
  { re: /\b(weight|weigh|peso|pwa)\b/i, kinds: ['series', 'vital'], also: (p) => p.ref.startsWith('series:vital.weight') || /weight/i.test(String(p.row?.name ?? '')) },
  { re: /\b(heart rate|pulse|pulso|frecuencia card[ií]aca|batman k[eè])\b/i, kinds: ['series', 'vital'], also: (p) => /^series:vital\.(resting-)?heart-rate/.test(p.ref) || (/heart rate/i.test(String(p.row?.name ?? '')) && !isHrv(p.row?.name)) },
  { re: /\b(oxygen|ox[ií]geno|oksij[eè]n|spo2)\b/i, kinds: ['series', 'vital'], also: (p) => p.ref.startsWith('series:vital.oxygen') || (/oxygen/i.test(String(p.row?.name ?? '')) && !isCameraEstimate(p.row?.name)) },
  { re: /\b(watch|smartwatch|cuff|scale|reloj|b[aá]scula|mont)\b/i, kinds: ['series'], also: (p) => p.ref.startsWith('series:vital.') },
  { re: /\b(due|coming up|next two months|this month|pending|open|vence|pendiente)\b/i, kinds: ['prescription', 'order', 'bill'] },
  { re: /\b(main|primary) doctor\b|\b(my|his|her|their) (doctor|pediatrician)\b|\bpcp\b|\bm[eé]dico\b|\bdokt[eè]\b/i, kinds: ['doctor'], also: (p) => !!p.row?.is_primary || p.row?.role === 'primary' },
  { re: /\b(walk(ing)?|steps|exercise|caminar|pasos|mache)\b/i, kinds: ['series'], also: (p) => p.ref.startsWith('series:steps') },
  { re: /\b(pharmacy|pharmacies|farmacia|famasi)\b/i, kinds: ['pharmacy'] },
  { re: /\b(see a doctor|clinic|cl[ií]nica|klinik|cheap(ly)?|afford)\b/i, kinds: ['clinic'] },
];

/** Health things beyond the approved library: specialists, procedures, scans, devices. */
const HEALTH_WORDS = new Set(
  'surgeon surgery operation cardiologist dermatologist dentist dental neurologist oncologist psychiatrist therapist counselor gynecologist obgyn urologist podiatrist chiropractor optometrist ophthalmologist orthopedist endocrinologist nephrologist pulmonologist allergist specialist hospital mri scan ultrasound xray x-ray mammogram colonoscopy biopsy ekg ecg echo cast stitches insulin pump cpap inhaler hearing aid wheelchair pacemaker stent dialysis chemo chemotherapy radiation transplant pregnancy pregnant vaccine physical therapy rehab chlamydia gonorrhea syphilis herpes hiv hepatitis trichomonas'.split(' ').map(stem),
);
let LIB_WORDS: Set<string> | null = null;

// ---------- links ----------

/** How strongly a link carries interest from one point to the next. */
const REL_WEIGHT: Record<string, number> = {
  for: 1,
  'prescribed by': 0.9,
  'filled at': 0.8,
  'price of': 0.9,
  'prescription for': 1,
  'doses of': 0.9,
  'summary of': 0.9,
  with: 0.8,
  'ordered by': 0.8,
  'in report': 0.8,
  'earlier result': 0.9,
  'from visit': 0.9,
  'sent to': 0.9,
  'came from': 0.7,
  about: 0.9,
  monitors: 0.8,
  'can affect test': 1,
  'interacts with': 1,
  'matters for': 1,
  mentions: 0.6,
  'same as': 1,
  'follow up for': 0.9,
  'can use': 0.8,
  'done by': 0.8,
  'given at': 0.7,
  tracks: 0.9,
  fulfils: 0.8,
  corrects: 1,
  'family member': 0.5,
  'covered by': 0.7,
};
/** Each step between the person's own points loses this much. Steps through approved points lose less. */
const STEP = 0.6;
const BRIDGE = 0.9;
/** At most this many neighbours followed from one point (a doctor links to everything). */
const FAN = 10;

// ---------- dates and money ----------

/** Month names (English, Spanish, Haitian Creole). Short words that are also ordinary words ("may", "out") need a hint. */
const MONTH_WORDS = ['january|jan\\.|enero|janvye', 'february|feb\\.|febrero|fevriye', 'march|marzo|mas \\d', '(in |last |this )april|abril|avril', '(in |last |this )may|mayo', 'june|junio|jen \\d', 'july|julio|jiyè', 'august|aug\\.|agosto|dawou', 'september|sept?\\.|septiembre|septanm', 'october|oct\\.|octubre|oktòb', 'november|nov\\.|noviembre|novanm', 'december|dec\\.|diciembre|desanm'].map(
  (m) => new RegExp(`\\b(${m})\\b`, 'i'),
);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = (iso?: string | null) => {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return m ? `${MONTHS[m - 1]}${d ? ` ${d}` : ''}, ${y}` : String(y);
};
const iso10 = (v: unknown) => (typeof v === 'number' ? new Date(v).toISOString() : String(v ?? '')).slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T12:00:00Z`) - Date.parse(`${a.slice(0, 10)}T12:00:00Z`)) / 86_400_000);
const inDays = (today: string, iso: string) => {
  const n = daysBetween(today, iso);
  return n === 0 ? 'today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`;
};
const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

// ---------- the walk ----------

export function walk(input: WalkInput): WalkResult {
  const { question, person } = input;
  const maxFacts = input.maxFacts ?? 25;
  const hide = input.hideSensitive ?? !!input.cloud;
  const keepPoint = (p: Point) => (p.person === person || (p.table === 'people' && p.row?.id === person)) && !(hide && p.sensitive) && !(input.cloud && !input.notesAllowed && (p.kind === 'chat_summary' || p.row?.subkind === 'note'));
  // A doctor on the map replaces an old "no regular doctor" answer (stale-facts.ts).
  const hasDoctor = input.points.some((p) => p.person === person && (p.kind === 'doctor' || p.kind === 'clinic') && !p.suggested);
  const mine = input.points.filter((p) => keepPoint(p) && !staleNoDoctor(p.label, hasDoctor));
  const approved = input.approved.filter((p) => !(hide && p.sensitive));
  const byRef = new Map<string, Point>([...approved, ...mine].map((p) => [p.ref, p]));
  const allowed = (ref: string) => byRef.has(ref);

  // Links touching allowed points only (so nothing of another person, or sensitive for cloud, leaks in).
  const adj = new Map<string, { to: string; e: Edge; out: boolean }[]>();
  for (const e of input.edges) {
    if (!allowed(e.a) || !allowed(e.b)) continue;
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push({ to: e.b, e, out: true });
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push({ to: e.a, e, out: false });
  }

  // 1. Start points.
  const starts = new Map<string, Start>();
  const start = (ref: string, score: number, why: Start['why']) => {
    if (!allowed(ref)) return;
    const s = starts.get(ref);
    if (!s || s.score < score) starts.set(ref, { ref, score, why });
  };
  for (const r of input.screen ?? []) start(r, 1, 'screen');

  // Names: distinctive words of the question found in a point's label (rarer words count more).
  const qw = [...new Set(words(question))];
  const df = new Map<string, number>();
  const labelWords = new Map<string, Set<string>>();
  for (const p of byRef.values()) {
    const ws = new Set(words(p.label));
    labelWords.set(p.ref, ws);
    for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const N = byRef.size;
  let named = false;
  const isRare = (w: string) => (df.get(w) ?? 0) <= Math.max(3, N * 0.04);
  for (const p of byRef.values()) {
    const ws = labelWords.get(p.ref)!;
    const hit = qw.filter((w) => ws.has(w) && isRare(w));
    if (!hit.length) continue;
    const rare = hit.reduce((s, w) => s + Math.log(N / (df.get(w) ?? 1)), 0) / Math.log(N);
    const score = Math.min(1, 0.55 + 0.3 * rare);
    // Approved points only bridge: a name match on them counts as a start but not as "in their records".
    if (p.person) named = true;
    start(p.ref, p.person ? score : score * 0.8, 'name');
  }
  // A word in many of their records ("A1c" for someone with diabetes, tested every 3 months) is still
  // what they asked about when no rarer word matched: start from their most recent of those, newest first.
  if (!named) {
    const common = qw.filter((w) => !isRare(w));
    const hits = mine.filter((p) => common.some((w) => labelWords.get(p.ref)?.has(w))).sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
    hits.slice(0, 12).forEach((p, i) => start(p.ref, 0.7 - i * 0.01, 'name'));
    if (hits.length) named = true;
  }

  // Kinds: "my medicines", "my vitamins", "what's due".
  let kinded = false;
  for (const k of KIND_WORDS) {
    if (!k.re.test(question)) continue;
    const hits = mine.filter((p) => k.kinds.includes(p.kind) && (!k.also || k.also(p)) && !(p.row?.stopped_on || p.row?.state === 'done' || p.row?.state === 'paid'));
    for (const p of hits.slice(0, 12)) start(p.ref, 0.75, 'kind');
    if (hits.length) kinded = true;
  }

  // Dates: "my November tests" starts from what happened that month (the latest such month).
  const month = MONTH_WORDS.findIndex((re) => re.test(question));
  if (month >= 0) {
    const mm = String(month + 1).padStart(2, '0');
    const dated = mine.filter((p) => p.date?.slice(5, 7) === mm).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const year = dated[0]?.date?.slice(0, 4);
    // Agrees with the rest of the question (a test in November): strong. Only the month: weaker.
    for (const p of dated.filter((x) => x.date?.slice(0, 4) === year).slice(0, 12)) start(p.ref, starts.has(p.ref) ? 0.85 : 0.5, 'kind');
    if (dated.length) kinded = true;
  }

  // Exact words in their saved documents ("gonorrhea" on page 40 of a VA report), with or without vectors.
  // A cloud AI never gets a passage that names a private test or medicine.
  const okPassage = (x: Passage) => x.person === person && allowed(x.parent) && !(hide && isSensitiveName(x.text));
  const literal = literalPassages(question, (input.passages ?? []).filter(okPassage));

  // Meaning: vectors of the person's points and the approved layer.
  const sure = (input.screen?.length ?? 0) > 0 || named || kinded || literal.length > 0;
  const fromWords = starts.size > 0;
  if (input.qvec && input.index) {
    const hits = input.index.search(input.qvec, 6, VEC_FLOOR, (r) => allowed(r.split('#')[0]) && !(hide && input.index!.isSensitive(r)));
    const top = hits[0]?.score ?? 0;
    for (const h of hits.filter((x) => x.score >= top - VEC_NEAR)) start(h.ref.split('#')[0], 0.3 + 4 * (h.score - top + VEC_NEAR), 'meaning');
  }

  if (!sure && !fromWords) return { covered: false, missing: [], starts: [], facts: [], background: [], refs: [], passages: [], prompt: hide && isSensitiveName(question) ? PRIVATE_HIDDEN : NOT_COVERED };

  // 2. Walk out. Score flows along links; approved points are bridges that cost little.
  const score = new Map<string, number>();
  type Item = { ref: string; s: number; hops: number; steps: number };
  const queue: Item[] = [...starts.values()].map((s) => ({ ref: s.ref, s: s.score, hops: 0, steps: 0 }));
  for (const it of queue) score.set(it.ref, Math.max(score.get(it.ref) ?? 0, it.s));
  while (queue.length) {
    queue.sort((a, b) => b.s - a.s);
    const it = queue.shift()!;
    if (it.s < (score.get(it.ref) ?? 0) || it.steps >= 4) continue;
    const next = (adj.get(it.ref) ?? [])
      .map((n) => {
        const toApproved = APPROVED_REF.test(n.to);
        const w = (REL_WEIGHT[n.e.rel] ?? 0.6) * (n.e.suggested ? 0.5 : 1) * (linkEnded(n.e.until, input.today) ? 0.5 : 1);
        return { ...n, toApproved, s: it.s * w * (toApproved || APPROVED_REF.test(it.ref) ? BRIDGE : STEP) };
      })
      .sort((a, b) => b.s - a.s)
      .slice(0, FAN);
    for (const n of next) {
      const hops = it.hops + (n.toApproved ? 0 : 1);
      if (hops > 2 || n.s < 0.12) continue;
      if (n.s > (score.get(n.to) ?? 0)) {
        score.set(n.to, n.s);
        queue.push({ ref: n.to, s: n.s, hops, steps: it.steps + 1 });
      }
    }
  }
  // A topic or test they asked about ("my kidneys") counts when it leads to their own records.
  const reached = fromWords && [...score.entries()].some(([r, v]) => v >= 0.3 && !!byRef.get(r)?.person && starts.get(r)?.why !== 'meaning' && !starts.has(r));
  const covered = sure || reached;
  if (!covered) return { covered, missing: [], starts: [...starts.values()], facts: [], background: [], refs: [], passages: [], prompt: hide && isSensitiveName(question) ? PRIVATE_HIDDEN : NOT_COVERED };
  // The person's own card (insurance, ZIP) is always there, last.
  const me = mine.find((p) => p.table === 'people');
  if (me && !score.has(me.ref)) score.set(me.ref, 0.13);

  // 3–4. The best points become facts, each with its links and code facts.
  const ranked = [...score.entries()].filter(([r]) => byRef.has(r)).sort((a, b) => b[1] - a[1]);
  const chosen = ranked.filter(([r]) => !!byRef.get(r)!.person).slice(0, maxFacts);
  const facts: Fact[] = chosen.map(([ref, s], i) => {
    const p = byRef.get(ref)!;
    return { n: i + 1, ref, kind: p.kind, label: p.label, text: describe(p, input, byRef, adj), source: sourceOf(p, byRef, adj), suggested: p.suggested, score: s, card: cardOf(p, byRef, adj) };
  });
  // Background from the approved layer (what a test measures, its usual range): at most 3, strongly reached.
  // Plus up to 3 library resources (a lab's cash price, a health center finder), health centers first on a tie.
  const isLib = (r: string) => /^(price|place):/.test(r);
  const lib = ranked.filter(([r, v]) => isLib(r) && v >= 0.45).sort((a, b) => b[1] - a[1] || Number(b[0].startsWith('place:')) - Number(a[0].startsWith('place:')));
  const background: Fact[] = [...ranked.filter(([r, v]) => !byRef.get(r)!.person && !isLib(r) && v >= 0.5).slice(0, 3), ...lib.slice(0, 3)]
    .map(([ref, s], i) => {
      const p = byRef.get(ref)!;
      return { n: facts.length + i + 1, ref, kind: p.kind, label: p.label, text: p.text.slice(0, 300), source: 'the app’s health library', suggested: false, score: s };
    });

  // Passages: the best-matching pieces of long texts (visit transcripts, documents) under the chosen points.
  const ps: Passage[] = [...literal];
  if (input.qvec && input.index && input.passages?.length) {
    const ok = new Set(input.passages.filter((x) => okPassage(x) && !(hide && input.index!.isSensitive(x.ref))).map((x) => x.ref));
    const hits = input.index.search(input.qvec, 3, VEC_FLOOR, (r) => ok.has(r) && !ps.some((p) => p.ref === r));
    for (const h of hits) ps.push(input.passages.find((x) => x.ref === h.ref)!);
  }

  // Health words of the question that nothing of theirs (or the library pages linked to them) mentions:
  // "the surgeon ... my knee surgery" when there is knee pain but no surgery. The AI says that part plainly.
  LIB_WORDS ??= new Set(input.approved.flatMap((p) => words(p.label)));
  const linkedLib = new Set<string>();
  for (const p of mine) for (const l of adj.get(p.ref) ?? []) if (APPROVED_REF.test(l.to)) linkedLib.add(l.to);
  const theirs = new Set([...mine.flatMap((p) => words(p.text)), ...[...linkedLib].flatMap((r) => words(byRef.get(r)?.text ?? '')), ...ps.flatMap((p) => words(p.text))]);
  const inPassage = (w: string) => ps.some((p) => p.text.toLowerCase().includes(w.slice(0, Math.max(5, w.length - 3))));
  const missing = qw.filter((w) => (HEALTH_WORDS.has(w) || LIB_WORDS!.has(w)) && !theirs.has(w) && !inPassage(w));

  // A cloud AI asked about a private test can't see those results: it must not say "you were never tested".
  const hidden = hide && isSensitiveName(question);
  return { covered, missing: hidden ? [] : missing, starts: [...starts.values()], facts, background, refs: [...facts, ...background].map((f) => f.ref), passages: ps, prompt: pack(facts, background, ps, hidden ? [] : missing, hidden) };
}

// ---------- exact words in documents ----------

const LITERAL_STOP = new Set('about after again also being could does doing every first found from have having into just know last like long made make many more most much need never only other over said same should show some still such take tell than that their them then there these they thing this those time told very want were what when where which while will with would your yours ever test tests tested result results record records report reports'.split(' '));

/**
 * Passages that contain an uncommon word of the question exactly ("gonorrhea", "colonoscopy"),
 * best first, at most 4. This finds a line deep in a long report even when no vectors exist yet.
 */
export function literalPassages(question: string, list: Passage[], max = 4): Passage[] {
  const terms = [...new Set(String(question ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/))].filter((w) => w.length >= 5 && !LITERAL_STOP.has(w))
    // The start of the word, so "gonorrhea" finds GONORRHOEAE and "colonoscopy" finds colonoscopies.
    .map((w) => w.slice(0, Math.max(5, w.length - 3)));
  if (!terms.length || !list.length) return [];
  // A word in most passages says nothing (the person's name, "patient").
  const scored: { p: Passage; n: number }[] = [];
  const df = new Map<string, number>();
  const low = list.map((p) => p.text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  for (const t of terms) df.set(t, low.filter((x) => x.includes(t)).length);
  const useful = terms.filter((t) => (df.get(t) ?? 0) > 0 && (df.get(t) ?? 0) <= Math.max(6, list.length * 0.2));
  if (!useful.length) return [];
  low.forEach((x, i) => {
    const n = useful.reduce((a, t) => a + (x.includes(t) ? 1 / Math.log2(2 + (df.get(t) ?? 0)) : 0), 0);
    if (n > 0) scored.push({ p: list[i], n });
  });
  return scored.sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.p);
}

// ---------- describing one point ----------

const nameOf = (ref: string, byRef: Map<string, Point>) => {
  const p = byRef.get(ref);
  if (!p) return '';
  return (p.row?.name as string) || (p.row?.display as string) || p.label.split(',')[0];
};

function describe(p: Point, input: WalkInput, byRef: Map<string, Point>, adj: Map<string, { to: string; e: Edge; out: boolean }[]>): string {
  const r = (p.row ?? {}) as Row;
  const links = adj.get(p.ref) ?? [];
  const out: string[] = [p.label];
  const today = input.today;

  // Its links, in words ("for Type 2 diabetes; prescribed by Dr. Anita Patel").
  const said = links
    .filter((l) => l.out && l.e.rel !== 'came from' && l.e.rel !== 'about' && l.e.rel !== 'earlier result' && byRef.has(l.to))
    .slice(0, 4)
    .map((l) => `${l.e.rel} ${nameOf(l.to, byRef)}${l.e.suggested ? ' (not confirmed)' : ''}${linkEnded(l.e.until, input.today) ? (l.e.until === 'ended' ? ' (in the past)' : ` (until ${day(l.e.until)})`) : ''}`);
  if (said.length) out.push(said.join('; '));

  // Approved knowledge it touches (biotin can affect the TSH test; ibuprofen with an ACE inhibitor).
  for (const l of links.filter((x) => x.e.rel === 'about' && APPROVED_REF.test(x.to))) {
    for (const k of adj.get(l.to) ?? []) {
      if (k.e.by !== 'approved' || !k.out) continue;
      out.push(`${nameOf(l.to, byRef).replace(/ \(.*\)$/, '')} ${k.e.rel} ${nameOf(k.to, byRef).replace(/ \(.*\)$/, '')}${k.e.note ? `: ${k.e.note}` : ''}`);
    }
  }

  switch (p.kind) {
    case 'prescription': {
      if (r.next_fill_on) out.push(`runs out about ${day(r.next_fill_on)} (${inDays(today, r.next_fill_on)})`);
      if (r.refills_left === 0) out.push('no refills left: the prescriber must send a new prescription');
      break;
    }
    case 'medicine':
    case 'supplement': {
      const prices = links.filter((l) => l.e.rel === 'price of' && byRef.get(l.to)?.row?.price_cents != null).map((l) => byRef.get(l.to)!.row!);
      if (prices.length) {
        const sorted = [...prices].sort((a, b) => a.price_cents - b.price_cents);
        const lo = sorted[0];
        const hi = sorted[sorted.length - 1];
        const rx = links.map((l) => byRef.get(l.to)?.row).find((x) => x && x.days_supply);
        const fills = Math.round(365 / Number(rx?.days_supply || 30));
        // Against what they say they pay now, when known; else against the dearest known price.
        const now = prices.find((x) => x.source === 'person');
        const vs = now && now !== lo ? now : hi;
        out.push(`cheapest known: ${usd(lo.price_cents)} at ${lo.seller}${lo.quantity_text ? ` for ${lo.quantity_text}` : ''}${lo.checked_at ? ` (checked ${day(iso10(lo.checked_at))})` : ''}`);
        if (vs !== lo && vs.price_cents > lo.price_cents)
          out.push(`${usd(vs.price_cents - lo.price_cents)} less than ${vs === now ? 'what they pay now' : vs.seller} each fill, about ${usd(Math.round(((vs.price_cents - lo.price_cents) * fills) / 100) * 100)} a year`);
      }
      break;
    }
    case 'lab_result': {
      const v = Number(r.value);
      if (r.value != null && !Number.isNaN(v) && r.ref_text) {
        if (r.ref_high != null && v > r.ref_high) out.push(`above the range on their report (${r.ref_text})`);
        else if (r.ref_low != null && v < r.ref_low) out.push(`below the range on their report (${r.ref_text})`);
        else out.push(`inside the range on their report (${r.ref_text})`);
      }
      const prev = links.find((l) => l.e.rel === 'earlier result' && l.out);
      const pr = prev && byRef.get(prev.to)?.row;
      if (pr && pr.value != null && r.value != null) {
        const d = Math.round((Number(r.value) - Number(pr.value)) * 100) / 100;
        out.push(`was ${pr.value}${r.unit ? ` ${r.unit}` : ''} on ${day(pr.observed_on)} (${d > 0 ? 'up' : d < 0 ? 'down' : 'no change'}${d ? ` ${Math.abs(d)}` : ''})`);
      }
      break;
    }
    case 'series': {
      const rows = ((r as any).rows ?? []) as Row[];
      if (rows.length >= 2) {
        const last = rows[rows.length - 1];
        const cut = new Date(Date.parse(`${today}T12:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
        const first = rows.find((x) => String(x.day) >= cut) ?? rows[0];
        if (first !== last) out.push(`${showEntry(String(r.kind), first)} on ${day(first.day)}, now ${showEntry(String(r.kind), last)} on ${day(last.day)}`);
      }
      break;
    }
    case 'order': {
      if (r.due_by) out.push(`due by ${day(r.due_by)} (${inDays(today, r.due_by)})`);
      if (r.state && r.state !== 'done') out.push(`still ${String(r.state).replace('_', ' ')}`);
      break;
    }
    case 'bill': {
      if (r.due_on) out.push(`due ${day(r.due_on)} (${inDays(today, r.due_on)})`);
      break;
    }
    case 'doctor':
    case 'clinic':
    case 'pharmacy':
    case 'lab': {
      const seen = links
        .map((l) => byRef.get(l.to))
        .filter((x): x is Point => !!x && x.kind === 'visit' && !!x.date)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
      if (seen) out.push(`last visit ${day(seen.date)}`);
      break;
    }
    case 'visit_summary': {
      const more = [r.summary, r.found, r.med_changes, r.tests, r.follow_up].filter(Boolean).join(' ');
      if (more) out.push(String(more).slice(0, 400));
      break;
    }
    case 'document':
    case 'fact':
      break;
  }
  return out.join('. ').replace(/\.\./g, '.');
}

function cardOf(p: Point, byRef: Map<string, Point>, adj: Map<string, { to: string; e: Edge; out: boolean }[]>): Card | undefined {
  const r = (p.row ?? {}) as Row;
  if (p.kind === 'lab_result' && r.value != null && r.ref_low != null && r.ref_high != null && Number(r.ref_high) > Number(r.ref_low) && !Number.isNaN(Number(r.value)))
    return { type: 'range', title: String(r.name || r.test_key), value: Number(r.value), unit: r.unit ?? undefined, usual: [Number(r.ref_low), Number(r.ref_high)], date: p.date ?? undefined };
  if (p.kind === 'medicine' || p.kind === 'supplement') {
    const prices = (adj.get(p.ref) ?? []).filter((l) => l.e.rel === 'price of').map((l) => byRef.get(l.to)?.row).filter((x): x is Row => !!x && x.price_cents != null);
    if (prices.length >= 2)
      return {
        type: 'prices',
        title: String(r.display || r.raw_text),
        items: prices.slice(0, 5).map((x) => ({ label: x.source === 'person' ? 'What you pay now' : String(x.seller), dollars: x.price_cents / 100, date: x.checked_at ? iso10(x.checked_at) : undefined })),
      };
  }
  return undefined;
}

function sourceOf(p: Point, byRef: Map<string, Point>, adj: Map<string, { to: string; e: Edge; out: boolean }[]>): string | undefined {
  const from = (adj.get(p.ref) ?? []).find((l) => l.out && (l.e.rel === 'came from' || l.e.rel === 'in report'));
  if (from) {
    const d = byRef.get(from.to);
    const quote = from.e.note ? ` (“${String(from.e.note).slice(0, 80)}”)` : '';
    if (d) return `${d.label}${quote}`;
  }
  const r = (p.row ?? {}) as Row;
  if (r.source === 'photo' || r.source === 'scan') return `a photo${p.date ? `, ${day(p.date)}` : ''}`;
  if (r.source === 'interview' || r.source === 'manual') return 'what they told the app';
  const real = String(r.source_detail || r.source || '');
  if (real === 'health_records') return 'their hospital record';
  if (p.kind === 'series' && String(r.kind ?? '').startsWith('vital.')) return 'their watch, cuff, scale or meter';
  if (real === 'healthkit') return 'Apple Health';
  if (real === 'health_connect') return 'Health Connect';
  return undefined;
}

// ---------- packing ----------

export const NOT_COVERED =
  'Nothing in their own records matches this question. If they asked about their own care (a doctor, a result, a medicine, a visit), say plainly that it is not in their records, do not guess, and say who can tell them: their doctor, a pharmacist or the lab. A general health question can still get a general answer.';

/** Said to a cloud AI when the question is about a private test whose results stay on the phone. */
export const PRIVATE_HIDDEN =
  'Private results (sexual health, HIV, pregnancy, drug tests) stay on their phone and are not sent to you. Do not say whether they were or were not tested or what a result was. Say their private results stay on their phone, and they can see them on the Lab results screen, in the original document, or by asking the on-phone AI.';

function pack(facts: Fact[], background: Fact[], ps: Passage[], missing: string[] = [], hidden = false): string {
  const lines = facts.map((f) => `[${f.n}] ${f.text}${f.source ? `. Source: ${f.source}` : ''}${f.suggested ? ' (not confirmed by them yet)' : ''}`);
  let text = lines.join('\n');
  // About 2,000 tokens: keep whole facts.
  while (text.length > 7000 && lines.length > 5) {
    lines.pop();
    text = lines.join('\n');
  }
  const quoted = ps.map((p, i) => `[p${i + 1}] “${p.text.slice(0, 700)}”`).join('\n');
  return [
    'What their own records say. Use only these for facts about them, and cite each one like [2]. If the answer is not here, say it is not in their records.',
    text,
    quoted ? `From their notes and visit transcripts:\n${quoted}` : '',
    missing.length ? `Their records have nothing about: ${missing.join(', ')}. Say so plainly for that part of the question, and do not guess.` : '',
    hidden ? PRIVATE_HIDDEN : '',
    background.length ? `General health information (not about them; cite the same way):\n${background.map((f) => `[${f.n}] ${f.text}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
