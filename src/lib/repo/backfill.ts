import { SOFT_DELETE_TABLES, stableHash } from '@/lib/repo/schema';
import { loincOf } from '@/lib/graph/integrity';

/**
 * One-time backfills for build 29 (docs/schema-edge-cases.md §1b, §6, §20 rule 8):
 * - provenance rows from every row's `source_ref`, from the kv `prov:<table>:<id>` lists dedupe used
 *   to keep, and from lab_reports.document_ids;
 * - the extra columns of text documents saved before build 29 (their details were JSON in source_ref);
 * - the saved pharmacy (kv hsl-pharmacy) as the preferred pharmacy in care_contacts.
 *
 * Synchronous on a plain connection, so the schema self-test can run it with bun's sqlite. The app
 * runs it in the background after first paint (maintenance.ts), one step per tick, never in getDB().
 * Idempotent: deterministic ids + INSERT OR IGNORE, and a kv flag per step once it succeeded.
 * The kv prov:* keys are kept one release for rollback.
 */
type Conn = import('expo-sqlite').SQLiteDatabase;

/** In order: documents first, so provenance can see which document ids exist. */
export const BACKFILL_STEPS = ['documents', 'provenance', 'pharmacy', 'vitals_external', 'lab_loinc'] as const;
export type BackfillStep = (typeof BACKFILL_STEPS)[number];
const flagKey = (s: BackfillStep) => `backfill-v29-${s}`;

/** Normalize text for the same-paste check: case, spaces and line ends don't make a new document. */
export const normText = (t: string) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
/** The text_hash of a document's words (same hash in writers and backfills). */
export const textHash = (t: string) => {
  const n = normText(t);
  return n ? `h1:${n.length}:${stableHash(n)}` : null;
};

/** Who or what made a fact, from its source channel. */
export function extractorOf(source: string | null | undefined): string {
  switch (source) {
    case 'typed':
    case 'interview':
      return 'user';
    case 'healthkit':
      return 'healthkit';
    case 'health_connect':
      return 'health_connect';
    case 'migrated':
      return 'migration';
    case 'photo':
    case 'chat':
    case 'ai':
      return 'device_ai';
    default:
      return 'parser';
  }
}
/** A row status → the provenance decision. */
export const decisionOf = (status: string | null | undefined) => (status === 'rejected' ? 'declined' : status === 'suggested' ? 'pending' : 'confirmed');

/**
 * A source_ref split into provenance parts. Convention for new refs: doc:<id>, chat:<id>,
 * report:<id>, visit:<id>, event:<id>. Older refs ("said|doc:x", "photo:pill:…", "form",
 * "tell-me-about-you") keep what they say in `ref`, so nothing is lost.
 */
export function parseRef(raw: string | null | undefined): { documentId: string | null; chatId: string | null; ref: string | null } {
  const s = String(raw ?? '').trim();
  if (!s) return { documentId: null, chatId: null, ref: null };
  const doc = /(?:^|\|)doc:([A-Za-z0-9_-]+)/.exec(s)?.[1] ?? null;
  const chat = /(?:^|\|)(chat:[A-Za-z0-9_-]+)/.exec(s)?.[1] ?? null;
  return { documentId: doc, chatId: chat, ref: s.slice(0, 400) };
}

const has = (d: Conn, table: string) => !!d.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", table);
const cols = (d: Conn, table: string) => new Set(d.getAllSync<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name));

/** Provenance rows from source_ref, kv prov:* and lab report documents. Returns rows written. */
export function backfillProvenance(d: Conn): number {
  if (!has(d, 'provenance')) return 0;
  let n = 0;
  const docExists = (id: string | null) => (id ? !!d.getFirstSync('SELECT id FROM documents WHERE id = ?', id) : false);
  const insert = (p: {
    id: string;
    person: string;
    table: string;
    entity: string;
    ref: string | null;
    documentId: string | null;
    chatId: string | null;
    source: string | null;
    decision: string;
    at: number;
  }) => {
    const r = d.runSync(
      `INSERT OR IGNORE INTO provenance (id, person_id, entity_table, entity_id, document_id, chat_id, ref, source, extractor, confidence, decision, decided_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.id,
      p.person,
      p.table,
      p.entity,
      docExists(p.documentId) ? p.documentId : null,
      p.chatId,
      p.ref,
      p.source,
      extractorOf(p.source),
      p.source === 'typed' || p.source === 'interview' ? 1 : null,
      p.decision,
      p.decision === 'pending' ? null : p.at,
      p.at,
    );
    n += r.changes;
  };
  for (const table of SOFT_DELETE_TABLES) {
    if (table === 'documents' || !has(d, table)) continue;
    const c = cols(d, table);
    if (!c.has('source_ref')) continue;
    const rows = d.getAllSync<{ id: string; person_id: string; source: string; source_ref: string; status?: string; created_at: number }>(
      `SELECT id, person_id, source, source_ref, ${c.has('status') ? 'status' : "'confirmed' AS status"}, created_at FROM ${table} WHERE source_ref IS NOT NULL AND source_ref != ''`,
    );
    d.withTransactionSync(() => {
      for (const r of rows) {
        const p = parseRef(r.source_ref);
        insert({ id: `bf:${table}:${r.id}`, person: r.person_id, table, entity: r.id, ...p, source: r.source, decision: decisionOf(r.status), at: r.created_at });
      }
    });
  }
  // Dedupe's kv list of extra sources per merged row: one provenance row per source kind.
  const kv = d.getAllSync<{ key: string; value: string }>("SELECT key, value FROM kv WHERE key LIKE 'prov:%'");
  d.withTransactionSync(() => {
    for (const k of kv) {
      const m = /^prov:([a-z_]+):(.+)$/.exec(k.key);
      if (!m || !(SOFT_DELETE_TABLES as readonly string[]).includes(m[1]) || !has(d, m[1])) continue;
      const row = d.getFirstSync<{ person_id: string; status?: string; created_at: number }>(`SELECT * FROM ${m[1]} WHERE id = ?`, m[2]);
      if (!row) continue;
      let sources: string[] = [];
      try {
        sources = (JSON.parse(k.value) as unknown[]).filter((x): x is string => typeof x === 'string');
      } catch {}
      for (const s of sources)
        insert({ id: `kvprov:${m[1]}:${m[2]}:${s}`, person: row.person_id, table: m[1], entity: m[2], documentId: null, chatId: null, ref: null, source: s, decision: decisionOf(row.status), at: row.created_at });
    }
  });
  // Every document a lab report was read from (so deleting a document finds its reports).
  if (has(d, 'lab_reports')) {
    const reps = d.getAllSync<{ id: string; person_id: string; document_ids: string | null; source: string; created_at: number }>(
      'SELECT id, person_id, document_ids, source, created_at FROM lab_reports WHERE document_ids IS NOT NULL',
    );
    d.withTransactionSync(() => {
      for (const r of reps) {
        let ids: string[] = [];
        try {
          ids = JSON.parse(r.document_ids ?? '[]');
        } catch {}
        for (const doc of ids)
          if (typeof doc === 'string')
            insert({ id: `bfdoc:lab_reports:${r.id}:${doc}`, person: r.person_id, table: 'lab_reports', entity: r.id, documentId: doc, chatId: null, ref: `doc:${doc}`, source: r.source, decision: 'confirmed', at: r.created_at });
      }
    });
  }
  return n;
}

/** Text documents saved before build 29 kept their sender and subject as JSON in source_ref: move them to columns. */
export function backfillDocuments(d: Conn): number {
  if (!has(d, 'documents') || !cols(d, 'documents').has('text_hash')) return 0;
  const rows = d.getAllSync<{ id: string; kind: string; file_path: string; mime: string | null; extracted_text: string | null; source_ref: string | null }>(
    'SELECT id, kind, file_path, mime, extracted_text, source_ref FROM documents WHERE subkind IS NULL',
  );
  let n = 0;
  d.withTransactionSync(() => {
    for (const r of rows) {
      let meta: { kind?: string; label?: string; sender?: string | null; subject?: string | null } = {};
      if (r.source_ref?.startsWith('{'))
        try {
          meta = JSON.parse(r.source_ref);
        } catch {}
      const textOnly = !r.file_path;
      const subkind = textOnly
        ? meta.kind === 'email'
          ? 'email'
          : 'pasted_text'
        : r.kind === 'other'
          ? r.mime === 'application/pdf'
            ? 'pdf'
            : 'other'
          : r.kind;
      const sender = meta.sender ?? null;
      const email = sender ? (/<([^>]+@[^>]+)>/.exec(sender)?.[1] ?? (/^[^\s@]+@[^\s@]+$/.test(sender) ? sender : null)) : null;
      const name = sender ? sender.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || null : null;
      n += d.runSync(
        `UPDATE documents SET subkind = ?, origin = COALESCE(origin, ?), title = COALESCE(title, ?), sender_name = COALESCE(sender_name, ?),
           sender_email = COALESCE(sender_email, ?), text_hash = COALESCE(text_hash, ?), extract_state = COALESCE(extract_state, 'done') WHERE id = ?`,
        subkind,
        textOnly ? 'paste' : r.mime?.startsWith('image/') ? 'camera' : 'files',
        meta.subject ?? meta.label ?? null,
        name,
        email,
        textOnly && r.extracted_text ? textHash(r.extracted_text) : null,
        r.id,
      ).changes;
    }
  });
  return n;
}

/**
 * The pharmacy saved on the arrival-tip screen (kv hsl-pharmacy: {name, lat, lng, tips}) becomes the
 * owner's preferred pharmacy in care_contacts (kind 'pharmacy', is_primary 1). The kv entry stays for
 * the geofence tips. Skipped when the record already has a preferred pharmacy with that name.
 */
export const PHARMACY_ROW_ID = 'kv:pharmacy:me';
export function backfillPharmacy(d: Conn): number {
  const v = d.getFirstSync<{ value: string }>("SELECT value FROM kv WHERE key = 'hsl-pharmacy'")?.value;
  if (!v || !d.getFirstSync("SELECT id FROM people WHERE id = 'me'")) return 0;
  let p: { name?: string; lat?: number; lng?: number } = {};
  try {
    p = JSON.parse(v);
  } catch {
    return 0;
  }
  const name = String(p.name ?? '').trim().slice(0, 200);
  if (!name) return 0;
  const same = d.getFirstSync<{ id: string }>(
    "SELECT id FROM care_contacts WHERE person_id = 'me' AND kind = 'pharmacy' AND deleted_at IS NULL AND lower(trim(name)) = ?",
    name.toLowerCase(),
  );
  if (same) {
    d.runSync('UPDATE care_contacts SET lat = COALESCE(lat, ?), lng = COALESCE(lng, ?) WHERE id = ?', num(p.lat), num(p.lng), same.id);
    return 0;
  }
  const primary = d.getFirstSync("SELECT id FROM care_contacts WHERE person_id = 'me' AND kind = 'pharmacy' AND is_primary = 1 AND deleted_at IS NULL");
  const t = Date.now();
  return d.runSync(
    `INSERT OR IGNORE INTO care_contacts (id, person_id, kind, name, lat, lng, is_primary, role, status, source, source_detail, source_ref, created_at, updated_at)
       VALUES (?, 'me', 'pharmacy', ?, ?, ?, ?, 'pharmacist', 'confirmed', 'migrated', 'kv_pharmacy', 'kv:hsl-pharmacy', ?, ?)`,
    PHARMACY_ROW_ID,
    name,
    num(p.lat),
    num(p.lng),
    primary ? 0 : 1,
    t,
    t,
  ).changes;
}
const num = (x: unknown) => (typeof x === 'number' && isFinite(x) ? x : null);

/**
 * Vitals copied from the phone's health app before build 29 kept the store's id only in source_ref
 * ("healthkit:<uuid>", "health_connect:<record id>"; Android rows were saved as source 'other').
 * Fill external_source + external_id from it, and source_detail 'health_connect' for Android rows.
 * UPDATE OR IGNORE: if two old rows hold the same id, the first keeps it (the unique index), the
 * other stays as it was (nothing is deleted).
 */
export function backfillVitalsExternal(d: Conn): number {
  let n = 0;
  for (const src of ['healthkit', 'health_connect'] as const) {
    const rows = d.getAllSync<{ id: string; source_ref: string }>(
      `SELECT id, source_ref FROM vitals WHERE external_id IS NULL AND source_ref LIKE ? ORDER BY created_at, id`,
      `${src}:%`,
    );
    for (const r of rows) {
      const ext = r.source_ref.slice(src.length + 1).trim();
      if (!ext) continue;
      n += d.runSync(
        `UPDATE OR IGNORE vitals SET external_source = ?, external_id = ?,
           source_detail = CASE WHEN ? = 'health_connect' AND source = 'other' THEN COALESCE(source_detail, 'health_connect') ELSE source_detail END
         WHERE id = ?`,
        src,
        ext,
        src,
        r.id,
      ).changes;
    }
  }
  return n;
}

/** LOINC codes on lab results saved before codes were filled on save (graph-core.md §0d). */
function backfillLabLoinc(d: Conn): number {
  let n = 0;
  const rows = d.getAllSync<Record<string, any> & { id: string }>('SELECT id, test_key, name, catalog_id, loinc FROM lab_results WHERE loinc IS NULL AND deleted_at IS NULL');
  for (const r of rows) {
    const code = loincOf(r);
    if (code) n += d.runSync('UPDATE lab_results SET loinc = ? WHERE id = ? AND loinc IS NULL', code, r.id).changes;
  }
  return n;
}

const STEP: Record<BackfillStep, (d: Conn) => number> = { provenance: backfillProvenance, documents: backfillDocuments, pharmacy: backfillPharmacy, vitals_external: backfillVitalsExternal, lab_loinc: backfillLabLoinc };

/** Run one backfill step if it has not succeeded on this phone yet. Returns rows written, or -1 if already done. */
export function runBackfillStep(d: Conn, step: BackfillStep): number {
  if (d.getFirstSync('SELECT value FROM kv WHERE key = ?', flagKey(step))) return -1;
  const n = STEP[step](d);
  d.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', flagKey(step), String(Date.now()));
  return n;
}
/** Every step (the self-test; the app runs them one per tick). */
export function runBackfills(d: Conn): Record<BackfillStep, number> {
  const out = {} as Record<BackfillStep, number>;
  for (const s of BACKFILL_STEPS) out[s] = runBackfillStep(d, s);
  return out;
}
