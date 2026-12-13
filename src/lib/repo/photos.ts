/* eslint-disable @typescript-eslint/no-require-imports */
import { dbAvailable } from '@/lib/db';
import { documents, medKey, type DocumentRow } from '@/lib/repo';
import { uuid } from '@/lib/repo/base';

/**
 * Scanned photos (pill bottles, lab reports) kept on this phone so they show in You under
 * "Documents and photos" and next to the medicine they belong to. The file is copied into the app's
 * own folder (Paths.document/health/, erased by "Erase everything"); the documents row holds only
 * the file name. A pill photo is linked to its medicine by drug name (source_ref "med:<name>"), so
 * the link survives merges and edits of the dose.
 */
type FS = typeof import('expo-file-system');
const fs = (): FS | null => {
  if (!dbAvailable) return null;
  try {
    return require('expo-file-system') as FS;
  } catch {
    return null;
  }
};

/** Copy a just-taken photo into the record. Never throws; returns the new row or null. */
export async function savePhoto(
  personId: string,
  uri: string,
  kind: DocumentRow['kind'],
  opts: { label?: string; medName?: string } = {},
): Promise<DocumentRow | null> {
  const F = fs();
  if (!F || !uri) return null;
  try {
    const dir = new F.Directory(F.Paths.document, 'health');
    dir.create({ intermediates: true, idempotent: true });
    const ext = (uri.split('?')[0].match(/\.(jpe?g|png|heic|webp)$/i)?.[1] ?? 'jpg').toLowerCase();
    const name = `${uuid()}.${ext}`;
    await new F.File(uri).copy(new F.File(dir, name));
    const key = opts.medName ? medKey(opts.medName) : '';
    return await documents.add(personId, {
      kind,
      file_path: name,
      mime: ext === 'png' ? 'image/png' : ext === 'heic' ? 'image/heic' : ext === 'webp' ? 'image/webp' : 'image/jpeg',
      extracted_text: (opts.label ?? opts.medName ?? '').slice(0, 200) || null,
      keep_file: 1,
      source: 'photo',
      source_ref: key ? `med:${key}` : null,
      subkind: kind,
      origin: 'camera',
      title: (opts.label ?? opts.medName ?? '').slice(0, 160) || null,
      extract_state: 'done',
    });
  } catch (e) {
    console.warn('savePhoto failed', e);
    return null;
  }
}

/** A file:// URI for a saved photo, or null if it is gone or not an image. */
export function photoUri(row: { file_path: string; mime: string | null }): string | null {
  const F = fs();
  if (!F || !row.file_path || (row.mime && !row.mime.startsWith('image/'))) return null;
  try {
    const f = new F.File(F.Paths.document, 'health', row.file_path);
    return f.exists ? f.uri : null;
  } catch {
    return null;
  }
}
