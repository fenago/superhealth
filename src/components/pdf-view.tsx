/**
 * The PDF on the web preview: the browser's own PDF viewer in a frame. Phones use pdf-view.native.tsx.
 * Health files live in the phone's database, so on the web this mostly shows the "can't be shown" note.
 */
export type PdfViewProps = {
  uri: string;
  background: string;
  onProgress: (pct: number) => void;
  onReady: (pages: number) => void;
  onPage: (page: number, pages: number) => void;
  onError: () => void;
  testID?: string;
};

export const pdfSupported = () => true;

export function PdfView({ uri, onReady, onError, testID }: PdfViewProps) {
  return (
    <iframe
      data-testid={testID}
      src={uri}
      title="PDF"
      onLoad={() => onReady(0)}
      onError={onError}
      style={{ flex: 1, width: '100%', height: '100%', border: 0 }}
    />
  );
}
