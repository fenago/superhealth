import { requireOptionalNativeModule } from 'expo-modules-core';

/** One piece of recognized text: its words and its box on the page (0–1, from the top left). */
export type OcrItem = { text: string; x: number; y: number; w: number; h: number };

type Native = {
  recognizePdf(uri: string, maxPages: number): Promise<OcrItem[][]>;
  recognizeImage(uri: string): Promise<OcrItem[]>;
};

/** null in an app built before this module was added (Expo Go, web, an older build). */
export const LabOcr = requireOptionalNativeModule<Native>('LabOcr');
