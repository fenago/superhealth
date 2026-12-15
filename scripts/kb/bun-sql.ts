/* eslint-disable @typescript-eslint/no-require-imports */
/** The knowledge base's Sql interface over bun:sqlite, for the Mac tests. */
import type { Bind, Sql } from '@/lib/kb/store';

type Database = { query(sql: string): { all(...p: never[]): unknown[]; run(...p: never[]): unknown }; exec(sql: string): void };
const { Database } = require('bun:sqlite') as { Database: new (path: string) => Database };

export function bunSql(path = ':memory:'): Sql & { db: Database } {
  const db = new Database(path);
  let depth = 0;
  return {
    db,
    async all(sql: string, ...p: Bind[]) {
      return db.query(sql).all(...(p as never[])) as never[];
    },
    async run(sql: string, ...p: Bind[]) {
      db.query(sql).run(...(p as never[]));
    },
    async exec(sql: string) {
      db.exec(sql);
    },
    async tx(f: () => Promise<void>) {
      if (depth) return f();
      depth++;
      db.exec('BEGIN');
      try {
        await f();
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
  };
}
