import { docKind, DocTextError, docxText, pdfText } from '@/lib/doc-text';
import { parseLabReports } from '@/lib/lab-parse';
import { importRecords, type RecordsResult } from '@/lib/records-import';

/**
 * "Add a record" (the + button at the top of every screen): one file picker for any health record.
 * - a hospital or VA download in FHIR (.json) goes straight into the graph as suggestions;
 * - a lab report in a layout the app knows goes to the lab reader (exact, no AI);
 * - any other PDF, Word or text file (visit summary, VA Blue Button report, discharge papers, a
 *   letter) is read for facts on the Tell me screen, where the person picks what to save.
 */
export type Picked =
  | { kind: 'fhir'; result: RecordsResult }
  | { kind: 'lab'; uri: string }
  | { kind: 'text'; text: string; name: string }
  | { kind: 'scanned'; uri: string }
  | { kind: 'unreadable' };

/** Where a file's text should go: the lab reader when it's a lab report the app can read exactly. */
export function routeForText(text: string): 'lab' | 'text' {
  const [first] = parseLabReports(text);
  return first && first.report.confidence >= 1 && first.report.rows.length >= 3 ? 'lab' : 'text';
}

export async function pickAnyRecord(personId: string): Promise<Picked | null> {
  let DocumentPicker: typeof import('expo-document-picker');
  try {
    DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
  } catch {
    return { kind: 'unreadable' };
  }
  const r = await DocumentPicker.getDocumentAsync({
    type: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/json',
      'application/fhir+json',
      'text/plain',
      'text/*',
    ],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (r.canceled || !r.assets?.[0]) return null;
  const a = r.assets[0];
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  const bytes = await new File(a.uri).bytes();
  const name = a.name ?? '';
  let kind: string = docKind(name, a.mimeType);
  if (kind === 'other' && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) kind = 'pdf';
  else if (kind === 'other' && bytes[0] === 0x50 && bytes[1] === 0x4b) kind = 'docx';
  try {
    if (kind === 'pdf' || kind === 'docx') {
      const text = kind === 'pdf' ? pdfText(bytes) : docxText(bytes);
      return routeForText(text) === 'lab' ? { kind: 'lab', uri: a.uri } : { kind: 'text', text, name };
    }
    const text = new TextDecoder('utf-8').decode(bytes).trim();
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        return { kind: 'fhir', result: await importRecords(personId, JSON.parse(text)) };
      } catch {}
    }
    if ((text.match(/[A-Za-z0-9]/g) ?? []).length < 20) return { kind: 'unreadable' };
    return routeForText(text) === 'lab' ? { kind: 'lab', uri: a.uri } : { kind: 'text', text, name };
  } catch (e) {
    // A scanned PDF has no text layer: the lab reader can read its pages as pictures.
    if (e instanceof DocTextError && e.code === 'no-text') return { kind: 'scanned', uri: a.uri };
    return { kind: 'unreadable' };
  }
}
