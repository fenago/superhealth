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

/**
 * How the page's lines slope in a photo: a tilt (s0) plus, for a phone held at an angle, lines that fan out
 * from top to bottom (s1). Lines are read as y - (s0 + s1·(y - 0.5))·x, with the pair that makes box centers
 * pile up most tightly into lines (a projection profile). [0, 0] for a straight page or too few boxes.
 * Measured on synthetic lab photos (scripts/lab-photo-bench-selftest.ts): without it, a 2-3° tilt puts each
 * result on the next test's line.
 */
export function ocrSlope(boxes: OcrBox[], mh: number): [number, number] {
  if (boxes.length < 8) return [0, 0];
  const bin = Math.max(mh / 2, 0.002);
  const cx = boxes.map((b) => b.x + b.w / 2);
  const cy = boxes.map((b) => b.y + b.h / 2);
  const counts = new Map<number, number>();
  const score = (s0: number, s1: number) => {
    counts.clear();
    for (let i = 0; i < boxes.length; i++) {
      const k = Math.round((cy[i] - (s0 + s1 * (cy[i] - 0.5)) * cx[i]) / bin);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let sum = 0;
    for (const n of counts.values()) sum += n * n;
    return sum;
  };
  const flat = score(0, 0);
  let best: [number, number] = [0, 0];
  let bestScore = flat;
  // A table's evenly spaced rows also line up at a wrong slope (one row per column). A tilted wide line's box is
  // taller by about width x tilt, so the boxes' own shapes bound the tilt: search only up to that (plus a margin).
  const short = median(boxes.filter((b) => b.w < 0.06).map((b) => b.h)) || mh;
  const wide = boxes.filter((b) => b.w >= 0.12);
  const tilt = wide.length >= 3 ? median(wide.map((b) => Math.max(0, b.h - short) / b.w)) : 0.2;
  const lim = Math.min(0.2, tilt + 0.025);
  // Coarse, then fine around the best.
  for (let s0 = -lim; s0 <= lim + 1e-9; s0 += 0.008)
    for (let s1 = -0.24; s1 <= 0.2401; s1 += 0.04) {
      const v = score(s0, s1);
      if (v > bestScore) {
        best = [s0, s1];
        bestScore = v;
      }
    }
  const [c0, c1] = best;
  for (let s0 = c0 - 0.008; s0 <= c0 + 0.0081; s0 += 0.002)
    for (let s1 = c1 - 0.04; s1 <= c1 + 0.0401; s1 += 0.01) {
      const v = score(s0, s1);
      if (v > bestScore) {
        best = [s0, s1];
        bestScore = v;
      }
    }
  // Only when clearly better than reading it flat (a straight page stays exactly as before).
  return bestScore > flat * 1.15 ? best : [0, 0];
}

/** Group boxes into rows (same height on the page, after undoing a tilt), each row left to right. */
export function ocrRows(items: OcrBox[]): OcrBox[][] {
  const boxes = items.filter((b) => b.text.trim() && b.h > 0);
  if (!boxes.length) return [];
  const mh = median(boxes.map((b) => b.h)) || 0.01;
  const [s0, s1] = ocrSlope(boxes, mh);
  const yOf = (b: OcrBox) => b.y + b.h / 2 - (s0 + s1 * (b.y + b.h / 2 - 0.5)) * (b.x + b.w / 2);
  const rows: { cy: number; items: OcrBox[] }[] = [];
  for (const b of [...boxes].sort((p, q) => yOf(p) - yOf(q))) {
    const cy = yOf(b);
    const row = rows.find((r) => Math.abs(r.cy - cy) < mh * 0.5);
    if (row) {
      row.items.push(b);
      row.cy = row.items.reduce((s, x) => s + yOf(x), 0) / row.items.length;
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
    // Stray accented letters Vision sometimes adds after a number or unit ("20-32ł", "mg/dłął"); measured on
    // synthetic lab photos (scripts/lab-photo-bench-selftest.ts). Only glued to a token with a digit or a slash.
    .replace(/([\d/][A-Za-z]?)[ąćęłńśźżĄĆĘŁŃŚŹŻ]+(?=\s|$)/g, (_m, pre: string) => (pre.endsWith('d') ? `${pre}L` : pre))
    .replace(/\b([mnpu]?g)\/[ao]L\b/g, '$1/dL')
    .replace(/\bmmo[IlV1|]\/L\b/g, 'mmol/L')
    .replace(/\bTU\/L\b/g, 'IU/L')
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
