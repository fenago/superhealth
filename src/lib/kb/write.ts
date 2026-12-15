/**
 * Saving a built knowledge base (build.ts) into the kb_* tables, and its meaning-numbers (EmbeddingGemma)
 * into kb_vectors.
 *
 * Saving writes only what changed: it reads back what is stored for the person (keys and short hashes,
 * never passage text) and inserts, replaces or deletes just the rows that differ, so adding ten documents
 * to three thousand writes the ten documents' passages and search rows, not all of them. The rows that
 * end up stored are exactly those of a save from nothing (scripts/kb-scale-selftest.ts checks it).
 * `full` (a new KB_VERSION, a save that was cut short) deletes the person's rows and writes them all.
 *
 * Writes go in batches (many rows per statement, a few thousand rows per transaction) and, given `tick`,
 * give the JS thread back between transactions, so the phone's screen keeps moving and the records' own
 * writes are not held up. Meaning-numbers are kept per passage text: a rebuild does not re-embed.
 */
import { buildKbAsync, hash, type Kb, type KbCache, type KbBuildStep } from './build';
import { dropPerson, dropPersonRows, ensureKb, kbVectorGen, KB_VERSION, type Bind, type Sql } from './store';
import type { Snapshot } from '@/lib/graph/points';

export type KbWriteOpts = {
  /** Delete the person's rows and write them all (otherwise only what changed). */
  full?: boolean;
  /** Awaited between transactions when `sliceMs` (default 12) has passed: give the JS thread back. */
  tick?: () => Promise<void>;
  sliceMs?: number;
  /** Rows saved so far, of the rows to save. */
  onProgress?: (done: number, total: number) => void;
  /** Rows per transaction (default 2,000). */
  txRows?: number;
};
export type KbWriteResult = { full: boolean; inserted: number; deleted: number; passages: number; ms: number };

/** SQLite's bound-parameter limit is 999 on old builds; stay under it. */
const MAX_PARAMS = 900;

type Op = { sql: string; params: Bind[]; rows: number };
/** Insert rows `per` at a time: `INSERT … VALUES (?,?),(?,?)…`, one call for many rows. */
function inserts(head: string, cols: number, rows: Bind[][]): Op[] {
  const per = Math.max(1, Math.floor(MAX_PARAMS / cols));
  const one = `(${Array(cols).fill('?').join(',')})`;
  const out: Op[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const part = rows.slice(i, i + per);
    out.push({ sql: `${head} VALUES ${Array(part.length).fill(one).join(',')}`, params: part.flat(), rows: part.length });
  }
  return out;
}
/** Delete rows by one key column, many keys per statement. */
function deletes(table: string, col: string, keys: Bind[], extra = ''): Op[] {
  const out: Op[] = [];
  for (let i = 0; i < keys.length; i += MAX_PARAMS) {
    const part = keys.slice(i, i + MAX_PARAMS);
    out.push({ sql: `DELETE FROM ${table} WHERE ${col} IN (${part.map(() => '?').join(',')})${extra}`, params: part, rows: part.length });
  }
  return out;
}
/** Delete rows by a two-column key. */
function deletes2(table: string, a: string, b: string, keys: [Bind, Bind][]): Op[] {
  const out: Op[] = [];
  const per = Math.floor(MAX_PARAMS / 2);
  for (let i = 0; i < keys.length; i += per) {
    const part = keys.slice(i, i + per);
    out.push({ sql: `DELETE FROM ${table} WHERE ${part.map(() => `(${a} = ? AND ${b} = ?)`).join(' OR ')}`, params: part.flat(), rows: part.length });
  }
  return out;
}

/** Run statements in transactions of about `txRows` rows, giving the thread back between them. */
async function runOps(sql: Sql, ops: Op[], o: KbWriteOpts) {
  const total = ops.reduce((s, x) => s + x.rows, 0);
  const txRows = o.txRows ?? 2000;
  const slice = o.sliceMs ?? 12;
  let done = 0;
  let last = Date.now();
  for (let i = 0; i < ops.length; ) {
    let n = 0;
    const start = i;
    while (i < ops.length && (n === 0 || n + ops[i].rows <= txRows)) n += ops[i++].rows;
    await sql.tx(async () => {
      for (let j = start; j < i; j++) await sql.run(ops[j].sql, ...ops[j].params);
    });
    done += n;
    o.onProgress?.(done, total);
    if (o.tick && Date.now() - last >= slice) {
      await o.tick();
      last = Date.now();
    }
  }
}

/** What gets searched for a passage: its words, its section heading and its source's title. */
const ftsText = (text: string, heading: string | null, title: string) => `${text}\n${heading ?? ''}\n${text.startsWith(title) ? '' : title}`;

const s = (v: unknown) => (v == null ? '\u0000' : String(v));
const row = (...v: unknown[]) => v.map(s).join('\u0001');

/** The things named in each passage, in order, as one short key (kb_passages.mh). */
function mentionKeys(kb: Kb): Map<string, string> {
  const by = new Map<string, string>();
  for (const m of kb.mentions) by.set(m.passage_id, (by.get(m.passage_id) ?? '') + `${m.thing_id}\u0001${m.quote}\u0001${m.n}\u0002`);
  for (const [k, v] of by) by.set(k, hash(v));
  return by;
}

export async function writeKb(sql: Sql, kb: Kb, opts: KbWriteOpts = {}): Promise<KbWriteResult> {
  const t0 = Date.now();
  await ensureKb(sql);
  const p = kb.person;
  const now = Date.now();
  const titles = new Map(kb.sources.map((x) => [x.id, x.title]));
  const mh = mentionKeys(kb);
  const mentionsOf = new Map<string, Kb['mentions']>();
  for (const m of kb.mentions) {
    const xs = mentionsOf.get(m.passage_id);
    if (xs) xs.push(m);
    else mentionsOf.set(m.passage_id, [m]);
  }
  // Is anything stored for this person?
  const any = (await sql.all<{ n: number }>('SELECT count(*) AS n FROM (SELECT 1 FROM kb_passages WHERE person_id = ? LIMIT 1)', p))[0]?.n;
  const full = !!opts.full || !any;
  let nextFts = ((await sql.all<{ r: number }>('SELECT rowid AS r FROM kb_fts ORDER BY rowid DESC LIMIT 1'))[0]?.r ?? 0) + 1;

  const ops: Op[] = [];
  let deleted = 0;
  // What is stored, as key → short row (only when saving changes).
  const have = async <T extends Record<string, unknown>>(q: string, key: (r: T) => string, val: (r: T) => string) => {
    const m = new Map<string, string>();
    if (!full) for (const r of await sql.all<T>(q, p)) m.set(key(r), val(r));
    return m;
  };

  // Sources.
  const srcRow = (x: Kb['sources'][number]) => row(x.ref, x.kind, x.title, x.on_date, x.ended, x.sensitive, x.status, x.text_hash);
  const hs = await have<any>('SELECT id, ref, kind, title, on_date, ended, sensitive, status, text_hash FROM kb_sources WHERE person_id = ?', (r) => r.id, (r) => row(r.ref, r.kind, r.title, r.on_date, r.ended, r.sensitive, r.status, r.text_hash));
  const srcPut = kb.sources.filter((x) => hs.get(x.id) !== srcRow(x));
  const srcGone = full ? [] : [...hs.keys()].filter((id) => !titles.has(id));

  // Passages, their search rows and the things named in them.
  type PH = { h: string; mh: string; fts: number | null };
  const hp = new Map<string, PH>();
  if (!full) for (const r of await sql.all<{ id: string; h: string; mh: string; fts: number | null }>('SELECT id, h, mh, fts FROM kb_passages WHERE person_id = ?', p)) hp.set(r.id, r);
  const ids = new Set(kb.passages.map((x) => x.id));
  const pasPut = kb.passages.filter((x) => hp.get(x.id)?.h !== x.h);
  const pasGone = full ? [] : [...hp.keys()].filter((id) => !ids.has(id));
  const menPut = kb.passages.filter((x) => { const was = hp.get(x.id); return !was || was.h !== x.h || was.mh !== (mh.get(x.id) ?? ''); });
  const menGoneP = [...pasGone, ...menPut.filter((x) => hp.has(x.id)).map((x) => x.id)];
  const ftsGone = [...pasGone, ...pasPut.map((x) => x.id)].map((id) => hp.get(id)?.fts).filter((x): x is number => x != null);

  // Things, names, records, links and proof: small next to passages, compared row by row.
  const thRow = (t: Kb['things'][number]) => row(t.kind, t.name, t.code_system, t.code, t.state, t.sensitive, t.suggested, t.first_on, t.last_on);
  const ht = await have<any>('SELECT id, kind, name, code_system, code, state, sensitive, suggested, first_on, last_on FROM kb_things WHERE person_id = ?', (r) => r.id, (r) => row(r.kind, r.name, r.code_system, r.code, r.state, r.sensitive, r.suggested, r.first_on, r.last_on));
  const thIds = new Set(kb.things.map((t) => t.id));
  const thPut = kb.things.filter((t) => ht.get(t.id) !== thRow(t));
  const thGone = [...ht.keys()].filter((id) => !thIds.has(id));

  const names = new Map<string, [string, string]>();
  for (const t of kb.things) for (const n of t.names) names.set(`${t.id}\u0001${n}`, [t.id, n]);
  const hn = await have<any>('SELECT thing_id, name FROM kb_names WHERE person_id = ?', (r) => `${r.thing_id}\u0001${r.name}`, () => '');
  const nmPut = [...names].filter(([k]) => !hn.has(k)).map(([, v]) => v);
  const nmGone = [...hn.keys()].filter((k) => !names.has(k)).map((k) => k.split('\u0001') as [string, string]);

  // kb_records keeps the last row for a (ref, thing) key, as INSERT OR REPLACE did.
  const recs = new Map<string, Kb['records'][number]>();
  for (const r of kb.records) recs.set(`${r.ref}\u0001${r.thing_id}`, r);
  const hr = await have<any>('SELECT ref, thing_id, on_date, role FROM kb_records WHERE person_id = ?', (r) => `${r.ref}\u0001${r.thing_id}`, (r) => row(r.on_date, r.role));
  const rcPut = [...recs].filter(([k, r]) => hr.get(k) !== row(r.on_date, r.role)).map(([, r]) => r);
  const rcGone = [...hr.keys()].filter((k) => !recs.has(k)).map((k) => k.split('\u0001') as [string, string]);

  const lkRow = (l: Kb['links'][number]) => row(l.a, l.rel, l.b, l.confidence, l.made_by, l.suggested, l.valid_from, l.valid_until, l.weight);
  const hl = await have<any>('SELECT id, a, rel, b, confidence, made_by, suggested, valid_from, valid_until, weight FROM kb_links WHERE person_id = ?', (r) => r.id, (r) => row(r.a, r.rel, r.b, r.confidence, r.made_by, r.suggested, r.valid_from, r.valid_until, r.weight));
  const lkIds = new Set(kb.links.map((l) => l.id));
  const lkPut = kb.links.filter((l) => hl.get(l.id) !== lkRow(l));
  const lkGone = [...hl.keys()].filter((id) => !lkIds.has(id));
  const proof = new Map<string, [string, string, string]>();
  for (const l of kb.links) for (const [pid, quote] of l.proof) if (!proof.has(`${l.id}\u0001${pid}`)) proof.set(`${l.id}\u0001${pid}`, [l.id, pid, quote]);
  const hpr = await have<any>('SELECT link_id, passage_id, quote FROM kb_proof WHERE link_id IN (SELECT id FROM kb_links WHERE person_id = ?)', (r) => `${r.link_id}\u0001${r.passage_id}`, (r) => r.quote);
  const prPut = [...proof].filter(([k, v]) => hpr.get(k) !== v[2]).map(([, v]) => v);
  const prGone = [...hpr.keys()].filter((k) => !proof.has(k)).map((k) => k.split('\u0001') as [string, string]);

  // Deletes first, then inserts (a replaced row is deleted, then written again).
  if (full) {
    await sql.tx(() => dropPersonRows(sql, p));
  } else {
    ops.push(...deletes('kb_sources', 'id', srcGone));
    ops.push(...deletes('kb_fts', 'rowid', ftsGone));
    ops.push(...deletes('kb_mentions', 'passage_id', menGoneP));
    ops.push(...deletes('kb_passages', 'id', pasGone));
    ops.push(...deletes('kb_things', 'id', thGone));
    ops.push(...deletes2('kb_names', 'thing_id', 'name', nmGone));
    ops.push(...deletes2('kb_records', 'ref', 'thing_id', rcGone));
    ops.push(...deletes('kb_proof', 'link_id', lkGone));
    ops.push(...deletes2('kb_proof', 'link_id', 'passage_id', prGone));
    ops.push(...deletes('kb_links', 'id', lkGone));
    deleted = ops.reduce((n, o) => n + o.rows, 0);
  }
  ops.push(...inserts('INSERT OR REPLACE INTO kb_sources (id, person_id, ref, kind, title, on_date, ended, sensitive, status, text_hash, updated_at)', 11, srcPut.map((x) => [x.id, p, x.ref, x.kind, x.title, x.on_date, x.ended, x.sensitive, x.status, x.text_hash, now])));
  const ftsOf = new Map<string, number>();
  for (const x of pasPut) ftsOf.set(x.id, nextFts++);
  ops.push(
    ...inserts(
      'INSERT OR REPLACE INTO kb_passages (id, source_id, person_id, n, page, pos_start, pos_end, on_date, text, sensitive, h, mh, fts)',
      13,
      pasPut.map((x) => [x.id, x.source_id, p, x.n, x.page, x.start, x.end, x.on_date, x.text, x.sensitive, x.h, mh.get(x.id) ?? '', ftsOf.get(x.id)!]),
    ),
  );
  // A passage whose words are the same but whose named things changed: just its mention key.
  for (const x of menPut) if (!ftsOf.has(x.id)) ops.push({ sql: 'UPDATE kb_passages SET mh = ? WHERE id = ?', params: [mh.get(x.id) ?? '', x.id], rows: 1 });
  ops.push(...inserts('INSERT INTO kb_fts (rowid, text, ref, person, day)', 5, pasPut.map((x) => [ftsOf.get(x.id)!, ftsText(x.text, x.heading, titles.get(x.source_id) ?? ''), x.id, p, x.on_date ?? ''])));
  const srcDay = new Map(kb.sources.map((x) => [x.id, x.on_date]));
  ops.push(
    ...inserts(
      'INSERT OR IGNORE INTO kb_mentions (thing_id, passage_id, person_id, quote, n, day, doc)',
      7,
      menPut.flatMap((x) => {
        const day = x.on_date ?? srcDay.get(x.source_id) ?? null;
        const doc = x.source_id.startsWith('s:documents:') ? 1 : 0;
        return (mentionsOf.get(x.id) ?? []).map((m) => [m.thing_id, m.passage_id, p, m.quote, m.n, day, doc]);
      }),
    ),
  );
  ops.push(...inserts('INSERT OR REPLACE INTO kb_things (id, person_id, kind, name, code_system, code, state, sensitive, suggested, first_on, last_on, updated_at)', 12, thPut.map((t) => [t.id, p, t.kind, t.name, t.code_system, t.code, t.state, t.sensitive, t.suggested, t.first_on, t.last_on, now])));
  ops.push(...inserts('INSERT OR IGNORE INTO kb_names (thing_id, person_id, name)', 3, nmPut.map(([t, n]) => [t, p, n])));
  ops.push(...inserts('INSERT OR REPLACE INTO kb_records (ref, thing_id, person_id, on_date, role)', 5, rcPut.map((r) => [r.ref, r.thing_id, p, r.on_date, r.role])));
  ops.push(...inserts('INSERT OR REPLACE INTO kb_links (id, person_id, a, rel, b, confidence, made_by, suggested, valid_from, valid_until, weight)', 11, lkPut.map((l) => [l.id, p, l.a, l.rel, l.b, l.confidence, l.made_by, l.suggested, l.valid_from, l.valid_until, l.weight])));
  ops.push(...inserts('INSERT OR REPLACE INTO kb_proof (link_id, passage_id, quote)', 3, prPut));
  await runOps(sql, ops, opts);
  const inserted = ops.reduce((n, o) => n + o.rows, 0) - deleted;
  return { full, inserted, deleted, passages: pasPut.length, ms: Date.now() - t0 };
}

/** Changes when any of the person's rows is added, changed or removed. */
export function snapshotSig(snap: Snapshot): string {
  const parts = Object.keys(snap)
    .sort()
    .map((t) => {
      const rows = snap[t] ?? [];
      let max = 0;
      let ids = '';
      for (const r of rows) {
        max = Math.max(max, Number(r.updated_at ?? r.created_at ?? 0));
        ids += r.id;
      }
      return `${t}:${rows.length}:${max}:${hash(ids)}`;
    });
  return `v${KB_VERSION}|${hash(parts.join('|'))}`;
}

/**
 * The names last found in each stored passage, read back from kb_mentions, so a build after the app was
 * closed does not read every passage again. Only when they were found with the same names (`nameSig`).
 */
export async function loadKbCache(sql: Sql, person: string, nameSig: string): Promise<KbCache> {
  const found = new Map<string, { h: string; found: [string, string][] }>();
  for (const r of await sql.all<{ id: string; h: string }>('SELECT id, h FROM kb_passages WHERE person_id = ?', person)) found.set(r.id, { h: r.h, found: [] });
  const ms = await sql.all<{ p: string; t: string; q: string; n: number }>('SELECT passage_id AS p, thing_id AS t, quote AS q, n FROM kb_mentions WHERE person_id = ? AND n >= 0 ORDER BY passage_id, n', person);
  for (const m of ms) found.get(m.p)?.found.push([m.t, m.q]);
  return { nameSig, found };
}

export type KbSyncStep = { phase: 'building' | 'saving' | 'done'; done: number; total: number };
export type KbSyncResult = { kb: Kb; write: KbWriteResult; buildMs: number; writeMs: number; reused: number; full: boolean };

/**
 * Bring one person's stored knowledge base up to date with their rows: build (reusing `cache`, or the
 * names found last time from the database), then save only what changed. A save that was cut short
 * (the app closed mid-way) is redone in full; so is everything after a new KB_VERSION (ensureKb).
 */
export async function syncKb(
  sql: Sql,
  snap: Snapshot,
  person: string,
  o: { sig?: string; cache?: KbCache | null; full?: boolean; tick?: () => Promise<void>; sliceMs?: number; onProgress?: (s: KbSyncStep) => void } = {},
): Promise<KbSyncResult> {
  await ensureKb(sql);
  const meta = (await sql.all<{ sig: string; name_sig: string | null; state: string }>('SELECT sig, name_sig, state FROM kb_meta WHERE person_id = ?', person))[0];
  const full = !!o.full || !meta || meta.state !== 'ok';
  const t0 = Date.now();
  const cache = full ? null : o.cache ?? (meta?.name_sig ? await loadKbCache(sql, person, meta.name_sig) : null);
  const kb = await buildKbAsync(snap, person, { cache, tick: o.tick, sliceMs: o.sliceMs, onProgress: (x: KbBuildStep) => o.onProgress?.({ phase: 'building', ...x }) });
  const buildMs = Date.now() - t0;
  await sql.run("INSERT OR REPLACE INTO kb_meta (person_id, sig, built_at, name_sig, state) VALUES (?, '', ?, NULL, 'writing')", person, Date.now());
  const write = await writeKb(sql, kb, { full, tick: o.tick, sliceMs: o.sliceMs, onProgress: (done, total) => o.onProgress?.({ phase: 'saving', done, total }) });
  await sql.run("INSERT OR REPLACE INTO kb_meta (person_id, sig, built_at, name_sig, state) VALUES (?, ?, ?, ?, 'ok')", person, o.sig ?? '', Date.now(), kb.cache.nameSig);
  o.onProgress?.({ phase: 'done', done: kb.sources.length, total: kb.sources.length });
  return { kb, write, buildMs, writeMs: write.ms, reused: kb.reused, full: write.full };
}

/** EmbeddingGemma (or any embedder) for the knowledge base: documents and queries, unit vectors. */
export type KbEmbedder = { model: string; dim: number; embedDocs(texts: string[]): Promise<Float32Array[]>; embedQuery(text: string): Promise<Float32Array> };

const passageDoc = (title: string, text: string) => `title: ${title.replace(/\|/g, '/') || 'none'} | text: ${text.slice(0, 1500)}`;

/**
 * Meaning-numbers for every passage that does not have current ones. Returns how many were made.
 * `onProgress` is called after each batch (done, total), so the screen can say what is happening.
 */
export async function embedKb(sql: Sql, person: string, embedder: KbEmbedder, opts: { batch?: number; onProgress?: (done: number, total: number) => void; stop?: () => boolean } = {}): Promise<number> {
  const rows = await sql.all<{ id: string; text: string; title: string; h: string | null; cur: string | null }>(
    `SELECT p.id, p.text, s.title, s.text_hash || ':' || p.n AS h, v.text_hash AS cur
       FROM kb_passages p JOIN kb_sources s ON s.id = p.source_id
       LEFT JOIN kb_vectors v ON v.ref = p.id AND v.model = ?
      WHERE p.person_id = ?`,
    embedder.model,
    person,
  );
  const todo = rows.filter((r) => r.cur !== r.h);
  const batch = opts.batch ?? 16;
  let done = 0;
  for (let i = 0; i < todo.length; i += batch) {
    if (opts.stop?.()) break;
    const part = todo.slice(i, i + batch);
    const vecs = await embedder.embedDocs(part.map((r) => passageDoc(r.title, r.text)));
    await sql.tx(async () => {
      for (let j = 0; j < part.length; j++) {
        const v = vecs[j];
        await sql.run('INSERT OR REPLACE INTO kb_vectors (ref, person_id, model, dim, text_hash, vec) VALUES (?,?,?,?,?,?)', part[j].id, person, embedder.model, v.length, part[j].h ?? '', new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
      }
    });
    kbVectorGen.n++;
    done += part.length;
    opts.onProgress?.(done, todo.length);
  }
  // Vectors of passages that no longer exist.
  await sql.run('DELETE FROM kb_vectors WHERE person_id = ? AND ref NOT IN (SELECT id FROM kb_passages WHERE person_id = ?)', person, person);
  kbVectorGen.n++;
  return done;
}

export { dropPerson };
