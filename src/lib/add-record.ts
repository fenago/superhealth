/* eslint-disable @typescript-eslint/no-require-imports */
import { docKind, DocTextError, docxText, pdfText } from '@/lib/doc-text';
import { parseLabReports } from '@/lib/lab-parse';
import { importRecords, type RecordsResult } from '@/lib/records-import';

/**
 * "Add a record" (the + button at the top of every screen): one file picker for any health record.
 * - a hospital or VA download in FHIR (.json) goes straight into the graph as suggestions;
 * - a lab report in a layout the app knows goes to the lab reader (exact, no AI);
 * - any other PDF, Word or text file (visit summary, VA Blue Button report, discharge papers, a
 *   letter) is read for facts on the Tell me screen, where the person picks what to save.
 */
export type Picked =
  | { kind: 'fhir'; result: RecordsResult }
  | { kind: 'lab'; uri: string }
  | { kind: 'text'; text: string; name: string }
  | { kind: 'scanned'; uri: string }
  | { kind: 'unreadable' };

/** Where a file's text should go: the lab reader when it's a lab report the app can read exactly. */
export function routeForText(text: string): 'lab' | 'text' {
  const [first] = parseLabReports(text);
  return first && first.report.confidence >= 1 && first.report.rows.length >= 3 ? 'lab' : 'text';
}

export async function pickAnyRecord(personId: string): Promise<Picked | null> {
  let DocumentPicker: typeof import('expo-document-picker');
  try {
    DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
  } catch {
    return { kind: 'unreadable' };
  }
  const r = await DocumentPicker.getDocumentAsync({
    type: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/json',
      'application/fhir+json',
      'text/plain',
      'text/*',
    ],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (r.canceled || !r.assets?.[0]) return null;
  return readPicked(personId, r.assets[0]);
}

/** One picked file, read now (small files: the person goes straight to picking facts or the lab reader). */
async function readPicked(personId: string, a: { uri: string; name?: string | null; mimeType?: string | null }): Promise<Picked> {
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  const bytes = await new File(a.uri).bytes();
  const name = a.name ?? '';
  let kind: string = docKind(name, a.mimeType);
  if (kind === 'other' && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) kind = 'pdf';
  else if (kind === 'other' && bytes[0] === 0x50 && bytes[1] === 0x4b) kind = 'docx';
  try {
    if (kind === 'pdf' || kind === 'docx') {
      const text = kind === 'pdf' ? pdfText(bytes) : docxText(bytes);
      return routeForText(text) === 'lab' ? { kind: 'lab', uri: a.uri } : { kind: 'text', text, name };
    }
    const text = new TextDecoder('utf-8').decode(bytes).trim();
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        return { kind: 'fhir', result: await importRecords(personId, JSON.parse(text)) };
      } catch {}
    }
    if ((text.match(/[A-Za-z0-9]/g) ?? []).length < 20) return { kind: 'unreadable' };
    return routeForText(text) === 'lab' ? { kind: 'lab', uri: a.uri } : { kind: 'text', text, name };
  } catch (e) {
    // A scanned PDF has no text layer: the lab reader can read its pages as pictures.
    if (e instanceof DocTextError && e.code === 'no-text') return { kind: 'scanned', uri: a.uri };
    return { kind: 'unreadable' };
  }
}

/**
 * Many files at once (PDFs, scanned PDFs, Word, text, hospital files, photos): up to
 * IMPORT_LIMITS.filesPerBatch. One small document is read right away as before ('one'); anything else
 * goes to the import queue (src/lib/import), read page by page on the phone, and the person sees the
 * Importing list ('queued').
 */
export type PickedMany = { kind: 'one'; picked: Picked } | { kind: 'queued'; added: number; over: number; duplicates: number; failed: number };
/** A single picked document up to this size is read at once, the way it always was. */
const READ_NOW_BYTES = 2 * 1024 * 1024;
export async function pickRecords(personId: string): Promise<PickedMany | null> {
  let DocumentPicker: typeof import('expo-document-picker');
  try {
    DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
  } catch {
    return { kind: 'one', picked: { kind: 'unreadable' } };
  }
  const { PICK_TYPES, enqueueFiles } = require('@/lib/import') as typeof import('@/lib/import');
  const r = await DocumentPicker.getDocumentAsync({ type: PICK_TYPES, copyToCacheDirectory: true, multiple: true });
  if (r.canceled || !r.assets?.length) return null;
  const [a] = r.assets;
  const image = (a.mimeType ?? '').startsWith('image/') || /\.(jpe?g|png|heic|heif|webp)$/i.test(a.name ?? '');
  if (r.assets.length === 1 && !image && (a.size ?? 0) <= READ_NOW_BYTES) return { kind: 'one', picked: await readPicked(personId, a) };
  const q = await enqueueFiles(personId, r.assets.map((x) => ({ uri: x.uri, name: x.name, mimeType: x.mimeType, size: x.size })));
  if (!q) return { kind: 'one', picked: { kind: 'unreadable' } };
  return { kind: 'queued', added: q.jobs.filter((j) => j.status === 'queued').length, over: q.over, duplicates: q.duplicates, failed: q.jobs.filter((j) => j.status === 'failed').length };
}

/** The Importing list's "Add more files": every picked file goes to the queue. */
export async function pickToQueue(personId: string): Promise<PickedMany | null> {
  const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
  const { PICK_TYPES, enqueueFiles } = require('@/lib/import') as typeof import('@/lib/import');
  const r = await DocumentPicker.getDocumentAsync({ type: PICK_TYPES, copyToCacheDirectory: true, multiple: true });
  if (r.canceled || !r.assets?.length) return null;
  const q = await enqueueFiles(personId, r.assets.map((x) => ({ uri: x.uri, name: x.name, mimeType: x.mimeType, size: x.size })));
  if (!q) return { kind: 'one', picked: { kind: 'unreadable' } };
  return { kind: 'queued', added: q.jobs.filter((j) => j.status === 'queued').length, over: q.over, duplicates: q.duplicates, failed: q.jobs.filter((j) => j.status === 'failed').length };
}

/**
 * "From your photos": one or more screenshots or pictures (a portal page often takes 3 or 4). Their
 * words are read on the phone (Apple Vision / ML Kit, nothing uploaded) in the order picked, and each
 * picture is kept in Documents and photos so it shows as a source. Private ones (HIV, STD, pregnancy,
 * drug screen) are kept as private.
 */
export type PickedPhotos = { kind: 'text'; text: string; count: number } | { kind: 'no_text'; count: number } | { kind: 'no_ocr'; count: number };
export async function pickScreenshots(personId: string, label: string): Promise<PickedPhotos | null> {
  const ImagePicker = require('expo-image-picker') as typeof import('expo-image-picker');
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 10, orderedSelection: true, quality: 0.8, exif: false });
  if (r.canceled || !r.assets?.length) return null;
  const uris = r.assets.map((a) => a.uri);
  const { ocrAvailable, ocrImages } = require('@/lib/ocr') as typeof import('@/lib/ocr');
  if (!ocrAvailable()) return { kind: 'no_ocr', count: uris.length };
  const text = ((await ocrImages(uris).catch(() => null)) ?? '').trim();
  const { isSensitiveName } = require('@/lib/sensitive') as typeof import('@/lib/sensitive');
  const sensitive = text.split('\n').some((l) => isSensitiveName(l));
  const { keepPhoto } = require('@/lib/snap-store') as typeof import('@/lib/snap-store');
  for (const u of uris) await keepPhoto(personId, u, 'other', label.slice(0, 180), sensitive, 'screenshots').catch(() => null);
  if ((text.match(/[A-Za-z0-9]/g) ?? []).length < 20) return { kind: 'no_text', count: uris.length };
  return { kind: 'text', text, count: uris.length };
}
