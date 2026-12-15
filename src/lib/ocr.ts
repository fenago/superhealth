/**
 * Reading a scanned report or a photo on the phone (OCR: Apple Vision on iPhone, Google ML Kit on
 * Android, both built in, nothing uploaded). Returns plain text laid out like a PDF's text, or null
 * when this app build has no OCR (Expo Go, web, a build from before it was added).
 */
import { ocrText } from '@/lib/ocr-layout';

/* eslint-disable @typescript-eslint/no-require-imports */
function mod() {
  try {
    return (require('../../modules/lab-ocr') as typeof import('../../modules/lab-ocr')).LabOcr;
  } catch {
    return null;
  }
}

export const ocrAvailable = () => !!mod();

/** Text of a scanned PDF (at most 12 pages). */
export async function ocrPdf(uri: string, maxPages = 12): Promise<string | null> {
  const m = mod();
  if (!m) return null;
  return ocrText(await m.recognizePdf(uri, maxPages));
}

/**
 * How many pages a PDF has, from the phone's own PDF reader (works for scanned files too). null when
 * this build has no OCR, or is from before page ranges were added (then use ocrPdf with a page cap).
 */
export async function pdfPageCount(uri: string): Promise<number | null> {
  const m = mod();
  if (!m?.pdfPageCount) return null;
  return m.pdfPageCount(uri);
}

/**
 * Read pages `from` to `to - 1` of a PDF (0-based, like pdfPageText in doc-text.ts; `to` is clamped
 * to the page count) by OCR: one string per page, in order, '' for a page with no text found. Each
 * page is drawn (~300 dpi on iPhone, ~260 on Android), read and released before the next, so call it
 * a few pages at a time and update progress between calls. null when this build can't (see above).
 * Errors: 'unreadable' and 'encrypted' as the native error code.
 */
export async function ocrPdfPages(uri: string, from: number, to: number): Promise<string[] | null> {
  const m = mod();
  if (!m?.recognizePdfPages) return null;
  const pages = await m.recognizePdfPages(uri, from, to);
  return pages.map((p) => ocrText([p]));
}

/** Text of photos or screenshots of a report, in order. */
export async function ocrImages(uris: string[]): Promise<string | null> {
  const m = mod();
  if (!m) return null;
  const pages = [];
  for (const u of uris) pages.push(await m.recognizeImage(u));
  return ocrText(pages);
}
