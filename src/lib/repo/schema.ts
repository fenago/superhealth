import FORM from '@/data/form.json';

/**
 * Schema v2 for the on-phone database, and the one-time move of v1 JSON blobs into rows.
 * Decision record: docs/data-v2.md. Design: docs/audits/2026-12-12/architecture.md §5.
 *
 * Rules
 * - Every health row has `person_id` (people.id; 'me' is the owner) and integer ms timestamps.
 * - `status` says how sure we are: suggested | confirmed | rejected. Only confirmed rows drive
 *   hubs, prices and the AI. Suggested rows wait in the "I noticed" inbox. Rejected rows stay so
 *   the same thing is never proposed twice.
 * - `source` says where a row came from; `source_ref` points at the photo, chat summary or the
 *   original v1 source.
 * - `deleted_at` is a soft delete (undo). Rows soft-deleted more than 7 days ago are purged on open.
 *
 * This file has no imports from the rest of the app, so db.ts can use it without import cycles.
 */
type Conn = import('expo-sqlite').SQLiteDatabase;

export const SCHEMA_VERSION = 2;

/** The v1 tables (kept: kv is for settings, entries for logs). */
export const V1_DDL = `
  CREATE TABLE IF NOT EXISTS kv (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS entries (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    src_key TEXT NOT NULL,
    seq     INTEGER NOT NULL,
    person  TEXT NOT NULL,
    kind    TEXT NOT NULL,
    at      INTEGER NOT NULL,
    day     TEXT NOT NULL,
    value   REAL,
    data    TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS entries_src ON entries (src_key, seq);
  CREATE INDEX IF NOT EXISTS entries_person_kind_at ON entries (person, kind, at);
  CREATE INDEX IF NOT EXISTS entries_person_day ON entries (person, day);
`;

const STATUS = `status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested','confirmed','rejected'))`;
const SOURCE = `source TEXT NOT NULL DEFAULT 'typed' CHECK (source IN ('typed','interview','photo','barcode','chat','ai','healthkit','migrated','other')), source_ref TEXT`;
const TIMES = `created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER`;
const PERSON = `person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE`;

export const V2_DDL = `
  CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    relation TEXT NOT NULL CHECK (relation IN ('me','child','partner','parent','other')),
    birth_year INTEGER,
    sex TEXT CHECK (sex IN ('F','M','X')),
    lang TEXT CHECK (lang IN ('en','es','ht')),
    zip TEXT,
    insurance TEXT CHECK (insurance IN ('none','medicaid','medicare','employer','marketplace','other','unknown')),
    us_state TEXT, household_size INTEGER, income TEXT,
    hh_kids INTEGER NOT NULL DEFAULT 0, hh_pregnant INTEGER NOT NULL DEFAULT 0,
    hh_over65 INTEGER NOT NULL DEFAULT 0, hh_disabled INTEGER NOT NULL DEFAULT 0,
    ${TIMES}
  );

  CREATE TABLE IF NOT EXISTS conditions (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    code TEXT,
    label TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'condition' CHECK (category IN ('condition','symptom','family_history','diet','about','other')),
    since TEXT, note TEXT,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS cond_person ON conditions (person_id, status, category) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS allergies (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    substance TEXT NOT NULL, rxcui TEXT, reaction TEXT,
    severity TEXT CHECK (severity IN ('mild','moderate','severe','unknown')),
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS allergy_person ON allergies (person_id, status) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS care_contacts (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    kind TEXT NOT NULL CHECK (kind IN ('doctor','clinic','chc','pharmacy','lab','urgent_care','hospital','telehealth','emergency','other')),
    name TEXT NOT NULL, relation TEXT, npi TEXT, phone TEXT, address TEXT, lat REAL, lng REAL, url TEXT,
    sliding_fee INTEGER NOT NULL DEFAULT 0, notes TEXT, is_primary INTEGER NOT NULL DEFAULT 0,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS care_person_kind ON care_contacts (person_id, kind) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS medications (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    raw_text TEXT NOT NULL,
    rxcui TEXT, display TEXT, dose_text TEXT,
    started_on TEXT, stopped_on TEXT,
    pharmacy_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
    prescriber_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
    monthly_cost_cents INTEGER,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS meds_person ON medications (person_id, status) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS meds_rxcui ON medications (person_id, rxcui) WHERE rxcui IS NOT NULL AND deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS med_prices (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    medication_id TEXT NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
    rxcui TEXT,
    seller TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'cash' CHECK (kind IN ('cash','coupon','discount_card','mail_order','nadac','insurance','other')),
    price_cents INTEGER NOT NULL,
    quantity_text TEXT, url TEXT,
    checked_at INTEGER NOT NULL,
    ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS prices_med ON med_prices (medication_id, price_cents) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    kind TEXT NOT NULL CHECK (kind IN ('pill_bottle','lab_report','bill','insurance_card','visit_audio','visit_notes','other')),
    file_path TEXT NOT NULL,
    mime TEXT, extracted_text TEXT,
    keep_file INTEGER NOT NULL DEFAULT 1,
    ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS docs_person ON documents (person_id, kind, created_at) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS contact_events (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('visit','telehealth','call','fill','lab_draw','er','other')),
    at INTEGER NOT NULL, cost_cents INTEGER, notes TEXT,
    document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS events_person_at ON contact_events (person_id, at) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS lab_results (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    test_key TEXT NOT NULL,
    loinc TEXT, value REAL, value_text TEXT, unit TEXT,
    ref_low REAL, ref_high REAL,
    observed_on TEXT,
    lab_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS labs_person_test ON lab_results (person_id, test_key, observed_on) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS chat_summaries (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    period_start INTEGER NOT NULL, period_end INTEGER NOT NULL,
    summary TEXT NOT NULL,
    engine TEXT NOT NULL CHECK (engine IN ('device','cloud')),
    ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS summaries_person ON chat_summaries (person_id, period_end) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS facts (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    kind TEXT NOT NULL CHECK (kind IN ('goal','worry','money','life','symptom','care','insurance','other')),
    text TEXT NOT NULL,
    promise TEXT CHECK (promise IN ('doctor','medicine','labs')),
    expires_at INTEGER,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS facts_person ON facts (person_id, status, kind) WHERE deleted_at IS NULL;
`;

/** Tables with person data, in delete-safe order (children first). */
export const HEALTH_TABLES = [
  'med_prices',
  'contact_events',
  'lab_results',
  'lab_reports',
  'medications',
  'allergies',
  'conditions',
  'facts',
  'chat_summaries',
  'documents',
  'care_contacts',
] as const;

/**
 * The graph database v3 tables (docs/architecture/graph-db-v3.md §1a, §4, §5, §6). They hold health facts too,
 * so "delete this person" removes them (forgetPersonData) and "delete all my data" removes the whole file.
 * Keyed by `scope` (= person_id), with no person FK and no soft delete, so they are NOT in HEALTH_TABLES /
 * SOFT_DELETE_TABLES (the purge there needs deleted_at). Children first. Each entry: table and its delete,
 * one `?` = the person id. Tables that don't exist yet are skipped.
 */
export const GRAPH_TABLES: readonly [string, string][] = [
  ['pg_proof', 'DELETE FROM pg_proof WHERE edge_id IN (SELECT id FROM pg_edges WHERE scope = ?)'],
  ['pg_group_text', 'DELETE FROM pg_group_text WHERE group_id IN (SELECT id FROM pg_groups WHERE scope = ?)'],
  ['pg_groups', 'DELETE FROM pg_groups WHERE scope = ?'],
  ['pg_mentions', 'DELETE FROM pg_mentions WHERE scope = ?'],
  ['pg_fts', 'DELETE FROM pg_fts WHERE scope = ?'],
  ['pg_vectors', 'DELETE FROM pg_vectors WHERE scope = ?'],
  ['pg_passages', 'DELETE FROM pg_passages WHERE scope = ?'],
  ['pg_names', 'DELETE FROM pg_names WHERE scope = ?'],
  ['pg_edges', 'DELETE FROM pg_edges WHERE scope = ?'],
  ['pg_nodes', 'DELETE FROM pg_nodes WHERE scope = ?'],
  ['pg_quarantine', 'DELETE FROM pg_quarantine WHERE scope = ?'],
  ['pg_suggestions', 'DELETE FROM pg_suggestions WHERE scope = ?'],
  ['pg_changes', 'DELETE FROM pg_changes WHERE scope = ?'],
  ['pg_runs', 'DELETE FROM pg_runs WHERE scope = ?'],
  ['pg_decisions', 'DELETE FROM pg_decisions WHERE scope = ?'],
  ['pg_meta', 'DELETE FROM pg_meta WHERE scope = ?'],
];

/** Every form checkbox id → plain label, e.g. c_bp → "High blood pressure". */
export const FORM_CHECKS: Record<string, string> = Object.fromEntries(
  (FORM as { groups: { checks: { id: string; label: string }[] }[] }).groups.flatMap((g) => g.checks.map((c) => [c.id, c.label])),
);
const SYMPTOM_IDS = new Set(
  ((FORM as { groups: { title?: string; checks: { id: string }[] }[] }).groups.find((g) => /bother/i.test(g.title ?? ''))?.checks ?? []).map((c) => c.id),
);

/** Which conditions.category a form checkbox id belongs to. */
export function categoryOf(code: string): 'condition' | 'symptom' | 'family_history' | 'diet' | 'about' {
  if (SYMPTOM_IDS.has(code)) return 'symptom';
  if (code.startsWith('c_')) return 'condition';
  if (code.startsWith('f_')) return 'family_history';
  if (code.startsWith('d_')) return 'diet';
  return 'about';
}

/** Lowercase words only, for de-duplicating free text. */
export const norm = (t: string) =>
  String(t ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
/** Split a free-text list ("metformin 500, lisinopril; aspirin") into items. */
export const splitList = (s: string) =>
  String(s ?? '')
    .split(/[,;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * Lab report import (tools/lab-photo.tsx): one row per imported report, plus extra columns on
 * lab_results so every printed field is kept (name, panel, flag, printed range). Added in place
 * (CREATE IF NOT EXISTS / ADD COLUMN when missing) rather than as a numbered migration, so it is
 * safe on every open and never clashes with other schema work. Runs after the v2 migration.
 */
export const LAB_REPORTS_DDL = `
  CREATE TABLE IF NOT EXISTS lab_reports (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    collected_on TEXT,
    lab_name TEXT, ordering_doctor TEXT,
    file_kind TEXT CHECK (file_kind IN ('photo','pdf','docx')),
    document_ids TEXT,
    result_count INTEGER NOT NULL DEFAULT 0,
    ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS lab_reports_person ON lab_reports (person_id, collected_on) WHERE deleted_at IS NULL;
`;
// The lab_results / lab_reports columns are in ADD_COLUMNS (registry at the end of this file).
/** Kept for older callers: the whole additive schema now lives in ensureSchema (registry below). */
export function ensureLabSchema(d: Conn) {
  ensureSchema(d, { force: true });
}

const PURGE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
/** Rows folded into another by dedupe (merged_into set) are kept longer, so links to them can be re-pointed. */
const MERGED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const tableExists = (d: Conn, t: string) => !!d.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", t);
const columnsOf = (d: Conn, t: string) => new Set(d.getAllSync<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name));

/**
 * Hard-delete rows soft-deleted more than 7 days ago (30 for merged duplicates), in every
 * soft-deletable table. Returns the file names (under Paths.document/health/) of purged documents,
 * so the caller deletes the files too. Facts that came only from a purged document and were never
 * confirmed go with it; confirmed facts stay and their provenance says the source is gone.
 * Runs in the background after first paint (maintenance.ts), never inside getDB().
 */
export function purgeSoftDeleted(d: Conn, at = Date.now()): string[] {
  const cutoff = at - PURGE_AFTER_MS;
  const mergedCutoff = at - MERGED_KEEP_MS;
  const files: string[] = [];
  // People first: their documents' files, kv keys and log entries (the FK cascade covers the tables).
  for (const p of d.getAllSync<{ id: string }>('SELECT id FROM people WHERE deleted_at IS NOT NULL AND deleted_at < ? AND id != ?', cutoff, 'me'))
    files.push(...forgetPersonData(d, p.id));
  d.runSync(`DELETE FROM people WHERE deleted_at IS NOT NULL AND deleted_at < ? AND id != 'me'`, cutoff);
  if (tableExists(d, 'documents')) {
    const docs = d.getAllSync<{ id: string; file_path: string }>('SELECT id, file_path FROM documents WHERE deleted_at IS NOT NULL AND deleted_at < ?', cutoff);
    for (const doc of docs) {
      if (doc.file_path) files.push(doc.file_path);
      forgetDocumentFacts(d, doc.id);
    }
  }
  for (const t of SOFT_DELETE_TABLES) {
    if (!tableExists(d, t)) continue;
    const merged = columnsOf(d, t).has('merged_into');
    d.runSync(
      `DELETE FROM ${t} WHERE deleted_at IS NOT NULL AND deleted_at < ?${merged ? ' AND (merged_into IS NULL OR deleted_at < ?)' : ''}`,
      ...(merged ? [cutoff, mergedCutoff] : [cutoff]),
    );
  }
  // Provenance, history and conflicts about rows that no longer exist.
  if (tableExists(d, 'provenance'))
    for (const t of SOFT_DELETE_TABLES)
      if (tableExists(d, t)) {
        d.runSync(`DELETE FROM provenance WHERE entity_table = ? AND entity_id NOT IN (SELECT id FROM ${t})`, t);
        d.runSync(`DELETE FROM field_history WHERE entity_table = ? AND entity_id NOT IN (SELECT id FROM ${t})`, t);
        d.runSync(`DELETE FROM conflicts WHERE entity_table = ? AND entity_id NOT IN (SELECT id FROM ${t})`, t);
      }
  return files;
}

/**
 * A document is going away: mark its provenance as "source deleted" (the quote stays), and delete
 * suggestions that came only from it (nobody said yes to them, and their source is gone).
 */
export function forgetDocumentFacts(d: Conn, docId: string) {
  if (!tableExists(d, 'provenance')) return;
  const links = d.getAllSync<{ entity_table: string; entity_id: string }>('SELECT DISTINCT entity_table, entity_id FROM provenance WHERE document_id = ?', docId);
  for (const l of links) {
    if (!(SOFT_DELETE_TABLES as readonly string[]).includes(l.entity_table) || !columnsOf(d, l.entity_table).has('status')) continue;
    const others = d.getFirstSync<{ n: number }>(
      'SELECT count(*) AS n FROM provenance WHERE entity_table = ? AND entity_id = ? AND (document_id IS NULL OR document_id != ?)',
      l.entity_table,
      l.entity_id,
      docId,
    );
    if (!others?.n) d.runSync(`DELETE FROM ${l.entity_table} WHERE id = ? AND status = 'suggested'`, l.entity_id);
  }
  d.runSync('UPDATE provenance SET source_deleted = 1 WHERE document_id = ?', docId);
}

/**
 * Everything about one person that the FK cascade does not reach: kv keys named after them
 * (hsl-profile-<id>, hsl-memory-<id>, hsl-ice-<id>, hsl-doses-<id>-<day>…), their log entries, and the
 * file names of their documents (returned, for the caller to delete). Call before deleting the row.
 */
export function forgetPersonData(d: Conn, personId: string): string[] {
  if (!personId || personId === 'me' || !/^[A-Za-z0-9_-]+$/.test(personId)) return [];
  const files = tableExists(d, 'documents')
    ? d.getAllSync<{ file_path: string }>("SELECT file_path FROM documents WHERE person_id = ? AND file_path != ''", personId).map((r) => r.file_path)
    : [];
  d.runSync(`DELETE FROM kv WHERE key LIKE 'hsl-%' AND (key LIKE ? OR key LIKE ?)`, `%-${personId}`, `%-${personId}-%`);
  d.runSync('DELETE FROM entries WHERE person = ?', personId);
  // The graph (v3): every pg_* row of this person, the change log and decisions included.
  for (const [t, del] of GRAPH_TABLES) {
    if (!tableExists(d, t)) continue;
    try {
      d.runSync(del, personId);
    } catch (e) {
      // A table made by a newer layout with other columns: say so in development, never block the delete.
      if (typeof __DEV__ !== 'undefined' && __DEV__) console.warn(`forget ${t}`, e);
    }
  }
  return files;
}

/**
 * v1 → v2, inside one transaction with `PRAGMA user_version = 2` (so a crash leaves v1 intact and it
 * re-runs). Deterministic ids + INSERT OR IGNORE make a re-run a no-op. The v1 kv rows are kept for
 * one release (marked 'v1-migrated-at') so an OTA update can roll back; v3 deletes them.
 */
export function migrateToV2(d: Conn) {
  d.withTransactionSync(() => {
    d.execSync(V2_DDL);
    copyV1Blobs(d);
    d.execSync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}

/**
 * Re-run the v1 → v2 copy after the one-time AsyncStorage import (phones upgrading from a version
 * older than the database put their v1 blobs into kv only after v2 was created). Safe to repeat.
 */
export function copyV1BlobsAgain(d: Conn) {
  d.withTransactionSync(() => copyV1Blobs(d));
}

function copyV1Blobs(d: Conn) {
  const now = Date.now();
  const year = new Date().getFullYear();
  const kv = (k: string) => d.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', k)?.value ?? null;
  const json = <T>(k: string): T | null => {
    try {
      const s = kv(k);
      return s ? (JSON.parse(s) as T) : null;
    } catch {
      return null;
    }
  };
  const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');

  // People: 'me' plus the family list. Ids are kept, because v1 kv keys and entries use them.
  const lang = str(kv('hsl-lang'));
  const hh = json<Record<string, unknown>>('hsl-household') ?? {};
  d.runSync(
    `INSERT OR IGNORE INTO people (id, name, relation, lang, us_state, household_size, income, hh_kids, hh_pregnant, hh_over65, hh_disabled, created_at, updated_at)
       VALUES ('me', ?, 'me', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    str(kv('hsl-my-name')),
    ['en', 'es', 'ht'].includes(lang) ? lang : null,
    str(hh.state) || null,
    Number(hh.size) > 0 ? Math.round(Number(hh.size)) : null,
    hh.income != null && String(hh.income) !== '' ? String(hh.income) : null,
    hh.kids ? 1 : 0,
    hh.pregnant ? 1 : 0,
    hh.over65 ? 1 : 0,
    hh.disabled ? 1 : 0,
    now,
    now,
  );
  const family = (json<{ id: string; name: string; relation: string }[]>('hsl-people') ?? []).filter((p) => p && typeof p.id === 'string' && p.id !== 'me');
  for (const p of family) {
    const rel = ['child', 'partner', 'parent', 'other'].includes(p.relation) ? p.relation : 'other';
    d.runSync('INSERT OR IGNORE INTO people (id, name, relation, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', p.id, str(p.name), rel, now, now);
  }

  for (const pid of ['me', ...family.map((p) => p.id)]) {
    const medSeen = new Set<string>();
    const allergySeen = new Set<string>();
    const condSeen = new Set<string>();
    const factSeen = new Set<string>();
    const med = (id: string, text: string, ref: string | null, at = now) => {
      const n = norm(text);
      if (!n || medSeen.has(n)) return;
      medSeen.add(n);
      d.runSync(
        `INSERT OR IGNORE INTO medications (id, person_id, raw_text, source, source_ref, created_at, updated_at) VALUES (?, ?, ?, 'migrated', ?, ?, ?)`,
        id,
        pid,
        text.slice(0, 200),
        ref,
        at,
        at,
      );
    };
    const allergy = (id: string, text: string, ref: string | null, at = now) => {
      const n = norm(text);
      if (!n || allergySeen.has(n)) return;
      allergySeen.add(n);
      d.runSync(
        `INSERT OR IGNORE INTO allergies (id, person_id, substance, source, source_ref, created_at, updated_at) VALUES (?, ?, ?, 'migrated', ?, ?, ?)`,
        id,
        pid,
        text.slice(0, 200),
        ref,
        at,
        at,
      );
    };
    const freeCondition = (id: string, text: string, ref: string | null, at = now) => {
      const n = norm(text);
      if (!n || condSeen.has(n)) return;
      condSeen.add(n);
      d.runSync(
        `INSERT OR IGNORE INTO conditions (id, person_id, code, label, category, source, source_ref, created_at, updated_at) VALUES (?, ?, NULL, ?, 'condition', 'migrated', ?, ?, ?)`,
        id,
        pid,
        text.slice(0, 200),
        ref,
        at,
        at,
      );
    };
    const care = (id: string, kind: string, name: string, extra: { relation?: string; phone?: string } = {}, ref: string | null = null, at = now) => {
      if (!name) return;
      d.runSync(
        `INSERT OR IGNORE INTO care_contacts (id, person_id, kind, name, relation, phone, source, source_ref, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'migrated', ?, ?, ?)`,
        id,
        pid,
        kind,
        name.slice(0, 200),
        extra.relation || null,
        extra.phone || null,
        ref,
        at,
        at,
      );
    };
    const fact = (id: string, kind: string, text: string, ref: string | null, at = now) => {
      const k = ['goal', 'worry', 'money', 'life', 'symptom', 'care', 'insurance', 'other'].includes(kind) ? kind : 'other';
      const n = k + ':' + norm(text);
      if (!norm(text) || factSeen.has(n)) return;
      factSeen.add(n);
      d.runSync(
        `INSERT OR IGNORE INTO facts (id, person_id, kind, text, source, source_ref, created_at, updated_at) VALUES (?, ?, ?, ?, 'migrated', ?, ?, ?)`,
        id,
        pid,
        k,
        text.slice(0, 200),
        ref,
        at,
        at,
      );
    };

    // 1. The health form ("Build my list").
    const form = json<{ age?: string; sex?: string; on?: string[]; meds?: string; allergy?: string; labs?: Record<string, string>; lpaU?: string }>(
      pid === 'me' ? 'hsl-profile' : `hsl-profile-${pid}`,
    );
    if (form) {
      const age = parseInt(String(form.age ?? ''), 10);
      const sex = form.sex === 'M' || form.sex === 'F' ? form.sex : null;
      d.runSync(
        'UPDATE people SET birth_year = COALESCE(birth_year, ?), sex = COALESCE(sex, ?) WHERE id = ?',
        age > 0 && age < 130 ? year - age : null,
        sex,
        pid,
      );
      const on = Array.isArray(form.on) ? form.on.filter((x) => typeof x === 'string') : [];
      for (const code of on) {
        const label = FORM_CHECKS[code] ?? code;
        condSeen.add(norm(label));
        d.runSync(
          `INSERT OR IGNORE INTO conditions (id, person_id, code, label, category, source, source_ref, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'migrated', 'form', ?, ?)`,
          `v1:cond:${pid}:${code}`,
          pid,
          code,
          label,
          categoryOf(code),
          now,
          now,
        );
      }
      if (on.includes('i_none')) d.runSync(`UPDATE people SET insurance = 'none' WHERE id = ? AND insurance IS NULL`, pid);
      splitList(form.meds ?? '').forEach((m, i) => med(`v1:med:${pid}:${i}`, m, 'form'));
      splitList(form.allergy ?? '').forEach((a, i) => allergy(`v1:allergy:${pid}:${i}`, a, 'form'));
      for (const [k, raw] of Object.entries(form.labs ?? {})) {
        const t = String(raw ?? '').trim();
        if (!t) continue;
        const v = parseFloat(t);
        d.runSync(
          `INSERT OR IGNORE INTO lab_results (id, person_id, test_key, value, value_text, unit, source, source_ref, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'migrated', 'form', ?, ?)`,
          `v1:lab:${pid}:${k}`,
          pid,
          k,
          isNaN(v) ? null : v,
          t,
          k === 'lpa' ? (form.lpaU === 'mg' ? 'mg/dL' : 'nmol/L') : null,
          now,
          now,
        );
      }
    }

    // 2. What the AI and the interview remembered.
    const memory = json<{ id: string; kind: string; text: string; at?: number; source?: string }[]>(`hsl-memory-${pid}`) ?? [];
    for (const f of memory) {
      const text = str(f?.text);
      if (!text) continue;
      const at = Number(f.at) > 0 ? Number(f.at) : now;
      const ref = ['you', 'ai', 'interview', 'scan'].includes(String(f.source)) ? String(f.source) : 'you';
      const id = `v1:mem:${pid}:${String(f.id ?? norm(text))}`;
      if (f.kind === 'med') med(id, text, ref, at);
      else if (f.kind === 'allergy') allergy(id, text, ref, at);
      else if (f.kind === 'condition') freeCondition(id, text, ref, at);
      else if (f.kind === 'care') care(id, 'other', text, {}, ref, at);
      else fact(id, String(f.kind), text, ref, at);
    }

    // 3. The emergency card. Its kv copy stays the live card until the ICE screen moves to these tables.
    const ice = json<{
      birth?: string;
      allergies?: string;
      meds?: string;
      conditions?: string;
      doctor?: string;
      insurance?: string;
      contacts?: { name?: string; relation?: string; phone?: string }[];
    }>(`hsl-ice-${pid}`);
    if (ice) {
      const by = /(19|20)\d{2}/.exec(str(ice.birth));
      if (by) d.runSync('UPDATE people SET birth_year = COALESCE(birth_year, ?) WHERE id = ?', Number(by[0]), pid);
      splitList(ice.allergies ?? '').forEach((a, i) => allergy(`v1:ice:allergy:${pid}:${i}`, a, 'emergency_card'));
      splitList(ice.meds ?? '').forEach((m, i) => med(`v1:ice:med:${pid}:${i}`, m, 'emergency_card'));
      splitList(ice.conditions ?? '').forEach((c, i) => freeCondition(`v1:ice:cond:${pid}:${i}`, c, 'emergency_card'));
      if (str(ice.doctor)) care(`v1:ice:doctor:${pid}`, 'doctor', str(ice.doctor), {}, 'emergency_card');
      if (str(ice.insurance)) fact(`v1:ice:ins:${pid}`, 'insurance', str(ice.insurance), 'emergency_card');
      (Array.isArray(ice.contacts) ? ice.contacts : []).forEach((c, i) => {
        if (str(c?.name) || str(c?.phone))
          care(`v1:ice:contact:${pid}:${i}`, 'emergency', str(c.name) || str(c.phone), { relation: str(c.relation), phone: str(c.phone) }, 'emergency_card');
      });
    }
  }

  d.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', 'v1-migrated-at', String(now));
}

/* ============================================================================================
 * >>> YOU-TAB ADDITIONS (loose facts, procedures, vaccines, vitals, visit summaries, dose times,
 * "none" answers). Kept in this separate block so it merges cleanly with other schema work.
 * Every statement is CREATE ... IF NOT EXISTS and runs on every open (ensureYouTables), so no
 * user_version bump is needed and it is safe on phones at any schema version >= 2.
 * ============================================================================================ */
export const YOU_DDL = `
  CREATE TABLE IF NOT EXISTS loose_facts (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    text TEXT NOT NULL,
    happened_on TEXT,
    source_label TEXT,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS loose_person ON loose_facts (person_id, status) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS procedures (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    name TEXT NOT NULL, done_on TEXT, notes TEXT,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS proc_person ON procedures (person_id, status) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS vaccines (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    name TEXT NOT NULL, given_on TEXT,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS vax_person ON vaccines (person_id, status) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS vitals (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    name TEXT NOT NULL, value_text TEXT NOT NULL, unit TEXT, measured_on TEXT,
    ${STATUS}, ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS vitals_person ON vitals (person_id, status) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS visit_summaries (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    visited_on TEXT, doctor TEXT,
    summary TEXT NOT NULL,
    found TEXT, med_changes TEXT, tests TEXT, follow_up TEXT, follow_up_on TEXT,
    raw_text TEXT,
    event_id TEXT REFERENCES contact_events(id) ON DELETE SET NULL,
    ${SOURCE}, ${TIMES}
  );
  CREATE INDEX IF NOT EXISTS visits_person ON visit_summaries (person_id, created_at) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS med_doses (
    medication_id TEXT PRIMARY KEY NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
    ${PERSON},
    mode TEXT NOT NULL CHECK (mode IN ('times','as_needed')),
    times TEXT NOT NULL DEFAULT '[]',
    reminder_ids TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS record_none (
    ${PERSON},
    what TEXT NOT NULL CHECK (what IN ('allergies','meds','conditions')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (person_id, what)
  );
`;

/** The soft-deletable tables in YOU_DDL (purged like HEALTH_TABLES). */
export const YOU_TABLES = ['visit_summaries', 'loose_facts', 'procedures', 'vaccines', 'vitals'] as const;

/** Kept for older callers: creates every table and column (see ensureSchema). */
export function ensureYouTables(d: Conn) {
  ensureSchema(d, { force: true });
}
/** Kept for older callers: the care-team columns are in ADD_COLUMNS.care_contacts. */
export function ensureCareTeamColumns(d: Conn) {
  ensureSchema(d, { force: true });
}
/**
 * Care team (several doctors, each with a role). Kept as a named list because other code documents
 * it; the registry below is what is applied.
 */
export const CARE_TEAM_COLS: [string, string][] = [
  ['credential', 'TEXT'], // MD, DO, NP, PA, RN… (typed, picked, or from the NPI Registry)
  ['specialty', 'TEXT'], // "Cardiovascular Disease" (NPPES taxonomy) or as typed
  ['role', 'TEXT'], // pcp | cardiology | endocrinology | dentist | eye | therapy | pharmacist | mail_order | lab_staff | caregiver | billing | other (care-team.ts ROLES)
  ['practice', 'TEXT'], // the practice or clinic name
  ['fax', 'TEXT'],
  ['email', 'TEXT'],
  ['hours', 'TEXT'],
  ['reviews_summary', 'TEXT'], // from premium search (own Firecrawl key), public web only
  ['reviews_url', 'TEXT'],
  ['maps_url', 'TEXT'],
  ['links', 'TEXT'], // JSON [{ id, url }] made by care-team.ts doctorLinks
  ['looked_up_at', 'INTEGER'], // when NPPES (or premium search) last filled it in
  // Non-doctor contacts (a lab's patient services rep, billing office, front desk) and where they came from.
  ['organization', 'TEXT'], // "Labcorp" (normalized on write: care-team.ts normOrg)
  ['department', 'TEXT'],
  ['phone_ext', 'TEXT'],
  ['related_ref', 'TEXT'], // the first related record: "report:<id>", "visit:<id>", "doc:<id>" (every link: provenance)
];
/* <<< END YOU-TAB ADDITIONS ================================================================== */

/* ============================================================================================
 * >>> ADDITIVE SCHEMA REGISTRY (docs/schema-edge-cases.md §20). Build 29.
 *
 * Rules (keep them when adding anything):
 * 1. One registry: new columns go in ADD_COLUMNS[table], new tables in NEW_TABLES_DDL, new indexes in
 *    INDEX_DDL. Two branches adding the same column then show up as a duplicate key in review.
 * 2. Each table's additions run in their own transaction, so a crash never leaves half the columns.
 * 3. ADD COLUMN limits: no PRIMARY KEY or UNIQUE; NOT NULL needs a non-null DEFAULT; REFERENCES must
 *    default to NULL. Plain TEXT/INTEGER/REAL, validated in TypeScript.
 * 4. No CHECK constraints on anything new (enum columns, new tables, new columns). Old CHECK columns
 *    are frozen: write the nearest allowed value (usually 'other') there and the real value in the
 *    matching free text column (`source_detail`, `relation_detail`, `kind_detail`, `role`, `subkind`).
 *    checkedValue() below does that split. Old builds after an OTA rollback must read unknown
 *    values as "other".
 * 5. Unique indexes only where old rows cannot collide (partial indexes on new columns).
 * 6. Run once: a kv stamp holds a hash of this registry, so a phone does the schema work on the first
 *    successful open of a new version and skips it (no PRAGMA table_info per table) after that.
 * 7. Backfills (provenance from source_ref, kv prov:*, the saved pharmacy) are not here: they run in
 *    the background after first paint (maintenance.ts), once, idempotently.
 * 8. Every new soft-deletable table goes in SOFT_DELETE_TABLES in the same change.
 * 9. Clinical dates are partial ISO text: YYYY, YYYY-MM or YYYY-MM-DD (lib/partial-date.ts).
 * ============================================================================================ */

/** Tables with a CHECK on `source`; each gets a free `source_detail` column for the real value. */
export const SOURCE_TABLES = [
  'conditions', 'allergies', 'care_contacts', 'medications', 'med_prices', 'documents', 'contact_events', 'lab_results',
  'chat_summaries', 'facts', 'lab_reports', 'loose_facts', 'procedures', 'vaccines', 'vitals', 'visit_summaries',
] as const;
const SENSITIVE = ['sensitive', 'INTEGER NOT NULL DEFAULT 0'] as [string, string];
const SOURCE_DETAIL = ['source_detail', 'TEXT'] as [string, string];

export const ADD_COLUMNS: Record<string, [string, string][]> = {
  people: [
    ['blood_type', 'TEXT'], // one of BLOOD_TYPES (blood-type.ts)
    ['relation_detail', 'TEXT'], // sibling | grandparent | grandchild | client | … when relation = 'other'
    ['birth_date', 'TEXT'], // partial ISO
  ],
  lab_results: [
    ['name', 'TEXT'], // the test name as printed ("LDL Chol Calc (NIH)")
    ['panel', 'TEXT'], // "Lipid Panel", "CBC With Differential/Platelet"
    ['flag', 'TEXT'], // H, L, A as printed
    ['ref_text', 'TEXT'], // the reference range exactly as printed
    ['printed', 'TEXT'], // value and unit as printed, when we converted it ("3.4 mmol/L")
    ['report_id', 'TEXT'], // lab_reports.id
    ['prev_ref_text', 'TEXT'], // the previous result's reference interval, when the report footnotes a different one ("*")
    ['lab_note', 'TEXT'], // the lab's interpretive note under the test
    ['calculated', 'INTEGER NOT NULL DEFAULT 0'], // 1 = worked out from other results (eGFR, LDL calc, ratios)
    ['performing_lab_code', 'TEXT'], // "01" → lab_reports.performing_labs
    ['flag_text', 'TEXT'], // the flag word as printed ("High")
    ['catalog_id', 'TEXT'], // data/lab-catalog.ts id ("ldl-cholesterol", "u-glucose")
    ['result_type', 'TEXT'], // numeric | qualitative | text | titer | ratio
    ['interpretation', 'TEXT'], // normal | high | low | abnormal | critical | positive | negative
    ['comparator', 'TEXT'], // < | <= | > | >= when printed ("<0.5")
    ['ref_source', 'TEXT'], // report | catalog: where the usual range came from
    ['result_status', 'TEXT'], // final | preliminary | corrected | amended | pending | cancelled
    ['supersedes_id', 'TEXT'], // the lab_results row this one corrects (that row stays, hidden from trends)
    ['specimen', 'TEXT'], // blood | serum/plasma | urine | stool | swab | saliva | csf, when the report says
    ['consistency', 'TEXT'], // consistent | inconsistent: a drug-monitoring result checked against the prescribed list
    SENSITIVE, // HIV, hepatitis, STI, pregnancy, drug screen, genetic (from the catalog on import)
    SOURCE_DETAIL,
  ],
  lab_reports: [
    ['lab_company', 'TEXT'], // "Labcorp"
    ['specimen_id', 'TEXT'], // with lab_company: the same report imported twice is matched on this
    ['control_id', 'TEXT'],
    ['alt_control_id', 'TEXT'],
    ['account_number', 'TEXT'],
    ['lab_patient_id', 'TEXT'],
    ['collected_at', 'TEXT'], // "YYYY-MM-DD HH:MM Local" (date + time as printed)
    ['received_at', 'TEXT'],
    ['entered_at', 'TEXT'],
    ['reported_at', 'TEXT'],
    ['fasting', 'TEXT'],
    ['ordered_items', 'TEXT'], // JSON string[]
    ['report_status', 'TEXT'], // final | preliminary | corrected | amended
    ['performing_labs', 'TEXT'], // JSON [{code,name,address,director,phone}]
    ['ordering_provider_name', 'TEXT'],
    ['ordering_provider_practice', 'TEXT'],
    ['ordering_provider_address', 'TEXT'],
    ['ordering_provider_phone', 'TEXT'],
    ['ordering_provider_npi', 'TEXT'],
    ['source_pages', 'INTEGER'],
    ['analysis', 'TEXT'], // JSON {basic?: {text, engine, at}, deep?: {text, model, at}}: the saved AI read of the report
    ['supersedes_report_id', 'TEXT'], // a corrected report points at the one it replaces
    ['report_format', 'TEXT'], // labcorp | labcorp_table | quest | sonora | mayo | mychart: the layout the phone read
    ['seller', 'TEXT'], // who sold the test when the lab ran it for them (Jason Health, Ulta Lab Tests, Walk-In Lab…)
    ['order_number', 'TEXT'], // requisition / order / lab reference number as printed
    ['comments', 'TEXT'], // the report's general comments line
    SENSITIVE,
    SOURCE_DETAIL,
  ],
  care_contacts: [
    ...CARE_TEAM_COLS,
    ['kind_detail', 'TEXT'], // the real kind when `kind` had to be 'other' (billing office, insurer, imaging, dentist)
    ['active', 'INTEGER NOT NULL DEFAULT 1'], // 0 = a former doctor (moved, retired, switched)
    ['ended_on', 'TEXT'], // partial ISO
    ['end_reason', 'TEXT'],
    ['portal_url', 'TEXT'], // the patient portal, separate from the website (url)
    ['merged_into', 'TEXT'],
    SOURCE_DETAIL,
    ['profile_json', 'TEXT'], // JSON DoctorProfile from premium lookup (care-parse.ts): every office, hospitals (VA…), boards, training, languages, insurance
  ],
  loose_facts: [
    ['category', 'TEXT'], // fear | preference | lifestyle | caregiving | access | goal | other (care-parse.ts LOOSE_CATEGORIES)
    ['tags', 'TEXT'], // JSON string[] ("labcorp", "billing", "callback")
    SOURCE_DETAIL,
    SENSITIVE, // a private fact (home paternity test, a product drug check): kept from cloud AI, Home and sharing
  ],
  documents: [
    ['subkind', 'TEXT'], // email | pasted_text | pdf | prescription | eob | discharge | referral | visit_notes | voice_note | chat | pill_bottle | lab_report | bill | insurance_card_back | id_card | other
    ['origin', 'TEXT'], // paste | share_sheet | camera | files | mail | voice | chat | health_app
    ['title', 'TEXT'], // email subject, file name, "Pill bottle"
    ['sender_name', 'TEXT'],
    ['sender_email', 'TEXT'],
    ['received_at', 'INTEGER'], // when the email or letter was sent (ms), not when it was saved
    ['text_hash', 'TEXT'], // hash of the normalized text: the same paste twice = one document
    ['page_count', 'INTEGER'],
    SENSITIVE,
    ['extract_state', 'TEXT'], // pending | done | failed | skipped
    SOURCE_DETAIL,
  ],
  medications: [
    ['kind', 'TEXT'], // rx | otc | supplement | herbal | device_supply
    ['strength', 'TEXT'], // "10 mg"
    ['form', 'TEXT'], // tablet | capsule | pen | inhaler …
    ['sig', 'TEXT'], // directions as written ("1 tab by mouth daily"); dose_text is what the person does
    ['taking', 'TEXT'], // yes | no | sometimes | as_needed | never_started
    ['stop_reason', 'TEXT'], // side_effect | cost | doctor_stopped | finished | other: text
    ['reason', 'TEXT'], // what it is for ("blood pressure")
    SENSITIVE,
    ['merged_into', 'TEXT'],
    SOURCE_DETAIL,
  ],
  conditions: [
    ['clinical_status', 'TEXT'], // active | resolved | remission | managed | suspected | unknown
    ['resolved_on', 'TEXT'], // partial ISO
    ['relative', 'TEXT'], // family history: mother | father | sister | maternal_grandmother …
    ['relative_person_id', 'TEXT'], // when that relative is also in people
    ['onset_age', 'INTEGER'], // "my dad had a heart attack at 52"
    SENSITIVE,
    ['merged_into', 'TEXT'],
    SOURCE_DETAIL,
  ],
  allergies: [
    ['type', 'TEXT'], // allergy | intolerance | side_effect | sensitivity
    ['category', 'TEXT'], // drug | food | environment | latex | insect | contrast | other
    ['onset_on', 'TEXT'], // partial ISO
    ['verified', 'TEXT'], // self | doctor | tested
    ['note', 'TEXT'],
    ['merged_into', 'TEXT'],
    SOURCE_DETAIL,
  ],
  contact_events: [
    ['kind_detail', 'TEXT'],
    ['state', 'TEXT'], // scheduled | done | cancelled | no_show | rescheduled (null: done if `at` is past)
    ['reason', 'TEXT'],
    ['end_at', 'INTEGER'],
    ['location', 'TEXT'],
    ['calendar_event_id', 'TEXT'], // the phone calendar event made by Add to calendar
    ['reminder_ids', 'TEXT'], // JSON
    ['order_id', 'TEXT'], // the care_orders row it fulfils
    ['tz', 'TEXT'], // IANA time zone of the wall-clock time
    SOURCE_DETAIL,
  ],
  vitals: [
    ['value_num', 'REAL'],
    ['value2_num', 'REAL'], // diastolic
    ['measured_at', 'INTEGER'], // ms; measured_on stays for date-only entries
    ['context', 'TEXT'], // fasting | after_meal | resting | left_arm …
    ['external_id', 'TEXT'], // the health app's sample id (re-sync is idempotent through it)
    ['external_source', 'TEXT'], // healthkit (iPhone) | health_connect (Android) | manual
    ['device', 'TEXT'],
    SOURCE_DETAIL,
  ],
  vaccines: [
    ['dose_number', 'INTEGER'],
    ['series_doses', 'INTEGER'],
    ['next_due_on', 'TEXT'],
    SOURCE_DETAIL,
    ['place', 'TEXT'], // where it was given, as written ("CVS on Main St"): the graph's "given at"
    ['place_id', 'TEXT'], // that pharmacy or clinic in care_contacts, once known
  ],
  procedures: [
    ['kind', 'TEXT'], // surgery | procedure | hospitalization | er | imaging
    ['end_on', 'TEXT'], // discharge, partial ISO
    ['facility', 'TEXT'],
    ['reason', 'TEXT'],
    SOURCE_DETAIL,
    ['doctor_id', 'TEXT'], // who did it, in care_contacts: the graph's "done by"
  ],
  // Why it was ordered, when the note says ("A1c for diabetes"): the graph's "test for" / "referral for".
  care_orders: [['reason', 'TEXT']],
  med_prices: [SOURCE_DETAIL],
  chat_summaries: [SOURCE_DETAIL],
  facts: [SOURCE_DETAIL],
  visit_summaries: [SOURCE_DETAIL],
  // Time on links (graph-core.md §0d): when a link started and stopped being true. Partial ISO.
  graph_links: [
    ['valid_from', 'TEXT'],
    ['valid_until', 'TEXT'],
  ],
  // Every meaning-number row says what it is, without a join (graph-core.md §0d): the record's kind,
  // status, date, sensitive flag and where it came from. meta_hash: update these without re-embedding.
  // The run that saved this fact (graph-db-v3.md §5): a reader or an import job (pg_runs.id). "Undo this
  // file's additions" removes the rows of one run that the person never changed.
  provenance: [['run_id', 'TEXT']],
  graph_vectors: [
    ['kind', 'TEXT'], // the point kind (lab_result, medicine, document…), 'approved', 'skill' or 'passage'
    ['status', 'TEXT'], // confirmed | suggested
    ['on_date', 'TEXT'], // the record's date, partial ISO
    ['sensitive', 'INTEGER NOT NULL DEFAULT 0'],
    ['source', 'TEXT'], // typed | photo | ai | healthkit | migrated … (the row's source / source_detail)
    ['meta_hash', 'TEXT'],
  ],
};

// No CHECK constraints in here, on purpose (rule 4). Enums are validated in TypeScript.
const ROW = `status TEXT NOT NULL DEFAULT 'confirmed', source TEXT NOT NULL DEFAULT 'typed', source_detail TEXT, source_ref TEXT, ${TIMES}`;
export const NEW_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS provenance (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    entity_table TEXT NOT NULL, entity_id TEXT NOT NULL,
    field TEXT,
    document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    chat_id TEXT,
    ref TEXT,
    source TEXT,
    quote TEXT,
    value_seen TEXT,
    confidence REAL,
    extractor TEXT,
    decision TEXT NOT NULL DEFAULT 'pending',
    decided_at INTEGER,
    source_deleted INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS field_history (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    entity_table TEXT NOT NULL, entity_id TEXT NOT NULL,
    field TEXT NOT NULL,
    old_value TEXT, new_value TEXT,
    changed_by TEXT NOT NULL,
    provenance_id TEXT,
    changed_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conflicts (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    entity_table TEXT NOT NULL, entity_id TEXT NOT NULL, field TEXT NOT NULL,
    current_value TEXT, other_value TEXT,
    other_provenance_id TEXT,
    state TEXT NOT NULL DEFAULT 'open',
    resolved_at INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coverages (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    kind TEXT NOT NULL,
    payer TEXT, plan_name TEXT, plan_type TEXT,
    member_id TEXT, group_number TEXT,
    rx_bin TEXT, rx_pcn TEXT, rx_group TEXT,
    subscriber_name TEXT, subscriber_relation TEXT,
    rank INTEGER NOT NULL DEFAULT 1,
    start_on TEXT, end_on TEXT,
    member_phone TEXT, deductible_cents INTEGER, oop_max_cents INTEGER,
    card_front_doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    card_back_doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    ${ROW}
  );
  CREATE TABLE IF NOT EXISTS prescriptions (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    medication_id TEXT REFERENCES medications(id) ON DELETE SET NULL,
    rx_number TEXT, drug_text TEXT,
    ndc TEXT, quantity TEXT, days_supply INTEGER,
    refills_total INTEGER, refills_left INTEGER,
    written_on TEXT, last_filled_on TEXT, expires_on TEXT, next_fill_on TEXT,
    prescriber_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL, prescriber_text TEXT,
    pharmacy_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
    document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    ${ROW}
  );
  CREATE TABLE IF NOT EXISTS answered_none (
    ${PERSON},
    what TEXT NOT NULL,
    answered_at INTEGER NOT NULL,
    PRIMARY KEY (person_id, what)
  );
  CREATE TABLE IF NOT EXISTS care_orders (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    kind TEXT NOT NULL,
    what TEXT NOT NULL,
    from_contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
    to_contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
    to_text TEXT,
    ordered_on TEXT, due_by TEXT,
    state TEXT NOT NULL DEFAULT 'open',
    auth_number TEXT,
    done_ref TEXT,
    visit_summary_id TEXT, document_id TEXT,
    ${ROW}
  );
  CREATE TABLE IF NOT EXISTS bills (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    kind TEXT NOT NULL DEFAULT 'bill',
    from_contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL, from_text TEXT,
    account_number TEXT, service_on TEXT, statement_on TEXT, due_on TEXT,
    billed_cents INTEGER, insurance_paid_cents INTEGER, adjustment_cents INTEGER,
    you_owe_cents INTEGER, paid_cents INTEGER,
    state TEXT NOT NULL DEFAULT 'owed',
    event_id TEXT, coverage_id TEXT, eob_id TEXT,
    document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    ${SENSITIVE.join(' ')},
    ${ROW}
  );
  -- Version 2 graph (docs/architecture/graph-core.md §4b, §6).
  CREATE TABLE IF NOT EXISTS graph_links (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    a_ref TEXT NOT NULL, rel TEXT NOT NULL, b_ref TEXT NOT NULL,
    made_by TEXT NOT NULL,
    confidence REAL,
    provenance_id TEXT,
    ${ROW}
  );
  CREATE TABLE IF NOT EXISTS graph_vectors (
    person_id TEXT REFERENCES people(id) ON DELETE CASCADE,
    ref TEXT NOT NULL,
    part TEXT NOT NULL,
    text TEXT,
    model TEXT NOT NULL, dim INTEGER NOT NULL,
    text_hash TEXT NOT NULL,
    vec BLOB NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (ref, part, model)
  );
  -- A long document's words after the first part (repo/doc-parts.ts). The documents row keeps part 0 in
  -- extracted_text; the whole text is part 0 + these in order. Hard-deleting the document deletes them.
  CREATE TABLE IF NOT EXISTS document_parts (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    part_no INTEGER NOT NULL,
    text TEXT NOT NULL,
    char_start INTEGER NOT NULL,
    page_from INTEGER, page_to INTEGER,
    PRIMARY KEY (document_id, part_no)
  );
  -- What the person did with each "next step" card (lib/next-steps/log.ts): shown, opened, done, auto_done, dismissed or
  -- not_for_me. Step ids and numbers only, never a name or a health value. Stays on this phone: not in a backup, a
  -- prompt or anything sent, and not read by the graph.
  CREATE TABLE IF NOT EXISTS step_log (
    id TEXT PRIMARY KEY NOT NULL, ${PERSON},
    step_id TEXT NOT NULL, promise TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL,
    event TEXT NOT NULL,
    surface TEXT NOT NULL, rank INTEGER, priority REAL, sig TEXT NOT NULL,
    features TEXT,
    at INTEGER NOT NULL
  );
`;

/** Indexes, made after every table and column exists (some are on new columns). */
export const INDEX_DDL = `
  CREATE INDEX IF NOT EXISTS labs_person_test_date ON lab_results (person_id, test_key, observed_on, status) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS lab_reports_specimen ON lab_reports (person_id, lab_company, specimen_id) WHERE specimen_id IS NOT NULL AND deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS docs_hash ON documents (person_id, text_hash) WHERE text_hash IS NOT NULL AND deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS prov_entity ON provenance (entity_table, entity_id);
  CREATE INDEX IF NOT EXISTS prov_doc ON provenance (document_id) WHERE document_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS prov_person ON provenance (person_id, decision);
  CREATE INDEX IF NOT EXISTS fh_entity ON field_history (entity_table, entity_id, changed_at);
  CREATE INDEX IF NOT EXISTS conflicts_open ON conflicts (person_id, state);
  CREATE INDEX IF NOT EXISTS cov_person ON coverages (person_id, end_on) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS rx_med ON prescriptions (medication_id) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS rx_number ON prescriptions (person_id, pharmacy_id, rx_number) WHERE rx_number IS NOT NULL;
  CREATE INDEX IF NOT EXISTS orders_open ON care_orders (person_id, state, due_by) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS bills_open ON bills (person_id, state, due_on) WHERE deleted_at IS NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS vitals_ext ON vitals (person_id, external_source, external_id) WHERE external_id IS NOT NULL;
  -- Graph walks along stored links, both ways: (person, from, link type, to), live links only. Replaces gl_a / gl_b
  -- (their columns are the start of these).
  DROP INDEX IF EXISTS gl_a;
  DROP INDEX IF EXISTS gl_b;
  CREATE INDEX IF NOT EXISTS gl_a_rel ON graph_links (person_id, a_ref, rel, b_ref) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS gl_b_rel ON graph_links (person_id, b_ref, rel, a_ref) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS gv_person ON graph_vectors (person_id, model);
  CREATE INDEX IF NOT EXISTS prov_run ON provenance (run_id) WHERE run_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS step_log_person ON step_log (person_id, step_id, at);
  -- The graph loads each table by person (graph/store.ts): these had no person index it could use.
  CREATE INDEX IF NOT EXISTS prices_person ON med_prices (person_id) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS rx_person ON prescriptions (person_id) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS doses_person ON med_doses (person_id);
  -- Links by id: walking a doctor's or a visit's records, and ON DELETE SET NULL when one is removed.
  CREATE INDEX IF NOT EXISTS meds_prescriber ON medications (prescriber_id) WHERE prescriber_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS meds_pharmacy ON medications (pharmacy_id) WHERE pharmacy_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS events_contact ON contact_events (contact_id) WHERE contact_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS labs_report ON lab_results (report_id) WHERE report_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS visits_event ON visit_summaries (event_id) WHERE event_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS orders_visit ON care_orders (visit_summary_id) WHERE visit_summary_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS bills_event ON bills (event_id) WHERE event_id IS NOT NULL;
`;

/** The new soft-deletable tables (purged like HEALTH_TABLES). */
export const NEW_TABLES = ['coverages', 'prescriptions', 'care_orders', 'bills'] as const;
/** Every soft-deletable person-scoped table, children before parents. */
export const SOFT_DELETE_TABLES = ['graph_links', ...NEW_TABLES, ...YOU_TABLES, ...HEALTH_TABLES] as const;

/** Small, stable string hash (FNV-1a, 2 × 32 bits) for the run-once stamp. */
export function stableHash(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * Standard codes on records (v3, made by repo/tuning.ts migrateToV3, filled by repo/codes.ts): RxNorm, LOINC,
 * ICD-10-CM, SNOMED CT, CVX and NPI, several per record. STRICT (new table). Not in the additive registry: the v3
 * step owns it, so its stamp doesn't change when this does.
 */
export const RECORD_CODES_DDL = `
  CREATE TABLE IF NOT EXISTS record_codes (
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    entity_table TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    system TEXT NOT NULL,
    code TEXT NOT NULL,
    display TEXT,
    how TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (entity_table, entity_id, system, code)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS codes_person ON record_codes (person_id, system, code);
`;

/**
 * Tables the graph reads (graph/store.ts loadSnapshot). Each keeps a write count in table_changes, bumped by
 * triggers on every insert, update and delete, so a reload reads again only the tables that changed.
 */
export const CHANGE_TABLES = [
  'people', 'conditions', 'allergies', 'medications', 'med_prices', 'prescriptions', 'care_contacts', 'contact_events',
  'visit_summaries', 'lab_reports', 'lab_results', 'vitals', 'vaccines', 'procedures', 'coverages', 'bills', 'care_orders',
  'documents', 'facts', 'loose_facts', 'chat_summaries', 'record_none', 'answered_none', 'provenance', 'graph_links',
  'med_doses', 'record_codes', 'entries', 'symptom_days',
] as const;
export const CHANGE_DDL = `CREATE TABLE IF NOT EXISTS table_changes (name TEXT PRIMARY KEY NOT NULL, n INTEGER NOT NULL DEFAULT 0);`;
/** The three triggers that count one table's writes. */
export const changeTriggers = (t: string) =>
  (['INSERT', 'UPDATE', 'DELETE'] as const)
    .map((op) => `CREATE TRIGGER IF NOT EXISTS tc_${t}_${op.toLowerCase()} AFTER ${op} ON ${t} BEGIN UPDATE table_changes SET n = n + 1 WHERE name = '${t}'; END;`)
    .join('\n');

export const SCHEMA_STAMP_KEY = 'schema-additive';
/** The value of the run-once stamp for this build: changes whenever the registry or any DDL changes. */
export const SCHEMA_STAMP = stableHash(JSON.stringify([LAB_REPORTS_DDL, YOU_DDL, NEW_TABLES_DDL, INDEX_DDL, ADD_COLUMNS, CHANGE_DDL, CHANGE_TABLES, changeTriggers('t')]));

/**
 * Bring the schema up to this build: every table (CREATE IF NOT EXISTS), every registry column (one
 * transaction per table), then the indexes. Skipped entirely when the kv stamp says this exact
 * registry already ran on this phone. Returns what it did, for the self-test.
 */
export function ensureSchema(d: Conn, opts: { force?: boolean } = {}): { ran: boolean; added: string[] } {
  if (!opts.force) {
    const stamp = d.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', SCHEMA_STAMP_KEY)?.value;
    if (stamp === SCHEMA_STAMP) return { ran: false, added: [] };
  }
  const added: string[] = [];
  d.execSync(LAB_REPORTS_DDL);
  d.execSync(YOU_DDL);
  d.execSync(NEW_TABLES_DDL);
  for (const [table, cols] of Object.entries(ADD_COLUMNS)) {
    if (!tableExists(d, table)) continue;
    d.withTransactionSync(() => {
      const have = columnsOf(d, table);
      for (const [col, type] of cols) {
        if (have.has(col)) continue;
        d.execSync(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
        have.add(col);
        added.push(`${table}.${col}`);
      }
    });
  }
  d.execSync(INDEX_DDL);
  // Write counts per table (graph/store.ts reads again only what changed).
  d.execSync(CHANGE_DDL);
  for (const t of CHANGE_TABLES) {
    if (!tableExists(d, t)) continue;
    d.runSync('INSERT OR IGNORE INTO table_changes (name, n) VALUES (?, 0)', t);
    d.execSync(changeTriggers(t));
  }
  d.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', SCHEMA_STAMP_KEY, SCHEMA_STAMP);
  return { ran: true, added };
}

/**
 * Values the frozen CHECK constraints allow (section 0 of docs/schema-edge-cases.md). New code
 * validates against these lists instead of new CHECKs.
 */
export const CHECKED: Record<string, readonly string[]> = {
  source: ['typed', 'interview', 'photo', 'barcode', 'chat', 'ai', 'healthkit', 'migrated', 'other'],
  'people.relation': ['me', 'child', 'partner', 'parent', 'other'],
  'care_contacts.kind': ['doctor', 'clinic', 'chc', 'pharmacy', 'lab', 'urgent_care', 'hospital', 'telehealth', 'emergency', 'other'],
  'documents.kind': ['pill_bottle', 'lab_report', 'bill', 'insurance_card', 'visit_audio', 'visit_notes', 'other'],
  'contact_events.kind': ['visit', 'telehealth', 'call', 'fill', 'lab_draw', 'er', 'other'],
  'conditions.category': ['condition', 'symptom', 'family_history', 'diet', 'about', 'other'],
  'facts.kind': ['goal', 'worry', 'money', 'life', 'symptom', 'care', 'insurance', 'other'],
};

/**
 * Split a value for a frozen CHECK column: the allowed value goes in the checked column, the real
 * value in its detail column. `checkedValue('source', 'said', 'interview')` →
 * { value: 'interview', detail: 'said' }; `checkedValue('source', 'email')` → { value: 'other', detail: 'email' }.
 * `nearest` is the closest allowed value when there is a better one than 'other'.
 */
export function checkedValue(column: keyof typeof CHECKED | string, real: string, nearest?: string): { value: string; detail: string | null } {
  const allowed = CHECKED[column] ?? [];
  if (allowed.includes(real)) return { value: real, detail: null };
  return { value: nearest && allowed.includes(nearest) ? nearest : 'other', detail: real };
}
/** The real value of a split column: the detail when there is one, else the checked value. */
export const realValue = (checked: string | null | undefined, detail: string | null | undefined) => detail || checked || null;
