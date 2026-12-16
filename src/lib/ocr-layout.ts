/**
 * OCR boxes back into lines of text (pure; tested in scripts/ocr-selftest.ts).
 *
 * The phone's text recognition (modules/lab-ocr) returns pieces of text with their boxes. A lab
 * report is a table, so pieces at the same height are one row, read left to right. A Labcorp row
 * ("WBC | 01 | 6.2 | 5.9 10/16/2020 | x10E3/uL | 3.4-10.8") is written the way the PDF reader writes
 * it (name, then lab code, then the values on their own line), so the same Labcorp reader works on
 * a scanned report as on a real PDF.
 */
import { fixOcrDigits } from '@/lib/reader/ocr-fix';

export type OcrBox = { text: string; x: number; y: number; w: number; h: number };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** Group boxes into rows (same height on the page), each row left to right. */
export function ocrRows(items: OcrBox[]): OcrBox[][] {
  const boxes = items.filter((b) => b.text.trim() && b.h > 0);
  if (!boxes.length) return [];
  const mh = median(boxes.map((b) => b.h)) || 0.01;
  const rows: { cy: number; items: OcrBox[] }[] = [];
  for (const b of [...boxes].sort((p, q) => p.y + p.h / 2 - (q.y + q.h / 2))) {
    const cy = b.y + b.h / 2;
    const row = rows.find((r) => Math.abs(r.cy - cy) < mh * 0.5);
    if (row) {
      row.items.push(b);
      row.cy = row.items.reduce((s, x) => s + x.y + x.h / 2, 0) / row.items.length;
    } else rows.push({ cy, items: [b] });
  }
  return rows.sort((a, b) => a.cy - b.cy).map((r) => r.items.sort((a, b) => a.x - b.x));
}

// Letters OCR mixes up with look-alikes from other alphabets, and unit misreads seen on lab reports.
const LOOKALIKE: Record<string, string> = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', '×': 'x', '‐': '-', '–': '-', '—': '-' };
/** Fix OCR look-alikes in one piece of text (only inside words that also have Latin letters or digits). */
export function ocrClean(s: string): string {
  return s
    .split(' ')
    .map((w) => (/[A-Za-z0-9]/.test(w) ? w.replace(/[АВЕКМНОРСТХаеорсх×‐–—]/g, (ch) => LOOKALIKE[ch] ?? ch) : w))
    .join(' ')
    .replace(/\bu[lI1]U\/mL\b/g, 'uIU/mL')
    .replace(/\bm[lI1]U\/mL\b/g, 'mIU/mL')
    .replace(/\bx\s?10E(\d)/g, 'x10E$1')
    // Labcorp's small raised lab code "01" often reads as "°1" or "º1", glued to the name.
    .replace(/\s?[°º]\s?1\b/g, ' 01')
    .replace(/^pHa$/, 'pH 01')
    .replace(/(^|\s)\/[Il]?pf\b/, '$1/lpf')
    // A bullet then a name with its lab code run into it: "• RBCO1" → "• RBC 01".
    .replace(/^(•\s*[A-Za-z][\w ,()-]*?[A-Za-z)])\s?[O0]1$/, '$1 01');
}

const VALUE_START = /^[<>]?\s*-?\d|^(negative|positive|not detected|detected|none seen|see below|reactive|non[- ]?reactive|nonreactive|clear|yellow|amber)\b/i;

/**
 * The page as text, one line per row; a table row's test name goes on its own line (as in a PDF).
 * Each line starts with spaces for its left edge (one per 2% of the page width): readers that care
 * (Quest panels) use it, and the others trim it.
 */
export function ocrText(pages: OcrBox[][]): string {
  const out: string[] = [];
  const ind = (b: OcrBox | undefined) => ' '.repeat(Math.max(0, Math.round((b?.x ?? 0) * 50)));
  for (const page of pages) {
    for (const row of ocrRows(page)) {
      // Number slips ("B1/16/2025", "G-149", "40.Ø") are undone here, for every page on both platforms;
      // words are never changed, and commas stay as printed (reader/ocr-fix.ts).
      const texts = row.map((b) => fixOcrDigits(ocrClean(b.text.replace(/\s+/g, ' ').trim()), { commas: false }));
      const first = row[0];
      // The name and its lab code read as one piece ("WBC 01"): split them the same way.
      const m = row.length > 1 && first.x + first.w < 0.45 ? texts[0].match(/^(.*\S)\s+(\d{2})$/) : null;
      if (m && VALUE_START.test(texts[1])) {
        out.push(ind(first) + m[1], ind(first) + m[2], ind(row[1]) + texts.slice(1).join(' '));
        continue;
      }
      // A name in the Test column (left third) followed by a lab code or a result: split like the PDF.
      if (row.length > 1 && first.x + first.w < 0.4 && !/:\s*$/.test(texts[0]) && (/^\d{2}$/.test(texts[1]) || VALUE_START.test(texts[1]))) {
        out.push(ind(first) + texts[0]);
        let i = 1;
        if (/^\d{2}$/.test(texts[1]) && row.length > 2) out.push(ind(row[i]) + texts[i++]);
        out.push(ind(row[i]) + texts.slice(i).join(' '));
        continue;
      }
      out.push(ind(first) + texts.join(' '));
    }
  }
  return out.join('\n');
}
