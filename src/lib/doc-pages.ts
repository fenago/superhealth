/**
 * Pages inside a long document's words (pure; tested by scripts/doc-parts-selftest.ts). Pages are
 * joined with '\f' (import/runner.ts) and each part knows its first and last page (repo/doc-parts.ts),
 * so the viewer (components/document-parts-view.tsx) can say "Page 143 of 1000" and jump to a page.
 */

/** One Text holds at most about this many characters (a giant Text is slow to lay out). */
const BLOCK = 8000;

/** One piece drawn as one Text, with the page it is on (null for plain text without pages). */
export type Block = { text: string; page: number | null };

/** Cut text into blocks of about BLOCK characters, at line ends where there are some. */
function cut(text: string): string[] {
  const out: string[] = [];
  let s = 0;
  while (s < text.length) {
    let e = Math.min(text.length, s + BLOCK);
    if (e < text.length) {
      const nl = text.lastIndexOf('\n', e);
      if (nl > s + BLOCK / 2) e = nl + 1;
    }
    out.push(text.slice(s, e));
    s = e;
  }
  return out;
}

/**
 * Blocks of a piece of text, each knowing its page. Pages are joined with '\f' (import/runner.ts), so a
 * piece that starts on page `firstPage` is on page firstPage + k after its k-th '\f'.
 */
export function pageBlocks(text: string, firstPage: number | null): Block[] {
  if (firstPage == null) return cut(text).map((t) => ({ text: t, page: null }));
  const segs = text.split('\f');
  // A piece that starts right at a page break ("\n\f…") starts on firstPage itself.
  const lead = segs.length > 1 && !segs[0].trim() ? 1 : 0;
  return segs.slice(lead).flatMap((seg, i) => cut(seg.replace(/^\n/, '')).map((t) => ({ text: t, page: firstPage + i })));
}

/** Pages before character `at` of a piece (its '\f' count, less a page break at its very start). */
export const pagesBefore = (text: string, at: number) => {
  let n = 0;
  for (let i = text.indexOf('\f'); i >= 0 && i < at; i = text.indexOf('\f', i + 1)) n++;
  return text.length && /^\s*\f/.test(text) && text.indexOf('\f') < at ? n - 1 : n;
};

/** The part to open for page `page` (or the nearest one). */
export const partForPage = (parts: { pageFrom: number | null; pageTo: number | null }[], page: number) => {
  let best = 0;
  for (let i = 0; i < parts.length; i++) if ((parts[i].pageFrom ?? Infinity) <= page) best = i;
  return best;
};
