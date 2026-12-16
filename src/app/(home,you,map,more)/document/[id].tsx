import { useLocalSearchParams } from 'expo-router';

import { DocumentViewer } from '@/components/document-viewer';

/**
 * A saved document, shown full screen inside the app (PDF, photo or saved words). Shared by all four
 * tabs so it opens over the tab you're on. Open it with openDocument() from src/lib/open-document.ts.
 */
export default function DocumentScreen() {
  const { id, uri, mime, title, passage, from } = useLocalSearchParams<{ id: string; uri?: string; mime?: string; title?: string; passage?: string; from?: string }>();
  return <DocumentViewer id={id ?? ''} uri={uri || undefined} mime={mime || undefined} title={title || undefined} passage={passage || undefined} fromSearch={from === 'search'} />;
}
