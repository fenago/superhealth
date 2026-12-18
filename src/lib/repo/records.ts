import { fulfilment, type ResultSeen, type VisitSeen } from '@/lib/order-match';
import { textHash } from '@/lib/repo/backfill';
import { facilityOf } from '@/lib/health-graph/facility';
import { db, makeRepo, now, transaction, uuid, write, type RowBase, type WithStatus } from '@/lib/repo/base';
import { documentFullText, documentTextParts, fillFullTexts, partsOf, partText, saveParted, type DocPart, type PartInfo, type PartsSql } from '@/lib/repo/doc-parts';
import { checkedValue } from '@/lib/repo/schema';

/**
 * Build 29 repositories (docs/schema-edge-cases.md): documents-first saving, provenance, conflicts,
 * field history, coverages, prescriptions, care orders, bills and "none" answers beyond the original
 * three. Same shape as index.ts. No CHECK constraints on any of these tables: the TypeScript types
 * below are the enum lists.
 */

/* ---------------- documents first: store, then extract ---------------- */

export type DocSubkind =
  | 'email'
  | 'pasted_text'
  | 'pdf'
  | 'prescription'
  | 'eob'
  | 'discharge'
  | 'referral'
  | 'visit_notes'
  | 'voice_note'
  | 'chat'
  | 'pill_bottle'
  | 'lab_report'
  | 'bill'
  | 'insurance_card_back'
  | 'id_card'
  | 'other';
export type DocOrigin = 'paste' | 'share_sheet' | 'camera' | 'files' | 'mail' | 'voice' | 'chat' | 'health_app';
export type ExtractState = 'pending' | 'done' | 'failed' | 'skipped';

/** The documents.kind CHECK value nearest to a subkind (the real one goes in subkind). */
const KIND_OF: Partial<Record<DocSubkind, string>> = {
  pill_bottle: 'pill_bottle',
  lab_report: 'lab_report',
  bill: 'bill',
  eob: 'bill',
  insurance_card_back: 'insurance_card',
  visit_notes: 'visit_notes',
};

/** Parse "From: Jane Doe <jane@labcorp.com>", "Date:", "Subject:" lines at the top of a pasted email. */
export function emailParts(text: string): { senderName: string | null; senderEmail: string | null; subject: string | null; sentAt: number | null } {
  const line = (k: string) => new RegExp(`^\\s*${k}\\s*:\\s*(.+)$`, 'im').exec(text)?.[1]?.trim().slice(0, 160) ?? null;
  const from = line('(?:from|de|sender)');
  const email = from ? (/<([^>\s]+@[^>\s]+)>/.exec(from)?.[1] ?? /[^\s<>"]+@[^\s<>"]+\.[a-z]{2,}/i.exec(from)?.[0] ?? null) : null;
  const name = from ? from.replace(/<[^>]*>/, '').replace(/"/g, '').replace(email ?? '\u0000', '').trim() || null : null;
  const date = line('(?:date|sent|fecha|enviado)');
  const t = date ? Date.parse(date) : NaN;
  return { senderName: name, senderEmail: email, subject: line('(?:subject|asunto)'), sentAt: Number.isFinite(t) ? t : null };
}

export type SaveDocInput = {
  text?: string | null;
  subkind: DocSubkind;
  origin: DocOrigin;
  title?: string | null;
  /** A file already copied into Paths.document/health/ (its name), or '' for text only. */
  filePath?: string;
  mime?: string | null;
  senderName?: string | null;
  senderEmail?: string | null;
  receivedAt?: number | null;
  pageCount?: number | null;
  sensitive?: boolean;
  /** Where it came from (`source` CHECK value or a finer word, split by checkedValue). */
  source?: string;
  sourceRef?: string | null;
  extractState?: ExtractState;
  /** Keep the file (photos the person wants to see again). */
  keepFile?: boolean;
};

/**
 * Save a paste, email, photo read, upload or finished chat as a documents row BEFORE anything is
 * extracted from it, so nothing is lost if extraction fails or is wrong. Text-only documents use
 * file_path ''. The same text twice (normalized) returns the first document: `existed` is true.
 */
/** Keep the whole document (a VA Blue Button report can be hundreds of pages): search and the graph read all of it. */
export const MAX_DOC_TEXT = 1_500_000;

export async function saveSourceDocument(personId: string, d: SaveDocInput): Promise<{ id: string; existed: boolean }> {
  const text = (d.text ?? '').trim();
  const hash = text && !d.filePath ? textHash(text) : null;
  if (hash) {
    const hit = await db().getFirstAsync<{ id: string }>(
      'SELECT id FROM documents WHERE person_id = ? AND text_hash = ? AND deleted_at IS NULL ORDER BY created_at LIMIT 1',
      personId,
      hash,
    );
    if (hit) return { id: hit.id, existed: true };
  }
  const id = uuid();
  await insertDocument(id, personId, d, text, hash);
  return { id, existed: false };
}

/** The documents row (text up to MAX_DOC_TEXT; a longer one goes through saveLongDocument). */
async function insertDocument(id: string, personId: string, d: SaveDocInput, text: string, hash: string | null, cap = MAX_DOC_TEXT): Promise<void> {
  const email = d.subkind === 'email' && text ? emailParts(text) : null;
  const src = checkedValue('source', d.source ?? (d.origin === 'camera' ? 'photo' : d.origin === 'chat' ? 'chat' : 'typed'));
  const t = now();
  await write(() =>
    db().runAsync(
      `INSERT INTO documents (id, person_id, kind, file_path, mime, extracted_text, keep_file, source, source_detail, source_ref, subkind, origin, title,
         sender_name, sender_email, received_at, text_hash, page_count, sensitive, extract_state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      personId,
      KIND_OF[d.subkind] ?? 'other',
      d.filePath ?? '',
      d.mime ?? (d.subkind === 'email' ? 'message/rfc822' : d.filePath ? null : 'text/plain'),
      text ? text.slice(0, cap) : null,
      d.keepFile === false || !d.filePath ? 0 : 1,
      src.value,
      src.detail,
      d.sourceRef ?? null,
      d.subkind,
      d.origin,
      (d.title ?? email?.subject ?? null)?.slice(0, 160) ?? null,
      // A VA export names its clinic in the header: the clinic its lab results were done at (graph-db-v3 §11 B3).
      d.senderName ?? email?.senderName ?? (facilityOf(text ?? '') || null),
      d.senderEmail ?? email?.senderEmail ?? null,
      d.receivedAt ?? email?.sentAt ?? null,
      hash,
      d.pageCount ?? null,
      d.sensitive ? 1 : 0,
      d.extractState ?? 'pending',
      t,
      t,
    ),
  );
}

/* ---------------- one document, words in parts (repo/doc-parts.ts) ---------------- */

/** The app database as doc-parts' Sql: writes through the one write queue, tx as one transaction. */
const partsSql: PartsSql = {
  all: <T>(q: string, ...p: (string | number | null)[]) => db().getAllAsync<T>(q, ...p),
  run: async (q, ...p) => void (await write(() => db().runAsync(q, ...p))),
  tx: (f) => transaction(f),
};

/**
 * Save a long file as ONE document whose words come in parts (each at most about MAX_DOC_TEXT
 * characters, read one at a time from `parts`). A file with a single part is saved exactly like
 * saveSourceDocument. The same parts saved before (the same file again) return the first document.
 */
export async function saveLongDocument(
  personId: string,
  d: Omit<SaveDocInput, 'text'>,
  parts: AsyncIterable<DocPart>,
): Promise<{ id: string; existed: boolean; parts: number }> {
  const it = parts[Symbol.asyncIterator]();
  let first = await it.next();
  while (!first.done && !first.value.text) first = await it.next();
  if (first.done) return { ...(await saveSourceDocument(personId, { ...d, text: '' })), parts: 1 };
  let second = await it.next();
  while (!second.done && !second.value.text) second = await it.next();
  if (second.done) return { ...(await saveSourceDocument(personId, { ...d, text: first.value.text })), parts: 1 };
  const pending = second.value;
  let gave = false;
  const rest: AsyncIterator<DocPart> = {
    next: async () => {
      if (!gave) {
        gave = true;
        return { done: false, value: pending };
      }
      return it.next();
    },
  };
  const id = uuid();
  return saveParted(partsSql, { id, personId, insert: (t) => insertDocument(id, personId, { ...d, text: t }, t, null, Infinity), hash: textHash }, first.value, rest);
}

/** Where each part of a document sits (part 0 is the documents row). One entry when it isn't split. */
export const documentParts = (docId: string): Promise<PartInfo[]> => partsOf(partsSql, docId);
/** One part's words (null when there is none). */
export const documentPart = (docId: string, no: number): Promise<string | null> => partText(partsSql, docId, no);
/** A document's words one part at a time, in order (for share/export: never all parts in memory). */
export const documentTextPieces = (docId: string): AsyncGenerator<string> => documentTextParts(partsSql, docId);
/** A document's whole text (part 0 + every part). Null when it doesn't exist. */
export const documentText = (docId: string): Promise<string | null> => documentFullText(partsSql, docId);
/** For the knowledge base: put the whole text on each of a person's documents rows that has parts (in place). */
export const fullDocumentTexts = (personId: string, rows: { id?: unknown; extracted_text?: unknown }[]): Promise<number> => fillFullTexts(partsSql, personId, rows);
export type { DocPart, PartInfo };

/** Extraction finished (done), failed, or was not run (skipped: learning is off). */
export async function setExtractState(docId: string | null | undefined, state: ExtractState, text?: string): Promise<void> {
  if (!docId) return;
  await write(() =>
    text != null
      ? db().runAsync('UPDATE documents SET extract_state = ?, extracted_text = ?, updated_at = ? WHERE id = ?', state, text.slice(0, 20000), now(), docId)
      : db().runAsync('UPDATE documents SET extract_state = ?, updated_at = ? WHERE id = ?', state, now(), docId),
  ).catch(() => {});
}
export const docRef = (id: string) => `doc:${id}`;

/* ---------------- provenance, conflicts, history (reads and decisions) ---------------- */

export type ProvenanceRow = {
  id: string;
  person_id: string;
  entity_table: string;
  entity_id: string;
  field: string | null;
  document_id: string | null;
  chat_id: string | null;
  ref: string | null;
  source: string | null;
  quote: string | null;
  value_seen: string | null;
  confidence: number | null;
  extractor: string | null;
  decision: 'pending' | 'confirmed' | 'declined' | 'superseded';
  decided_at: number | null;
  source_deleted: number;
  created_at: number;
};
export const provenance = {
  async forEntity(table: string, id: string): Promise<ProvenanceRow[]> {
    return db().getAllAsync<ProvenanceRow>('SELECT * FROM provenance WHERE entity_table = ? AND entity_id = ? ORDER BY created_at', table, id);
  },
  async forDocument(docId: string): Promise<ProvenanceRow[]> {
    return db().getAllAsync<ProvenanceRow>('SELECT * FROM provenance WHERE document_id = ? ORDER BY created_at', docId);
  },
  /** Everything learned for a person, newest first (Review what I've learned). */
  async forPerson(personId: string, limit = 500): Promise<ProvenanceRow[]> {
    return db().getAllAsync<ProvenanceRow>('SELECT * FROM provenance WHERE person_id = ? ORDER BY created_at DESC LIMIT ?', personId, limit);
  },
};

export type ConflictRow = {
  id: string;
  person_id: string;
  entity_table: string;
  entity_id: string;
  field: string;
  current_value: string | null;
  other_value: string | null;
  other_provenance_id: string | null;
  state: 'open' | 'kept_current' | 'took_other' | 'both_true';
  resolved_at: number | null;
  created_at: number;
};
const CONFLICT_TABLES = new Set(['medications', 'conditions', 'allergies', 'care_contacts']);
export const conflicts = {
  async open(personId: string): Promise<ConflictRow[]> {
    return db().getAllAsync<ConflictRow>("SELECT * FROM conflicts WHERE person_id = ? AND state = 'open' ORDER BY created_at", personId);
  },
  /** Settle one: keep what's saved, take the other value (kept in field_history), or both are true (a dose that changed). */
  async resolve(id: string, state: 'kept_current' | 'took_other' | 'both_true'): Promise<void> {
    const c = await db().getFirstAsync<ConflictRow>('SELECT * FROM conflicts WHERE id = ?', id);
    if (!c) return;
    if (state === 'took_other' && CONFLICT_TABLES.has(c.entity_table) && /^[a-z_]+$/.test(c.field)) {
      await write(() =>
        db().runAsync(
          'INSERT INTO field_history (id, person_id, entity_table, entity_id, field, old_value, new_value, changed_by, provenance_id, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          uuid(),
          c.person_id,
          c.entity_table,
          c.entity_id,
          c.field,
          c.current_value,
          c.other_value,
          'user',
          c.other_provenance_id,
          now(),
        ),
      );
      await write(() => db().runAsync(`UPDATE ${c.entity_table} SET ${c.field} = ?, updated_at = ? WHERE id = ?`, c.other_value, now(), c.entity_id));
    }
    await write(() => db().runAsync('UPDATE conflicts SET state = ?, resolved_at = ? WHERE id = ?', state, now(), id));
  },
};

export type FieldHistoryRow = {
  id: string;
  entity_table: string;
  entity_id: string;
  field: string;
  old_value: string | null;
  new_value: string | null;
  changed_by: string;
  provenance_id: string | null;
  changed_at: number;
};
export const fieldHistory = {
  async forEntity(table: string, id: string): Promise<FieldHistoryRow[]> {
    return db().getAllAsync<FieldHistoryRow>('SELECT * FROM field_history WHERE entity_table = ? AND entity_id = ? ORDER BY changed_at DESC', table, id);
  },
};

/* ---------------- coverage ---------------- */

export type CoverageKind = 'none' | 'medicaid' | 'medicare' | 'employer' | 'marketplace' | 'chip' | 'va' | 'tricare' | 'discount_card' | 'other';
export type CoverageRow = RowBase &
  WithStatus & {
    kind: CoverageKind;
    payer: string | null;
    plan_name: string | null;
    plan_type: string | null;
    member_id: string | null; // stays on the phone; never sent to cloud AI
    group_number: string | null;
    rx_bin: string | null;
    rx_pcn: string | null;
    rx_group: string | null;
    subscriber_name: string | null;
    subscriber_relation: string | null;
    rank: number; // 1 primary, 2 secondary
    start_on: string | null;
    end_on: string | null; // open = current
    member_phone: string | null;
    deductible_cents: number | null;
    oop_max_cents: number | null;
    card_front_doc_id: string | null;
    card_back_doc_id: string | null;
  };
const coverageBase = makeRepo<CoverageRow>({
  table: 'coverages',
  cols: [
    'kind', 'payer', 'plan_name', 'plan_type', 'member_id', 'group_number', 'rx_bin', 'rx_pcn', 'rx_group', 'subscriber_name', 'subscriber_relation',
    'rank', 'start_on', 'end_on', 'member_phone', 'deductible_cents', 'oop_max_cents', 'card_front_doc_id', 'card_back_doc_id', 'status', 'source', 'source_detail', 'source_ref',
  ],
  hasStatus: true,
  order: "rank, COALESCE(end_on, '9999') DESC, created_at DESC",
});
const PEOPLE_INSURANCE = ['none', 'medicaid', 'medicare', 'employer', 'marketplace', 'other'];
export const coverages = {
  ...coverageBase,
  /** The current rank-1 coverage (no end date, or one in the future). */
  async current(personId: string): Promise<CoverageRow | null> {
    const today = new Date().toISOString().slice(0, 10);
    const rows = await coverageBase.list(personId);
    return rows.find((r) => r.rank === 1 && (!r.end_on || r.end_on >= today)) ?? null;
  },
  /** people.insurance is the quick summary: written from the current coverage, never the other way. */
  async syncSummary(personId: string): Promise<void> {
    const cur = await coverages.current(personId);
    if (!cur) return;
    const v = PEOPLE_INSURANCE.includes(cur.kind) ? cur.kind : 'other';
    await write(() => db().runAsync('UPDATE people SET insurance = ?, updated_at = ? WHERE id = ?', v, now(), personId));
  },
};

/* ---------------- prescriptions (the label or paper; medications is what is taken) ---------------- */

export type PrescriptionRow = RowBase &
  WithStatus & {
    medication_id: string | null;
    rx_number: string | null;
    drug_text: string | null;
    ndc: string | null;
    quantity: string | null;
    days_supply: number | null;
    refills_total: number | null;
    refills_left: number | null;
    written_on: string | null;
    last_filled_on: string | null;
    expires_on: string | null;
    next_fill_on: string | null;
    prescriber_id: string | null;
    prescriber_text: string | null;
    pharmacy_id: string | null;
    document_id: string | null;
  };
export const prescriptions = makeRepo<PrescriptionRow>({
  table: 'prescriptions',
  cols: [
    'medication_id', 'rx_number', 'drug_text', 'ndc', 'quantity', 'days_supply', 'refills_total', 'refills_left', 'written_on', 'last_filled_on', 'expires_on',
    'next_fill_on', 'prescriber_id', 'prescriber_text', 'pharmacy_id', 'document_id', 'status', 'source', 'source_detail', 'source_ref',
  ],
  hasStatus: true,
  order: "COALESCE(last_filled_on, written_on, '') DESC, created_at DESC",
});

/* ---------------- care orders: referrals, lab orders and follow-ups not done yet ---------------- */

/** `prior_auth`: a prior authorization the plan decides on (its state: open, approved, denied, appealed). */
export type OrderKind = 'referral' | 'lab' | 'imaging' | 'procedure' | 'follow_up' | 'prior_auth' | 'other';
export type OrderState = 'open' | 'scheduled' | 'done' | 'cancelled' | 'expired' | 'approved' | 'denied' | 'appealed';
export type CareOrderRow = RowBase &
  WithStatus & {
    kind: OrderKind;
    what: string;
    from_contact_id: string | null;
    to_contact_id: string | null;
    to_text: string | null;
    ordered_on: string | null;
    due_by: string | null;
    state: OrderState;
    auth_number: string | null;
    done_ref: string | null; // report:<id> | event:<id>
    visit_summary_id: string | null;
    document_id: string | null;
    /** Why it was ordered, as written ("for diabetes"); null when the note does not say. */
    reason?: string | null;
  };
const ordersBase = makeRepo<CareOrderRow>({
  table: 'care_orders',
  cols: [
    'kind', 'what', 'from_contact_id', 'to_contact_id', 'to_text', 'ordered_on', 'due_by', 'state', 'auth_number', 'done_ref', 'visit_summary_id', 'document_id', 'reason',
    'status', 'source', 'source_detail', 'source_ref',
  ],
  hasStatus: true,
  order: "CASE state WHEN 'open' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, COALESCE(due_by, '9999'), created_at",
});
export const careOrders = {
  ...ordersBase,
  /** A new order: closed at once when a matching result or visit is already saved (an order read after its result). */
  async add(personId: string, i: Parameters<typeof ordersBase.add>[1]): Promise<CareOrderRow> {
    const r = await ordersBase.add(personId, i);
    await careOrders.closeCovered(personId).catch(() => 0);
    return r;
  },
  async open(personId: string): Promise<CareOrderRow[]> {
    return (await ordersBase.list(personId)).filter((o) => o.state === 'open' || o.state === 'scheduled');
  },
  /**
   * Close the open orders their records already show as done (order-match.ts): a lab order with a matching result
   * dated on or after it, a follow-up after a later visit with the doctor who asked for it, a referral after a visit
   * with the doctor it sends them to. Saved as 'import' (undo history keeps the old state). Returns how many closed.
   * Runs when a result, an order or a visit is saved, so an order read after its result closes too.
   */
  async closeCovered(personId: string, nowMs = Date.now()): Promise<number> {
    // A lab-day plan the person made (lab-plan.ts, source_ref lab-day:) closes only with its own report (closeLabDayOrders).
    const open = (await careOrders.open(personId)).filter((o) => (o.kind === 'lab' || o.kind === 'follow_up' || o.kind === 'referral') && !String(o.source_ref ?? '').startsWith('lab-day:'));
    if (!open.length) return 0;
    const results = open.some((o) => o.kind === 'lab')
      ? await db().getAllAsync<ResultSeen>('SELECT id, name, test_key, observed_on, report_id, created_at FROM lab_results WHERE person_id = ? AND deleted_at IS NULL', personId)
      : [];
    const visits = open.some((o) => o.kind !== 'lab')
      ? await db().getAllAsync<VisitSeen>("SELECT id, contact_id, at, kind, state FROM contact_events WHERE person_id = ? AND deleted_at IS NULL AND kind IN ('visit','telehealth')", personId)
      : [];
    let n = 0;
    for (const o of open) {
      const f = fulfilment(o, results, visits, nowMs);
      if (!f) continue;
      await ordersBase.update(o.id, { state: 'done', ...(f.done_ref ? { done_ref: f.done_ref } : {}) }, 'import');
      n++;
    }
    return n;
  },
};

/* ---------------- bills and EOBs ---------------- */

export type BillRow = RowBase &
  WithStatus & {
    kind: 'bill' | 'eob' | 'receipt' | 'estimate';
    from_contact_id: string | null;
    from_text: string | null;
    account_number: string | null;
    service_on: string | null;
    statement_on: string | null;
    due_on: string | null;
    billed_cents: number | null; // integer cents everywhere, never floats
    insurance_paid_cents: number | null;
    adjustment_cents: number | null;
    you_owe_cents: number | null;
    paid_cents: number | null;
    /** `info`: an explanation of benefits, which is not a bill (nothing to pay from it). */
    state: 'owed' | 'paid' | 'disputed' | 'payment_plan' | 'charity_applied' | 'collections' | 'not_mine' | 'info';
    event_id: string | null;
    coverage_id: string | null;
    eob_id: string | null; // an EOB ("this is not a bill") links to its bill
    document_id: string | null;
    sensitive: number;
  };
export const bills = makeRepo<BillRow>({
  table: 'bills',
  cols: [
    'kind', 'from_contact_id', 'from_text', 'account_number', 'service_on', 'statement_on', 'due_on', 'billed_cents', 'insurance_paid_cents', 'adjustment_cents',
    'you_owe_cents', 'paid_cents', 'state', 'event_id', 'coverage_id', 'eob_id', 'document_id', 'sensitive', 'status', 'source', 'source_detail', 'source_ref',
  ],
  hasStatus: true,
  order: "COALESCE(due_on, statement_on, '') DESC, created_at DESC",
});

/* ---------------- "none" answers beyond allergies / meds / conditions ---------------- */

/** New kinds go here (no CHECK); record_none keeps its three. Readers union both. */
export type AnsweredNone =
  | 'drug_allergies'
  | 'food_allergies'
  | 'surgeries'
  | 'hospitalizations'
  | 'family_history'
  | 'supplements'
  | 'devices'
  | 'vaccines'
  | (string & {});
export const answeredNone = {
  async list(personId: string): Promise<string[]> {
    return (await db().getAllAsync<{ what: string }>('SELECT what FROM answered_none WHERE person_id = ?', personId)).map((r) => r.what);
  },
  async set(personId: string, what: AnsweredNone, on: boolean): Promise<void> {
    await write(() =>
      on
        ? db().runAsync('INSERT OR REPLACE INTO answered_none (person_id, what, answered_at) VALUES (?, ?, ?)', personId, what, now())
        : db().runAsync('DELETE FROM answered_none WHERE person_id = ? AND what = ?', personId, what),
    );
  },
};
