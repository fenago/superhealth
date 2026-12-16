/**
 * Undo the usual text-recognition slips in numbers before the rules read a scan or photo: a number
 * printed "l3l", "5OO", "O9/01/2026", "76S4321" or "4,1" is 131, 500, 09/01/2026, 7654321, 4.1.
 * Only tokens made of digits and look-alikes change; words ("Gluc0se", "TW1CE", "A1c", "B12") are left alone.
 * Every OCR page goes through it (ocr-layout.ts ocrText, iPhone and Android alike): Android's ML Kit
 * reads "B1/16/2025", "G-149", "B-40.Ø". Pure; tested by scripts/reader-check-selftest.ts.
 */
const SWAP: Record<string, string> = { O: '0', o: '0', Ø: '0', ø: '0', I: '1', l: '1', '|': '1', S: '5', B: '8', G: '6' };
/** Look-alikes that are also common in words and codes ("B12", "B-12", "IgG"): changed only in a clear number. */
const WEAK = /[BG]/;

/**
 * A date a scan misread with 9 or 8 for 0 ("91/16/2925" for 01/16/2025, "B1/16/2025" → "81/…"):
 * a month or day that can't be, or a year in the 2800s/2900s, gets its 8/9 back as 0. Only m/d/yyyy.
 */
function fixDate(t: string): string {
  const d = /^(\d{2})([/.-])(\d{2})\2(\d{4})$/.exec(t);
  if (!d) return t;
  let [, mm, sep, dd, yy] = d;
  const zero = (x: string, max: number) => (+x > max && /^[89][0-9]$/.test(x) && +`0${x[1]}` >= 1 ? `0${x[1]}` : x);
  mm = zero(mm, 12);
  dd = zero(dd, 31);
  if (/^2[89]\d\d$/.test(yy)) yy = `20${yy.slice(2)}`;
  return `${mm}${sep}${dd}${sep}${yy}`;
}

/**
 * One token: digits with a few look-alike letters (at most one more look-alike than real digits).
 * B→8 and G→6 only in a token that is clearly a number (a date, range or decimal: a separator and at
 * least 3 digits), so "B12", "B-12" and "IgG" stay. `commas: false` keeps "4,1" and "1,200" as written.
 */
export function fixDigitToken(tok: string, o: { commas?: boolean } = {}): string {
  const m = /^([<>(\[]?)([0-9OoØøIlS|BG.,/-]+)([)\]:;]?)$/.exec(tok);
  if (!m) return tok;
  const core = m[2];
  const digits = (core.match(/\d/g) ?? []).length;
  const swaps = (core.match(/[OoØøIlS|BG]/g) ?? []).length;
  if (!digits || swaps > digits + 1) return tok;
  if (WEAK.test(core)) {
    const strong = core.replace(/[OoØøIlS|]/g, '0');
    if (!/[/.-]/.test(core) || (strong.match(/\d/g) ?? []).length < 3 || !/^[0-9BG]/.test(core)) return tok;
  }
  let t = core.replace(/[OoØøIlS|BG]/g, (c) => SWAP[c] ?? c);
  if (o.commas !== false) {
    // "4,1" is 4.1; "1,200" is 1200.
    if (/^\d+,\d{3}$/.test(t)) t = t.replace(',', '');
    else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
  }
  return `${m[1]}${fixDate(t)}${m[3]}`;
}

/** Fix the number tokens of a text, keeping its spacing and lines. Words are never changed. */
export function fixOcrDigits(text: string, o: { commas?: boolean } = {}): string {
  return String(text ?? '')
    .split(/(\s+)/)
    .map((t) => (/\S/.test(t) ? fixDigitToken(t, o) : t))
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
