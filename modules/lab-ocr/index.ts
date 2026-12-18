import { requireOptionalNativeModule } from 'expo-modules-core';

/** One piece of recognized text: its words and its box on the page (0–1, from the top left). */
export type OcrItem = { text: string; x: number; y: number; w: number; h: number };

type Native = {
  recognizePdf(uri: string, maxPages: number): Promise<OcrItem[][]>;
  /** Page count of a PDF. Missing in builds from before page ranges were added. */
  pdfPageCount?(uri: string): Promise<number>;
  /** Pages from..to-1 (0-based, `to` exclusive, clamped to the page count): one item list per page, in order. */
  recognizePdfPages?(uri: string, from: number, to: number): Promise<OcrItem[][]>;
  recognizeImage(uri: string): Promise<OcrItem[]>;
};

/** null in an app built before this module was added (Expo Go, web, an older build). */
export const LabOcr = requireOptionalNativeModule<Native>('LabOcr');
