import { db, makeRepo, now, sameText, withStatus, write, type Bind, type RowBase, type WithStatus } from '@/lib/repo/base';
import { deduped } from '@/lib/repo/dedupe';

/**
 * Typed repositories over the v2 tables (schema: repo/schema.ts, decisions: docs/data-v2.md).
 *
 * Each person-scoped repo has: list(personId, {status, includeDeleted, limit}), get(id),
 * add(personId, input), update(id, patch), remove(id) (soft, undoable), restore(id), forget(id) (hard).
 * Tables with a status also have suggest(personId, input) (deduped, never re-asks a rejected item),
 * confirm(id) and reject(id). list() returns confirmed rows unless asked otherwise.
 */
export { transaction, type ListOptions, type Source, type Status } from '@/lib/repo/base';
export { groupSame, mergeDuplicates, mergeEveryone, provenanceMap, medKey, conditionKey, allergyKey, type DedupeTable } from '@/lib/repo/dedupe';
// You-tab additions (loose facts, procedures, vaccines, vitals, visits, dose times, "none" answers).
export * from '@/lib/repo/extra';

export type Relation = 'me' | 'child' | 'partner' | 'parent' | 'other';
export type Insurance = 'none' | 'medicaid' | 'medicare' | 'employer' | 'marketplace' | 'other' | 'unknown';
export type PersonRow = {
  id: string;
  name: string;
  relation: Relation;
  birth_year: number | null;
  sex: 'F' | 'M' | 'X' | null;
  lang: 'en' | 'es' | 'ht' | null;
  zip: string | null;
  insurance: Insurance | null;
  us_state: string | null;
  household_size: number | null;
  income: string | null;
  hh_kids: number;
  hh_pregnant: number;
  hh_over65: number;
  hh_disabled: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
};
type PersonInput = Partial<Omit<PersonRow, 'created_at' | 'updated_at' | 'deleted_at'>>;
const PERSON_COLS = [
  'name',
  'relation',
  'birth_year',
  'sex',
  'lang',
  'zip',
  'insurance',
  'us_state',
  'household_size',
  'income',
  'hh_kids',
  'hh_pregnant',
  'hh_over65',
  'hh_disabled',
] as const;

/** People: the owner ('me') and anyone they care for. Not person-scoped, so it has its own repo. */
export const people = {
  async list(opts: { includeDeleted?: boolean } = {}): Promise<PersonRow[]> {
    return db().getAllAsync<PersonRow>(
      `SELECT * FROM people ${opts.includeDeleted ? '' : 'WHERE deleted_at IS NULL'} ORDER BY (id = 'me') DESC, created_at, id`,
    );
  },
  async get(id: string): Promise<PersonRow | null> {
    return db().getFirstAsync<PersonRow>('SELECT * FROM people WHERE id = ?', id);
  },
  /** Ids stay short letters and digits (v1 storage keys like hsl-mood-{id} depend on it). */
  async add(input: PersonInput & { relation: Relation }): Promise<PersonRow> {
    const id = input.id ?? `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const t = now();
    const keys = PERSON_COLS.filter((k) => input[k] !== undefined);
    const all = ['id', ...keys, 'created_at', 'updated_at'];
    await write(() =>
      db().runAsync(
        `INSERT INTO people (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})`,
        id,
        ...keys.map((k) => (input[k] ?? null) as Bind),
        t,
        t,
      ),
    );
    return (await people.get(id))!;
  },
  async update(id: string, patch: PersonInput): Promise<void> {
    const keys = PERSON_COLS.filter((k) => patch[k] !== undefined);
    if (!keys.length) return;
    await write(() =>
      db().runAsync(
        `UPDATE people SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
        ...keys.map((k) => (patch[k] ?? null) as Bind),
        now(),
        id,
      ),
    );
  },
  async remove(id: string): Promise<void> {
    if (id === 'me') return;
    await write(() => db().runAsync('UPDATE people SET deleted_at = ?, updated_at = ? WHERE id = ?', now(), now(), id));
  },
  async restore(id: string): Promise<void> {
    await write(() => db().runAsync('UPDATE people SET deleted_at = NULL, updated_at = ? WHERE id = ?', now(), id));
  },
  /** Hard delete a person and, through ON DELETE CASCADE, every row about them. */
  async forget(id: string): Promise<void> {
    if (id === 'me') return;
    await write(() => db().runAsync('DELETE FROM people WHERE id = ?', id));
  },
  /** Make sure the owner row exists (the v2 migration creates it; this is a safety net). */
  async ensureMe(): Promise<void> {
    await write(() => db().runAsync(`INSERT OR IGNORE INTO people (id, name, relation, created_at, updated_at) VALUES ('me', '', 'me', ?, ?)`, now(), now()));
  },
};

// ---- Conditions --------------------------------------------------------------------------------
export type ConditionRow = RowBase &
  WithStatus & {
    code: string | null; // form id (c_bp) or SNOMED/ICD-10
    label: string;
    category: 'condition' | 'symptom' | 'family_history' | 'diet' | 'about' | 'other';
    since: string | null;
    note: string | null;
  };
export const conditions = deduped(
  'conditions',
  withStatus(
  makeRepo<ConditionRow>({
    table: 'conditions',
    cols: ['code', 'label', 'category', 'since', 'note', 'status', 'source', 'source_ref'],
    hasStatus: true,
    order: 'created_at, id',
  }),
  (_p, i) => (i.code ? { where: 'code = ?', params: [i.code] } : sameText('label', i.label ?? '')),
  ),
);

// ---- Allergies ---------------------------------------------------------------------------------
export type AllergyRow = RowBase &
  WithStatus & { substance: string; rxcui: string | null; reaction: string | null; severity: 'mild' | 'moderate' | 'severe' | 'unknown' | null };
export const allergies = deduped(
  'allergies',
  withStatus(
  makeRepo<AllergyRow>({
    table: 'allergies',
    cols: ['substance', 'rxcui', 'reaction', 'severity', 'status', 'source', 'source_ref'],
    hasStatus: true,
    order: 'created_at, id',
  }),
  (_p, i) => (i.rxcui ? { where: 'rxcui = ?', params: [i.rxcui] } : sameText('substance', i.substance ?? '')),
  ),
);

// ---- Medications -------------------------------------------------------------------------------
export type MedicationRow = RowBase &
  WithStatus & {
    raw_text: string; // exactly what the person typed or the label said
    rxcui: string | null;
    display: string | null; // "Metformin 500 mg tablet"
    dose_text: string | null;
    started_on: string | null;
    stopped_on: string | null;
    pharmacy_id: string | null;
    prescriber_id: string | null;
    monthly_cost_cents: number | null;
  };
export const medications = deduped(
  'medications',
  withStatus(
  makeRepo<MedicationRow>({
    table: 'medications',
    cols: [
      'raw_text',
      'rxcui',
      'display',
      'dose_text',
      'started_on',
      'stopped_on',
      'pharmacy_id',
      'prescriber_id',
      'monthly_cost_cents',
      'status',
      'source',
      'source_ref',
    ],
    hasStatus: true,
    order: 'created_at, id',
  }),
  (_p, i) => (i.rxcui ? { where: 'rxcui = ?', params: [i.rxcui] } : sameText('raw_text', i.raw_text ?? '')),
  ),
);

// ---- Medicine prices ---------------------------------------------------------------------------
export type MedPriceRow = RowBase & {
  medication_id: string;
  rxcui: string | null;
  seller: string; // "Mark Cuban Cost Plus", "Walmart $4 list", "NADAC"
  kind: 'cash' | 'coupon' | 'discount_card' | 'mail_order' | 'nadac' | 'insurance' | 'other';
  price_cents: number;
  quantity_text: string | null; // "30 tablets"
  url: string | null;
  checked_at: number;
};
const medPricesBase = makeRepo<MedPriceRow>({
  table: 'med_prices',
  cols: ['medication_id', 'rxcui', 'seller', 'kind', 'price_cents', 'quantity_text', 'url', 'checked_at', 'source', 'source_ref'],
  hasStatus: false,
  order: 'price_cents, checked_at DESC',
});
export const medPrices = {
  ...medPricesBase,
  /** Prices for one medicine, cheapest first. */
  async forMedication(medicationId: string): Promise<MedPriceRow[]> {
    return db().getAllAsync<MedPriceRow>(
      'SELECT * FROM med_prices WHERE medication_id = ? AND deleted_at IS NULL ORDER BY price_cents, checked_at DESC',
      medicationId,
    );
  },
};

// ---- Care contacts (doctors, clinics, pharmacies, labs, emergency contacts) ---------------------
export type CareContactRow = RowBase &
  WithStatus & {
    kind: 'doctor' | 'clinic' | 'chc' | 'pharmacy' | 'lab' | 'urgent_care' | 'hospital' | 'telehealth' | 'emergency' | 'other';
    name: string;
    relation: string | null; // for emergency contacts
    npi: string | null;
    phone: string | null;
    address: string | null;
    lat: number | null;
    lng: number | null;
    url: string | null;
    sliding_fee: number;
    notes: string | null;
    is_primary: number;
    // Care team columns (schema.ts ensureCareTeamColumns). Null on rows saved before them.
    specialty?: string | null;
    role?: string | null;
    practice?: string | null;
    fax?: string | null;
    email?: string | null;
    hours?: string | null;
    reviews_summary?: string | null;
    reviews_url?: string | null;
    maps_url?: string | null;
    links?: string | null;
    looked_up_at?: number | null;
    organization?: string | null;
    department?: string | null;
    phone_ext?: string | null;
    related_ref?: string | null;
  };
export const careContacts = withStatus(
  makeRepo<CareContactRow>({
    table: 'care_contacts',
    cols: [
      'kind', 'name', 'relation', 'npi', 'phone', 'address', 'lat', 'lng', 'url', 'sliding_fee', 'notes', 'is_primary', 'status', 'source', 'source_ref',
      'specialty', 'role', 'practice', 'fax', 'email', 'hours', 'reviews_summary', 'reviews_url', 'maps_url', 'links', 'looked_up_at',
      'organization', 'department', 'phone_ext', 'related_ref',
    ],
    hasStatus: true,
    order: 'is_primary DESC, created_at, id',
  }),
  (_p, i) => (i.npi ? { where: 'npi = ?', params: [i.npi] } : sameText('name', i.name ?? '')),
);

// ---- Contact events (visits, calls, fills, lab draws) -------------------------------------------
export type ContactEventRow = RowBase & {
  contact_id: string | null;
  kind: 'visit' | 'telehealth' | 'call' | 'fill' | 'lab_draw' | 'er' | 'other';
  at: number;
  cost_cents: number | null;
  notes: string | null;
  document_id: string | null;
};
export const contactEvents = makeRepo<ContactEventRow>({
  table: 'contact_events',
  cols: ['contact_id', 'kind', 'at', 'cost_cents', 'notes', 'document_id', 'source', 'source_ref'],
  hasStatus: false,
  order: 'at DESC',
});

// ---- Lab results -------------------------------------------------------------------------------
export type LabResultRow = RowBase &
  WithStatus & {
    test_key: string; // app key: a1c, ldl, egfr…
    loinc: string | null;
    value: number | null;
    value_text: string | null;
    unit: string | null;
    ref_low: number | null;
    ref_high: number | null;
    observed_on: string | null; // YYYY-MM-DD; null for v1 imports with no date
    lab_id: string | null;
    // Added by ensureLabSchema (lab report import). Null on rows typed or migrated before it.
    name?: string | null; // test name as printed
    panel?: string | null;
    flag?: string | null; // H, L, A as printed
    ref_text?: string | null; // reference range as printed
    printed?: string | null; // value + unit as printed when converted to the app's unit
    report_id?: string | null; // lab_reports.id
    prev_ref_text?: string | null; // previous result's interval when footnoted ("*")
    lab_note?: string | null; // the lab's interpretive note
    calculated?: number | null; // 1 = calculated from other results
    performing_lab_code?: string | null; // "01"
    flag_text?: string | null; // "High"
    catalog_id?: string | null; // data/lab-catalog.ts id
  };
const labBase = makeRepo<LabResultRow>({
  table: 'lab_results',
  cols: [
    'test_key',
    'loinc',
    'value',
    'value_text',
    'unit',
    'ref_low',
    'ref_high',
    'observed_on',
    'lab_id',
    'name',
    'panel',
    'flag',
    'ref_text',
    'printed',
    'report_id',
    'prev_ref_text',
    'lab_note',
    'calculated',
    'performing_lab_code',
    'flag_text',
    'catalog_id',
    'status',
    'source',
    'source_ref',
  ],
  hasStatus: true,
  order: "test_key, COALESCE(observed_on, '') DESC, created_at DESC",
});
export const labResults = {
  ...withStatus(labBase, (_p, i) => ({
    where: "test_key = ? AND COALESCE(observed_on, '') = ? AND COALESCE(value_text, '') = ?",
    params: [i.test_key ?? '', i.observed_on ?? '', i.value_text ?? (i.value != null ? String(i.value) : '')],
  })),
  /** The newest confirmed result for each test. */
  async latest(personId: string): Promise<LabResultRow[]> {
    const rows = await labBase.list(personId);
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(r.test_key) && !!seen.add(r.test_key));
  },
};

// ---- Lab reports (one imported report: its date, lab, doctor and source files) -------------------
export type LabReportRow = RowBase & {
  collected_on: string | null; // YYYY-MM-DD
  lab_name: string | null;
  ordering_doctor: string | null;
  file_kind: 'photo' | 'pdf' | 'docx' | null;
  document_ids: string | null; // JSON array of documents.id
  result_count: number;
  // Added by ensureLabSchema: every field printed on the report. On this phone only.
  lab_company?: string | null;
  specimen_id?: string | null;
  control_id?: string | null;
  alt_control_id?: string | null;
  account_number?: string | null;
  lab_patient_id?: string | null;
  collected_at?: string | null;
  received_at?: string | null;
  entered_at?: string | null;
  reported_at?: string | null;
  fasting?: string | null;
  ordered_items?: string | null; // JSON string[]
  report_status?: 'final' | 'preliminary' | 'corrected' | null;
  performing_labs?: string | null; // JSON PerformingLab[]
  ordering_provider_name?: string | null;
  ordering_provider_practice?: string | null;
  ordering_provider_address?: string | null;
  ordering_provider_phone?: string | null;
  ordering_provider_npi?: string | null;
  source_pages?: number | null;
  analysis?: string | null; // JSON: saved AI read of the report (lab-analysis.ts)
};
export const labReports = makeRepo<LabReportRow>({
  table: 'lab_reports',
  cols: [
    'collected_on',
    'lab_name',
    'ordering_doctor',
    'file_kind',
    'document_ids',
    'result_count',
    'lab_company',
    'specimen_id',
    'control_id',
    'alt_control_id',
    'account_number',
    'lab_patient_id',
    'collected_at',
    'received_at',
    'entered_at',
    'reported_at',
    'fasting',
    'ordered_items',
    'report_status',
    'performing_labs',
    'ordering_provider_name',
    'ordering_provider_practice',
    'ordering_provider_address',
    'ordering_provider_phone',
    'ordering_provider_npi',
    'source_pages',
    'analysis',
    'source',
    'source_ref',
  ],
  hasStatus: false,
  order: "COALESCE(collected_on, '') DESC, created_at DESC",
});

// ---- Documents (photos and files; the row holds the path, never the bytes) ----------------------
export type DocumentRow = RowBase & {
  kind: 'pill_bottle' | 'lab_report' | 'bill' | 'insurance_card' | 'visit_audio' | 'visit_notes' | 'other';
  file_path: string; // relative to Paths.document/health/
  mime: string | null;
  extracted_text: string | null;
  keep_file: number;
};
export const documents = makeRepo<DocumentRow>({
  table: 'documents',
  cols: ['kind', 'file_path', 'mime', 'extracted_text', 'keep_file', 'source', 'source_ref'],
  hasStatus: false,
  order: 'created_at DESC',
});

// ---- Chat summaries -----------------------------------------------------------------------------
export type ChatSummaryRow = RowBase & { period_start: number; period_end: number; summary: string; engine: 'device' | 'cloud' };
export const chatSummaries = makeRepo<ChatSummaryRow>({
  table: 'chat_summaries',
  cols: ['period_start', 'period_end', 'summary', 'engine', 'source', 'source_ref'],
  hasStatus: false,
  order: 'period_end DESC',
});

// ---- Facts (short free-form things that don't fit a typed table) --------------------------------
export type FactKind = 'goal' | 'worry' | 'money' | 'life' | 'symptom' | 'care' | 'insurance' | 'other';
export type FactRow = RowBase & WithStatus & { kind: FactKind; text: string; promise: 'doctor' | 'medicine' | 'labs' | null; expires_at: number | null };
export const facts = withStatus(
  makeRepo<FactRow>({
    table: 'facts',
    cols: ['kind', 'text', 'promise', 'expires_at', 'status', 'source', 'source_ref'],
    hasStatus: true,
    order: 'created_at, id',
    liveWhere: '(expires_at IS NULL OR expires_at > ?)',
  }),
  (_p, i) => {
    const t = sameText('text', i.text ?? '');
    return { where: `kind = ? AND ${t.where}`, params: [i.kind ?? 'other', ...t.params] };
  },
);

/** Count of suggestions waiting in the "I noticed" inbox for a person. */
export async function pendingSuggestions(personId: string): Promise<number> {
  const r = await db().getFirstAsync<{ n: number }>(
    `SELECT (SELECT count(*) FROM facts WHERE person_id = ?1 AND status = 'suggested' AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?2))
          + (SELECT count(*) FROM medications WHERE person_id = ?1 AND status = 'suggested' AND deleted_at IS NULL)
          + (SELECT count(*) FROM conditions WHERE person_id = ?1 AND status = 'suggested' AND deleted_at IS NULL)
          + (SELECT count(*) FROM allergies WHERE person_id = ?1 AND status = 'suggested' AND deleted_at IS NULL)
          + (SELECT count(*) FROM lab_results WHERE person_id = ?1 AND status = 'suggested' AND deleted_at IS NULL)
          + (SELECT count(*) FROM care_contacts WHERE person_id = ?1 AND status = 'suggested' AND deleted_at IS NULL) AS n`,
    personId,
    now(),
  );
  return r?.n ?? 0;
}
