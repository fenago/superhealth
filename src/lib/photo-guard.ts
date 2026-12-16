/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * The one check every photo passes before it goes to the person's own cloud AI key while sensitive
 * results are kept from it (sensitive-cloud.ts). ai.ts runs it for every call with a picture, so each
 * screen (Magic Snap, explain, bills, appeals, insurance card, receipts, labels, the cabinet, menus,
 * pill bottles, meals, pills, skin, meters…) is covered, and new ones are too.
 *
 * The phone reads the photo first (ocr.ts: Apple Vision on iPhone, ML Kit on Android). Then
 * photo-privacy.ts decides: send the picture, send the phone's reading without the private lines, or ask
 * the person (read on the phone only, send the photo, or stop). No asker, no OCR, any error: ask, and if
 * asking fails, nothing is sent.
 */
import type { Part } from '@/lib/ai';
import { photoPlanForCloud, type PhotoMode } from '@/lib/photo-privacy';

export type PhotoChoice = 'phone' | 'send' | 'cancel';
export type GuardResult = { kind: 'send'; parts: Part[] } | { kind: 'phone' } | { kind: 'cancel'; message: string };

/** What the phone read off the pictures, or null when it couldn't (no OCR in this build, no file path, an error). */
async function readOnPhone(images: { path: string }[]): Promise<string | null> {
  if (!images.length || images.some((p) => !p.path)) return null;
  try {
    const { ocrImages } = require('@/lib/ocr') as typeof import('@/lib/ocr');
    return await ocrImages(images.map((p) => p.path));
  } catch {
    return null;
  }
}

const NOT_SENT_EN = 'The photo was not sent. Nothing left your phone.';
/** "Not sent" in the person's language (for the screen's error line). */
async function notSentWords(): Promise<string> {
  try {
    const { savedLang } = require('@/lib/i18n') as typeof import('@/lib/i18n');
    const { translate } = require('@/i18n') as typeof import('@/i18n');
    return translate('ai.photoNotSent', await savedLang());
  } catch {
    return NOT_SENT_EN;
  }
}

/** The plain sheet (components/photo-privacy.ts), in the person's language. Fails closed. */
async function askPerson(phoneReady: boolean): Promise<PhotoChoice> {
  try {
    const { savedLang } = require('@/lib/i18n') as typeof import('@/lib/i18n');
    const { translate } = require('@/i18n') as typeof import('@/i18n');
    const { askPhotoChoice } = require('@/components/photo-privacy') as typeof import('@/components/photo-privacy');
    const lang = await savedLang();
    return await askPhotoChoice((k) => translate(k, lang), phoneReady);
  } catch {
    return 'cancel';
  }
}

/**
 * `hide`: hideSensitiveFor(true) for this call. `phoneReady`: Gemma is ready on the phone (offers
 * "Read on my phone only"). `ask` is replaceable for tests.
 */
export async function guardCloudPhotos(
  parts: Part[],
  opts: { hide: boolean; mode?: PhotoMode; phoneReady: boolean; ocr?: (images: { path: string }[]) => Promise<string | null>; ask?: (phoneReady: boolean) => Promise<PhotoChoice> },
): Promise<GuardResult> {
  const images = parts.filter((p): p is Extract<Part, { type: 'image' }> => p.type === 'image');
  if (!opts.hide || !images.length) return { kind: 'send', parts };
  const plan = photoPlanForCloud(true, await (opts.ocr ?? readOnPhone)(images), opts.mode ?? 'document');
  if (plan.kind === 'image') return { kind: 'send', parts };
  if (plan.kind === 'text') {
    const words: Part = { type: 'text', text: `The photo's words, read on the phone (private lines were left out):\n"""\n${plan.text}\n"""` };
    return { kind: 'send', parts: [words, ...parts.filter((p) => p.type !== 'image')] };
  }
  const choice = await (opts.ask ?? askPerson)(opts.phoneReady);
  if (choice === 'send') return { kind: 'send', parts };
  if (choice === 'phone' && opts.phoneReady) return { kind: 'phone' };
  return { kind: 'cancel', message: opts.ask ? NOT_SENT_EN : await notSentWords() };
}
