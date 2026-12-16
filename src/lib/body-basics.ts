/**
 * Body basics for each person: height, weight (with dates, so it shows change over time), waist,
 * smoking, alcohol and exercise. These shape lab ranges, medicine doses the pharmacist checks,
 * screening advice and every AI answer (ai-profile.ts adds the line). Saved on this phone only.
 * Every change is also written as records the health graph is built from (AGENTS.md: all personal data
 * goes into the graph): Height, Weight, Waist and BMI as vitals; smoking, alcohol and activity as lifestyle facts.
 *
 * The math and the profile line are pure (checked by scripts/care-selftest.ts with bun); storage is
 * loaded lazily. On a phone the records are the only copy (loadBody reads them back); the kv blob keeps the
 * units setting, and is the whole stand-in only on web.
 */
export type Smoke = 'never' | 'former' | 'current';
export type Drink = 'none' | 'some' | 'most';
export type WeightEntry = { at: number; lb: number };
export type Body = {
  /** Height in inches. */
  heightIn?: number;
  weights?: WeightEntry[];
  /** Waist in inches. */
  waistIn?: number;
  smoke?: Smoke;
  drink?: Drink;
  /** Days a week with 30 minutes of movement. */
  activeDays?: number;
  /** How they like to enter it: feet, inches and pounds (us) or centimeters and kilograms (metric). Stored values stay in inches and pounds. */
  units?: 'us' | 'metric';
  updated?: number;
};

export const inToCm = (i: number) => Math.round(i * 2.54);
export const lbToKg = (lb: number) => Math.round(lb * 0.4536 * 10) / 10;
export const ftIn = (i: number) => `${Math.floor(i / 12)} ft ${Math.round(i % 12)} in`;

/** "5'10", "5 ft 10", "70 in", "178 cm" → inches. */
export function parseHeight(s: string): number | undefined {
  // iPhone keyboards type curly quotes (5’10”).
  const t = s.trim().toLowerCase().replace(/[’‘′`]/g, "'").replace(/[”“″]/g, '"');
  let m = /^(\d)\s*(?:'|ft|feet|pies?)\s*(\d{1,2}(?:\.\d)?)?\s*(?:"|in|inches|pulgadas)?$/.exec(t);
  if (m) return Number(m[1]) * 12 + Number(m[2] ?? 0);
  m = /^(\d{2,3}(?:\.\d)?)\s*cm$/.exec(t);
  if (m) return Math.round((Number(m[1]) / 2.54) * 10) / 10;
  m = /^(\d{2}(?:\.\d)?)\s*(?:in|inches|")?$/.exec(t);
  if (m && Number(m[1]) >= 30 && Number(m[1]) <= 96) return Number(m[1]);
  return undefined;
}
/** "180", "180 lb", "82 kg" → pounds. */
export function parseWeight(s: string): number | undefined {
  const m = /^(\d{2,3}(?:\.\d)?)\s*(lb|lbs|pounds|libras|kg|kilos?)?$/i.exec(s.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  const lb = /^k/i.test(m[2] ?? '') ? Math.round(n / 0.4536) : n;
  return lb >= 20 && lb <= 900 ? lb : undefined;
}

export const latestWeight = (b: Body): WeightEntry | undefined => [...(b.weights ?? [])].sort((a, c) => c.at - a.at)[0];

/** Body mass index from height and the latest weight, one decimal. */
export function bmi(b: Body): number | undefined {
  const w = latestWeight(b);
  if (!b.heightIn || !w) return undefined;
  return Math.round(((703 * w.lb) / (b.heightIn * b.heightIn)) * 10) / 10;
}

/** Change since the first saved weight: "-6 lb since Mar 2026". */
export function weightChange(b: Body): { lb: number; since: number } | undefined {
  const ws = [...(b.weights ?? [])].sort((a, c) => a.at - c.at);
  if (ws.length < 2) return undefined;
  return { lb: Math.round((ws[ws.length - 1].lb - ws[0].lb) * 10) / 10, since: ws[0].at };
}

const SMOKE: Record<Smoke, string> = { never: 'never smoked', former: 'used to smoke', current: 'smokes now' };
const DRINK: Record<Drink, string> = { none: 'no alcohol', some: 'some alcohol', most: 'alcohol most days' };
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** One line for the AI profile, or '' when nothing is saved. */
export function bodyLine(b: Body | null | undefined): string {
  if (!b) return '';
  const w = latestWeight(b);
  const ch = weightChange(b);
  const bits = [
    b.heightIn ? `height ${ftIn(b.heightIn)} (${inToCm(b.heightIn)} cm)` : '',
    w ? `weight ${w.lb} lb (${lbToKg(w.lb)} kg) on ${day(w.at)}` : '',
    ch && ch.lb ? `${ch.lb > 0 ? '+' : ''}${ch.lb} lb since ${day(ch.since)}` : '',
    bmi(b) ? `BMI ${bmi(b)}` : '',
    b.waistIn ? `waist ${b.waistIn} in` : '',
    b.smoke ? SMOKE[b.smoke] : '',
    b.drink ? DRINK[b.drink] : '',
    b.activeDays !== undefined ? `active ${b.activeDays} days a week` : '',
  ].filter(Boolean);
  return bits.length ? `Body: ${bits.join('; ')}` : '';
}

/** Add today's weight (replaces one saved the same day). */
export function withWeight(b: Body, lb: number, at = Date.now()): Body {
  const d = day(at);
  const rest = (b.weights ?? []).filter((x) => day(x.at) !== d);
  return { ...b, weights: [...rest, { at, lb }].sort((a, c) => a.at - c.at).slice(-200), updated: at };
}

/* ---------------- into the graph's records (pure plan; written by saveBody) ---------------- */

/** A vital to add: names and units match health-import.ts and the FHIR reader, so the graph sees one series. */
export type BodyVital = { name: 'Height' | 'Weight' | 'Waist' | 'BMI'; value_text: string; unit: string; measured_on: string; measured_at?: number };
/** A lifestyle fact (loose_facts, category lifestyle), kept one per topic by its tag. */
export type BodyFact = { tag: 'body:smoke' | 'body:drink' | 'body:active'; text: string };

const SMOKE_TEXT: Record<Smoke, string> = { never: 'Smoking: never smoked', former: 'Smoking: used to smoke', current: 'Smoking: smokes now' };
const DRINK_TEXT: Record<Drink, string> = { none: 'Alcohol: none', some: 'Alcohol: sometimes', most: 'Alcohol: most days' };
const ymdOf = (ms: number) => new Date(ms).toLocaleDateString('en-CA');

/**
 * What changed between two saves, as records: new vitals (a changed height, waist or BMI; each new weight with
 * its own date) and the lifestyle facts to set or clear. Pure (checked by scripts/care-selftest.ts).
 */
export function bodyRecords(prev: Body, next: Body, today: string): { vitals: BodyVital[]; facts: BodyFact[]; clear: BodyFact['tag'][] } {
  const vitals: BodyVital[] = [];
  if (next.heightIn && next.heightIn !== prev.heightIn) vitals.push({ name: 'Height', value_text: String(next.heightIn), unit: 'in', measured_on: today });
  if (next.waistIn && next.waistIn !== prev.waistIn) vitals.push({ name: 'Waist', value_text: String(next.waistIn), unit: 'in', measured_on: today });
  const had = new Set((prev.weights ?? []).map((w) => `${w.at}:${w.lb}`));
  for (const w of next.weights ?? []) if (!had.has(`${w.at}:${w.lb}`)) vitals.push({ name: 'Weight', value_text: String(Math.round(w.lb * 10) / 10), unit: 'lb', measured_on: ymdOf(w.at), measured_at: w.at });
  const b0 = bmi(prev);
  const b1 = bmi(next);
  if (b1 !== undefined && b1 !== b0) vitals.push({ name: 'BMI', value_text: String(b1), unit: 'kg/m2', measured_on: today });
  const facts: BodyFact[] = [];
  const clear: BodyFact['tag'][] = [];
  const topic = (tag: BodyFact['tag'], a: unknown, b: unknown, text: string | undefined) => {
    if (a === b) return;
    if (text) facts.push({ tag, text });
    else clear.push(tag);
  };
  topic('body:smoke', prev.smoke, next.smoke, next.smoke ? SMOKE_TEXT[next.smoke] : undefined);
  topic('body:drink', prev.drink, next.drink, next.drink ? DRINK_TEXT[next.drink] : undefined);
  topic('body:active', prev.activeDays, next.activeDays, next.activeDays === undefined ? undefined : `Active 30 minutes: ${next.activeDays} days a week`);
  return { vitals, facts, clear };
}

/** Write the plan: vitals are added (history kept); a lifestyle fact replaces the old one on the same topic. */
async function writeBodyRecords(pid: string, plan: ReturnType<typeof bodyRecords>) {
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable || (!plan.vitals.length && !plan.facts.length && !plan.clear.length)) return;
  const repo = await import('@/lib/repo');
  // A weight typed again the same day replaces the one typed earlier that day (like withWeight); device weights stay.
  const newW = plan.vitals.filter((v) => v.name === 'Weight');
  if (newW.length) {
    const days = new Set(newW.map((v) => v.measured_on));
    for (const r of await repo.vitals.list(pid))
      if (r.name === 'Weight' && r.source === 'typed' && !r.source_detail && days.has(r.measured_on ?? '')) await repo.vitals.remove(r.id);
  }
  for (const v of plan.vitals) await repo.vitals.add(pid, { ...v, source: 'typed', status: 'confirmed' } as never);
  const tags = new Set<string>([...plan.facts.map((f) => f.tag), ...plan.clear]);
  if (tags.size) {
    const old = await repo.looseFacts.list(pid);
    for (const r of old) {
      let rt: string[] = [];
      try {
        rt = JSON.parse(r.tags ?? '[]');
      } catch {}
      if (rt.some((x) => tags.has(x))) await repo.looseFacts.remove(r.id);
    }
  }
  for (const f of plan.facts) await repo.looseFacts.add(pid, { text: f.text, category: 'lifestyle', tags: JSON.stringify([f.tag]), happened_on: null, source_label: null, source: 'typed', status: 'confirmed' } as never);
}

/* ---------------- back from the graph's records (pure) ---------------- */

type VitalLike = { name: string; value_text: string; value_num?: number | null; unit: string | null; measured_on: string | null; measured_at?: number | null; created_at: number };
type FactLike = { text: string; tags?: string | null };
const numOf = (v: VitalLike) => (v.value_num != null ? v.value_num : parseFloat(String(v.value_text).replace(',', '.')));
/** When a reading was taken: its time, else noon on its day (stable between loads), else when it was saved. */
const when = (v: VitalLike) => {
  const t = v.measured_at ?? (v.measured_on ? new Date(`${v.measured_on}T12:00:00`).getTime() : NaN);
  return Number.isFinite(t) ? t : v.created_at;
};
const toIn = (v: VitalLike) => {
  const n = numOf(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const u = (v.unit ?? '').toLowerCase();
  return Math.round((u === 'cm' ? n / 2.54 : u === 'm' ? (n * 100) / 2.54 : n) * 10) / 10;
};
const toLb = (v: VitalLike) => {
  const n = numOf(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round((/^kg/i.test(v.unit ?? '') ? n / 0.4536 : n) * 10) / 10;
};
const tagsOf = (f: FactLike): string[] => {
  try {
    const t = JSON.parse(f.tags ?? '[]');
    return Array.isArray(t) ? t : [];
  } catch {
    return [];
  }
};
const back = <K extends string>(m: Record<K, string>, text: string) => (Object.keys(m) as K[]).find((k) => m[k] === text);

/**
 * Body basics read back from the person's records: the newest Height and Waist, every Weight (typed here,
 * from Apple Health / Health Connect or a record; one per day, the latest that day) and the body:* lifestyle
 * facts. So an edit or an import anywhere shows in the card. Pure (checked by scripts/graph-gaps-profile-selftest.ts).
 */
export function bodyFromRecords(vitals: VitalLike[], facts: FactLike[]): Body {
  const newest = (name: string) => vitals.filter((v) => v.name === name).sort((a, b) => when(b) - when(a) || b.created_at - a.created_at)[0];
  const out: Body = {};
  const h = newest('Height');
  if (h) out.heightIn = toIn(h);
  const w = newest('Waist');
  if (w) out.waistIn = toIn(w);
  const byDay = new Map<string, { at: number; lb: number; c: number }>();
  for (const v of vitals) {
    if (v.name !== 'Weight') continue;
    const lb = toLb(v);
    if (lb === undefined) continue;
    const at = when(v);
    const d = v.measured_on ?? ymdOf(at);
    const had = byDay.get(d);
    if (!had || at > had.at || (at === had.at && v.created_at > had.c)) byDay.set(d, { at, lb, c: v.created_at });
  }
  if (byDay.size) out.weights = [...byDay.values()].sort((a, b) => a.at - b.at).slice(-200).map(({ at, lb }) => ({ at, lb }));
  for (const f of facts) {
    const tags = tagsOf(f);
    if (tags.includes('body:smoke')) out.smoke = back(SMOKE_TEXT, f.text) ?? out.smoke;
    if (tags.includes('body:drink')) out.drink = back(DRINK_TEXT, f.text) ?? out.drink;
    if (tags.includes('body:active')) {
      const n = /(\d+)\s*days/.exec(f.text);
      if (n) out.activeDays = Number(n[1]);
    }
  }
  if (out.heightIn === undefined) delete out.heightIn;
  if (out.waistIn === undefined) delete out.waistIn;
  return out;
}

/* ---------------- storage (per person, on this phone) ---------------- */

/**
 * On a phone the records are the only copy; the kv blob keeps just the units choice (a display setting).
 * On web (no database, no graph) the blob is the whole stand-in.
 */
const key = (pid: string) => `hsl-body-${pid}`;
const flagKey = (pid: string) => `hsl-body-graph-${pid}`;
const store = async () => (await import('@/lib/store')).default;
const readBlob = async (pid: string): Promise<Body> => {
  try {
    return JSON.parse((await (await store()).getItem(key(pid))) ?? '{}') as Body;
  } catch {
    return {};
  }
};

export async function loadBody(pid: string): Promise<Body> {
  const blob = await readBlob(pid);
  const { dbAvailable } = await import('@/lib/db');
  if (!dbAvailable) return blob;
  try {
    await syncBodyOnce(pid);
    const repo = await import('@/lib/repo');
    const [vs, fs] = await Promise.all([repo.vitals.list(pid), repo.looseFacts.list(pid)]);
    const b = bodyFromRecords(vs, fs.filter((f) => f.category === 'lifestyle'));
    return blob.units ? { ...b, units: blob.units } : b;
  } catch (e) {
    console.warn('body ← records', e);
    return blob;
  }
}
export async function saveBody(pid: string, b: Body) {
  const prev = await loadBody(pid);
  const st = await store();
  const { dbAvailable } = await import('@/lib/db');
  // Once copied into the records, the blob holds only the units setting (records are the one copy).
  const onlyUnits = dbAvailable && !!(await st.getItem(flagKey(pid)));
  await st.setItem(key(pid), JSON.stringify(onlyUnits ? { units: b.units, updated: Date.now() } : { ...b, updated: Date.now() }));
  // Into the graph's records too, so the heart score, search, the map and next steps see it.
  await writeBodyRecords(pid, bodyRecords(prev, b, new Date().toLocaleDateString('en-CA'))).catch((e) => console.warn('body → records', e));
  try {
    const { refreshYou } = await import('@/lib/you');
    refreshYou();
  } catch {}
}

const syncing = new Map<string, Promise<void>>();
/**
 * One time per person: body basics saved before they went into the graph are copied into its records
 * (called by loadBody), then the blob is cut down to the units setting. Later saves keep the records current.
 */
export function syncBodyOnce(pid: string): Promise<void> {
  const running = syncing.get(pid);
  if (running) return running;
  const p = (async () => {
    const { dbAvailable } = await import('@/lib/db');
    if (!dbAvailable) return;
    const st = await store();
    const b = await readBlob(pid);
    if (await st.getItem(flagKey(pid))) {
      // Copied by an earlier build, which still kept the whole blob: the records already have it all.
      if (Object.keys(b).some((k) => k !== 'units' && k !== 'updated')) await st.setItem(key(pid), JSON.stringify({ units: b.units, updated: Date.now() }));
      return;
    }
    if (b.heightIn || b.weights?.length || b.waistIn || b.smoke || b.drink || b.activeDays !== undefined)
      await writeBodyRecords(pid, bodyRecords({}, b, new Date().toLocaleDateString('en-CA')));
    await st.setItem(key(pid), JSON.stringify({ units: b.units, updated: Date.now() }));
    await st.setItem(flagKey(pid), '1');
  })().finally(() => syncing.delete(pid));
  syncing.set(pid, p);
  return p;
}
