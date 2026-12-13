/* eslint-disable @typescript-eslint/no-require-imports */
import { getDB, serialWrite, type DB } from '@/lib/db';
import { norm } from '@/lib/repo/schema';

/**
 * Shared plumbing for the typed repositories. Every write is a single-row statement (no whole-list
 * rewrites) and goes through the app's one write queue. Group several writes atomically with
 * `transaction()`. Phones only: on web there is no database and these throw.
 */
export type Status = 'suggested' | 'confirmed' | 'rejected';
export type Source = 'typed' | 'interview' | 'photo' | 'barcode' | 'chat' | 'ai' | 'healthkit' | 'migrated' | 'other';
export type Bind = string | number | null;

/** Columns every person-scoped row has. */
export type RowBase = {
  id: string;
  person_id: string;
  source: Source;
  source_ref: string | null;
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
export const write = <T>(f: () => Promise<T>): Promise<T> => (inTx ? f() : serialWrite(f));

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
  type Input = Partial<Omit<R, 'id' | 'person_id' | 'created_at' | 'updated_at' | 'deleted_at'>> & { id?: string };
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
    async add(personId: string, input: Input): Promise<R> {
      const id = input.id ?? uuid();
      const t = now();
      const keys = pick(input as Record<string, unknown>);
      const all = ['id', 'person_id', ...keys, 'created_at', 'updated_at'];
      const vals: Bind[] = [id, personId, ...keys.map((k) => clean((input as Record<string, unknown>)[k])), t, t];
      await write(() => db().runAsync(`INSERT INTO ${table} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})`, ...vals));
      return (await repo.get(id))!;
    },
    async update(id: string, patch: Input): Promise<void> {
      const keys = pick(patch as Record<string, unknown>);
      if (!keys.length) return;
      await write(() =>
        db().runAsync(
          `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
          ...keys.map((k) => clean((patch as Record<string, unknown>)[k])),
          now(),
          id,
        ),
      );
    },
    /** Soft delete (undo with restore; purged after 7 days). */
    async remove(id: string): Promise<void> {
      await write(() => db().runAsync(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now(), now(), id));
    },
    async restore(id: string): Promise<void> {
      await write(() => db().runAsync(`UPDATE ${table} SET deleted_at = NULL, updated_at = ? WHERE id = ?`, now(), id));
    },
    /** Hard delete right away ("Forget this"). */
    async forget(id: string): Promise<void> {
      await write(() => db().runAsync(`DELETE FROM ${table} WHERE id = ?`, id));
    },
  };
  return repo;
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
    },
    async reject(id: string): Promise<void> {
      await write(() => db().runAsync(`UPDATE ${repo.table} SET status = 'rejected', updated_at = ? WHERE id = ?`, now(), id));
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
      if (hit) return null;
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
