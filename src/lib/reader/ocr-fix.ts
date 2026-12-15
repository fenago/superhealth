/**
 * Undo the usual text-recognition slips in numbers before the rules read a scan or photo: a number
 * printed "l3l", "5OO", "O9/01/2026", "76S4321" or "4,1" is 131, 500, 09/01/2026, 7654321, 4.1.
 * Only tokens made of digits and look-alikes change; words ("Gluc0se", "TW1CE", "A1c", "B12") are left alone.
 * Pure; tested by scripts/reader-check-selftest.ts.
 */
const SWAP: Record<string, string> = { O: '0', o: '0', I: '1', l: '1', '|': '1', S: '5' };

/** One token: digits with a few look-alike letters (at most one more look-alike than real digits). */
export function fixDigitToken(tok: string): string {
  const m = /^([<>(\[]?)([0-9OoIlS|.,/-]+)([)\]:;]?)$/.exec(tok);
  if (!m) return tok;
  const core = m[2];
  const digits = (core.match(/\d/g) ?? []).length;
  const swaps = (core.match(/[OoIlS|]/g) ?? []).length;
  if (!digits || swaps > digits + 1) return tok;
  let t = core.replace(/[OoIlS|]/g, (c) => SWAP[c] ?? c);
  // "4,1" is 4.1; "1,200" is 1200.
  if (/^\d+,\d{3}$/.test(t)) t = t.replace(',', '');
  else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
  return `${m[1]}${t}${m[3]}`;
}

/** Fix the number tokens of a text, keeping its spacing and lines. */
export function fixOcrDigits(text: string): string {
  return String(text ?? '')
    .split(/(\s+)/)
    .map((t) => (/\S/.test(t) ? fixDigitToken(t) : t))
    .join('');
}

/** Letters a scan turned into digits inside a word: "METF0RMIN" → "METFORMIN", "TW1CE" → "TWICE". Not "B12", "A1c", "D3". */
export function fixWordLetters(word: string): string {
  return word.replace(/[A-Za-z0-9]+/g, (w) => {
    const letters = (w.match(/[A-Za-z]/g) ?? []).length;
    const digits = w.length - letters;
    if (!digits || letters < 3 || letters <= digits * 2) return w;
    const up = w === w.toUpperCase();
    return w.replace(/[015]/g, (d) => (d === '0' ? (up ? 'O' : 'o') : d === '1' ? (up ? 'I' : 'i') : up ? 'S' : 's'));
  });
}
