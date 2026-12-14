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

/** Text of photos or screenshots of a report, in order. */
export async function ocrImages(uris: string[]): Promise<string | null> {
  const m = mod();
  if (!m) return null;
  const pages = [];
  for (const u of uris) pages.push(await m.recognizeImage(u));
  return ocrText(pages);
}
