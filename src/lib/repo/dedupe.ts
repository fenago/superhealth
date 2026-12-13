import { db, now, transaction, write, writeHistory, writeProvenance, type Bind, type Source } from '@/lib/repo/base';
import { stableHash } from '@/lib/repo/schema';

/**
 * One row per real thing. The same medicine typed once and photographed twice used to be three
 * rows ("Rosuvastatin", "Rosuvastatin 10 mg: take 1 daily", "rosuvastatin calcium"), so You said
 * "8 medicines" for two. This file holds the matching rules and the merge, used three ways:
 * - on write: medications / conditions / allergies .add() and .suggest() fold into an existing row,
 * - on read: the You tab groups whatever duplicates are left (groupSame),
 * - at startup, on each You load and after every insert: mergeDuplicates() folds whatever slipped
 *   through (rows from older versions or other code paths).
 *
 * Matching is deliberately simple and conservative:
 * - medicines: same RxNorm id, or the same generic name once strength, directions, salt words
 *   ("calcium", "CA", "HCl") and dosage forms ("tablet") are removed and a brand is turned into its
 *   generic ("Crestor" → rosuvastatin). Release forms (ER, XR) stay, so
 *   "Metformin ER" and "Metformin" remain two rows.
 * - conditions: same form code, or the same words within the same category (so a family history of
 *   high cholesterol never merges with your own), plus a short, safe synonym list.
 * - allergies: same RxNorm id or the same words.
 * Where each merged row came from is kept in the provenance table (moved to the kept row), the
 * folded rows get `merged_into`, and every field where they disagreed becomes a `conflicts` row
 * ("Bottle says 10 mg, you typed 20 mg") instead of being dropped.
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
    // Pharmacy-label short forms ("ROSUVASTATIN CA 10MG TAB", "LOSARTAN POT", "METOPROLOL SUCC").
    'ca calc na sod pot mag succ tart dihyd ' +
    'tablet tablets tab tabs capsule capsules cap caps pill pills oral pen pens injection injectable solution ' +
    'suspension syrup liquid drops cream ointment gel patch inhaler spray mg mcg ml units unit generic brand film coated fc'
  ).split(' '),
);
/** Words that can come before the name on a label or in speech ("Take rosuvastatin", "Rx: Lipitor"). */
const MED_LEAD = new Set('take taking rx generic brand tab tabs cap caps the my a an'.split(' '));

/**
 * Brand names people type or say, mapped to the generic (ingredient) name, so "Crestor" and
 * "rosuvastatin" are one medicine. Single-ingredient brands only: a combination brand
 * (Hyzaar = losartan + HCTZ) must never merge with one of its parts.
 */
const BRAND_TO_GENERIC: Record<string, string> = {
  crestor: 'rosuvastatin', lipitor: 'atorvastatin', zocor: 'simvastatin', pravachol: 'pravastatin', livalo: 'pitavastatin',
  mevacor: 'lovastatin', zetia: 'ezetimibe', tricor: 'fenofibrate', glucophage: 'metformin', zestril: 'lisinopril',
  prinivil: 'lisinopril', norvasc: 'amlodipine', synthroid: 'levothyroxine', levoxyl: 'levothyroxine', unithroid: 'levothyroxine',
  euthyrox: 'levothyroxine', lasix: 'furosemide', coumadin: 'warfarin', jantoven: 'warfarin', eliquis: 'apixaban',
  xarelto: 'rivaroxaban', plavix: 'clopidogrel', toprol: 'metoprolol', lopressor: 'metoprolol', tenormin: 'atenolol',
  coreg: 'carvedilol', cozaar: 'losartan', diovan: 'valsartan', benicar: 'olmesartan', avapro: 'irbesartan',
  microzide: 'hydrochlorothiazide', aldactone: 'spironolactone', prilosec: 'omeprazole', nexium: 'esomeprazole',
  protonix: 'pantoprazole', pepcid: 'famotidine', zoloft: 'sertraline', lexapro: 'escitalopram', celexa: 'citalopram',
  prozac: 'fluoxetine', paxil: 'paroxetine', wellbutrin: 'bupropion', desyrel: 'trazodone', cymbalta: 'duloxetine',
  effexor: 'venlafaxine', neurontin: 'gabapentin', lyrica: 'pregabalin', ultram: 'tramadol', motrin: 'ibuprofen',
  advil: 'ibuprofen', aleve: 'naproxen', naprosyn: 'naproxen', tylenol: 'acetaminophen', proventil: 'albuterol',
  ventolin: 'albuterol', proair: 'albuterol', singulair: 'montelukast', zyrtec: 'cetirizine', claritin: 'loratadine',
  allegra: 'fexofenadine', flonase: 'fluticasone', januvia: 'sitagliptin', jardiance: 'empagliflozin', farxiga: 'dapagliflozin',
  ozempic: 'semaglutide', wegovy: 'semaglutide', rybelsus: 'semaglutide', mounjaro: 'tirzepatide', zepbound: 'tirzepatide',
  trulicity: 'dulaglutide', victoza: 'liraglutide', glucotrol: 'glipizide', amaryl: 'glimepiride', lantus: 'insulin glargine',
  basaglar: 'insulin glargine', toujeo: 'insulin glargine', semglee: 'insulin glargine', humalog: 'insulin lispro',
  admelog: 'insulin lispro', novolog: 'insulin aspart', levemir: 'insulin detemir', tresiba: 'insulin degludec',
  flomax: 'tamsulosin', proscar: 'finasteride', viagra: 'sildenafil', cialis: 'tadalafil', xanax: 'alprazolam',
  ativan: 'lorazepam', klonopin: 'clonazepam', ambien: 'zolpidem', keppra: 'levetiracetam', lamictal: 'lamotrigine',
  depakote: 'divalproex', seroquel: 'quetiapine', abilify: 'aripiprazole', zyloprim: 'allopurinol', deltasone: 'prednisone',
  xyzal: 'levocetirizine', benadryl: 'diphenhydramine', imitrex: 'sumatriptan', valtrex: 'valacyclovir', bactrim: 'sulfamethoxazole',
  augmentin: 'amoxicillin clavulanate', amoxil: 'amoxicillin', zithromax: 'azithromycin', cipro: 'ciprofloxacin', keflex: 'cephalexin',
  diflucan: 'fluconazole', fosamax: 'alendronate', premarin: 'conjugated estrogens', estrace: 'estradiol', aricept: 'donepezil',
  namenda: 'memantine', requip: 'ropinirole', mirapex: 'pramipexole', flexeril: 'cyclobenzaprine', robaxin: 'methocarbamol',
  zanaflex: 'tizanidine', mobic: 'meloxicam', celebrex: 'celecoxib', colcrys: 'colchicine', uloric: 'febuxostat',
  entresto: 'sacubitril valsartan', brilinta: 'ticagrelor', pradaxa: 'dabigatran', lanoxin: 'digoxin', cordarone: 'amiodarone',
  pacerone: 'amiodarone', imdur: 'isosorbide mononitrate', nitrostat: 'nitroglycerin', catapres: 'clonidine', apresoline: 'hydralazine',
};

/** Release forms: "Metformin ER" and "Metformin" stay two rows. */
const RELEASE = /^(er|xr|xl|sr|dr|la|cr|ir|odt|cd|xt|ec)$/;

/**
 * The generic name a medicine row is about, for matching: lower case, strength and form removed,
 * brand turned into the generic. "Rosuvastatin Calcium 10 mg: take 1 daily", "ROSUVASTATIN CA 10MG TAB",
 * "Crestor (rosuvastatin)" and "rosuvastatin10mg" all give "rosuvastatin". Empty when there is no name.
 */
export function medKey(text: unknown): string {
  const head = plain(text)
    .replace(/^\s*(rx|med|medicine|medication)\s*[:#-]\s*/, '')
    .split(/[:(\[;,]| - | — | – /)[0]
    // "rosuvastatin10mg" → "rosuvastatin 10mg"
    .replace(/([a-z])(\d)/g, '$1 $2');
  const raw = words(head).split(' ').filter(Boolean);
  while (raw.length > 1 && MED_LEAD.has(raw[0])) raw.shift();
  const out: string[] = [];
  for (const w of raw) {
    if (/^\d/.test(w)) break; // strength starts here
    out.push(w.replace(/\./g, ''));
  }
  const kept = out.filter((w, i) => w && (i === 0 || !MED_DROP.has(w)));
  return kept
    .map((w) => (RELEASE.test(w) ? w : BRAND_TO_GENERIC[w] ?? w))
    .join(' ')
    .trim();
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
    // A supplement never merges with a prescription ("vitamin D" vs Rx ergocalciferol).
    const sup = (x: Record<string, unknown>) => x.kind === 'supplement' || x.kind === 'herbal';
    if (a.kind && b.kind && sup(a) !== sup(b)) return false;
    if (a.rxcui && b.rxcui && a.rxcui === b.rxcui) return true;
    const ka = [medKey(a.raw_text), medKey(a.display)].filter(Boolean);
    const kb = [medKey(b.raw_text), medKey(b.display)].filter(Boolean);
    return ka.some((k) => kb.includes(k));
  }
  if (table === 'conditions') {
    // Family history: "diabetes in mother" and "diabetes in brother" are two rows.
    if ((a.relative || b.relative) && String(a.relative ?? '').toLowerCase() !== String(b.relative ?? '').toLowerCase()) return false;
    if (a.code && b.code) return a.code === b.code;
    const k = conditionKey(a.label, a.category);
    return !!k && k === conditionKey(b.label, b.category);
  }
  if (a.rxcui && b.rxcui && a.rxcui === b.rxcui) return true;
  const k = allergyKey(a.substance);
  return !!k && k === allergyKey(b.substance);
}

/** Confirmed first, then the one with a code, then the one with the most details (a photo wins ties), then the oldest. */
function rank(table: DedupeTable, r: Row): number {
  let n = 0;
  if (r.status === 'confirmed' || r.status === undefined) n -= 4;
  if ((table === 'conditions' && r.code) || r.rxcui) n -= 2;
  // Richest data: each filled detail counts a little (never more than the code or the status).
  const filled = [...FILL[table], 'dose_text', 'reaction', 'since'].filter((c) => c in r && !empty(r[c])).length;
  n -= Math.min(filled, 3) * 0.5;
  if (r.source === 'photo') n -= 0.25;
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

/** Remember that a row was also learned from these sources (provenance table; kv prov:* was build 28). */
export async function addProvenance(table: string, id: string, sources: Source[], sourceRef: string | null = null): Promise<void> {
  if (!sources.length) return;
  const row = await db().getFirstAsync<{ person_id: string; status?: string }>(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) return;
  const have = new Set(
    (await db().getAllAsync<{ source: string }>('SELECT DISTINCT source FROM provenance WHERE entity_table = ? AND entity_id = ?', table, id)).map((r) => r.source),
  );
  for (const src of new Set(sources)) {
    if (have.has(src) && !sourceRef) continue;
    await writeProvenance({ personId: row.person_id, table, entityId: id, source: src, sourceRef, status: row.status ?? 'confirmed' });
  }
}

/** Every source a row was learned from, keyed "table:id" (provenance table plus build-28 kv lists). */
export async function provenanceMap(): Promise<Map<string, Source[]>> {
  const out = new Map<string, Source[]>();
  const add = (k: string, s: Source[]) => out.set(k, [...new Set([...(out.get(k) ?? []), ...s])]);
  const rows = await db().getAllAsync<{ key: string; value: string }>("SELECT key, value FROM kv WHERE key LIKE 'prov:%'");
  for (const r of rows) {
    try {
      add(r.key.slice(5), JSON.parse(r.value) as Source[]);
    } catch {}
  }
  const prov = await db()
    .getAllAsync<{ entity_table: string; entity_id: string; source: string }>('SELECT DISTINCT entity_table, entity_id, source FROM provenance WHERE source IS NOT NULL')
    .catch(() => []);
  for (const p of prov) add(`${p.entity_table}:${p.entity_id}`, [p.source as Source]);
  return out;
}

/* ---------------- conflicts (two sources disagree) ---------------- */

/** Fields compared when two rows (or a row and a new capture) describe the same thing. */
const COMPARE: Record<DedupeTable, string[]> = {
  medications: ['dose_text', 'strength', 'sig', 'started_on', 'stopped_on', 'monthly_cost_cents', 'taking'],
  conditions: ['since', 'clinical_status', 'resolved_on', 'onset_age'],
  allergies: ['reaction', 'severity', 'type', 'category'],
};
const sameVal = (a: unknown, b: unknown) =>
  String(a ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ') ===
  String(b ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/**
 * Write an open conflict for every compared field where both have a different non-empty value. The
 * id is deterministic, so the same disagreement is never asked twice. Returns how many were new.
 */
export async function recordConflicts(table: DedupeTable, keep: Row, other: Record<string, unknown>, otherProvenanceId: string | null = null): Promise<number> {
  let n = 0;
  for (const f of COMPARE[table]) {
    const a = keep[f];
    const b = other[f];
    if (empty(a) || empty(b) || sameVal(a, b)) continue;
    const id = `cf:${table}:${keep.id}:${f}:${stableHash(String(b).toLowerCase())}`;
    const r = await write(() =>
      db().runAsync(
        `INSERT OR IGNORE INTO conflicts (id, person_id, entity_table, entity_id, field, current_value, other_value, other_provenance_id, state, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
        id,
        String(keep.person_id),
        table,
        keep.id,
        f,
        String(a).slice(0, 300),
        String(b).slice(0, 300),
        otherProvenanceId,
        now(),
      ),
    );
    n += r.changes;
  }
  return n;
}

/* ---------------- write-time dedupe ---------------- */

type Addable = {
  table: string;
  add: (personId: string, input: any) => Promise<any>;
  get: (id: string) => Promise<any>;
  update: (id: string, patch: any, by?: string) => Promise<void>;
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
      if (!hit) {
        const row = await repo.add(personId, input);
        scheduleMerge(personId);
        return row;
      }
      const patch: Record<string, Bind> = fillPatch(table, hit, input);
      const st = (input.status as string | undefined) ?? 'confirmed';
      if (st === 'confirmed' && hit.status === 'suggested') patch.status = 'confirmed';
      if (Object.keys(patch).length) await repo.update(hit.id, patch, 'merge');
      // This source saw it too; anything it says differently waits as a conflict, never silently dropped.
      const provId = await writeProvenance({
        personId,
        table,
        entityId: hit.id,
        sourceRef: (input.source_ref as string) ?? null,
        source: (input.source as string) ?? 'typed',
        status: st,
        quote: input.quote as string | undefined,
        extractor: input.extractor as string | undefined,
      });
      await recordConflicts(table, { ...hit, ...patch } as Row, input, provId);
      return repo.get(hit.id);
    },
    async suggest(personId: string, input: Record<string, unknown>) {
      if (await findSame(table, personId, input, true)) return null;
      const row = await repo.suggest(personId, input);
      if (row) scheduleMerge(personId);
      return row;
    },
  } as X;
}

/* ---------------- one-time cleanup ---------------- */

const lastRun = new Map<string, number>();

/**
 * Fold duplicates into one row per real thing. Runs at startup for everyone (mergeEveryone), each
 * time the You tab loads, and shortly after every medicine, condition or allergy insert (rows from
 * older versions or other code paths included). The kept row is the richest one (see rank) and gets
 * the others' details, sources, dose times and photo link; the others are soft-deleted (purged after
 * 7 days) and any saved prices move to the kept medicine. Turned-down rows are left alone.
 * Cheap when there is nothing to merge: it only reads. Returns how many rows were folded away.
 */
export async function mergeDuplicates(personId: string, opts: { force?: boolean } = {}): Promise<number> {
  // At most once a second per person, unless forced.
  const t0 = Date.now();
  if (!opts.force && t0 - (lastRun.get(personId) ?? 0) < 1000) return 0;
  lastRun.set(personId, t0);
  const work: { table: DedupeTable; groups: Row[][] }[] = [];
  for (const table of ['medications', 'conditions', 'allergies'] as DedupeTable[]) {
    const rows = await db().getAllAsync<Row>(
      `SELECT * FROM ${table} WHERE person_id = ? AND deleted_at IS NULL AND status != 'rejected' ORDER BY created_at, id`,
      personId,
    );
    const groups = groupSame(table, rows).filter((g) => g.length > 1);
    if (groups.length) work.push({ table, groups });
  }
  if (!work.length) return 0;
  let folded = 0;
  await transaction(async () => {
    const prov = await provenanceMap();
    for (const { table, groups } of work) {
      for (const [keep, ...rest] of groups) {
        let patch: Record<string, Bind> = {};
        for (const r of rest) patch = { ...fillPatch(table, { ...keep, ...patch } as Row, r), ...patch };
        if (keep.status === 'suggested' && rest.some((r) => r.status === 'confirmed')) patch.status = 'confirmed';
        const keys = Object.keys(patch);
        if (keys.length) {
          await writeHistory(table, keep, patch, 'merge');
          await write(() =>
            db().runAsync(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => patch[k]), now(), keep.id),
          );
        }
        // Build-28 kv sources that have no provenance row yet.
        const sources = rest.flatMap((r) => prov.get(`${table}:${r.id}`) ?? []).filter((s) => s !== keep.source);
        await addProvenance(table, keep.id, sources);
        for (const r of rest) {
          // The folded row's sources become the kept row's (its own source_ref included, so nothing is lost).
          const moved = await write(() => db().runAsync('UPDATE provenance SET entity_id = ? WHERE entity_table = ? AND entity_id = ?', keep.id, table, r.id));
          if (!moved.changes)
            await writeProvenance({ personId: String(r.person_id), table, entityId: keep.id, sourceRef: (r.source_ref as string) ?? null, source: r.source, status: r.status ?? 'confirmed' });
          await recordConflicts(table, { ...keep, ...patch } as Row, r);
          await write(() => db().runAsync(`UPDATE ${table} SET merged_into = ? WHERE id = ?`, keep.id, r.id));
          if (table === 'medications') {
            await write(() => db().runAsync('UPDATE med_prices SET medication_id = ? WHERE medication_id = ?', keep.id, r.id));
            // Dose times follow the kept row (the kept row's own schedule wins).
            await write(() => db().runAsync('UPDATE OR IGNORE med_doses SET medication_id = ? WHERE medication_id = ?', keep.id, r.id)).catch(() => {});
          }
          await write(() => db().runAsync(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ?`, now(), now(), r.id));
          folded++;
        }
      }
    }
  });
  return folded;
}

/** Merge duplicates for every person on this phone (called once at app start). */
export async function mergeEveryone(): Promise<number> {
  const ids = await db().getAllAsync<{ id: string }>('SELECT id FROM people WHERE deleted_at IS NULL');
  let n = 0;
  for (const p of ids) n += await mergeDuplicates(p.id, { force: true }).catch(() => 0);
  return n;
}

const pendingMerge = new Map<string, ReturnType<typeof setTimeout>>();
/** Merge again a moment after an insert (several inserts in a row share one merge). */
export function scheduleMerge(personId: string) {
  const old = pendingMerge.get(personId);
  if (old) clearTimeout(old);
  pendingMerge.set(
    personId,
    setTimeout(() => {
      pendingMerge.delete(personId);
      mergeDuplicates(personId, { force: true }).catch((e) => console.warn('dedupe', e));
    }, 800),
  );
}
