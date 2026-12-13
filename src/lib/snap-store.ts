/* eslint-disable @typescript-eslint/no-require-imports */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import type { DB } from '@/lib/db';
import AsyncStorage from '@/lib/store';

/**
 * Storage for the camera and sensor tools (vitals kit, skin timeline, medicine cabinet sweep,
 * receipt snap). Kept out of repo/schema.ts on purpose, like weekly-table.ts: created additively on
 * every open with CREATE TABLE IF NOT EXISTS and no CHECK constraints, so no schema version bump.
 *
 * - snap_items: one row per saved thing, `data` is JSON. kind:
 *     'vitals'      a finished "For my doctor" card
 *     'skin_spot'   a tracked spot (name, body area, side, wound/mole/rash/other)
 *     'skin_photo'  one photo of a spot (parent_id = the spot) with its comparison and answers
 *     'price_snap'  one receipt or price tag and what it compared to
 * - doc_flags: the sensitive flag for a row in `documents` (the photo itself lives there, on this
 *   phone only, via repo/photos.ts savePhoto). Sensitive photos are never sent to a cloud AI unless
 *   the person turned on "health history" for their own key.
 * Both are erased with the rest of the database by "Forget everything". On the web (no SQLite) the
 * rows live in AsyncStorage instead.
 */
/** The current time in ms (a plain function, so screens can call it from handlers and lazy state). */
export const nowMs = () => Date.now();

export function ensureSnapTables(d: DB) {
  d.execSync(`
    CREATE TABLE IF NOT EXISTS snap_items (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      parent_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS snap_person_kind ON snap_items (person_id, kind, created_at);
    CREATE INDEX IF NOT EXISTS snap_parent ON snap_items (parent_id, created_at);
    CREATE TABLE IF NOT EXISTS doc_flags (
      document_id TEXT PRIMARY KEY NOT NULL,
      sensitive INTEGER NOT NULL DEFAULT 0,
      feature TEXT,
      created_at INTEGER NOT NULL
    );
  `);
}

export type SnapKind = 'vitals' | 'skin_spot' | 'skin_photo' | 'price_snap';
export type SnapItem<T = Record<string, unknown>> = { id: string; personId: string; kind: SnapKind; parentId: string | null; createdAt: number; updatedAt: number; data: T };

type Row = { id: string; person_id: string; kind: string; parent_id: string | null; created_at: number; updated_at: number; data: string };

const WEB_KEY = 'hsl-snap-items';
const dbMod = () => require('@/lib/db') as typeof import('@/lib/db');
const sqlOn = () => dbMod().dbAvailable && !!dbMod().getDB();

const subs = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  subs.forEach((f) => f());
};

const newId = () => {
  try {
    return (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
};

async function webAll(): Promise<SnapItem[]> {
  const s = await AsyncStorage.getItem(WEB_KEY).catch(() => null);
  try {
    return s ? (JSON.parse(s) as SnapItem[]) : [];
  } catch {
    return [];
  }
}
const webSave = (xs: SnapItem[]) => AsyncStorage.setItem(WEB_KEY, JSON.stringify(xs.slice(0, 500))).catch(() => {});

const fromRow = (r: Row): SnapItem | null => {
  try {
    return { id: r.id, personId: r.person_id, kind: r.kind as SnapKind, parentId: r.parent_id, createdAt: r.created_at, updatedAt: r.updated_at, data: JSON.parse(r.data) };
  } catch {
    return null;
  }
};

/** Saved items of one kind for a person (optionally under one parent), newest first. */
export async function listSnaps<T>(personId: string, kind: SnapKind, parentId?: string): Promise<SnapItem<T>[]> {
  if (!sqlOn()) {
    return (await webAll())
      .filter((x) => x.personId === personId && x.kind === kind && (parentId === undefined || x.parentId === parentId))
      .sort((a, b) => b.createdAt - a.createdAt) as SnapItem<T>[];
  }
  const d = dbMod().getDB()!;
  const rows =
    parentId === undefined
      ? await d.getAllAsync<Row>('SELECT * FROM snap_items WHERE person_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 500', personId, kind)
      : await d.getAllAsync<Row>('SELECT * FROM snap_items WHERE person_id = ? AND kind = ? AND parent_id = ? ORDER BY created_at DESC LIMIT 500', personId, kind, parentId);
  return rows.map(fromRow).filter((x): x is SnapItem => !!x) as SnapItem<T>[];
}

/** Add a new item, or replace one with the same id. Returns it. */
export async function putSnap<T>(personId: string, kind: SnapKind, data: T, opts: { id?: string; parentId?: string | null; createdAt?: number } = {}): Promise<SnapItem<T>> {
  const at = Date.now();
  const item: SnapItem<T> = { id: opts.id ?? newId(), personId, kind, parentId: opts.parentId ?? null, createdAt: opts.createdAt ?? at, updatedAt: at, data };
  if (!sqlOn()) {
    const all = (await webAll()).filter((x) => x.id !== item.id);
    await webSave([item as SnapItem, ...all]);
  } else {
    const { serialWrite, getDB } = dbMod();
    await serialWrite(() =>
      getDB()!.runAsync(
        'INSERT OR REPLACE INTO snap_items (id, person_id, kind, parent_id, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
        item.id,
        personId,
        kind,
        item.parentId,
        item.createdAt,
        at,
        JSON.stringify(data),
      ),
    );
  }
  emit();
  return item;
}

/** Delete an item and everything under it. Their photos go too (documents rows soft-deleted, files erased by the usual purge). */
export async function removeSnap(id: string, docIds: string[] = []): Promise<void> {
  if (!sqlOn()) {
    await webSave((await webAll()).filter((x) => x.id !== id && x.parentId !== id));
  } else {
    const { serialWrite, getDB } = dbMod();
    await serialWrite(() => getDB()!.runAsync('DELETE FROM snap_items WHERE id = ? OR parent_id = ?', id, id));
    if (docIds.length) {
      const { documents } = require('@/lib/repo') as typeof import('@/lib/repo');
      for (const d of docIds) await documents.remove(d).catch(() => {});
    }
  }
  emit();
}

/** Mark a saved photo (documents row) as sensitive, or not. */
export async function flagDocument(documentId: string, sensitive: boolean, feature: string): Promise<void> {
  if (!sqlOn()) return;
  const { serialWrite, getDB } = dbMod();
  await serialWrite(() =>
    getDB()!.runAsync('INSERT OR REPLACE INTO doc_flags (document_id, sensitive, feature, created_at) VALUES (?, ?, ?, ?)', documentId, sensitive ? 1 : 0, feature, Date.now()),
  );
}

/** Is this saved photo marked sensitive? Unknown photos count as not sensitive. */
export async function isSensitive(documentId: string): Promise<boolean> {
  if (!sqlOn()) return false;
  const r = await dbMod().getDB()!.getFirstAsync<{ sensitive: number }>('SELECT sensitive FROM doc_flags WHERE document_id = ?', documentId);
  return !!r?.sensitive;
}

/**
 * Keep a photo on this phone: a documents row (kind 'other', 'pill_bottle' or 'bill') with the
 * sensitive flag. Returns { docId, uri } where uri is the kept copy (or the original on the web).
 */
export async function keepPhoto(personId: string, uri: string, kind: 'other' | 'pill_bottle' | 'bill', label: string, sensitive: boolean, feature: string): Promise<{ docId: string | null; uri: string }> {
  const { savePhoto, photoUri } = require('@/lib/repo/photos') as typeof import('@/lib/repo/photos');
  const row = await savePhoto(personId, uri, kind, { label }).catch(() => null);
  if (!row) return { docId: null, uri };
  await flagDocument(row.id, sensitive, feature).catch(() => {});
  return { docId: row.id, uri: photoUri(row) ?? uri };
}

/** The current file:// URI of a kept photo (they move between app installs), or the stored fallback. */
export async function photoFor(docId: string | null | undefined, fallback: string): Promise<string> {
  if (!docId || !sqlOn()) return fallback;
  try {
    const { documents } = require('@/lib/repo') as typeof import('@/lib/repo');
    const { photoUri } = require('@/lib/repo/photos') as typeof import('@/lib/repo/photos');
    const row = await documents.get(docId);
    return (row && !row.deleted_at && photoUri(row)) || fallback;
  } catch {
    return fallback;
  }
}

/** Live list of items, reloaded whenever any snap item changes. */
export function useSnaps<T>(personId: string, kind: SnapKind, parentId?: string) {
  const v = useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => {
        subs.delete(l);
      };
    },
    () => version,
  );
  const [items, setItems] = useState<SnapItem<T>[] | null>(null);
  const load = useCallback(() => listSnaps<T>(personId, kind, parentId).then(setItems).catch(() => setItems([])), [personId, kind, parentId]);
  useEffect(() => {
    load();
  }, [load, v]);
  return items;
}
