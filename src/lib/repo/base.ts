/* eslint-disable @typescript-eslint/no-require-imports */
import { getDB, serialWrite, type DB } from '@/lib/db';
import { decisionOf, extractorOf, parseRef } from '@/lib/repo/backfill';
import { checkedValue, norm } from '@/lib/repo/schema';

/**
 * Shared plumbing for the typed repositories. Every write is a single-row statement (no whole-list
 * rewrites) and goes through the app's one write queue. Group several writes atomically with
 * `transaction()`. Phones only: on web there is no database and these throw.
 */
export type Status = 'suggested' | 'confirmed' | 'rejected';
/**
 * Where a row came from. 'health_connect' (Android) is a real value in the app, but the v1 CHECK on
 * `source` doesn't allow it: the repo stores it as source 'other' + source_detail 'health_connect'
 * (schema.ts checkedValue) and `realSource` reads it back.
 */
export type Source = 'typed' | 'interview' | 'photo' | 'barcode' | 'chat' | 'ai' | 'healthkit' | 'health_connect' | 'migrated' | 'other';
/** The real source of a row: source_detail when the CHECK forced 'other' (or a nearer value). */
export const realSource = (r: { source?: string | null; source_detail?: string | null }) => (r.source_detail || r.source || 'other') as Source;
/** A source value the CHECK doesn't allow goes in source_detail (only for tables that have the column). */
function splitSource(input: Record<string, unknown>, cols: readonly string[]): Record<string, unknown> {
  const src = input.source;
  if (typeof src !== 'string' || !cols.includes('source_detail')) return input;
  const c = checkedValue('source', src);
  return c.detail ? { ...input, source: c.value, source_detail: (input.source_detail as string | null | undefined) ?? c.detail } : input;
}
/** Finer source kinds kept in `source_detail` (the `source` CHECK can't grow; schema.ts checkedValue). */
export type SourceDetail = 'said' | 'paste' | 'email' | 'pdf' | 'share_sheet' | 'kv_pharmacy' | 'edited' | (string & {});
export type Bind = string | number | null;

/** Columns every person-scoped row has. */
export type RowBase = {
  id: string;
  person_id: string;
  source: Source;
  source_ref: string | null;
  source_detail?: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
};
export type WithStatus = { status: Status };

export type ListOptions = {
  /** Default 'confirmed' for tables with a status. 'all' means every status except deleted rows. */
  status?: Status | Status[] | 'all';
  includeDeleted?: boolean;
  limit?: number;
};

export function db(): DB {
  const d = getDB();
  if (!d) throw new Error('The health database is only available on a phone.');
  return d;
}

export const uuid = (): string => (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();
export const now = () => Date.now();

let inTx = 0;
/** Run several repository writes as one atomic transaction. */
export function transaction<T>(f: () => Promise<T>): Promise<T> {
  if (inTx) return f();
  return serialWrite(async () => {
    let out!: T;
    inTx++;
    try {
      await db().withTransactionAsync(async () => {
        out = await f();
      });
    } finally {
      inTx--;
    }
    return out;
  });
}
/** Queue a single write, or run it directly inside a transaction(). */
export const write = <T>(f: () => Promise<T>): Promise<T> => {
  changed();
  return inTx ? f() : serialWrite(f);
};

/** Told (at most every few seconds) that rows changed: the health graph re-indexes new things. */
const listeners = new Set<() => void>();
let changeTimer: ReturnType<typeof setTimeout> | null = null;
function changed() {
  if (!listeners.size) return;
  if (changeTimer) clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    changeTimer = null;
    listeners.forEach((f) => f());
  }, 4000);
}
export function onDataChanged(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/**
 * Provenance written with a row (docs/schema-edge-cases.md §1b). Pass these extra keys in add()'s
 * input; they are not columns. Every row added with a source_ref (or a quote) gets a provenance row.
 */
export type ProvInput = {
  /** The exact words or line the fact came from (≤ 500 characters). */
  quote?: string | null;
  confidence?: number | null;
  /** user | device_ai | cloud_ai | parser | healthkit | migration | edited-by-person (default from source). */
  extractor?: string | null;
  /** The value this source gave, when it differs from what is saved (a corrected capture). */
  value_seen?: string | null;
};
/** Tables whose sources are not facts themselves. */
const NO_PROVENANCE = new Set(['documents', 'chat_summaries', 'med_prices']);
/** Tables whose edits are kept in field_history. */
const HISTORY = new Set(['medications', 'conditions', 'allergies', 'care_contacts', 'lab_results', 'vitals', 'vaccines', 'procedures', 'loose_facts', 'coverages', 'prescriptions', 'care_orders', 'bills']);
const NO_HISTORY_COLS = new Set(['analysis', 'extracted_text', 'raw_text', 'links', 'reviews_summary', 'lab_note']);

/** Add one provenance row. Never throws (provenance must not block a save). */
export async function writeProvenance(p: {
  personId: string;
  table: string;
  entityId: string;
  sourceRef?: string | null;
  source?: string | null;
  status?: string | null;
  field?: string | null;
  quote?: string | null;
  confidence?: number | null;
  extractor?: string | null;
  valueSeen?: string | null;
  documentId?: string | null;
}): Promise<string | null> {
  try {
    const ref = parseRef(p.sourceRef);
    const docId = p.documentId ?? ref.documentId;
    const doc = docId ? await db().getFirstAsync<{ id: string }>('SELECT id FROM documents WHERE id = ?', docId) : null;
    const id = uuid();
    const decision = decisionOf(p.status);
    await write(() =>
      db().runAsync(
        `INSERT INTO provenance (id, person_id, entity_table, entity_id, field, document_id, chat_id, ref, source, quote, value_seen, confidence, extractor, decision, decided_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        p.personId,
        p.table,
        p.entityId,
        p.field ?? null,
        doc?.id ?? null,
        ref.chatId,
        ref.ref,
        p.source ?? null,
        p.quote ? String(p.quote).slice(0, 500) : null,
        p.valueSeen ?? null,
        p.confidence ?? (p.source === 'typed' ? 1 : null),
        p.extractor ?? extractorOf(p.source),
        decision,
        decision === 'pending' ? null : now(),
        now(),
      ),
    );
    return id;
  } catch (e) {
    console.warn('provenance', e);
    return null;
  }
}

/** Keep the old and new value of each changed field (who changed it: user | merge | extract | import | undo). */
export async function writeHistory(table: string, before: Record<string, unknown>, patch: Record<string, unknown>, by: string, provenanceId: string | null = null) {
  if (!HISTORY.has(table) || !before) return;
  const t = now();
  for (const [k, v] of Object.entries(patch)) {
    if (NO_HISTORY_COLS.has(k) || v === undefined) continue;
    const old = before[k];
    const a = old === null || old === undefined ? null : String(old);
    const b = v === null ? null : String(typeof v === 'boolean' ? (v ? 1 : 0) : v);
    if (a === b) continue;
    await write(() =>
      db().runAsync(
        'INSERT INTO field_history (id, person_id, entity_table, entity_id, field, old_value, new_value, changed_by, provenance_id, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        uuid(),
        String(before.person_id),
        table,
        String(before.id),
        k,
        a?.slice(0, 500) ?? null,
        b?.slice(0, 500) ?? null,
        by,
        provenanceId,
        t,
      ),
    ).catch(() => {});
  }
}

/** Standard codes for the row just written (repo/codes.ts; lazy, so this file stays free of import cycles). Never throws. */
const codeRowLater = (table: string, id: string): Promise<void> =>
  (require('@/lib/repo/codes') as typeof import('@/lib/repo/codes')).codeRow(table, id).catch(() => {});

const clean = (v: unknown): Bind => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as Bind));

type Spec<R> = {
  table: string;
  /** Writable columns besides id/person_id/timestamps. Only these keys are ever put into SQL. */
  cols: readonly (keyof R & string)[];
  hasStatus: boolean;
  order: string;
  /** Extra filter for default lists (e.g. facts that have not expired). */
  liveWhere?: string;
};

/** A typed repository over one person-scoped table. */
export function makeRepo<R extends RowBase>(spec: Spec<R>) {
  type Input = Partial<Omit<R, 'id' | 'person_id' | 'created_at' | 'updated_at' | 'deleted_at'>> & { id?: string } & ProvInput;
  const { table, cols } = spec;
  const pick = (o: Record<string, unknown>) => cols.filter((c) => c in o && o[c] !== undefined);

  const repo = {
    table,
    async list(personId: string, opts: ListOptions = {}): Promise<R[]> {
      const where = ['person_id = ?'];
      const params: Bind[] = [personId];
      if (!opts.includeDeleted) where.push('deleted_at IS NULL');
      if (spec.hasStatus) {
        const st = opts.status ?? 'confirmed';
        if (st !== 'all') {
          const arr = Array.isArray(st) ? st : [st];
          where.push(`status IN (${arr.map(() => '?').join(',')})`);
          params.push(...arr);
        } else where.push(`status != 'rejected'`);
      }
      if (spec.liveWhere) {
        where.push(spec.liveWhere);
        params.push(now());
      }
      const lim = opts.limit ? ` LIMIT ${Math.max(1, Math.floor(opts.limit))}` : '';
      return db().getAllAsync<R>(`SELECT * FROM ${table} WHERE ${where.join(' AND ')} ORDER BY ${spec.order}${lim}`, ...params);
    },
    async get(id: string): Promise<R | null> {
      return db().getFirstAsync<R>(`SELECT * FROM ${table} WHERE id = ?`, id);
    },
    async add(personId: string, raw: Input): Promise<R> {
      const input = splitSource(raw as Record<string, unknown>, cols) as Input;
      const id = input.id ?? uuid();
      const t = now();
      const keys = pick(input as Record<string, unknown>);
      const all = ['id', 'person_id', ...keys, 'created_at', 'updated_at'];
      const vals: Bind[] = [id, personId, ...keys.map((k) => clean((input as Record<string, unknown>)[k])), t, t];
      await write(() => db().runAsync(`INSERT INTO ${table} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})`, ...vals));
      const o = input as Record<string, unknown> & ProvInput;
      if (!NO_PROVENANCE.has(table) && (o.source_ref || o.quote))
        await writeProvenance({
          personId,
          table,
          entityId: id,
          sourceRef: (o.source_ref as string) ?? null,
          source: (o.source_detail as string) || (o.source as string) || 'typed',
          status: (o.status as string) ?? 'confirmed',
          quote: o.quote,
          confidence: o.confidence,
          extractor: o.extractor,
          valueSeen: o.value_seen,
        });
      await codeRowLater(table, id);
      return (await repo.get(id))!;
    },
    /** Change some fields. `by` is kept in field_history: user (default) | merge | extract | import | undo. */
    async update(id: string, rawPatch: Input, by = 'user'): Promise<void> {
      const patch = splitSource(rawPatch as Record<string, unknown>, cols) as Input;
      const keys = pick(patch as Record<string, unknown>);
      if (!keys.length) return;
      if (HISTORY.has(table)) {
        const before = await repo.get(id);
        if (before) await writeHistory(table, before as Record<string, unknown>, Object.fromEntries(keys.map((k) => [k, (patch as Record<string, unknown>)[k]])), by);
      }
      await write(() =>
        db().runAsync(
          `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
          ...keys.map((k) => clean((patch as Record<string, unknown>)[k])),
          now(),
          id,
        ),
      );
      await codeRowLater(table, id);
    },
    /** Soft delete (undo with restore; purged after 7 days). */
    async remove(id: string): Promise<void> {
      await write(() => db().runAsync(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now(), now(), id));
      await codeRowLater(table, id);
    },
    async restore(id: string): Promise<void> {
      await write(() => db().runAsync(`UPDATE ${table} SET deleted_at = NULL, updated_at = ? WHERE id = ?`, now(), id));
      await codeRowLater(table, id);
    },
    /** Hard delete right away ("Forget this"). */
    async forget(id: string): Promise<void> {
      await write(() => db().runAsync(`DELETE FROM ${table} WHERE id = ?`, id));
      await codeRowLater(table, id);
    },
  };
  return repo;
}

/** The person said yes or no: every waiting source of that row gets the same decision. */
async function decide(table: string, id: string, decision: 'confirmed' | 'declined') {
  await write(() =>
    db().runAsync(`UPDATE provenance SET decision = ?, decided_at = ? WHERE entity_table = ? AND entity_id = ? AND decision = 'pending'`, decision, now(), table, id),
  ).catch(() => {});
}

/** confirm / reject / suggest for tables with a status column. `sameAs` finds an existing row to dedupe against. */
type AnyRepo<R> = { table: string; add: (personId: string, input: any) => Promise<R> };
export function withStatus<R extends RowBase & WithStatus, X extends AnyRepo<R>>(
  repo: X,
  sameAs: (personId: string, input: Parameters<X['add']>[1]) => { where: string; params: Bind[] },
) {
  return {
    ...repo,
    async confirm(id: string): Promise<void> {
      await write(() => db().runAsync(`UPDATE ${repo.table} SET status = 'confirmed', updated_at = ? WHERE id = ?`, now(), id));
      await decide(repo.table, id, 'confirmed');
    },
    async reject(id: string): Promise<void> {
      await write(() => db().runAsync(`UPDATE ${repo.table} SET status = 'rejected', updated_at = ? WHERE id = ?`, now(), id));
      await decide(repo.table, id, 'declined');
    },
    /**
     * Propose a row for the "I noticed" inbox. Returns null (and adds nothing) when the same thing is
     * already there in any status: confirmed (we know it), suggested (already asked) or rejected (never ask again).
     */
    async suggest(personId: string, input: Parameters<X['add']>[1]): Promise<R | null> {
      const s = sameAs(personId, input);
      const hit = await db().getFirstAsync<{ id: string }>(
        `SELECT id FROM ${repo.table} WHERE person_id = ? AND deleted_at IS NULL AND (${s.where}) LIMIT 1`,
        personId,
        ...s.params,
      );
      if (hit) {
        // Already known: still remember this source saw it too (one provenance row per fact and source).
        const o = input as Record<string, unknown> & ProvInput;
        if (o.source_ref && !NO_PROVENANCE.has(repo.table))
          await writeProvenance({ personId, table: repo.table, entityId: hit.id, sourceRef: o.source_ref as string, source: o.source as string, status: 'suggested', quote: o.quote, confidence: o.confidence, extractor: o.extractor });
        return null;
      }
      return (await repo.add(personId, { ...input, status: 'suggested' } as Parameters<X['add']>[1])) as R;
    },
  };
}

/** SQL that compares a text column with a value, ignoring case and outer spaces. */
export const sameText = (col: string, text: string): { where: string; params: Bind[] } => ({
  where: `lower(trim(${col})) = ?`,
  params: [
    String(text ?? '')
      .trim()
      .toLowerCase(),
  ],
});
export { norm };
