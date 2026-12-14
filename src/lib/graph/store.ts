/**
 * The graph on the phone (docs/architecture/graph-core.md): loads one person's rows from SQLite as a
 * Snapshot, keeps their vectors in graph_vectors, and brings the index up to date in the background.
 * Everything stays in the encrypted database.
 */
import { SKILLS } from '@/lib/skills';
import { query } from '@/lib/db';
import { db, now, uuid, write } from '@/lib/repo/base';
import { approvedPoints, buildEdges, STORED_RELS, type Edge } from '@/lib/graph/links';
import { buildPoints, POINT_SOURCES, type Point, type Row, type Snapshot } from '@/lib/graph/points';
import { deviceEmbedder, embedderDownloaded, embedMedia } from '@/lib/graph/device-embedder';
import { fit, passages, pointDoc, docText, textHash, VectorIndex, type Embedder } from '@/lib/graph/vectors';

/** Extra tables the walk reads (not points themselves). */
const SIDE_TABLES = ['provenance', 'graph_links'];

const safeList = (s: string): unknown[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** One person's live rows. */
export async function loadSnapshot(personId: string): Promise<Snapshot> {
  const snap: Snapshot = {};
  for (const t of [...Object.keys(POINT_SOURCES), ...SIDE_TABLES]) {
    try {
      snap[t] = await query<Row>(t === 'people' ? 'SELECT * FROM people WHERE id = ?' : `SELECT * FROM ${t} WHERE person_id = ?`, personId);
    } catch {
      snap[t] = []; // a table this phone doesn't have yet
    }
  }
  const since = Date.now() - 400 * 86_400_000;
  snap.entries = await query<Row>('SELECT id, person, kind, at, day, value, data FROM entries WHERE person = ? AND at > ? ORDER BY at', personId, since).catch(() => []);
  // The daily symptom checklist (Triggers tool) lives in its own table: one series point like other check-ins.
  const days = await query<{ day: string; symptoms: string; updated_at: number }>('SELECT day, symptoms, updated_at FROM symptom_days WHERE person_id = ? AND updated_at > ?', personId, since).catch(() => []);
  for (const d of days) snap.entries.push({ id: `symptoms-${d.day}`, person: personId, kind: 'symptoms', at: d.updated_at, day: d.day, value: null, data: JSON.stringify({ symptoms: safeList(d.symptoms) }) });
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
    const want = new Map<string, { person: string | null; part: string; doc: string; text: string | null }>();
    for (const p of buildPoints(snap)) want.set(p.ref, { person: personId, part: 'row', doc: pointDoc(p), text: null });
    for (const p of approvedPoints()) want.set(p.ref, { person: null, part: 'approved', doc: pointDoc(p), text: null });
    // Skills, so EmbeddingGemma 2 can pick the 1–3 a question needs (skills.ts pickSkills).
    for (const k of SKILLS) if (!k.parked) want.set(`skill:${k.id}`, { person: null, part: 'skill', doc: docText(k.title, k.when), text: null });
    for (const p of snapshotPassages(snap)) want.set(p.ref, { person: personId, part: 'passage', doc: docText('passage', p.text), text: p.text });
    const have = new Map(
      (await query<{ ref: string; text_hash: string }>('SELECT ref, text_hash FROM graph_vectors WHERE (person_id = ? OR person_id IS NULL) AND model = ? AND part != ?', personId, emb.model, 'image')).map((r) => [r.ref, r.text_hash]),
    );
    const todo = [...want.entries()].filter(([ref, w]) => have.get(ref) !== textHash(w.doc));
    for (let i = 0; i < todo.length; i += 16) {
      const part = todo.slice(i, i + 16);
      const vs = await emb.embed(part.map(([, w]) => w.doc));
      await write(async () => {
        for (let j = 0; j < part.length; j++) {
          const [ref, w] = part[j];
          await db().runAsync(
            'INSERT OR REPLACE INTO graph_vectors (person_id, ref, part, text, model, dim, text_hash, vec, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            w.person,
            ref,
            w.part,
            w.text,
            emb.model,
            emb.dim,
            textHash(w.doc),
            toBlob(fit(vs[j], emb.dim)),
            now(),
          );
        }
      });
      added += part.length;
    }
    // Photos, by meaning (full model only): pill bottles, lab reports, bills, cards.
    for (const d of snap.documents ?? []) {
      if (d.deleted_at || !d.keep_file || !d.file_path || !/\.(jpe?g|png|heic)$/i.test(d.file_path)) continue;
      const ref = `documents:${d.id}#img`;
      if (have.has(ref)) continue;
      const v = await embedMedia('image', d.file_path);
      if (!v) break;
      await write(() => db().runAsync('INSERT OR REPLACE INTO graph_vectors (person_id, ref, part, text, model, dim, text_hash, vec, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)', personId, ref, 'image', emb.model, emb.dim, 'image', toBlob(v), now()));
      added++;
    }
    // Drop vectors of rows that are gone (person rows only; approved stay).
    const gone = [...have.keys()].filter((r) => !want.has(r) && !r.endsWith('#img'));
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
      const rows = await query<{ ref: string; vec: Uint8Array }>('SELECT ref, vec FROM graph_vectors WHERE (person_id = ? OR person_id IS NULL) AND model = ? AND dim = ?', personId, embedder.model, embedder.dim);
      for (const r of rows) index.set(r.ref, fromBlob(r.vec));
    }
  }
  return { personId, snap, points, approved, edges, passages: ps, index, embedder };
}

/** Store a link the person made or the builder suggests (closed list only). */
export async function addLink(personId: string, a: string, rel: string, b: string, by: 'person' | 'builder' | 'migrated', opts: { confidence?: number; provenanceId?: string } = {}) {
  if (!(STORED_RELS as readonly string[]).includes(rel) || a === b) return null;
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
