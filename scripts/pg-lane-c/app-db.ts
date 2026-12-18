/**
 * The app's real schema (src/lib/repo/schema.ts: v1 → v2 → ensureSchema) on bun:sqlite, with the pocket-graph
 * Sql interface over the same database, for the lane WP4 self-tests. Synthetic data only.
 */
import * as SCHEMA from '@/lib/repo/schema';
import { bunSql } from '../kb/bun-sql';

type Bind = string | number | null;
type Conn = import('expo-sqlite').SQLiteDatabase;
type Db = { query(sql: string): { all(...p: never[]): unknown[]; get?(...p: never[]): unknown; run(...p: never[]): { changes?: number } }; exec(sql: string): void };

/** expo-sqlite's sync API (the subset the schema code uses) over bun:sqlite. */
export function conn(db: Db): Conn {
  const flat = (p: unknown[]) => (p.length === 1 && Array.isArray(p[0]) ? (p[0] as Bind[]) : (p as Bind[])) as never[];
  const c = {
    execSync: (sql: string) => db.exec(sql),
    getAllSync: (sql: string, ...p: unknown[]) => db.query(sql).all(...flat(p)),
    getFirstSync: (sql: string, ...p: unknown[]) => db.query(sql).all(...flat(p))[0] ?? null,
    runSync: (sql: string, ...p: unknown[]) => {
      const r = db.query(sql).run(...flat(p));
      return { changes: r?.changes ?? 0, lastInsertRowId: 0 };
    },
    withTransactionSync: (f: () => void) => {
      db.exec('BEGIN');
      try {
        f();
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return c as unknown as Conn;
}

/** A fresh database with the app's whole schema, and one person. */
export function appDb(person = 'pz') {
  const sql = bunSql();
  const c = conn(sql.db as unknown as Db);
  c.execSync(SCHEMA.V1_DDL + 'PRAGMA user_version = 1;');
  SCHEMA.migrateToV2(c);
  SCHEMA.ensureSchema(c);
  const now = 1_700_000_000_000;
  sql.db.query('INSERT INTO people (id, name, relation, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(...([person, 'Test Person', 'me', now, now] as never[]));
  return { sql, conn: c };
}
