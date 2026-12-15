/**
 * A long document saved as ONE document whose words are kept in pieces (a 20 MB text file, a
 * 1,000-page PDF). The documents row holds part 0 in `extracted_text`, so the list, search and
 * everything that reads that column still see the start; parts 1…N-1 live in `document_parts`
 * (schema.ts NEW_TABLES_DDL). The whole text is part 0 followed by every part in order, with nothing
 * added between them, so a knowledge-base passage's character offsets point into it directly
 * (`char_start` says where each part begins).
 *
 * Memory: nothing here holds more than one part at a time, except `documentFullText` (the knowledge
 * base needs the whole text as one string; it reads the parts in order).
 *
 * Pure: everything goes through a small Sql (the phone's database in records.ts, bun:sqlite in
 * scripts/doc-parts-selftest.ts).
 */
export type PartsBind = string | number | null;
export type PartsSql = {
  all<T>(q: string, ...p: PartsBind[]): Promise<T[]>;
  run(q: string, ...p: PartsBind[]): Promise<void>;
  /** Run as one transaction (all or nothing). */
  tx(f: () => Promise<void>): Promise<void>;
};

/** One piece of a document's words, with the pages it covers (PDFs; null for plain text). */
export type DocPart = { text: string; pageFrom?: number | null; pageTo?: number | null };
/** Where a part sits, without its words. Part 0 is the documents row. */
export type PartInfo = { no: number; start: number; length: number; pageFrom: number | null; pageTo: number | null };

/** The parts of a document (part 0 first), or a single entry when it isn't split. Empty when it doesn't exist. */
export async function partsOf(sql: PartsSql, docId: string): Promise<PartInfo[]> {
  const head = await sql.all<{ n: number | null }>('SELECT length(extracted_text) AS n FROM documents WHERE id = ?', docId);
  if (!head.length) return [];
  const rest = await sql.all<{ part_no: number; char_start: number; n: number; page_from: number | null; page_to: number | null }>(
    'SELECT part_no, char_start, length(text) AS n, page_from, page_to FROM document_parts WHERE document_id = ? ORDER BY part_no',
    docId,
  );
  return [
    { no: 0, start: 0, length: head[0].n ?? 0, pageFrom: rest.length ? 1 : null, pageTo: rest.length && rest[0].page_from ? rest[0].page_from - 1 : null },
    ...rest.map((r) => ({ no: r.part_no, start: r.char_start, length: r.n, pageFrom: r.page_from, pageTo: r.page_to })),
  ];
}

/** How many parts a document has (1 when it isn't split, 0 when it doesn't exist). */
export async function partCount(sql: PartsSql, docId: string): Promise<number> {
  const r = await sql.all<{ n: number }>('SELECT (SELECT count(*) FROM documents WHERE id = ?1) + (SELECT count(*) FROM document_parts WHERE document_id = ?1) AS n', docId);
  return r[0]?.n ?? 0;
}

/** One part's words (part 0 is the documents row). Null when there is no such part. */
export async function partText(sql: PartsSql, docId: string, no: number): Promise<string | null> {
  const r =
    no === 0
      ? await sql.all<{ t: string | null }>('SELECT extracted_text AS t FROM documents WHERE id = ?', docId)
      : await sql.all<{ t: string | null }>('SELECT text AS t FROM document_parts WHERE document_id = ? AND part_no = ?', docId, no);
  return r.length ? (r[0].t ?? '') : null;
}

/** The document's words, one part at a time, in order (never more than one part in memory). */
export async function* documentTextParts(sql: PartsSql, docId: string): AsyncGenerator<string> {
  const first = await partText(sql, docId, 0);
  if (first == null) return;
  yield first;
  const nos = await sql.all<{ part_no: number }>('SELECT part_no FROM document_parts WHERE document_id = ? ORDER BY part_no', docId);
  for (const { part_no } of nos) {
    const t = await partText(sql, docId, part_no);
    if (t != null) yield t;
  }
}

/** The whole text of a document (part 0 + every part). Null when it doesn't exist. */
export async function documentFullText(sql: PartsSql, docId: string): Promise<string | null> {
  const out: string[] = [];
  for await (const t of documentTextParts(sql, docId)) out.push(t);
  return out.length ? out.join('') : null;
}

/**
 * For the knowledge base: put the whole text on each documents row (in place) that has parts. Rows
 * without parts are left as they are. Reads parts in order, one document at a time.
 */
export async function fillFullTexts(sql: PartsSql, personId: string, rows: { id?: unknown; extracted_text?: unknown }[]): Promise<number> {
  if (!rows.length) return 0;
  const parted = await sql.all<{ id: string }>(
    'SELECT DISTINCT p.document_id AS id FROM document_parts p JOIN documents d ON d.id = p.document_id WHERE d.person_id = ?',
    personId,
  );
  if (!parted.length) return 0;
  const ids = new Set(parted.map((r) => r.id));
  let n = 0;
  for (const r of rows) {
    if (typeof r.id !== 'string' || !ids.has(r.id)) continue;
    const full = await documentFullText(sql, r.id);
    if (full != null) {
      r.extracted_text = full;
      n++;
    }
  }
  return n;
}

/**
 * Save a document whose words come in parts, as one documents row plus document_parts, in one
 * transaction (a crash mid-way leaves nothing). `insert(first)` writes the documents row with part 0's
 * words and no text_hash. When the same parts were saved before (same file imported again), the new
 * row is taken back out and the first one is returned (`existed`).
 */
export async function saveParted(
  sql: PartsSql,
  o: { id: string; personId: string; insert: (firstText: string) => Promise<void>; hash: (text: string) => string | null },
  first: DocPart,
  rest: AsyncIterator<DocPart>,
): Promise<{ id: string; existed: boolean; parts: number }> {
  let out: { id: string; existed: boolean; parts: number } = { id: o.id, existed: false, parts: 1 };
  await sql.tx(async () => {
    await o.insert(first.text);
    const hashes = [o.hash(first.text) ?? ''];
    let start = first.text.length;
    let no = 0;
    for (let r = await rest.next(); !r.done; r = await rest.next()) {
      const p = r.value;
      if (!p.text) continue;
      no++;
      await sql.run(
        'INSERT INTO document_parts (document_id, part_no, text, char_start, page_from, page_to) VALUES (?, ?, ?, ?, ?, ?)',
        o.id,
        no,
        p.text,
        start,
        p.pageFrom ?? null,
        p.pageTo ?? null,
      );
      hashes.push(o.hash(p.text) ?? '');
      start += p.text.length;
    }
    const h = `hp:${no + 1}:${start}:${o.hash(hashes.join('|')) ?? ''}`;
    const hit = await sql.all<{ id: string }>(
      'SELECT id FROM documents WHERE person_id = ? AND text_hash = ? AND deleted_at IS NULL AND id != ? ORDER BY created_at LIMIT 1',
      o.personId,
      h,
      o.id,
    );
    if (hit.length) {
      await sql.run('DELETE FROM document_parts WHERE document_id = ?', o.id);
      await sql.run('DELETE FROM documents WHERE id = ?', o.id);
      out = { id: hit[0].id, existed: true, parts: no + 1 };
      return;
    }
    await sql.run('UPDATE documents SET text_hash = ? WHERE id = ?', h, o.id);
    out = { id: o.id, existed: false, parts: no + 1 };
  });
  return out;
}

/** Which part holds character `at` of the whole text (the last part when past the end). */
export function partAt(parts: PartInfo[], at: number): number {
  for (let i = parts.length - 1; i >= 0; i--) if (at >= parts[i].start) return i;
  return 0;
}
