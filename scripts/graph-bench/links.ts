/**
 * Does the graph hold true links only, and all of them? (docs/benchmarks/graph-bench/README.md, rows 1 and 2.)
 * Compares the graph the app builds for the made-up people with truth.ts, the correct map written by hand from the
 * raw records by a separate helper that never saw how the graph is built.
 *
 *   bun scripts/graph-bench/links.ts [--who walt] [--show]      (--show lists every miss and every extra link)
 *
 * A truth endpoint is found by any of a thing's names (pg_names), so "HGB A1C" printed by one lab and "Hemoglobin
 * A1c" are the same test when the graph made them one. Reported per relation: links found (recall), graph links
 * that are true (precision), dates that agree, and things whose current/former state is right.
 * Synthetic data only.
 */
import { sql, TODAY } from '../chat-harness';
import { TRUTH_LINKS, TRUTH_THINGS } from './truth';

declare const Bun: { argv: string[] };
declare const process: { exit(n: number): never };
const args = Bun.argv.slice(2);
const who = args.includes('--who') ? args[args.indexOf('--who') + 1] : null;
const show = args.includes('--show');
type R = Record<string, any>;

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(dr|md|do|np|inc|llc)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
// Kinds the graph may use for a truth kind.
const KINDS: Record<string, string[]> = {
  medicine: ['medicine', 'supplement'],
  supplement: ['supplement', 'medicine'],
  clinic: ['clinic', 'hospital', 'lab'],
  hospital: ['hospital', 'clinic'],
  lab: ['lab', 'clinic'],
  person: ['person'],
  condition: ['condition', 'symptom'],
  substance: ['substance', 'medicine'],
};
const people = [...new Set(TRUTH_LINKS.map((l) => l.who).concat(TRUTH_THINGS.map((t) => t.who)))].filter((p) => !who || p === who);
const RELS = [...new Set(TRUTH_LINKS.map((l) => l.rel))];

const stat: Record<string, { truth: number; found: number; graph: number; right: number; dates: number; datesRight: number }> = {};
const S = (rel: string) => (stat[rel] ??= { truth: 0, found: 0, graph: 0, right: 0, dates: 0, datesRight: 0 });
const missed: string[] = [];
const extra: string[] = [];
const sugg: string[] = [];
const wrongDates: string[] = [];
let things = 0;
let textTruth = 0;
let textFound = 0;
let thingsFound = 0;
let stateRight = 0;
const wrongState: string[] = [];

for (const p of people) {
  const nodes = await sql.all<R>(`SELECT id, kind, name, state FROM pg_nodes WHERE scope = ? AND layer = 'thing'`, p);
  const names = await sql.all<R>(`SELECT node_id, name FROM pg_names WHERE scope = ?`, p);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const nameIdx = new Map<string, Set<string>>();
  for (const n of [...nodes.map((x) => ({ node_id: x.id, name: x.name })), ...names]) {
    if (!byId.has(n.node_id)) continue;
    const k = norm(String(n.name));
    if (!nameIdx.has(k)) nameIdx.set(k, new Set());
    nameIdx.get(k)!.add(n.node_id);
  }
  const find = (kind: string, name: string): string[] => {
    const ok = KINDS[kind] ?? [kind];
    const k = norm(name);
    let ids = [...(nameIdx.get(k) ?? [])].filter((id) => ok.includes(byId.get(id)!.kind));
    // "Sacubitril / Valsartan" vs "Sacubitril Valsartan"; "Losartan" vs "Losartan Potassium": a name that starts the other.
    if (!ids.length) ids = nodes.filter((n) => ok.includes(n.kind) && (norm(n.name).startsWith(`${k} `) || k.startsWith(`${norm(n.name)} `))).map((n) => n.id);
    return ids;
  };
  const edges = (await sql.all<R>(`SELECT a, rel, b, valid_from, valid_until, suggested FROM pg_edges WHERE scope = ?`, p)).filter((e) => byId.has(e.a) && byId.has(e.b) && RELS.includes(e.rel));

  // Recall and dates: each true link, found in the graph?
  const matched = new Set<R>();
  // The hand map lists a test by each lab's name ("BUN" at one lab, "UREA NITROGEN (BUN)" at the next); the graph
  // makes them one test. True links that land on the same graph link are dated together: earliest start, latest end.
  const span = new Map<R, { from?: string; until?: string }>();
  for (const t of TRUTH_LINKS.filter((l) => l.who === p)) {
    const A = find(t.a.kind, t.a.name);
    const B = find(t.b.kind, t.b.name);
    const e = edges.find((x) => x.rel === t.rel && A.includes(x.a) && B.includes(x.b));
    if (!e) continue;
    const g = span.get(e) ?? {};
    if (t.from && (!g.from || t.from < g.from)) g.from = t.from;
    if (t.until !== undefined && (g.until === undefined || (g.until && (!t.until || t.until > g.until)))) g.until = t.until;
    span.set(e, g);
  }
  // Which true links free text states: both ends named in one of their documents (a doctor by surname). Reported
  // apart (row "in their notes"), the fair recall for a graph built from notes alone (BENCH_NOTES_ONLY=1).
  const docs = (await sql.all<R>(`SELECT extracted_text FROM documents WHERE person_id = ? AND extracted_text IS NOT NULL`, p).catch(() => [] as R[])).map((d) => ` ${norm(String(d.extracted_text))} `);
  const named = (kind: string, name: string) => {
    const k = norm(name);
    const keys = [k, ...(['doctor'].includes(kind) ? [k.split(' ').pop() ?? k] : [])].filter((x) => x.length >= 3);
    return (d: string) => keys.some((x) => d.includes(` ${x} `));
  };
  for (const t0 of TRUTH_LINKS.filter((l) => l.who === p)) {
    let t = t0;
    const s = S(t.rel);
    s.truth++;
    const A = find(t.a.kind, t.a.name);
    const B = find(t.b.kind, t.b.name);
    const hit = edges.filter((e) => e.rel === t.rel && A.includes(e.a) && B.includes(e.b));
    const na = named(t.a.kind, t.a.name);
    const nb = named(t.b.kind, t.b.name);
    if (docs.some((d) => na(d) && nb(d))) {
      textTruth++;
      if (hit.length) textFound++;
    }
    if (!hit.length) {
      missed.push(`${p}: ${t.a.kind}:${t.a.name} -${t.rel}-> ${t.b.kind}:${t.b.name}${A.length ? '' : ' [no thing for a]'}${B.length ? '' : ' [no thing for b]'}  (${t.why})`);
      continue;
    }
    s.found++;
    for (const h of hit) matched.add(h);
    if (t.until !== undefined || t.from !== undefined) {
      s.dates++;
      const e = hit[0];
      t = { ...t, ...span.get(e) };
      // The hand map gives a link still in use its last row as "until" (last seen); the graph leaves it open.
      // Ends agree within 3 months (a doctor's last order vs. the day he retired); starts within a month.
      const near = (x: string, y: string, days: number) => Math.abs(Date.parse(`${x.slice(0, 10).padEnd(10, '-01').replace(/-$/, '-01')}T00:00:00Z`) - Date.parse(`${y.slice(0, 10).padEnd(10, '-01').replace(/-$/, '-01')}T00:00:00Z`)) <= days * 86_400_000;
      const stillUsed = !!t.until && near(t.until, TODAY, 400);
      const untilOk = t.until ? (e.valid_until ? e.valid_until === 'ended' || near(e.valid_until, t.until, 92) : stillUsed) : !e.valid_until;
      const fromOk = !t.from || !e.valid_from || near(e.valid_from, t.from, 31);
      if (untilOk && fromOk) s.datesRight++;
      else wrongDates.push(`${p}: ${t.a.name} -${t.rel}-> ${t.b.name}: truth ${t.from ?? '?'}..${t.until ?? 'now'}, graph ${e.valid_from ?? '?'}..${e.valid_until ?? 'now'}`);
    }
  }
  // Precision: each graph link of a relation the truth covers, is it true? (Supplies are outside the hand map by its
  // own rule: test strips and pen needles are not medicines. The app keeps them with the medicines, as people do.)
  for (const e of edges) {
    if (/\b(strips?|needles?|lancets?|syringes?|meter|sensors?)\b/i.test(byId.get(e.a)!.name)) continue;
    // A suggested link is shown to the person as "not sure" until they confirm it: counted apart, not as a claim.
    if (e.suggested) {
      sugg.push(`${p}: ${byId.get(e.a)!.name} -${e.rel}-> ${byId.get(e.b)!.name}${matched.has(e) ? ' (true)' : ''}`);
      continue;
    }
    const s = S(e.rel);
    s.graph++;
    if (matched.has(e)) s.right++;
    else extra.push(`${p}: ${byId.get(e.a)!.kind}:${byId.get(e.a)!.name} -${e.rel}-> ${byId.get(e.b)!.kind}:${byId.get(e.b)!.name}`);
  }
  // State: current or former.
  for (const t of TRUTH_THINGS.filter((x) => x.who === p)) {
    things++;
    const ids = find(t.kind, t.name);
    if (!ids.length) {
      wrongState.push(`${p}: ${t.kind}:${t.name} not in the graph (${t.why})`);
      continue;
    }
    thingsFound++;
    const st = ids.map((id) => String(byId.get(id)!.state));
    const right = t.state === 'current' ? st.includes('current') : st.every((x) => x !== 'current');
    if (right) stateRight++;
    else wrongState.push(`${p}: ${t.kind}:${t.name} is ${t.state}, graph says ${st.join('/')} (${t.why})`);
  }
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '—');
console.log('| link | true links | found (recall) | graph links | true (precision) | dates right |');
console.log('|---|---|---|---|---|---|');
const tot = { truth: 0, found: 0, graph: 0, right: 0, dates: 0, datesRight: 0 };
for (const [rel, s] of Object.entries(stat).sort()) {
  for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += s[k];
  console.log(`| ${rel} | ${s.truth} | ${s.found} (${pct(s.found, s.truth)}) | ${s.graph} | ${s.right} (${pct(s.right, s.graph)}) | ${s.datesRight}/${s.dates} |`);
}
console.log(`| **all** | **${tot.truth}** | **${tot.found} (${pct(tot.found, tot.truth)})** | **${tot.graph}** | **${tot.right} (${pct(tot.right, tot.graph)})** | **${tot.datesRight}/${tot.dates}** |`);
console.log(`\ntrue links their notes state (both ends named in one document): ${textTruth}, found ${textFound} (${textTruth ? Math.round((100 * textFound) / textTruth) : 0}%)`);
console.log(`\nsuggested links (not counted above; the person confirms them): ${sugg.length}, ${sugg.filter((x) => x.endsWith('(true)')).length} of them true`);
console.log(`\nthings: ${thingsFound}/${things} in the graph, ${stateRight}/${things} with the right current/former state`);
if (show) {
  console.log(`\n## Suggested, for the person to confirm (${sugg.length}, ${sugg.filter((x) => x.endsWith('(true)')).length} true)\n${sugg.join('\n')}`);
  console.log(`\n## Missed (${missed.length})\n${missed.join('\n')}`);
  console.log(`\n## In the graph, not in the truth (${extra.length})\n${extra.join('\n')}`);
  console.log(`\n## Dates (${wrongDates.length})\n${wrongDates.join('\n')}`);
  console.log(`\n## State (${wrongState.length})\n${wrongState.join('\n')}`);
}
process.exit(0);
