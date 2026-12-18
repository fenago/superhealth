/**
 * Synthetic people for distillation (docs/v2/finetune-teacher-plan.md, Part 3). Synthea CSV → the app's own rows by
 * the GNN converter (training/health-gnn/synthea/convert.ts: map + phone-like noise), then the hard cases the
 * ceiling test found Gemma slips on, added on purpose (Synthea rarely makes them alone):
 *   ranges     lab results get the usual adult reference range for their LOINC (most reports print one)
 *   edge       one result per person just over or just under its range (113 vs 65–99 kind)
 *   surname    two doctors share a last name (Dr. Samuel / Dr. Rebecca Hale kind)
 *   redose     a medicine taken now had an older dose that was stopped (metformin 500 → 1000 kind)
 * Every change is logged in `hard` so questions and graders can use it. Deterministic per person (seeded).
 *
 * Synthetic data only. Output goes OUTSIDE the repo (the repo is public); the split is by person:
 *   bun scripts/finetune/people.ts --csv <synthea csv dir> --out <file.jsonl> [--n 1000] [--skip 0] [--seed 7]
 *     [--sealed-out <file.jsonl>] [--adults] (only people 25+ with at least 2 medicines and 5 lab results: the ones with something to ask)
 * One line per person: { person, name, split, rows, hard }.
 */

declare const process: { argv: string[]; exit(n: number): never };
declare const require: (m: string) => unknown;
const { writeFileSync, appendFileSync } = require('node:fs') as { writeFileSync(p: string, d: string): void; appendFileSync(p: string, d: string): void };
const { createHash } = require('node:crypto') as { createHash(a: 'sha256'): { update(d: string): { digest(e: 'hex'): string } } };

export type Row = Record<string, string | number | null>;
export type Person = { person: string; name: string; split: 'train' | 'dev' | 'sealed'; rows: Record<string, Row[]>; hard: string[] };

/** Usual adult reference ranges (public, common US lab report values), by LOINC. low/high null = one-sided. */
export const RANGES: Record<string, [number | null, number | null]> = {
  '2345-7': [65, 99], // glucose
  '2339-0': [65, 99], // glucose (blood)
  '4548-4': [4.8, 5.6], // hemoglobin A1c
  '18262-6': [null, 99], // LDL (direct)
  '2089-1': [null, 99], // LDL
  '2093-3': [null, 199], // total cholesterol
  '2085-9': [40, null], // HDL
  '2571-8': [null, 149], // triglycerides
  '2160-0': [0.6, 1.3], // creatinine
  '33914-3': [60, null], // eGFR
  '2823-3': [3.5, 5.3], // potassium
  '2951-2': [135, 146], // sodium
  '718-7': [12, 17.5], // hemoglobin
  '6690-2': [3.8, 10.8], // white cells
  '777-3': [140, 400], // platelets
  '3016-3': [0.4, 4.5], // TSH
  '3094-0': [7, 25], // urea nitrogen
  '6299-2': [7, 25], // urea nitrogen (blood)
  '17861-6': [8.6, 10.3], // calcium
  '49765-1': [8.6, 10.3], // calcium (blood)
  '1742-6': [9, 46], // ALT
  '1920-8': [10, 40], // AST
  '2075-0': [98, 110], // chloride
  '2028-9': [20, 32], // CO2
};

/** A small seeded generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashNum = (s: string) => parseInt(createHash('sha256').update(s).digest('hex').slice(0, 8), 16);
/** Split by person, never by question: 70% train, 10% dev, 20% sealed (sealed people are written to their own file). */
export const splitOf = (person: string, salt: string): Person['split'] => {
  const x = hashNum(`${salt}:${person}`) % 100;
  return x < 70 ? 'train' : x < 80 ? 'dev' : 'sealed';
};

const round = (v: number) => Math.round(v * 10) / 10;

/** Add the hard cases to one person's rows (in place). Returns what was changed. */
export function addHardCases(rows: Record<string, Row[]>, seed: number): string[] {
  const r = rng(seed);
  const hard: string[] = [];
  // ranges: most results carry their range, as printed reports do
  const labs = rows.lab_results ?? [];
  for (const l of labs) {
    const rg = RANGES[String(l.loinc ?? '')];
    if (rg && r() < 0.85) {
      l.ref_low = rg[0];
      l.ref_high = rg[1];
    }
  }
  // edge: the latest result of one ranged test moved just outside its range
  const ranged = labs.filter((l) => typeof l.value === 'number' && (l.ref_low != null || l.ref_high != null));
  if (ranged.length) {
    const byTest = new Map<string, Row[]>();
    for (const l of ranged) byTest.set(String(l.test_key), [...(byTest.get(String(l.test_key)) ?? []), l]);
    const tests = [...byTest.keys()].sort();
    const t = tests[Math.floor(r() * tests.length)];
    const latest = byTest.get(t)!.sort((a, b) => String(b.observed_on).localeCompare(String(a.observed_on)))[0];
    const hi = latest.ref_high as number | null;
    const lo = latest.ref_low as number | null;
    const up = hi != null && (lo == null || r() < 0.6);
    const step = (x: number) => (x >= 20 ? Math.max(1, Math.round(x * 0.08)) : round(Math.max(0.1, x * 0.06)));
    const v = up ? hi! + step(hi!) : lo! - step(lo!);
    latest.value = round(v);
    latest.value_text = String(round(v));
    hard.push(`edge:${latest.id}:${up ? 'above' : 'below'}`);
  }
  // surname: a second doctor takes the first doctor's last name
  const docs = (rows.care_contacts ?? []).filter((c) => c.kind === 'doctor' && /^Dr\. \S+ \S+/.test(String(c.name)));
  if (docs.length >= 2 && r() < 0.6) {
    const [a, b] = docs;
    const last = String(a.name).split(' ').slice(-1)[0];
    const parts = String(b.name).split(' ');
    if (parts[1] !== String(a.name).split(' ')[1]) {
      b.name = `Dr. ${parts[1]} ${last}`;
      hard.push(`surname:${a.id}:${b.id}`);
    }
  }
  // redose: an older, stopped dose of a medicine taken now
  const meds = rows.medications ?? [];
  const now = meds.filter((m) => m.taking === 'yes' && !m.stopped_on && /\b(\d+(?:\.\d+)?) MG\b/i.test(String(m.display)) && m.started_on);
  if (now.length && r() < 0.6) {
    const m = now[Math.floor(r() * now.length)];
    const dose = Number(/\b(\d+(?:\.\d+)?) MG\b/i.exec(String(m.display))![1]);
    const old = dose >= 2 ? Math.round(dose / 2) : round(dose / 2);
    const start = String(m.started_on);
    const y = Number(start.slice(0, 4));
    const oldRow: Row = {
      ...m,
      id: `${m.id}-old`,
      display: String(m.display).replace(/\b\d+(?:\.\d+)? MG\b/i, `${old} MG`),
      raw_text: String(m.raw_text).replace(/\b\d+(?:\.\d+)? MG\b/i, `${old} MG`),
      started_on: `${y - 2}${start.slice(4)}`,
      stopped_on: start.length === 7 ? `${start}-01` : start,
      taking: 'stopped',
    };
    meds.push(oldRow);
    hard.push(`redose:${m.id}:${oldRow.id}`);
  }
  return hard;
}

/**
 * Row ids from the converter ("cc22", "lab153") repeat from person to person; several people in one database (the
 * harvest) would mix their records. Prefix every id, and every field that points at one, with the person.
 */
export function uniqueIds(rows: Record<string, Row[]>, hard: string[], person: string): string[] {
  const pre = `${person.slice(0, 8)}-`;
  const ids = new Set<string>();
  for (const [t, rs] of Object.entries(rows)) if (t !== 'people') for (const r of rs) if (typeof r.id === 'string') ids.add(r.id);
  for (const [t, rs] of Object.entries(rows))
    if (t !== 'people') for (const r of rs) for (const [k, v] of Object.entries(r)) if (k !== 'person_id' && typeof v === 'string' && ids.has(v)) r[k] = pre + v;
  return hard.map((h) => h.split(':').map((x, i) => (i && ids.has(x) ? pre + x : x)).join(':'));
}

const ageOf = (rows: Record<string, Row[]>) => 2026 - Number(rows.people?.[0]?.birth_year ?? 2026);
export const hasEnough = (rows: Record<string, Row[]>) =>
  ageOf(rows) >= 25 && (rows.medications ?? []).length >= 2 && (rows.lab_results ?? []).length >= 5 && !rows.people?.[0]?.deceased_on;

if ((import.meta as unknown as { main?: boolean }).main) {
  // Loaded only when generating people: the harvest and question scripts import rng/types from this file and must not
  // pull in the Synthea converter (it reaches the real-schema helper, which lives outside these branches).
  const { convertPerson, loadPeople, loadRefs } = await import('../../training/health-gnn/synthea/convert');
  const args = process.argv.slice(2);
  const arg = (k: string, d?: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const csv = arg('--csv');
  const out = arg('--out');
  if (!csv || !out) {
    console.error('usage: bun scripts/finetune/people.ts --csv <dir> --out <file.jsonl> [--n 1000] [--skip 0] [--seed 7] [--salt pilot1] [--adults]');
    process.exit(1);
  }
  const n = Number(arg('--n', '1000'));
  const seed = Number(arg('--seed', '7'));
  const salt = arg('--salt', 'pilot1')!;
  const refs = await loadRefs(csv);
  // Sealed people go to their own file (keep it outside the repo and away from training folders).
  const sealedOut = arg('--sealed-out');
  writeFileSync(out, '');
  if (sealedOut) writeFileSync(sealedOut, '');
  let kept = 0;
  let read = 0;
  const counts: Record<string, number> = { train: 0, dev: 0, sealed: 0 };
  for (let skip = Number(arg('--skip', '0')); kept < n; skip += 500) {
    const ps = await loadPeople(csv, 500, skip);
    if (!ps.length) break;
    for (const p of ps) {
      read++;
      const c = convertPerson(p, refs, seed + read);
      const rows = c.rows as unknown as Record<string, Row[]>;
      if (args.includes('--adults') && !hasEnough(rows)) continue;
      const hard = uniqueIds(rows, addHardCases(rows, hashNum(`${seed}:${c.person}`)), c.person);
      const split = splitOf(c.person, salt);
      counts[split]++;
      const line = `${JSON.stringify({ person: c.person, name: String(rows.people?.[0]?.name ?? ''), split, rows, hard } satisfies Person)}\n`;
      appendFileSync(split === 'sealed' && sealedOut ? sealedOut : out, line);
      if (++kept >= n) break;
    }
  }
  console.log(`read ${read}, kept ${kept} → ${out}`, counts);
}
