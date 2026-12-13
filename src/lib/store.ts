import AsyncStorage from '@react-native-async-storage/async-storage';

import { getDB, logInfo, rowFor } from '@/lib/db';

/**
 * The app's storage, backed by the SQLite database (see db.ts). It has the same shape as
 * AsyncStorage, so every screen keeps working as before, while health logs are stored as
 * real rows in the `entries` table. On web it simply uses AsyncStorage.
 *
 * The first time it runs, it copies everything saved by older versions into the database.
 * Once that copy is safely written, the old AsyncStorage copy is deleted, so health data
 * never sits on the phone twice.
 */
const IMPORTED = 'db-imported-v1';
let ready: Promise<void> | null = null;

/** Writes run one at a time, so two saves never interleave inside a transaction. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {
  const next = chain.then(f, f);
  chain = next.catch(() => {});
  return next;
}

function init(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    const db = getDB();
    if (!db) return;
    const done = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', IMPORTED);
    if (done) {
      // Imported by an older version that kept the old copy: remove it now.
      await deleteLegacyCopy();
      return;
    }
    const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
    const pairs = await AsyncStorage.multiGet(keys).catch(() => [] as readonly [string, string | null][]);
    await serial(() =>
      db.withTransactionAsync(async () => {
        for (const [k, v] of pairs) if (v !== null) await write(db, k, v);
        await db.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', IMPORTED, String(Date.now()));
      }),
    );
    // Only after the transaction committed: the old copy is no longer needed.
    await deleteLegacyCopy();
  })().catch((e) => {
    console.warn('Database import failed', e);
  });
  return ready;
}

/**
 * Delete the pre-database AsyncStorage copy. Only on phones that use the database (never on web,
 * where AsyncStorage is the live store). Nothing else in the app writes to AsyncStorage directly.
 */
export async function deleteLegacyCopy(): Promise<void> {
  if (!getDB()) return;
  await AsyncStorage.clear().catch(() => {});
}

type Conn = NonNullable<ReturnType<typeof getDB>>;

async function write(c: Conn, key: string, value: string) {
  const log = logInfo(key);
  let list: unknown = null;
  if (log) {
    try {
      list = JSON.parse(value);
    } catch {}
  }
  if (log && Array.isArray(list)) {
    await c.runAsync('DELETE FROM entries WHERE src_key = ?', key);
    // An empty list is remembered as "[]", so it reads back exactly as it was saved.
    if (list.length) await c.runAsync('DELETE FROM kv WHERE key = ?', key);
    else await c.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, '[]');
    for (let i = 0; i < list.length; i++) {
      const r = rowFor(log.kind, list[i]);
      await c.runAsync(
        'INSERT INTO entries (src_key, seq, person, kind, at, day, value, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        key,
        i,
        log.person,
        log.kind,
        r.at,
        r.day,
        r.value,
        JSON.stringify(list[i]),
      );
    }
  } else {
    if (log) await c.runAsync('DELETE FROM entries WHERE src_key = ?', key);
    await c.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, value);
  }
}

async function read(c: Conn, key: string): Promise<string | null> {
  if (logInfo(key)) {
    const rows = await c.getAllAsync<{ data: string }>('SELECT data FROM entries WHERE src_key = ? ORDER BY seq', key);
    if (rows.length) return `[${rows.map((r) => r.data).join(',')}]`;
  }
  const r = await c.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
  return r ? r.value : null;
}

const Store = {
  async getItem(key: string): Promise<string | null> {
    const db = getDB();
    if (!db) return AsyncStorage.getItem(key);
    await init();
    return read(db, key);
  },
  async setItem(key: string, value: string): Promise<void> {
    const db = getDB();
    if (!db) return AsyncStorage.setItem(key, value);
    await init();
    await serial(() => (logInfo(key) ? db.withTransactionAsync(() => write(db, key, value)) : write(db, key, value)));
  },
  async removeItem(key: string): Promise<void> {
    const db = getDB();
    if (!db) return AsyncStorage.removeItem(key);
    await init();
    await serial(async () => {
      await db.runAsync('DELETE FROM entries WHERE src_key = ?', key);
      await db.runAsync('DELETE FROM kv WHERE key = ?', key);
    });
  },
  async getAllKeys(): Promise<string[]> {
    const db = getDB();
    if (!db) return [...(await AsyncStorage.getAllKeys())];
    await init();
    const kv = await db.getAllAsync<{ key: string }>('SELECT key FROM kv WHERE key != ?', IMPORTED);
    const lists = await db.getAllAsync<{ src_key: string }>('SELECT DISTINCT src_key FROM entries');
    return [...new Set([...kv.map((r) => r.key), ...lists.map((r) => r.src_key)])];
  },
  async multiGet(keys: readonly string[]): Promise<[string, string | null][]> {
    return Promise.all(keys.map(async (k) => [k, await Store.getItem(k)] as [string, string | null]));
  },
  async multiSet(pairs: readonly (readonly [string, string])[]): Promise<void> {
    for (const [k, v] of pairs) await Store.setItem(k, v);
  },
  async multiRemove(keys: readonly string[]): Promise<void> {
    for (const k of keys) await Store.removeItem(k);
  },
};

export default Store;
