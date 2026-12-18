/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * What the import queue reads files with, as one small interface so the self-test can use fakes.
 *
 * On the phone:
 * - PDF text: pdfOpen / pdfPageText from doc-text.ts (page by page, 0-based; '' for a page with no text).
 * - Which pages need OCR: pdfPageNeedsOcr (a scanned page often has only a stamped "Page 3 of 12").
 * - Scanned pages: ocrPdfPages(uri, from, to) from ocr.ts (0-based, `to` exclusive, one string per page;
 *   Apple Vision / ML Kit, on the phone), a few pages per call. On a build whose native module is older
 *   (ocrPdfPages returns null) it falls back to recognizePdf(uri, n): run once per file for the first
 *   pages up to the limit and handed out page by page.
 * - A very big PDF (over pdfOpenBytes) is never read into memory: pdfPageCount(uri) + OCR only.
 * - Word: docxText. Photos: ocrImages. Files: expo-file-system v58 File / FileHandle.
 * Nothing here sends anything off the phone.
 */
import type { PdfDoc } from '@/lib/doc-text';

export type { PdfDoc };

export type Readers = {
  pdfOpen(bytes: Uint8Array): PdfDoc;
  /** 0-based. '' for a page with no text layer. Throws for a locked file. */
  pdfPageText(doc: PdfDoc, index: number): string;
  /** True when a page's own text is too thin to be the page: read it with OCR. */
  pageNeedsOcr(text: string): boolean;
  /** Pages in a PDF without reading it into memory (null when this build can't). */
  pdfPageCount(uri: string): Promise<number | null>;
  docxText(bytes: Uint8Array): string;
  ocrAvailable(): boolean;
  /** Words on scanned pages from..to-1 (0-based), read on the phone, one string per page. null when this phone can't read pictures. */
  ocrPdfPages(uri: string, from: number, to: number, pageCount: number, limit: number): Promise<string[] | null>;
  /** Words in one photo. null when this phone can't read pictures. */
  ocrImage(uri: string): Promise<string | null>;
  /** Whole lines of a big text file, from byte `offset`: the text and the next offset (offset of the first unread byte). */
  readTextPiece(uri: string, offset: number, length: number): Promise<{ text: string; next: number; end: boolean }>;
  readBytes(uri: string): Promise<Uint8Array>;
  exists(uri: string): boolean;
};

type OcrMod = {
  ocrAvailable(): boolean;
  ocrImages(uris: string[]): Promise<string | null>;
  ocrPdfPages?: (uri: string, from: number, to: number) => Promise<string[] | null>;
  pdfPageCount?: (uri: string) => Promise<number | null>;
};

/** The fallback: one recognizePdf call per file (cached), pages handed out one at a time. */
const oldOcr = new Map<string, Promise<string[] | null>>();
async function fallbackPage(uri: string, index: number, pageCount: number, limit: number): Promise<string | null> {
  let all = oldOcr.get(uri);
  if (!all) {
    all = (async () => {
      const lab = (require('../../../modules/lab-ocr') as typeof import('../../../modules/lab-ocr')).LabOcr;
      if (!lab) return null;
      const { ocrText } = require('@/lib/ocr-layout') as typeof import('@/lib/ocr-layout');
      const pages = await lab.recognizePdf(uri, Math.max(1, Math.min(pageCount || limit, limit)));
      return pages.map((p) => ocrText([p]));
    })();
    oldOcr.set(uri, all);
    // Forget it once the file is done (a minute after the last use is plenty).
    setTimeout(() => oldOcr.delete(uri), 10 * 60 * 1000);
  }
  const pages = await all;
  if (!pages) return null;
  return pages[index] ?? '';
}

/**
 * A job's file as a URI. Jobs store 'imports/<id>.<ext>' under the app's Documents folder (that
 * folder's full path changes between app installs); a full URI is used as it is.
 */
export function importFileUri(file: string): string {
  if (/^[a-z]+:/i.test(file)) return file;
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  return new File(Paths.document, file).uri;
}

export function phoneReaders(): Readers {
  const dt = require('@/lib/doc-text') as typeof import('@/lib/doc-text');
  const ocr = require('@/lib/ocr') as OcrMod;
  const fs = () => require('expo-file-system') as typeof import('expo-file-system');
  const R = importFileUri;
  return {
    pdfOpen: (b) => dt.pdfOpen(b),
    pdfPageText: (d, i) => dt.pdfPageText(d, i),
    pageNeedsOcr: (t) => dt.pdfPageNeedsOcr(t),
    pdfPageCount: async (file) => (typeof ocr.pdfPageCount === 'function' ? ocr.pdfPageCount(R(file)) : null),
    docxText: (b) => dt.docxText(b),
    ocrAvailable: () => ocr.ocrAvailable(),
    async ocrPdfPages(file, from, to, pageCount, limit) {
      const uri = R(file);
      if (!ocr.ocrAvailable()) return null;
      const got = typeof ocr.ocrPdfPages === 'function' ? await ocr.ocrPdfPages(uri, from, to) : null;
      if (got) return got;
      // An older native module: the whole-file reader, once.
      const out: string[] = [];
      for (let i = from; i < to; i++) {
        const t = await fallbackPage(uri, i, pageCount, limit);
        if (t == null) return null;
        out.push(t);
      }
      return out;
    },
    ocrImage: async (file) => (ocr.ocrAvailable() ? ocr.ocrImages([R(file)]) : null),
    async readTextPiece(file, offset, length) {
      const { File, FileMode } = fs();
      const h = new File(R(file)).open(FileMode.ReadOnly);
      try {
        h.offset = offset;
        const bytes = await h.readBytes(length);
        const end = bytes.length < length;
        // A "line" longer than half a piece (no line ends) is cut at a character boundary, so it always moves on.
        const r = dt.splitUtf8Lines(bytes, offset === 0 ? null : new Uint8Array(0), end, Math.max(1, Math.floor(length / 2)));
        // The unfinished last line is read again with the next piece.
        return { text: r.text, next: offset + bytes.length - r.carry.length, end };
      } finally {
        h.close();
      }
    },
    readBytes: (file) => new (fs().File)(R(file)).bytes(),
    exists: (file) => {
      try {
        return new (fs().File)(R(file)).exists;
      } catch {
        return false;
      }
    },
  };
}
