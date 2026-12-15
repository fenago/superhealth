/* eslint-disable @typescript-eslint/no-require-imports */
import { router } from 'expo-router';

import { dbAvailable } from '@/lib/db';
import type { DocumentRow, PartInfo } from '@/lib/repo';

/**
 * Open a saved document inside the app (src/app/(home,you,map,more)/document/[id].tsx): PDFs, photos
 * and saved text, never the share sheet. Pass a documents row id, or a file on the phone
 * ({ uri, mime, title }) that has no row. Viewing never leaves the phone.
 */
export type DocTarget = string | { id?: string | null; uri?: string | null; mime?: string | null; title?: string | null };

export function openDocument(target: DocTarget) {
  const p = typeof target === 'string' ? { id: target } : target;
  if (p.id) {
    router.push({ pathname: '/document/[id]', params: { id: p.id } } as never);
    return;
  }
  if (!p.uri) return;
  router.push({ pathname: '/document/[id]', params: { id: 'file', uri: p.uri, mime: p.mime ?? '', title: p.title ?? '' } } as never);
}

export type DocShape = 'pdf' | 'image' | 'text';

/** What a file is, from its mime type, else its name. Null when the viewer can't draw it (show its saved text instead). */
export function docShape(mime: string | null | undefined, name: string | null | undefined): DocShape | null {
  const m = (mime ?? '').toLowerCase();
  const ext = /\.([a-z0-9]+)$/i.exec(name ?? '')?.[1]?.toLowerCase() ?? '';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (m.startsWith('image/') || ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'bmp'].includes(ext)) return 'image';
  if (m.startsWith('text/') || m === 'application/json' || ['txt', 'json', 'csv', 'md', 'xml', 'eml'].includes(ext)) return 'text';
  return null;
}

/** Everything the viewer needs, read on the phone only. */
export type ViewDoc = {
  title: string | null;
  /** file:// URI of the kept file, or null when there is none or it is gone. */
  uri: string | null;
  mime: string | null;
  shape: DocShape | null;
  /** A file was saved but it isn't on the phone any more. */
  missing: boolean;
  /** The words saved from it (DOCX, email, OCR), shown when the file itself can't be drawn. For a long document: its first part only. */
  text: string | null;
  /** A long document's words are kept in parts (more than one): where each sits. The viewer reads them as the person scrolls. */
  parts?: PartInfo[] | null;
};

const fileAt = (uri: string): { exists: boolean; uri: string; text(): Promise<string> } | null => {
  if (!dbAvailable) return null;
  try {
    const F = require('expo-file-system') as typeof import('expo-file-system');
    return new F.File(uri);
  } catch {
    return null;
  }
};

const rowUri = (row: Pick<DocumentRow, 'file_path'>): string | null => {
  if (!dbAvailable || !row.file_path) return null;
  try {
    const F = require('expo-file-system') as typeof import('expo-file-system');
    const f = new F.File(F.Paths.document, 'health', row.file_path);
    return f.exists ? f.uri : null;
  } catch {
    return null;
  }
};

/** Read a text file's words (TXT, JSON, CSV). Pretty-prints JSON. Null if it can't be read. */
async function readText(uri: string): Promise<string | null> {
  const f = fileAt(uri);
  if (!f || !f.exists) return null;
  try {
    const raw = await f.text();
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  } catch {
    return null;
  }
}

/** Load a document by row id, or a loose file. Never throws: a missing row comes back as missing. */
export async function loadViewDoc(id: string, loose?: { uri?: string; mime?: string; title?: string }): Promise<ViewDoc> {
  if (id === 'file' || !id) {
    const uri = loose?.uri || null;
    const f = uri ? fileAt(uri) : null;
    const ok = !!uri && (!f || f.exists || !uri.startsWith('file:'));
    const shape = docShape(loose?.mime, uri);
    return {
      title: loose?.title || null,
      uri: ok ? uri : null,
      mime: loose?.mime || null,
      shape,
      missing: !ok,
      text: ok && uri && shape === 'text' ? await readText(uri) : null,
    };
  }
  let row: DocumentRow | null = null;
  try {
    const { documents } = require('@/lib/repo') as typeof import('@/lib/repo');
    row = await documents.get(id);
  } catch {
    row = null;
  }
  if (!row || row.deleted_at) return { title: null, uri: null, mime: null, shape: null, missing: true, text: null };
  const uri = rowUri(row);
  const shape = docShape(row.mime, row.file_path);
  const fileText = uri && shape === 'text' ? await readText(uri) : null;
  let parts: PartInfo[] | null = null;
  if (!fileText) {
    try {
      const { documentParts } = require('@/lib/repo') as typeof import('@/lib/repo');
      const ps = await documentParts(id);
      parts = ps.length > 1 ? ps : null;
    } catch {
      parts = null;
    }
  }
  return {
    parts,
    title: row.title || null,
    uri,
    mime: row.mime,
    shape,
    missing: !!row.file_path && !uri,
    text: fileText ?? row.extracted_text ?? null,
  };
}

/**
 * The whole text of a long document (kept in parts) as a .txt file in the phone's cache, for the share
 * sheet: written one part at a time, so all of it goes but never all in memory. Null if it can't be made.
 */
export async function documentTextFile(id: string, title: string | null): Promise<string | null> {
  if (!dbAvailable) return null;
  try {
    const F = require('expo-file-system') as typeof import('expo-file-system');
    const { documentTextPieces } = require('@/lib/repo') as typeof import('@/lib/repo');
    const name = `${(title || 'document').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'document'}.txt`;
    const dir = new F.Directory(F.Paths.cache, 'share');
    dir.create({ intermediates: true, idempotent: true });
    const f = new F.File(dir, name);
    if (f.exists) f.delete();
    f.create();
    for await (const t of documentTextPieces(id)) await f.write(t, { append: true });
    return f.uri;
  } catch {
    return null;
  }
}
