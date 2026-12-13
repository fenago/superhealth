import { db, now, transaction, write, type Bind, type Source } from '@/lib/repo/base';

/**
 * One row per real thing. The same medicine typed once and photographed twice used to be three
 * rows ("Rosuvastatin", "Rosuvastatin 10 mg: take 1 daily", "rosuvastatin calcium"), so You said
 * "8 medicines" for two. This file holds the matching rules and the merge, used three ways:
 * - on write: medications / conditions / allergies .add() and .suggest() fold into an existing row,
 * - on read: the You tab groups whatever duplicates are left (groupSame),
 * - once per person: mergeDuplicates() cleans up rows saved before this existed.
 *
 * Matching is deliberately simple and conservative:
 * - medicines: same RxNorm id, or the same drug name once strength, directions, salt words
 *   ("calcium", "HCl") and dosage forms ("tablet") are removed. Release forms (ER, XR) stay, so
 *   "Metformin ER" and "Metformin" remain two rows.
 * - conditions: same form code, or the same words within the same category (so a family history of
 *   high cholesterol never merges with your own), plus a short, safe synonym list.
 * - allergies: same RxNorm id or the same words.
 * Where each merged row came from (typed, photo, chat…) is kept as provenance in kv.
 */
export type DedupeTable = 'medications' | 'conditions' | 'allergies';
type Row = Record<string, unknown> & { id: string; status?: string; source: Source; created_at: number };

const plain = (t: unknown) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^possible:\s*/, '');
const words = (t: string) => t.replace(/[^a-z0-9.]+/g, ' ').trim();

/** Words dropped from a medicine name after the first word (salts and dosage forms, not release forms). */
const MED_DROP = new Set(
  (
    'calcium sodium potassium magnesium hydrochloride hcl hydrobromide hbr maleate succinate tartrate besylate mesylate ' +
    'fumarate sulfate citrate acetate phosphate bromide chloride monohydrate dihydrate trihydrate anhydrous ' +
    'tablet tablets tab tabs capsule capsules cap caps pill pills oral pen pens injection injectable solution ' +
    'suspension syrup liquid drops cream ointment gel patch inhaler spray mg mcg ml units unit generic brand'
  ).split(' '),
);

/** "Rosuvastatin Calcium 10 mg: take 1 daily" → "rosuvastatin". Empty when there is no name. */
export function medKey(text: unknown): string {
  const head = plain(text).split(/[:(\[;]| - | — | – /)[0];
  const out: string[] = [];
  for (const w of words(head).split(' ').filter(Boolean)) {
    if (/^\d/.test(w)) break; // strength starts here
    out.push(w.replace(/\./g, ''));
  }
  const kept = out.filter((w, i) => i === 0 || !MED_DROP.has(w));
  return kept.join(' ').trim();
}

/** What follows the name: "Rosuvastatin 10 mg: take 1 daily" → "10 mg: take 1 daily". */
export function medRest(text: unknown): string {
  const s = String(text ?? '').trim();
  const m = s.match(/(?:^|\s)(\d[\s\S]*)$/) ?? s.match(/:([\s\S]*)$/);
  return m ? m[1].replace(/^[:\s]+/, '').trim() : '';
}

/** Plain-language names that mean the same condition. Only clear, everyday synonyms. */
const COND_SYN: Record<string, string> = {};
const syn = (to: string, ...from: string[]) => from.forEach((f) => (COND_SYN[f] = to));
syn(
  'high cholesterol',
  'high cholesterol',
  'cholesterol',
  'elevated cholesterol',
  'hyperlipidemia',
  'hypercholesterolemia',
  'colesterol alto',
  'colesterol',
  'kolestewol wo',
  'kolestewol',
);
syn(
  'high blood pressure',
  'high blood pressure',
  'hypertension',
  'htn',
  'high bp',
  'presion alta',
  'presion arterial alta',
  'hipertension',
  'tansyon wo',
  'tansyon',
  'tansyon ki wo',
);
syn(
  'type 2 diabetes',
  'type 2 diabetes',
  'diabetes type 2',
  'type ii diabetes',
  'diabetes type ii',
  't2d',
  't2dm',
  'type 2 diabetes mellitus',
  'diabetes mellitus type 2',
  'diabetes tipo 2',
  'dyabet tip 2',
);

export function conditionKey(label: unknown, category: unknown = 'condition'): string {
  const s = words(plain(label)).replace(/\./g, '');
  if (!s) return '';
  return `${String(category || 'condition')}:${COND_SYN[s] ?? s}`;
}

export function allergyKey(substance: unknown): string {
  return words(plain(substance))
    .replace(/\./g, '')
    .replace(/\s+allerg(y|ies|ic)$/, '')
    .trim();
}

/** True when two rows of the same table describe the same thing. */
export function sameItem(table: DedupeTable, a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (table === 'medications') {
    if (a.rxcui && b.rxcui && a.rxcui === b.rxcui) return true;
    const ka = [medKey(a.raw_text), medKey(a.display)].filter(Boolean);
    const kb = [medKey(b.raw_text), medKey(b.display)].filter(Boolean);
    return ka.some((k) => kb.includes(k));
  }
  if (table === 'conditions') {
    if (a.code && b.code) return a.code === b.code;
    const k = conditionKey(a.label, a.category);
    return !!k && k === conditionKey(b.label, b.category);
  }
  if (a.rxcui && b.rxcui && a.rxcui === b.rxcui) return true;
  const k = allergyKey(a.substance);
  return !!k && k === allergyKey(b.substance);
}

/** Confirmed first, then the one with a code, then the oldest. */
function rank(table: DedupeTable, r: Row): number {
  let n = 0;
  if (r.status === 'confirmed' || r.status === undefined) n -= 4;
  if ((table === 'conditions' && r.code) || r.rxcui) n -= 2;
  // Between equals, keep the everyday name ("High cholesterol" over "hyperlipidemia").
  if (table === 'conditions') {
    const w = words(plain(r.label)).replace(/\./g, '');
    if (COND_SYN[w] === w) n -= 1;
  }
  return n;
}
function pickWinner<R extends Row>(table: DedupeTable, rows: R[]): R {
  return [...rows].sort((a, b) => rank(table, a) - rank(table, b) || a.created_at - b.created_at || (a.id < b.id ? -1 : 1))[0];
}

/** Group rows that describe the same thing. The first row of each group is the one to keep. */
export function groupSame<R extends Row>(table: DedupeTable, rows: R[]): R[][] {
  const groups: R[][] = [];
  for (const r of rows) {
    const g = groups.find((x) => x.some((y) => sameItem(table, y, r)));
    if (g) g.push(r);
    else groups.push([r]);
  }
  return groups.map((g) => {
    const w = pickWinner(table, g);
    return [w, ...g.filter((x) => x !== w)];
  });
}

/** Columns copied from a duplicate into the kept row when the kept row has nothing there. */
const FILL: Record<DedupeTable, string[]> = {
  medications: ['rxcui', 'display', 'started_on', 'pharmacy_id', 'prescriber_id', 'monthly_cost_cents'],
  conditions: ['code', 'since', 'note'],
  allergies: ['rxcui', 'reaction', 'severity'],
};
const empty = (v: unknown) => v === null || v === undefined || v === '';

function fillPatch(table: DedupeTable, keep: Row, from: Record<string, unknown>): Record<string, Bind> {
  const patch: Record<string, Bind> = {};
  for (const c of FILL[table]) if (empty(keep[c]) && !empty(from[c]) && empty(patch[c])) patch[c] = from[c] as Bind;
  // "Rosuvastatin 10 mg: take 1 daily" folded into "Rosuvastatin": keep the strength and directions.
  if (table === 'medications' && empty(keep.dose_text)) {
    const rest = medRest(from.raw_text);
    const strength = rest && rest !== medRest(keep.raw_text) ? rest : '';
    const d = [strength, empty(from.dose_text) ? '' : String(from.dose_text)].filter(Boolean).join(' · ');
    if (d) patch.dose_text = d.slice(0, 200);
  }
  if (table === 'conditions' && patch.code && keep.category !== from.category) delete patch.code;
  return patch;
}

/* ---------------- provenance (where a merged row came from) ---------------- */

const provKey = (table: string, id: string) => `prov:${table}:${id}`;

/** Remember that a row was also learned from these sources. */
export async function addProvenance(table: string, id: string, sources: Source[]): Promise<void> {
  if (!sources.length) return;
  const cur = await db().getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', provKey(table, id));
  let have: Source[] = [];
  try {
    have = cur ? (JSON.parse(cur.value) as Source[]) : [];
  } catch {
    have = [];
  }
  const next = [...new Set([...have, ...sources])];
  if (next.length === have.length) return;
  await write(() => db().runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', provKey(table, id), JSON.stringify(next)));
}

/** Every remembered extra source, keyed "table:id". */
export async function provenanceMap(): Promise<Map<string, Source[]>> {
  const rows = await db().getAllAsync<{ key: string; value: string }>("SELECT key, value FROM kv WHERE key LIKE 'prov:%'");
  const out = new Map<string, Source[]>();
  for (const r of rows) {
    try {
      out.set(r.key.slice(5), JSON.parse(r.value) as Source[]);
    } catch {}
  }
  return out;
}

/* ---------------- write-time dedupe ---------------- */

type Addable = {
  table: string;
  add: (personId: string, input: any) => Promise<any>;
  get: (id: string) => Promise<any>;
  update: (id: string, patch: any) => Promise<void>;
  suggest: (personId: string, input: any) => Promise<any>;
};

async function findSame(table: DedupeTable, personId: string, input: Record<string, unknown>, withRejected: boolean): Promise<Row | null> {
  const rows = await db().getAllAsync<Row>(`SELECT * FROM ${table} WHERE person_id = ? AND deleted_at IS NULL`, personId);
  const hits = rows.filter((r) => (withRejected || r.status !== 'rejected') && sameItem(table, r, input));
  return hits.length ? pickWinner(table, hits) : null;
}

/**
 * Wrap a repository so add() and suggest() never create a second row for the same thing.
 * add(): folds into the existing row (fills empty details; a person's own add turns a waiting
 * suggestion into confirmed). suggest(): skipped when the thing is known in any status, including
 * turned down. Neither ever confirms something only the app proposed.
 */
export function deduped<X extends Addable>(table: DedupeTable, repo: X): X {
  return {
    ...repo,
    async add(personId: string, input: Record<string, unknown>) {
      const hit = await findSame(table, personId, input, false);
      if (!hit) return repo.add(personId, input);
      const patch: Record<string, Bind> = fillPatch(table, hit, input);
      const st = (input.status as string | undefined) ?? 'confirmed';
      if (st === 'confirmed' && hit.status === 'suggested') patch.status = 'confirmed';
      if (Object.keys(patch).length) await repo.update(hit.id, patch);
      const src = input.source as Source | undefined;
      if (src && src !== hit.source) await addProvenance(table, hit.id, [src]);
      return repo.get(hit.id);
    },
    async suggest(personId: string, input: Record<string, unknown>) {
      if (await findSame(table, personId, input, true)) return null;
      return repo.suggest(personId, input);
    },
  } as X;
}

/* ---------------- one-time cleanup ---------------- */

const DONE_KEY = (personId: string) => `dedupe-v1-${personId}`;
const doneThisRun = new Set<string>();

/**
 * Merge duplicates saved before write-time dedupe existed. Runs once per person (flag in kv).
 * The kept row gets the others' details and sources; the others are soft-deleted (purged after
 * 7 days) and any saved prices move to the kept medicine. Turned-down rows are left alone.
 * Returns how many rows were folded away.
 */
export async function mergeDuplicates(personId: string, opts: { force?: boolean } = {}): Promise<number> {
  if (!opts.force) {
    if (doneThisRun.has(personId)) return 0;
    doneThisRun.add(personId);
    const done = await db().getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', DONE_KEY(personId));
    if (done) return 0;
  }
  let folded = 0;
  await transaction(async () => {
    for (const table of ['medications', 'conditions', 'allergies'] as DedupeTable[]) {
      const rows = await db().getAllAsync<Row>(
        `SELECT * FROM ${table} WHERE person_id = ? AND deleted_at IS NULL AND status != 'rejected' ORDER BY created_at, id`,
        personId,
      );
      for (const [keep, ...rest] of groupSame(table, rows)) {
        if (!rest.length) continue;
        let patch: Record<string, Bind> = {};
        for (const r of rest) patch = { ...fillPatch(table, { ...keep, ...patch } as Row, r), ...patch };
        if (keep.status === 'suggested' && rest.some((r) => r.status === 'confirmed')) patch.status = 'confirmed';
        const keys = Object.keys(patch);
        if (keys.length)
          await write(() =>
            db().runAsync(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => patch[k]), now(), keep.id),
          );
        const prov = await provenanceMap();
        const sources = rest.flatMap((r) => [r.source, ...(prov.get(`${table}:${r.id}`) ?? [])]).filter((s) => s !== keep.source);
        await addProvenance(table, keep.id, sources);
        for (const r of rest) {
          if (table === 'medications') await write(() => db().runAsync('UPDATE med_prices SET medication_id = ? WHERE medication_id = ?', keep.id, r.id));
          await write(() => db().runAsync(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ?`, now(), now(), r.id));
          folded++;
        }
      }
    }
    await write(() => db().runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', DONE_KEY(personId), String(now())));
  });
  return folded;
}
