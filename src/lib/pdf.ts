import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const PDF_CSS =
  'body{font:13px/1.5 -apple-system,Helvetica,sans-serif;color:#111;margin:32px}h1{font-size:20px;color:#1A184C;margin:0 0 4px}h2{font-size:15px;color:#2B2477;margin:18px 0 4px;border-bottom:1px solid #ddd;padding-bottom:2px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:4px 6px;text-align:left;font-size:12px}small{color:#666}.pre{white-space:pre-wrap}';

/** Wrap plain text (a letter) in a printable page. */
export function textToHTML(title: string, text: string) {
  return `<html><head><meta charset="utf-8"><style>${PDF_CSS}</style></head><body><div class="pre">${esc(text)}</div><p><small>${esc(title)} · made with Super Health</small></p></body></html>`;
}

export { esc as escapeHTML };

/** Make a PDF on the phone and open the share sheet (save to Files, AirDrop, email, print). */
export async function savePDF(html: string, name: string) {
  if (Platform.OS === 'web') return Print.printAsync({ html });
  const { uri } = await Print.printToFileAsync({ html });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: name, UTI: 'com.adobe.pdf' });
}
