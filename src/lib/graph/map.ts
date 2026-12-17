/**
 * The health map (version 2, Phase 7; docs/v2-plan.md): one person's graph drawn as one picture.
 *
 * The person sits in the middle. Around them, six groups: health (conditions, symptoms), medicines
 * and supplements, tests, readings, care team (doctors, pharmacies, labs, clinics) and money (bills,
 * coverage). Each thing is a dot near its group, and lines show how things link (this medicine is
 * for that condition, this test was ordered by that doctor).
 *
 * Every badge comes from the records, never guessed:
 * - overdue: an order, bill or refill date already passed;
 * - due:     one of those dates within the next 14 days;
 * - costly:  a cheaper known price saves $5 or more a fill against what they say they pay now;
 * - check:   a lab result outside the range on their own report ("talk to your doctor").
 *
 * Private things (HIV, STD, pregnancy, drug screens) stay off the map unless the person chooses to
 * show them. Pure: scripts/graph-map-selftest.ts checks it with bun. Positions are 0..1, scaled by the screen.
 */
import { thingOf } from '@/lib/kb/build';
import type { Edge } from '@/lib/graph/links';
import { SERIES_NAMES, type Point } from '@/lib/graph/points';
import { isGenericMed, niceMedName } from '@/lib/said-rules';

export type MapGroup = 'health' | 'medicines' | 'tests' | 'readings' | 'care' | 'money';
export type Badge = 'overdue' | 'due' | 'costly' | 'check';
export type BadgeDetail = { date?: string; days?: number; cents?: number; seller?: string; range?: string; dir?: 'above' | 'below' };
type Why = { badge: Badge; why: string; detail: BadgeDetail };

export type MapNode = {
  ref: string;
  label: string;
  /** A few words for the dot ("Metformin", "A1c 7.4 %"); the full label is for the tap panel and screen readers. */
  short: string;
  kind: string;
  group: MapGroup | 'person';
  x: number;
  y: number;
  badge?: Badge;
  /** Why the badge is there, in plain English with the date or amount (for tests and the AI). */
  why?: string;
  /** The same reason as data, so the screen can say it in the person's language. */
  detail?: BadgeDetail;
  sensitive: boolean;
  suggested: boolean;
  /** A condition only suspected (clinical status 'suspected'): shown as "Possible — not confirmed", never as a diagnosis. */
  possible?: boolean;
};
/**
 * A line on the map. direct: a link between two drawn things ("for", "prescribed by"). shared: two
 * drawn things linked to the same thing that isn't drawn (the same report, doctor or health-library
 * page): `via` names it ("VA Blue Button report", "Diabetes").
 */
export type MapLink = { a: string; b: string; rel: string; kind?: 'direct' | 'shared'; via?: string };
export type HealthMap = {
  nodes: MapNode[];
  links: MapLink[];
  /** Per group: how many things it holds (some may not be drawn), and how many were left off. */
  groups: { group: MapGroup; x: number; y: number; count: number; more: number }[];
  /** Badged things, most urgent first: what the map is pointing at. */
  attention: MapNode[];
  /** Private things left off because the person hasn't chosen to show them. */
  hiddenPrivate: number;
};

export const GROUPS: MapGroup[] = ['health', 'medicines', 'tests', 'readings', 'care', 'money'];
const KIND_GROUP: Record<string, MapGroup> = {
  condition: 'health',
  symptom: 'health',
  allergy: 'health',
  medicine: 'medicines',
  supplement: 'medicines',
  prescription: 'medicines',
  lab_result: 'tests',
  order: 'tests',
  procedure: 'tests',
  vaccine: 'tests',
  series: 'readings',
  vital: 'readings',
  doctor: 'care',
  pharmacy: 'care',
  lab: 'care',
  clinic: 'care',
  // A visit note (a dental visit, an eye exam, a checkup) sits with the care team.
  visit_summary: 'care',
  bill: 'money',
  coverage: 'money',
};
/** The map group a kind of thing belongs to (null: not drawn on the map, like documents and notes). */
export const groupOfKind = (kind: string): MapGroup | null => KIND_GROUP[kind] ?? null;

/** Most things a group draws; the rest are counted ("+3 more"), badged ones first. */
export const PER_GROUP = 7;

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
const d10 = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const usd = (c: number) => `$${(c / 100).toFixed(2).replace(/\.00$/, '')}`;
const RANK: Record<Badge, number> = { overdue: 0, check: 1, due: 2, costly: 3 };

function dated(date: string | null, today: string, what: string): Why | null {
  if (!date) return null;
  const n = days(today, date);
  if (n < 0) return { badge: 'overdue', why: `${what} ${date} (${-n} ${-n === 1 ? 'day' : 'days'} ago)`, detail: { date, days: n } };
  if (n <= 14) return { badge: 'due', why: `${what} ${date} (${n === 0 ? 'today' : `in ${n} ${n === 1 ? 'day' : 'days'}`})`, detail: { date, days: n } };
  return null;
}

const clip = (t: string, n = 22) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
/** A few words for a dot. */
export function shortOf(p: Point, personNames: string[] = []): string {
  const r = (p.row ?? {}) as Record<string, any>;
  if (p.kind === 'person') return clip(String(r.name ?? p.label.split(',')[0]), 16);
  if (p.kind === 'series') {
    const rows = (r.rows ?? []) as Record<string, any>[];
    return clip(String(rows[rows.length - 1]?.name ?? SERIES_NAMES[String(r.kind)] ?? p.label.split(':')[0]));
  }
  if (p.kind === 'lab_result') return clip(`${String(r.name ?? r.test_key ?? '').replace(/\s*\(.*?\)\s*/g, ' ').trim()} ${r.value_text ?? r.value ?? ''}${r.unit && r.unit !== '%' ? '' : (r.unit ?? '')}`.trim());
  if (p.kind === 'vital') return clip(`${r.name} ${r.value_text ?? ''}`.trim());
  const name = String(r.display ?? r.name ?? r.label ?? r.substance ?? r.what ?? r.from_text ?? r.plan_name ?? p.label);
  const first = name.split(/, | \(|:/)[0].trim() || p.label;
  return clip(p.kind === 'allergy' ? `Allergy: ${first}` : p.kind === 'medicine' || p.kind === 'supplement' ? niceMedName(first.replace(/\s+\d[\d,.]*\s*(mg|mcg|iu|ml|g|units?)\b.*$/i, ''), personNames) : first);
}

/** The badge for one thing, from its own row and its links (prices). */
export function badgeOf(p: Point, today: string, prices: Point[] = []): Why | null {
  const r = (p.row ?? {}) as Record<string, any>;
  switch (p.kind) {
    case 'order':
      return r.state === 'done' || r.state === 'cancelled' ? null : dated(d10(r.due_by), today, 'due by');
    case 'bill':
      return r.state === 'paid' || r.state === 'closed' ? null : dated(d10(r.due_on), today, 'payment due');
    case 'prescription':
      return dated(d10(r.next_fill_on), today, 'runs out about');
    case 'lab_result': {
      const v = Number(r.value);
      if (r.value == null || Number.isNaN(v)) return null;
      const range = r.ref_text ? String(r.ref_text) : undefined;
      if (r.ref_high != null && v > Number(r.ref_high)) return { badge: 'check', why: `above the range on their report${range ? ` (${range})` : ''}`, detail: { dir: 'above', range } };
      if (r.ref_low != null && v < Number(r.ref_low)) return { badge: 'check', why: `below the range on their report${range ? ` (${range})` : ''}`, detail: { dir: 'below', range } };
      return null;
    }
    case 'medicine':
    case 'supplement': {
      const rows = prices.map((x) => x.row as Record<string, any>).filter((x) => x?.price_cents != null);
      const now = rows.find((x) => x.source === 'person');
      if (!now) return null;
      const lo = rows.filter((x) => x !== now).sort((a, b) => a.price_cents - b.price_cents)[0];
      if (!lo || now.price_cents - lo.price_cents < 500) return null;
      return { badge: 'costly', why: `${usd(now.price_cents - lo.price_cents)} less a fill at ${lo.seller}`, detail: { cents: now.price_cents - lo.price_cents, seller: String(lo.seller) } };
    }
  }
  return null;
}

/**
 * Lay out one person's map. `points` and `edges` are the whole graph (store.ts loadGraph); only the
 * person's own points are drawn. A medicine's prescription folds into the medicine (its refill date
 * badges the medicine), and only each test's newest result is drawn. `first`: a thing that must be drawn, even when
 * its group has more than fit (the reading someone just saved and asked to see).
 */
export function buildMap(input: { person: string; points: Point[]; edges: Edge[]; today: string; showPrivate?: boolean; first?: string | null }): HealthMap {
  const { person, today } = input;
  const mine = input.points.filter((p) => p.person === person && (p.kind === 'person' || KIND_GROUP[p.kind]));
  const hiddenPrivate = input.showPrivate ? 0 : mine.filter((p) => p.sensitive).length;
  const byRef = new Map(input.points.map((p) => [p.ref, p]));
  const adj = new Map<string, Edge[]>();
  for (const e of input.edges) for (const k of [e.a, e.b]) adj.set(k, [...(adj.get(k) ?? []), e]);
  const other = (e: Edge, ref: string) => (e.a === ref ? e.b : e.a);

  // Newest result per test only; older ones are reached by tapping it.
  const newest = new Map<string, Point>();
  for (const p of mine.filter((x) => x.kind === 'lab_result')) {
    const k = String(p.row?.test_key ?? p.label);
    const cur = newest.get(k);
    if (!cur || String(p.date ?? '') > String(cur.date ?? '')) newest.set(k, p);
  }
  // A prescription folds into its medicine when linked; its refill date badges the medicine.
  const rxOf = new Map<string, Point>();
  for (const p of mine.filter((x) => x.kind === 'prescription'))
    for (const e of adj.get(p.ref) ?? []) {
      const o = byRef.get(other(e, p.ref));
      if (o && (o.kind === 'medicine' || o.kind === 'supplement')) rxOf.set(o.ref, p);
    }
  const folded = new Set([...rxOf.values()].map((p) => p.ref));

  const meP = mine.find((p) => p.kind === 'person');
  const personNames = meP ? [String(meP.row?.name ?? meP.label.split(',')[0])] : [];
  // One dot per medicine: "ozempic" and "Ozempic" (or a list word like "medicines") aren't two things.
  const medSeen = new Set<string>();
  const sameMed = (p: Point) => {
    if (p.kind !== 'medicine' && p.kind !== 'supplement') return false;
    const n = shortOf(p, personNames).toLowerCase();
    if (isGenericMed(n)) return true;
    if (medSeen.has(n)) return true;
    medSeen.add(n);
    return false;
  };
  let shown = mine.filter(
    (p) =>
      p.kind !== 'person' &&
      (input.showPrivate || !p.sensitive) &&
      !folded.has(p.ref) &&
      !(p.kind === 'lab_result' && newest.get(String(p.row?.test_key ?? p.label)) !== p) &&
      !p.row?.stopped_on &&
      !(p.kind === 'order' && (p.row?.state === 'done' || p.row?.state === 'cancelled')) &&
      !(p.kind === 'bill' && (p.row?.state === 'paid' || p.row?.state === 'closed')) &&
      !sameMed(p),
  );

  // One dot per real thing (kb/build.ts thingOf): "Dr. Anita Patel" and "Anita Patel MD", Glucophage and
  // metformin, two rows of the same test are one dot; the newest confirmed row stands for it.
  const byThing = new Map<string, Point>();
  const loose: Point[] = [];
  for (const p of shown) {
    const k = p.kind === 'lab_result' || p.kind === 'medicine' || p.kind === 'supplement' || p.kind === 'doctor' || p.kind === 'pharmacy' || p.kind === 'lab' || p.kind === 'clinic' || p.kind === 'condition' ? thingOf(p)?.key : undefined;
    if (!k) {
      loose.push(p);
      continue;
    }
    const cur = byThing.get(k);
    const better = !cur || (cur.suggested && !p.suggested) || (cur.suggested === p.suggested && String(p.date ?? '') > String(cur.date ?? ''));
    if (better) byThing.set(k, p);
  }
  const single = new Set([...loose, ...byThing.values()]);
  shown = shown.filter((p) => single.has(p));

  const badged = shown.map((p) => {
    const prices = (adj.get(p.ref) ?? []).filter((e) => e.rel === 'price of').map((e) => byRef.get(other(e, p.ref))).filter((x): x is Point => !!x);
    const own = badgeOf(p, today, prices);
    const rx = rxOf.get(p.ref);
    const fromRx = rx ? badgeOf(rx, today) : null;
    const b = [own, fromRx].filter((x): x is Why => !!x).sort((a, z) => RANK[a.badge] - RANK[z.badge])[0];
    return { p, b };
  });

  const center = { x: 0.5, y: 0.5 };
  const me = mine.find((p) => p.kind === 'person' || p.ref === `people:${person}`);
  const nodes: MapNode[] = [
    { ref: me?.ref ?? `people:${person}`, label: me?.label ?? 'You', short: me ? shortOf(me) : 'You', kind: 'person', group: 'person', x: center.x, y: center.y, sensitive: false, suggested: false },
  ];
  const groups: HealthMap['groups'] = [];
  const used = GROUPS.filter((g) => badged.some((x) => KIND_GROUP[x.p.kind] === g));
  used.forEach((g, gi) => {
    // Groups evenly around the person, starting at the top.
    const ang = -Math.PI / 2 + (2 * Math.PI * gi) / Math.max(used.length, 1);
    const gx = center.x + 0.27 * Math.cos(ang);
    const gy = center.y + 0.27 * Math.sin(ang);
    const all = badged
      .filter((x) => KIND_GROUP[x.p.kind] === g)
      .sort((a, z) => Number(z.p.ref === input.first) - Number(a.p.ref === input.first) || (a.b ? RANK[a.b.badge] : 9) - (z.b ? RANK[z.b.badge] : 9) || String(z.p.date ?? '').localeCompare(String(a.p.date ?? '')) || a.p.label.localeCompare(z.p.label));
    const draw = all.slice(0, PER_GROUP);
    groups.push({ group: g, x: gx, y: gy, count: all.length, more: all.length - draw.length });
    // Things fan out on an arc beyond their group, away from the person.
    const spread = Math.min(Math.PI * 0.9, (2 * Math.PI) / Math.max(used.length, 1)) * 0.8;
    // Badged things come first in the list; spread them over the arc (slots 0, 2, 4… then 1, 3…)
    // so their names don't pile up.
    const slots = [...draw.keys()].filter((k) => k % 2 === 0).concat([...draw.keys()].filter((k) => k % 2 === 1));
    draw.forEach(({ p, b }, j) => {
      const i = slots[j];
      const t = draw.length === 1 ? 0 : i / (draw.length - 1) - 0.5;
      const a2 = ang + t * spread;
      const rad = 0.41 + (i % 2) * 0.05;
      nodes.push({
        ref: p.ref,
        label: p.label,
        short: shortOf(p, personNames),
        kind: p.kind,
        group: g,
        x: Math.min(0.97, Math.max(0.03, center.x + rad * Math.cos(a2))),
        y: Math.min(0.97, Math.max(0.03, center.y + rad * Math.sin(a2))),
        badge: b?.badge,
        why: b?.why,
        detail: b?.detail,
        sensitive: p.sensitive,
        suggested: p.suggested,
        possible: p.kind === 'condition' && String((p.row as Record<string, unknown> | undefined)?.clinical_status ?? '').toLowerCase() === 'suspected' ? true : undefined,
      });
    });
  });

  // Links between drawn things (a prescription's links count as its medicine's).
  const drawn = new Set(nodes.map((n) => n.ref));
  const asDrawn = (ref: string) => {
    if (drawn.has(ref)) return ref;
    for (const [med, rx] of rxOf) if (rx.ref === ref && drawn.has(med)) return med;
    return null;
  };
  const seen = new Set<string>();
  const links: MapLink[] = [];
  for (const e of input.edges) {
    const a = asDrawn(e.a);
    const b = asDrawn(e.b);
    if (!a || !b || a === b || a === nodes[0].ref || b === nodes[0].ref) continue;
    const k = [a, b].sort().join('|');
    if (seen.has(k)) continue;
    seen.add(k);
    links.push({ a, b, rel: e.rel, kind: 'direct' });
  }

  // Shared: things linked through something not drawn (the report they came from, the doctor who
  // ordered them, the library page that says a medicine treats a condition). Without these most
  // maps have almost no lines, because most links go to things that aren't dots.
  const through = new Map<string, Set<string>>();
  for (const e of input.edges)
    for (const [hub, end] of [
      [e.a, e.b],
      [e.b, e.a],
    ]) {
      if (drawn.has(hub)) continue;
      const d = asDrawn(end);
      if (!d || d === nodes[0].ref) continue;
      (through.get(hub) ?? through.set(hub, new Set()).get(hub)!).add(d);
    }
  for (const [hub, set] of through) {
    const hp = byRef.get(hub);
    // Never through another person's things, or a private thing that is hidden.
    if (!hp || (hp.person && hp.person !== person) || hp.kind === 'person' || (hp.sensitive && !input.showPrivate)) continue;
    const ends = [...set];
    // Two to 12 things: one hub joining everything (a big report) would only make a hairball.
    if (ends.length < 2 || ends.length > 12) continue;
    const via = shortOf(hp);
    // A star from the first (the newest drawn) keeps it to n-1 lines instead of every pair.
    for (const b of ends.slice(1)) {
      const a = ends[0];
      const k = [a, b].sort().join('|');
      if (seen.has(k)) continue;
      seen.add(k);
      links.push({ a, b, rel: `both linked to ${via}`, kind: 'shared', via });
    }
  }

  const attention = nodes.filter((n) => n.badge).sort((a, z) => RANK[a.badge!] - RANK[z.badge!]);
  return { nodes, links, groups, attention, hiddenPrivate };
}

/** Everything linked to one thing (the whole graph, not only what's drawn), for the tap panel. */
export function linkedTo(ref: string, points: Point[], edges: Edge[], person: string, showPrivate = false): { rel: string; out: boolean; point: Point }[] {
  const byRef = new Map(points.map((p) => [p.ref, p]));
  const out: { rel: string; out: boolean; point: Point }[] = [];
  const seen = new Set<string>();
  for (const e of edges) {
    if (e.a !== ref && e.b !== ref) continue;
    const p = byRef.get(e.a === ref ? e.b : e.a);
    if (!p || p.kind === 'person' || seen.has(p.ref)) continue;
    // Their own things, and the approved layer (general health pages). Never another person's.
    if (p.person && p.person !== person) continue;
    if (p.sensitive && !showPrivate) continue;
    seen.add(p.ref);
    out.push({ rel: e.rel, out: e.a === ref, point: p });
  }
  return out;
}
