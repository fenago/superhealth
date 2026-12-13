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
const LAB_RESULT_COLS: [string, string][] = [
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
];
/**
 * Everything else printed on a report (a full report is "gold": every field kept). IDs stay only in
 * this phone's encrypted database. JSON columns hold arrays/objects as text.
 */
const LAB_REPORT_COLS: [string, string][] = [
  ['lab_company', 'TEXT'], // "Labcorp"
  ['specimen_id', 'TEXT'],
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
  ['report_status', 'TEXT'], // final | preliminary | corrected
  ['performing_labs', 'TEXT'], // JSON [{code,name,address,director,phone}]
  ['ordering_provider_name', 'TEXT'],
  ['ordering_provider_practice', 'TEXT'],
  ['ordering_provider_address', 'TEXT'],
  ['ordering_provider_phone', 'TEXT'],
  ['ordering_provider_npi', 'TEXT'],
  ['source_pages', 'INTEGER'],
  ['analysis', 'TEXT'], // JSON {basic?: {text, engine, at}, deep?: {text, model, at}}: the saved AI read of the report
];
export function ensureLabSchema(d: Conn) {
  d.execSync(LAB_REPORTS_DDL);
  const have = new Set(d.getAllSync<{ name: string }>('PRAGMA table_info(lab_results)').map((c) => c.name));
  for (const [col, type] of LAB_RESULT_COLS) if (!have.has(col)) d.execSync(`ALTER TABLE lab_results ADD COLUMN ${col} ${type}`);
  const haveRep = new Set(d.getAllSync<{ name: string }>('PRAGMA table_info(lab_reports)').map((c) => c.name));
  for (const [col, type] of LAB_REPORT_COLS) if (!haveRep.has(col)) d.execSync(`ALTER TABLE lab_reports ADD COLUMN ${col} ${type}`);
  d.execSync('CREATE INDEX IF NOT EXISTS labs_person_test_date ON lab_results (person_id, test_key, observed_on, status) WHERE deleted_at IS NULL');
}

const PURGE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Hard-delete rows soft-deleted more than 7 days ago. Cheap; runs on open. */
export function purgeSoftDeleted(d: Conn) {
  const cutoff = Date.now() - PURGE_AFTER_MS;
  for (const t of [...HEALTH_TABLES, 'people']) {
    if (t === 'lab_reports' && !d.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lab_reports'")) continue;
    d.runSync(`DELETE FROM ${t} WHERE deleted_at IS NOT NULL AND deleted_at < ?`, cutoff);
  }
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

/** Create the You-tab tables if missing, and purge their old soft-deleted rows. Cheap; runs on open. */
export function ensureYouTables(d: Conn) {
  d.execSync(YOU_DDL);
  ensureCareTeamColumns(d);
  const cutoff = Date.now() - PURGE_AFTER_MS;
  for (const t of YOU_TABLES) d.runSync(`DELETE FROM ${t} WHERE deleted_at IS NOT NULL AND deleted_at < ?`, cutoff);
}
/**
 * Care team (several doctors, each with a role) and blood type. Added columns only (ALTER TABLE ADD
 * COLUMN when missing), so older phones and other engineers' code keep working.
 */
export const CARE_TEAM_COLS: [string, string][] = [
  ['specialty', 'TEXT'], // "Cardiovascular Disease" (NPPES taxonomy) or as typed
  ['role', 'TEXT'], // pcp | cardiology | endocrinology | dentist | eye | therapy | pharmacist | other (care-team.ts ROLES)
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
  ['organization', 'TEXT'], // "Labcorp" (a light stand-in for an organizations table)
  ['department', 'TEXT'],
  ['phone_ext', 'TEXT'],
  ['related_ref', 'TEXT'], // the related record: "lab_report:<id>", "visit:<id>", "doc:<id>"
];
export function ensureCareTeamColumns(d: Conn) {
  const have = new Set(d.getAllSync<{ name: string }>('PRAGMA table_info(care_contacts)').map((c) => c.name));
  for (const [col, type] of CARE_TEAM_COLS) if (!have.has(col)) d.execSync(`ALTER TABLE care_contacts ADD COLUMN ${col} ${type}`);
  const ppl = new Set(d.getAllSync<{ name: string }>('PRAGMA table_info(people)').map((c) => c.name));
  if (!ppl.has('blood_type')) d.execSync('ALTER TABLE people ADD COLUMN blood_type TEXT');
  // Loose facts get a category (fear, preference, lifestyle, caregiving, access, goal, other; care-parse.ts LOOSE_CATEGORIES).
  const lf = new Set(d.getAllSync<{ name: string }>('PRAGMA table_info(loose_facts)').map((c) => c.name));
  if (!lf.has('category')) d.execSync('ALTER TABLE loose_facts ADD COLUMN category TEXT');
}
/* <<< END YOU-TAB ADDITIONS ================================================================== */
