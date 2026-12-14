/* eslint-disable @typescript-eslint/no-require-imports */
import type { ComponentType } from 'react';
import { TurboModuleRegistry, View } from 'react-native';

import type { PdfViewProps } from './pdf-view';

/**
 * The PDF on iOS and Android: react-native-pdf (PDFKit on iOS, PDFium on Android), every page in one
 * scroll, pinch and double-tap zoom. It reads the file straight from the phone (no download, no
 * upload). Loaded lazily, so an older build without the native part shows the "update the app" note
 * instead of crashing.
 */
function loadPdf(): ComponentType<Record<string, unknown>> | null {
  try {
    // react-native-pdf needs react-native-blob-util's native module; both ship in the same build.
    return TurboModuleRegistry.get('ReactNativeBlobUtil') ? (require('react-native-pdf').default as ComponentType<Record<string, unknown>>) : null;
  } catch {
    return null;
  }
}
const Pdf = loadPdf();

export const pdfSupported = () => !!Pdf;

export function PdfView({ uri, background, onProgress, onReady, onPage, onError, testID }: PdfViewProps) {
  if (!Pdf) return null;
  return (
    <Pdf
      testID={testID}
      source={{ uri, cache: false }}
      style={{ flex: 1, backgroundColor: background }}
      trustAllCerts={false}
      minScale={1}
      maxScale={6}
      spacing={8}
      fitPolicy={0}
      enableDoubleTapZoom
      enableAnnotationRendering
      renderActivityIndicator={() => <View />}
      onLoadProgress={(p: number) => onProgress(Math.round(p * 100))}
      onLoadComplete={(n: number) => onReady(n)}
      onPageChanged={(page: number, n: number) => onPage(page, n)}
      onError={(e: unknown) => {
        console.warn('pdf view', e);
        onError();
      }}
    />
  );
}
