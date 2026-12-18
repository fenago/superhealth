/**
 * Photos and the person's own cloud AI key, while "Let my own cloud AI see sensitive results" is off
 * (sensitive-cloud.ts). Words can be cut out of text, not out of a picture, so a photo is read on the
 * phone first (OCR: Apple Vision on iPhone, ML Kit on Android; ocr.ts) and then:
 * - 'image': nothing private was found (or nothing is hidden): the photo may go as before.
 * - 'text':  a private test (HIV, STD, pregnancy, drug screen) is on it: send the phone's reading of
 *            the photo, without those lines, instead of the picture.
 * - 'ask':   the phone could not read it (no OCR in this build, or no words found): the person
 *            chooses on a plain sheet: read on the phone only, send the photo, or stop.
 * Two kinds of photo (`mode`):
 * - 'document' (the default: reports, bills, cards, labels, receipts, letters): as above.
 * - 'scene' (a meal, a pill, skin, a face, a meter's screen): the picture itself is needed and usually has
 *   no words. It goes as is, unless the phone reads a private word on it: then the person is asked.
 * Pure (no React Native): scripts/sensitive-cloud-selftest.ts checks it with bun.
 */
import { isSensitiveName } from '@/lib/sensitive';

export type PhotoPlan = { kind: 'image' } | { kind: 'text'; text: string } | { kind: 'ask' };

/** The text without any line naming a private test or medicine. */
export const withoutPrivateLines = (text: string) =>
  text
    .split('\n')
    .filter((l) => !isSensitiveName(l))
    .join('\n');

/**
 * `hide`: hideSensitiveFor(usingCloud(...)). `ocr`: what the phone read off the photos, or null when it
 * could not read them. `mode`: see above.
 */
export type PhotoMode = 'document' | 'scene';

export function photoPlanForCloud(hide: boolean, ocr: string | null | undefined, mode: PhotoMode = 'document'): PhotoPlan {
  if (!hide) return { kind: 'image' };
  const text = String(ocr ?? '');
  const privateWords = text.split('\n').some((l) => isSensitiveName(l));
  if (mode === 'scene') return privateWords ? { kind: 'ask' } : { kind: 'image' };
  if (!text.trim()) return { kind: 'ask' };
  if (!privateWords) return { kind: 'image' };
  return { kind: 'text', text: withoutPrivateLines(text) };
}
