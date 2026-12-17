/**
 * The graph on the phone (docs/architecture/graph-core.md): loads one person's rows from SQLite as a
 * Snapshot, keeps their vectors in graph_vectors, and brings the index up to date in the background.
 * Everything stays in the encrypted database.
 */
import { SKILLS } from '@/lib/skills';
import { query } from '@/lib/db';
import { db, now, uuid, write } from '@/lib/repo/base';
import { CHANGE_TABLES, changeTriggers } from '@/lib/repo/schema';
import { APPROVED_REF, approvedPoints, buildEdges, STORED_RELS, type Edge } from '@/lib/graph/links';
import { linkFits } from '@/lib/graph/integrity';
import { buildPoints, POINT_SOURCES, type Point, type Row, type Snapshot } from '@/lib/graph/points';
import { deviceEmbedder, embedderDownloaded, embedMedia } from '@/lib/graph/device-embedder';
import { fit, passages, pointDoc, docText, textHash, VectorIndex, type Embedder } from '@/lib/graph/vectors';

/** Extra tables the walk reads (not points themselves). med_doses: when each medicine is taken (props on the medicine point). */
const SIDE_TABLES = ['provenance', 'graph_links', 'med_doses'];
/** Tables keyed without an `id` column: each row gets one, so it can be a point or be looked up. */
const KEYED: Record<string, string> = {
  med_doses: 'SELECT *, medication_id AS id FROM med_doses WHERE person_id = ?',
  record_none: "SELECT *, 'none-' || what AS id FROM record_none WHERE person_id = ?",
  answered_none: "SELECT *, 'answered-' || what AS id, answered_at AS created_at FROM answered_none WHERE person_id = ?",
};

const safeList = (s: string): unknown[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Write counts per table (repo/schema.ts table_changes), or null when this phone has none yet. */
async function changeCounts(): Promise<Map<string, number> | null> {
  try {
    const rows = await query<{ name: string; n: number }>('SELECT name, n FROM table_changes');
    return new Map(rows.map((r) => [r.name, Number(r.n)]));
  } catch {
    return null;
  }
}

/** Tables already given their write count in this app run (or found missing). */
const counting = new Set<string>();
/** Give tables made after the schema ran their write count (once per table; a missing table is skipped). */
async function countLater(ts: string[]) {
  for (const t of ts) {
    if (counting.has(t) || !(CHANGE_TABLES as readonly string[]).includes(t)) continue;
    counting.add(t);
    try {
      const there = await query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", t);
      if (!there.length) {
        counting.delete(t); // made later: try again on a later load
        continue;
      }
      await write(async () => {
        await db().runAsync('INSERT OR IGNORE INTO table_changes (name, n) VALUES (?, 0)', t);
        await db().execAsync(changeTriggers(t));
      });
    } catch {
      // Counting is only a speed-up: without it the table is compared row by row.
    }
  }
}

/** The last snapshot read for each person, with the write count of each table it read (one database at a time). */
type Cached = { db: unknown; counts: Map<string, number>; tables: Map<string, Row[]>; snap: Snapshot };
const snapCache = new Map<string, Cached>();
/** Forget what was read (tests, a wiped or restored database). */
export const forgetSnapshots = () => snapCache.clear();

/**
 * One person's live rows. Reads again only the tables written since the last read (triggers count every
 * insert, update and delete); a table with no count yet is always read. Nothing changed: the same object,
 * so everything worked out from it (points, links, the knowledge base's derive) is reused as is.
 */
export async function loadSnapshot(personId: string): Promise<Snapshot> {
  const handle = (() => {
    try {
      return db();
    } catch {
      return null;
    }
  })();
  const counts = await changeCounts();
  const was = snapCache.get(personId);
  const prior = was && was.db === handle && counts ? was : null;
  const fresh = (t: string) => !prior || !counts!.has(t) || prior.counts.get(t) !== counts!.get(t);
  const tables = new Map<string, Row[]>();
  let changed = !prior;
  const read = async (t: string, f: () => Promise<Row[]>) => {
    if (!fresh(t)) {
      tables.set(t, prior!.tables.get(t)!);
      return;
    }
    const rows = await f().catch(() => []);
    // A table with no count (made later, or missing on this phone): changed only when its rows differ.
    const was = prior && !counts!.has(t) ? prior.tables.get(t) : undefined;
    if (was && was.length === rows.length && JSON.stringify(was) === JSON.stringify(rows)) {
      tables.set(t, was);
      return;
    }
    changed = true;
    tables.set(t, rows);
  };
  for (const t of [...Object.keys(POINT_SOURCES), ...SIDE_TABLES])
    await read(t, () =>
      t === 'people' || KEYED[t]
        ? query<Row>(t === 'people' ? 'SELECT * FROM people WHERE id = ?' : KEYED[t], personId)
        : // Live rows only (every reader drops deleted ones anyway): the person indexes are partial on
          // `deleted_at IS NULL`, so this lets SQLite use them instead of reading the whole table. A table
          // without the column falls back to the plain read; a table this phone doesn't have yet is empty.
          query<Row>(`SELECT * FROM ${t} WHERE person_id = ? AND deleted_at IS NULL`, personId).catch(() => query<Row>(`SELECT * FROM ${t} WHERE person_id = ?`, personId)),
    );
  await read('record_codes', () => query<Row>('SELECT entity_table, entity_id, system, code FROM record_codes WHERE person_id = ?', personId));
  const since = 0; // every check ever logged: the graph keeps old months as averages (logged-readings.ts)
  await read('entries', () => query<Row>('SELECT id, person, kind, at, day, value, data FROM entries WHERE person = ? AND at > ? ORDER BY at', personId, since));
  // The daily symptom checklist (Triggers tool) lives in its own table: one series point like other check-ins.
  await read('symptom_days', () => query<Row>('SELECT day, symptoms, updated_at FROM symptom_days WHERE person_id = ? AND updated_at > ?', personId, since));
  // Tables made after the schema ran (record_codes, symptom_days): count their writes from now on.
  if (counts) void countLater([...tables.keys()].filter((t) => !counts.has(t)));
  if (!changed && prior) return prior.snap;

  // A new snapshot: its own copy of each row, so standard codes are put on fresh objects (never on a cached row).
  const snap: Snapshot = {};
  for (const t of [...Object.keys(POINT_SOURCES), ...SIDE_TABLES]) snap[t] = tables.get(t)!.map((r) => ({ ...r }));
  // Standard codes (record_codes, repo/codes.ts) on each row as `_codes`, for the graph's things and the model.
  const codes = tables.get('record_codes')! as unknown as { entity_table: string; entity_id: string; system: string; code: string }[];
  if (codes.length) {
    const by = new Map<string, { system: string; code: string }[]>();
    for (const c of codes) by.set(`${c.entity_table}:${c.entity_id}`, [...(by.get(`${c.entity_table}:${c.entity_id}`) ?? []), { system: c.system, code: c.code }]);
    for (const [t, rows] of Object.entries(snap)) for (const r of rows) if (r?.id != null && by.has(`${t}:${r.id}`)) r._codes = by.get(`${t}:${r.id}`);
  }
  snap.entries = [...tables.get('entries')!];
  for (const d of tables.get('symptom_days')! as unknown as { day: string; symptoms: string; updated_at: number }[])
    snap.entries.push({ id: `symptoms-${d.day}`, person: personId, kind: 'symptoms', at: d.updated_at, day: d.day, value: null, data: JSON.stringify({ symptoms: safeList(d.symptoms) }) });
  if (counts) snapCache.set(personId, { db: handle, counts, tables, snap });
  return snap;
}

export type Passage = { ref: string; parent: string; person: string; text: string };

/** Long texts split into passages: document text, visit transcripts. */
export function snapshotPassages(snap: Snapshot): Passage[] {
  const out: Passage[] = [];
  const add = (table: string, r: Row, text: unknown) => {
    if (r.deleted_at || !text) return;
    const parts = passages(String(text));
    if (parts.length < 2 && String(text).length < 300) return; // short text is already in the point
    parts.forEach((p, i) => out.push({ ref: `${table}:${r.id}#p${i}`, parent: `${table}:${r.id}`, person: r.person_id, text: p }));
  };
  for (const r of snap.documents ?? []) add('documents', r, r.extracted_text);
  for (const r of snap.visit_summaries ?? []) add('visit_summaries', r, r.raw_text);
  return out;
}

const toBlob = (v: Float32Array) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const fromBlob = (b: Uint8Array) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

export type Graph = { personId: string; snap: Snapshot; points: Point[]; approved: Point[]; edges: Edge[]; passages: Passage[]; index: VectorIndex | null; embedder: Embedder | null };

let building: Promise<void> | null = null;

/** What a meaning-number row is (graph-core.md §0d): stored with it, so a hit explains itself. */
export type VectorMeta = { kind: string; status: "confirmed" | "suggested" | null; on_date: string | null; sensitive: number; source: string | null };
type Want = { person: string | null; part: string; doc: string; text: string | null; meta: VectorMeta };
const NO_META: VectorMeta = { kind: 'other', status: null, on_date: null, sensitive: 0, source: null };
export const metaOf = (p: Point): VectorMeta => ({
  kind: p.kind,
  status: p.suggested ? 'suggested' : 'confirmed',
  on_date: p.date,
  sensitive: p.sensitive ? 1 : 0,
  source: p.row ? String(p.row.source_detail ?? p.row.source ?? p.row.external_source ?? '') || null : null,
});
const metaHash = (m: VectorMeta) => textHash(JSON.stringify(m));
const metaArgs = (m: VectorMeta) => [m.kind, m.status, m.on_date, m.sensitive, m.source, metaHash(m)] as const;
/** A photo's text: what it is and when, from the document row (never the picture itself). */
export const photoText = (d: Row) => [d.title || String(d.subkind ?? 'photo').replace(/_/g, ' '), d.received_at ? new Date(Number(d.received_at)).toISOString().slice(0, 10) : d.created_at ? new Date(Number(d.created_at)).toISOString().slice(0, 10) : ''].filter(Boolean).join(', ');

/**
 * Bring one person's vectors up to date: embed what is new or changed, drop what is gone.
 * Runs in the background; a question never waits for it (the walk uses what is there).
 */
export async function refreshIndex(personId: string, opts: { download?: boolean } = {}): Promise<number> {
  if (building) await building.catch(() => {});
  let added = 0;
  building = (async () => {
    if (!opts.download && !(await embedderDownloaded())) return;
    const emb = await deviceEmbedder();
    if (!emb) return;
    const snap = await loadSnapshot(personId);
    const points = buildPoints(snap);
    const byRef = new Map(points.map((p) => [p.ref, p]));
    const want = new Map<string, Want>();
    for (const p of points) want.set(p.ref, { person: personId, part: 'row', doc: pointDoc(p), text: null, meta: metaOf(p) });
    for (const p of approvedPoints()) want.set(p.ref, { person: null, part: 'approved', doc: pointDoc(p), text: null, meta: { ...NO_META, kind: 'approved', sensitive: p.sensitive ? 1 : 0 } });
    // Skills, so EmbeddingGemma 2 can pick the 1–3 a question needs (skills.ts pickSkills).
    for (const k of SKILLS) if (!k.parked) want.set(`skill:${k.id}`, { person: null, part: 'skill', doc: docText(k.title, k.when), text: null, meta: { ...NO_META, kind: 'skill' } });
    // A passage carries its document's kind, date, status and sensitive flag.
    for (const p of snapshotPassages(snap)) {
      const parent = byRef.get(p.parent);
      want.set(p.ref, { person: personId, part: 'passage', doc: docText('passage', p.text), text: p.text, meta: parent ? { ...metaOf(parent), kind: 'passage' } : { ...NO_META, kind: 'passage' } });
    }
    const have = new Map(
      (await query<{ ref: string; text_hash: string; meta_hash: string | null }>('SELECT ref, text_hash, meta_hash FROM graph_vectors WHERE (person_id = ? OR person_id IS NULL) AND model = ? AND part != ?', personId, emb.model, 'image')).map((r) => [r.ref, r]),
    );
    const todo = [...want.entries()].filter(([ref, w]) => have.get(ref)?.text_hash !== textHash(w.doc));
    for (let i = 0; i < todo.length; i += 16) {
      const part = todo.slice(i, i + 16);
      const vs = await emb.embed(part.map(([, w]) => w.doc));
      await write(async () => {
        for (let j = 0; j < part.length; j++) {
          const [ref, w] = part[j];
          await db().runAsync(
            'INSERT OR REPLACE INTO graph_vectors (person_id, ref, part, text, model, dim, text_hash, vec, updated_at, kind, status, on_date, sensitive, source, meta_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            w.person,
            ref,
            w.part,
            w.text,
            emb.model,
            emb.dim,
            textHash(w.doc),
            toBlob(fit(vs[j], emb.dim)),
            now(),
            ...metaArgs(w.meta),
          );
        }
      });
      added += part.length;
    }
    // Same text, new status or date (a suggestion confirmed, a result marked sensitive): update the
    // row's metadata without embedding it again.
    const metaOnly = [...want.entries()].filter(([ref, w]) => {
      const h = have.get(ref);
      return h && h.text_hash === textHash(w.doc) && h.meta_hash !== metaHash(w.meta);
    });
    if (metaOnly.length)
      await write(async () => {
        for (const [ref, w] of metaOnly)
          await db().runAsync('UPDATE graph_vectors SET kind = ?, status = ?, on_date = ?, sensitive = ?, source = ?, meta_hash = ?, text = COALESCE(text, ?) WHERE ref = ? AND part = ? AND model = ?', ...metaArgs(w.meta), w.text, ref, w.part, emb.model);
      });
    // Photos, by meaning (full model only): pill bottles, lab reports, bills, cards. A photo row keeps
    // the document's title and date as text, so a hit can be shown and checked without opening it.
    const images = new Map(
      (await query<{ ref: string; meta_hash: string | null }>('SELECT ref, meta_hash FROM graph_vectors WHERE person_id = ? AND model = ? AND part = ?', personId, emb.model, 'image')).map((r) => [r.ref, r.meta_hash]),
    );
    for (const d of snap.documents ?? []) {
      if (d.deleted_at || !d.keep_file || !d.file_path || !/\.(jpe?g|png|heic)$/i.test(d.file_path)) continue;
      const ref = `documents:${d.id}#img`;
      const p = byRef.get(`documents:${d.id}`);
      const meta = p ? metaOf(p) : { ...NO_META, kind: 'document', sensitive: d.sensitive ? 1 : 0 };
      const text = photoText(d);
      if (images.has(ref)) {
        if (images.get(ref) !== metaHash(meta)) await write(() => db().runAsync('UPDATE graph_vectors SET text = ?, kind = ?, status = ?, on_date = ?, sensitive = ?, source = ?, meta_hash = ? WHERE ref = ? AND part = ? AND model = ?', text, ...metaArgs(meta), ref, 'image', emb.model));
        continue;
      }
      const v = await embedMedia('image', d.file_path);
      if (!v) break;
      await write(() =>
        db().runAsync(
          'INSERT OR REPLACE INTO graph_vectors (person_id, ref, part, text, model, dim, text_hash, vec, updated_at, kind, status, on_date, sensitive, source, meta_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          personId,
          ref,
          'image',
          text,
          emb.model,
          emb.dim,
          'image',
          toBlob(v),
          now(),
          ...metaArgs(meta),
        ),
      );
      added++;
    }
    // Drop vectors of rows that are gone (person rows only; approved stay).
    const liveDocs = new Set((snap.documents ?? []).filter((d) => !d.deleted_at && d.keep_file).map((d) => `documents:${d.id}#img`));
    const gone = [...[...have.keys()].filter((r) => !want.has(r)), ...[...images.keys()].filter((r) => !liveDocs.has(r))];
    if (gone.length) await write(async () => void (await Promise.all(gone.map((r) => db().runAsync('DELETE FROM graph_vectors WHERE ref = ? AND person_id = ?', r, personId)))));
  })().finally(() => (building = null));
  await building;
  return added;
}

/** Everything the walk needs for one person. Vectors are read from the database (fast); no model load. */
export async function loadGraph(personId: string, withVectors = true): Promise<Graph> {
  const snap = await loadSnapshot(personId);
  const points = buildPoints(snap);
  const approved = approvedPoints();
  const edges = buildEdges(snap, [...points, ...approved]);
  const ps = snapshotPassages(snap);
  let index: VectorIndex | null = null;
  let embedder: Embedder | null = null;
  if (withVectors && (await embedderDownloaded())) {
    embedder = await deviceEmbedder();
    if (embedder) {
      index = new VectorIndex(embedder.model);
      const rows = await query<{ ref: string; vec: Uint8Array; sensitive: number | null }>('SELECT ref, vec, sensitive FROM graph_vectors WHERE (person_id = ? OR person_id IS NULL) AND model = ? AND dim = ?', personId, embedder.model, embedder.dim);
      for (const r of rows) index.set(r.ref, fromBlob(r.vec), { sensitive: r.sensitive === 1 });
    }
  }
  return { personId, snap, points, approved, edges, passages: ps, index, embedder };
}

/** The kind of a stored ref ('medications:…' → medicine or supplement), read from its row. */
async function refKind(ref: string): Promise<string | null> {
  if (APPROVED_REF.test(ref)) return 'approved';
  if (ref.startsWith('series:')) return 'series';
  const [table, id] = ref.split(':');
  const src = POINT_SOURCES[table];
  if (!src || !id) return null;
  const row = (await query<Row>(`SELECT * FROM ${table} WHERE id = ?`, id).catch(() => [])).find((r) => !r.deleted_at);
  return row ? src.kind(row) : null;
}

/** Store a link the person made or the builder suggests (closed list only). */
export async function addLink(personId: string, a: string, rel: string, b: string, by: 'person' | 'builder' | 'migrated', opts: { confidence?: number; provenanceId?: string } = {}) {
  if (!(STORED_RELS as readonly string[]).includes(rel) || a === b) return null;
  // Link rules (integrity.ts): a link must fit the kinds at both ends, checked when it is saved.
  const [ak, bk] = await Promise.all([refKind(a), refKind(b)]);
  if (!ak || !bk || !linkFits(rel, ak, bk)) return null;
  const id = uuid();
  const t = now();
  await write(() =>
    db().runAsync(
      'INSERT INTO graph_links (id, person_id, a_ref, rel, b_ref, made_by, confidence, provenance_id, status, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      personId,
      a,
      rel,
      b,
      by,
      opts.confidence ?? null,
      opts.provenanceId ?? null,
      by === 'person' ? 'confirmed' : 'suggested',
      by === 'person' ? 'typed' : by === 'migrated' ? 'migrated' : 'ai',
      t,
      t,
    ),
  );
  return id;
}
