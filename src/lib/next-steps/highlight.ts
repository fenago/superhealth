import { APPROVED_LINKS } from '@/data/approved-links';
import type { MessageKey } from '@/i18n';
import type { Edge } from '@/lib/graph/links';
import type { Point } from '@/lib/graph/points';
import { shortMed } from '@/lib/home-picks';
import { isSensitiveName } from '@/lib/sensitive';

/**
 * "From your health map": one true thing from the person's own rows and links, a new one each day. Worked out in code,
 * never written by AI. It says that two things are linked only when that link is in the graph, and never that one
 * caused the other. Private, suggested and merely possible things are left out. Pure: scripts/next-steps-selftest.ts.
 */
export type Highlight = { id: string; text: MessageKey; vars: Record<string, string | number>; /** The dot it opens on the map. */ open: string };
type Row = Record<string, any>;

const row = (p: Point) => (p.row ?? {}) as Row;
const DAY = 86_400_000;
const ago = (iso: string, today: string) => (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${iso}T12:00:00Z`)) / DAY;
const clean = (s: unknown) => String(s ?? '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
const num = (n: number) => String(n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);

function nameOf(p: Point): string {
  const r = row(p);
  if (p.kind === 'medicine') return shortMed(String(r.display || r.raw_text || p.label));
  if (p.kind === 'lab_result') return clean(r.name);
  return clean(String(r.label ?? r.name ?? p.label).split(/[.;\n]/)[0]).slice(0, 60);
}

export function highlights(input: { person: string; points: Point[]; edges: Edge[]; today: string }): Highlight[] {
  const { person, today } = input;
  const out: Highlight[] = [];
  const mine = new Map<string, { p: Point; name: string }>();
  for (const p of input.points) {
    const r = row(p);
    if (p.person !== person || p.sensitive || p.suggested || r.sensitive === 1 || r.clinical_status === 'suspected') continue;
    if (p.kind === 'medicine' && (r.stopped_on || r.stoppedOn)) continue;
    if (p.kind === 'condition' && r.category && r.category !== 'condition') continue;
    const name = nameOf(p);
    if (!name || isSensitiveName(name) || isSensitiveName(p.label)) continue;
    mine.set(p.ref, { p, name });
  }

  // Newest result against the first one from the two years before it: same test, same unit, real dates.
  const series = new Map<string, Point[]>();
  for (const { p } of mine.values())
    if (p.kind === 'lab_result' && p.date && row(p).test_key && row(p).value != null && Number.isFinite(Number(row(p).value))) series.set(row(p).test_key, [...(series.get(row(p).test_key) ?? []), p]);
  const newest = new Set<string>();
  for (const [key, ps] of series) {
    const xs = ps.sort((a, b) => a.date!.localeCompare(b.date!));
    const last = xs[xs.length - 1];
    newest.add(last.ref);
    const unit = String(row(last).unit ?? '').trim();
    const first = xs.find((p) => p.date! < last.date! && ago(p.date!, last.date!) <= 730 && String(row(p).unit ?? '').trim().toLowerCase() === unit.toLowerCase());
    if (!first || ago(last.date!, today) > 400) continue;
    const a = Number(row(first).value);
    const d = Number(row(last).value) - a;
    if (!a || Math.abs(d / a) < 0.05 || num(Math.abs(d)) === '0') continue;
    out.push({ id: `trend:${key}`, text: d < 0 ? 'nextstep.hlDown' : 'nextstep.hlUp', vars: { test: mine.get(last.ref)!.name, change: `${num(Math.abs(d))}${unit ? (unit === '%' ? '' : ' ') + unit : ''}`, since: first.date! }, open: last.ref });
  }

  const live = input.edges.filter((e) => !e.suggested && (!e.until || e.until > today));
  // What each medicine is for, as the record says.
  const meds = new Map<string, Set<string>>();
  for (const e of live) if (e.rel === 'for' && mine.get(e.a)?.p.kind === 'medicine' && mine.get(e.b)?.p.kind === 'condition') meds.set(e.b, (meds.get(e.b) ?? new Set()).add(e.a));
  for (const [cond, refs] of meds) {
    const name = mine.get(cond)!.name;
    const names = new Set([...refs].map((r) => mine.get(r)!.name.toLowerCase()));
    if (names.size > 1) out.push({ id: `for:${cond}`, text: 'nextstep.hlMeds', vars: { n: names.size, name }, open: cond });
    else out.push({ id: `for:${cond}`, text: 'nextstep.hlMed', vars: { med: mine.get([...refs][0])!.name, name }, open: cond });
  }
  // A result ordered or recorded for a condition.
  for (const e of live) if (e.rel === 'test for' && newest.has(e.a) && mine.get(e.b)?.p.kind === 'condition') out.push({ id: `test:${e.a}`, text: 'nextstep.hlTest', vars: { test: mine.get(e.a)!.name, name: mine.get(e.b)!.name }, open: e.a });

  // A test doctors use to keep an eye on a medicine they take: both records reach the reviewed library, and it joins them.
  const about = (lib: string, kind: string) => live.filter((e) => e.b === lib && mine.get(e.a)?.p.kind === kind && (kind !== 'lab_result' || newest.has(e.a))).map((e) => e.a);
  for (const l of APPROVED_LINKS) {
    if (l.rel !== 'monitors' || !l.b.startsWith('drug:')) continue;
    const [lab] = about(l.a, 'lab_result');
    const [med] = about(l.b, 'medicine');
    if (lab && med) out.push({ id: `watch:${lab}:${med}`, text: 'nextstep.hlWatch', vars: { test: mine.get(lab)!.name, med: mine.get(med)!.name }, open: lab });
  }

  // Someone on the care team who ties several things together.
  const around = new Map<string, Set<string>>();
  for (const e of live)
    for (const [x, y] of [[e.a, e.b], [e.b, e.a]]) if (mine.get(x)?.p.kind === 'doctor' && mine.has(y)) around.set(x, (around.get(x) ?? new Set()).add(y));
  for (const [ref, xs] of around) if (xs.size >= 3) out.push({ id: `doctor:${ref}`, text: 'nextstep.hlDoctor', vars: { name: mine.get(ref)!.name, n: xs.size }, open: ref });

  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Today's: the same one all day, the next one tomorrow. */
export function highlightOfDay(xs: Highlight[], today: string): Highlight | null {
  return xs.length ? xs[Math.floor(Date.parse(`${today}T12:00:00Z`) / DAY) % xs.length] : null;
}
