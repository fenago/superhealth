import { inflateSync, strFromU8, unzipSync } from 'fflate';

/**
 * Text out of a document, on the phone (nothing is uploaded). Used by the lab report importer.
 *
 * - Word (.docx): a zip of XML. We read word/document.xml and keep paragraph, tab, line-break and
 *   table-cell boundaries so a results table stays one test per line.
 * - PDF: a small text-layer reader. It inflates FlateDecode streams (and object streams), follows
 *   the page tree, decodes fonts through their ToUnicode maps, and lays text out line by line
 *   from the text-positioning operators. It does not do OCR: a scanned PDF has no text layer
 *   (pdfText throws DocTextError 'no-text'). For big files read page by page with pdfOpen and
 *   pdfPageText, and send pages that come back empty to OCR (ocrPdfPages in ocr.ts).
 * - Big text files: splitUtf8Lines cuts pieces read from disk at line ends.
 *
 * Pure TypeScript plus fflate (pure JS), so it runs the same in Hermes, on web and in tests.
 */
export class DocTextError extends Error {
  constructor(public code: 'no-text' | 'encrypted' | 'unreadable' | 'unsupported') {
    super(code);
  }
}

/* ---------------------------------- Word ---------------------------------- */

const XML_ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (XML_ENT[e] ?? m),
  );

export function docxText(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' });
  } catch {
    throw new DocTextError('unreadable');
  }
  const doc = files['word/document.xml'];
  if (!doc) throw new DocTextError('unsupported');
  const xml = strFromU8(doc);
  let out = '';
  let inText = false;
  let cell = 0;
  const re = /<(\/?)([\w:]+)[^>]*?(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[4] !== undefined) {
      if (inText) out += unXml(m[4]);
      continue;
    }
    const close = m[1] === '/';
    const tag = m[2];
    const selfClose = m[3] === '/';
    if (tag === 'w:t') inText = !close && !selfClose;
    else if (tag === 'w:tab' && !close) out += '\t';
    else if ((tag === 'w:br' || tag === 'w:cr') && !close) out += '\n';
    else if (tag === 'w:tc' && !selfClose) {
      cell += close ? -1 : 1;
      if (close) out += '\t';
    } else if (tag === 'w:p' && close) out += cell > 0 ? ' ' : '\n';
    else if (tag === 'w:tr' && close) out += '\n';
  }
  return tidy(out);
}

/* ----------------------------------- PDF ---------------------------------- */

const latin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 8192)));
  return s;
};

type Obj = { dict: string; stream?: Uint8Array };
type CMap = { bytes: number; map: Map<number, string> };

/** The value of `/key` at the top level of a dictionary string (or null). Skips nested dicts, arrays and strings. */
function dictGet(dict: string, key: string): string | null {
  let depth = 0;
  for (let i = 0; i < dict.length; i++) {
    const ch = dict[i];
    if (ch === '(') {
      i = skipLiteral(dict, i);
      continue;
    }
    if (ch === '<' && dict[i + 1] === '<') {
      depth++;
      i++;
      continue;
    }
    if (ch === '>' && dict[i + 1] === '>') {
      depth--;
      i++;
      continue;
    }
    if (ch === '[') {
      depth++;
      continue;
    }
    if (ch === ']') {
      depth--;
      continue;
    }
    if (ch === '/' && depth === 1 && dict.startsWith(key, i + 1) && /[\s/<[(\]>]/.test(dict[i + 1 + key.length] ?? ' ')) {
      return readValue(dict, i + 1 + key.length);
    }
  }
  return null;
}

function skipLiteral(s: string, i: number): number {
  let d = 0;
  for (; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '(') d++;
    else if (s[i] === ')' && --d === 0) return i;
  }
  return i;
}

function readValue(s: string, i: number): string {
  while (i < s.length && /\s/.test(s[i])) i++;
  const start = i;
  if (s.startsWith('<<', i)) {
    let d = 0;
    for (; i < s.length; i++) {
      if (s[i] === '(') i = skipLiteral(s, i);
      else if (s.startsWith('<<', i)) {
        d++;
        i++;
      } else if (s.startsWith('>>', i)) {
        d--;
        i++;
        if (d === 0) return s.slice(start, i + 1);
      }
    }
    return s.slice(start);
  }
  if (s[i] === '[') {
    let d = 0;
    for (; i < s.length; i++) {
      if (s[i] === '(') i = skipLiteral(s, i);
      else if (s[i] === '[') d++;
      else if (s[i] === ']' && --d === 0) return s.slice(start, i + 1);
    }
    return s.slice(start);
  }
  const ref = /^(\d+)\s+(\d+)\s+R\b/.exec(s.slice(i, i + 40));
  if (ref) return ref[0];
  const tok = /^\/?[^\s/<>[\]()]*/.exec(s.slice(i))?.[0] ?? '';
  return tok;
}

const refNum = (v: string | null) => {
  const m = v ? /^(\d+)\s+\d+\s+R/.exec(v.trim()) : null;
  return m ? Number(m[1]) : null;
};
const refList = (v: string | null) => (v ? [...v.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1])) : []);

class Pdf {
  objs = new Map<number, Obj>();
  /** Parsed ToUnicode maps by font object number: fonts are shared by many pages, page content is not kept. */
  cmaps = new Map<number, CMap | null>();
  encrypted = false;

  constructor(bytes: Uint8Array) {
    // Works on the bytes, never on a whole-file string: a 100 MB scan would otherwise cost a 100 MB
    // string (and a slow build of it in Hermes) just to find a few thousand small dictionaries.
    const n = bytes.length;
    const tail = latin1(bytes.subarray(Math.max(0, n - 4096)));
    if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(tail)) this.encrypted = true;
    for (let t = find(bytes, TRAILER, 0); t >= 0 && !this.encrypted; t = find(bytes, TRAILER, t + 1))
      if (/^trailer[\s\S]{0,400}\/Encrypt/.test(latin1(bytes.subarray(t, t + 7 + 400 + 8)))) this.encrypted = true;
    let from = 0;
    for (;;) {
      const h = objHeader(bytes, from);
      if (!h) break;
      const start = h.after;
      const end = find(bytes, ENDOBJ, start);
      if (end < 0) break;
      const si = streamStart(bytes, start, end);
      if (si >= 0 && find(bytes, DICT_OPEN, start, si) >= 0) {
        const dataStart = si + (bytes[si + 6] === 13 ? 8 : 7);
        let dataEnd = findBack(bytes, ENDSTREAM, end, dataStart);
        if (dataEnd < dataStart) dataEnd = end;
        while (dataEnd > dataStart && (bytes[dataEnd - 1] === 10 || bytes[dataEnd - 1] === 13)) dataEnd--;
        this.objs.set(h.num, { dict: latin1(bytes.subarray(start, si)), stream: bytes.subarray(dataStart, dataEnd) });
      } else this.objs.set(h.num, { dict: latin1(bytes.subarray(start, end)) });
      from = end;
    }
    for (const [, o] of this.objs) if (/\/Type\s*\/XRef\b/.test(o.dict) && /\/Encrypt\b/.test(o.dict)) this.encrypted = true;
    // Objects packed inside object streams (PDF 1.5+): fonts and page dicts often live there.
    for (const [, o] of [...this.objs]) {
      if (!o.stream || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
      const data = this.decode(o);
      if (!data) continue;
      const txt = latin1(data);
      const n = Number(dictGet(o.dict, 'N') ?? 0);
      const first = Number(dictGet(o.dict, 'First') ?? 0);
      const head = txt.slice(0, first).trim().split(/\s+/).map(Number);
      for (let k = 0; k < n; k++) {
        const num = head[2 * k];
        const off = head[2 * k + 1];
        const next = k + 1 < n ? head[2 * k + 3] : txt.length - first;
        if (!this.objs.has(num)) this.objs.set(num, { dict: txt.slice(first + off, first + next) });
      }
    }
  }

  get(v: string | null): string | null {
    if (!v) return null;
    const n = refNum(v);
    return n == null ? v : (this.objs.get(n)?.dict ?? null);
  }

  decode(o: Obj): Uint8Array | null {
    if (!o.stream) return null;
    const filter = dictGet(o.dict, 'Filter') ?? '';
    if (!filter) return o.stream;
    if (!/^\[?\s*\/FlateDecode\s*\]?$/.test(filter.trim())) return null;
    try {
      // Skip the 2-byte zlib header and inflate the raw data: tolerant of a missing checksum.
      return inflateSync(o.stream.subarray(2));
    } catch {
      return null;
    }
  }

  /** A stream's data, inflated. Not cached: page content is read once and dropped. */
  stream(num: number | null): Uint8Array | null {
    if (num == null) return null;
    const o = this.objs.get(num);
    return o ? this.decode(o) : null;
  }

  pages(): number[] {
    const out: number[] = [];
    const seen = new Set<number>();
    const walk = (num: number | null, depth: number) => {
      if (num == null || seen.has(num) || depth > 30) return;
      seen.add(num);
      const d = this.objs.get(num)?.dict ?? '';
      if (/\/Type\s*\/Pages\b/.test(d)) for (const k of refList(dictGet(d, 'Kids'))) walk(k, depth + 1);
      else if (/\/Type\s*\/Page\b/.test(d)) out.push(num);
    };
    let cat: Obj | undefined;
    for (const [, o] of this.objs)
      if (/\/Type\s*\/Catalog\b/.test(o.dict)) {
        cat = o;
        break;
      }
    if (cat) walk(refNum(dictGet(cat.dict, 'Pages')), 0);
    if (!out.length) for (const [n, o] of this.objs) if (/\/Type\s*\/Page\b/.test(o.dict)) out.push(n);
    return out;
  }

  /** The page's fonts: resource name → ToUnicode map (or null when the font has none). */
  fonts(pageNum: number): Map<string, CMap | null> {
    let d = this.objs.get(pageNum)?.dict ?? '';
    let res: string | null = null;
    for (let i = 0; i < 20 && d && !res; i++) {
      res = this.get(dictGet(d, 'Resources'));
      if (!res) d = this.get(dictGet(d, 'Parent')) ?? '';
    }
    const out = new Map<string, CMap | null>();
    const fontDict = res ? this.get(dictGet(res, 'Font')) : null;
    if (!fontDict) return out;
    for (const m of fontDict.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
      const fnum = Number(m[2]);
      if (!this.cmaps.has(fnum)) {
        const f = this.objs.get(fnum)?.dict ?? '';
        const tu = this.stream(refNum(dictGet(f, 'ToUnicode')));
        this.cmaps.set(fnum, tu ? parseCMap(latin1(tu)) : null);
      }
      out.set(m[1], this.cmaps.get(fnum)!);
    }
    return out;
  }

  contents(pageNum: number): Uint8Array[] {
    const d = this.objs.get(pageNum)?.dict ?? '';
    const v = dictGet(d, 'Contents');
    if (!v) return [];
    let refs = v.trim().startsWith('[') ? refList(v) : [refNum(v)].filter((x): x is number => x != null);
    // A Contents ref can point at an array object.
    if (refs.length === 1 && !this.objs.get(refs[0])?.stream) refs = refList(this.objs.get(refs[0])?.dict ?? '');
    return refs.map((r) => this.stream(r)).filter((x): x is Uint8Array => !!x);
  }
}

const ascii = (w: string) => {
  const b = new Uint8Array(w.length);
  for (let i = 0; i < w.length; i++) b[i] = w.charCodeAt(i);
  return b;
};
const TRAILER = ascii('trailer');
const ENDOBJ = ascii('endobj');
const ENDSTREAM = ascii('endstream');
const STREAM = ascii('stream');
const OBJ = ascii('obj');
const DICT_OPEN = ascii('<<');

/** First index >= from (and < limit) where `pat` starts, or -1. */
function find(b: Uint8Array, pat: Uint8Array, from: number, limit = b.length): number {
  const first = pat[0];
  const last = Math.min(limit, b.length - pat.length + 1);
  for (let i = b.indexOf(first, from); i >= 0 && i < last; i = b.indexOf(first, i + 1)) {
    let k = 1;
    while (k < pat.length && b[i + k] === pat[k]) k++;
    if (k === pat.length) return i;
  }
  return -1;
}

/** Last index <= from (and >= floor) where `pat` starts, or -1. */
function findBack(b: Uint8Array, pat: Uint8Array, from: number, floor: number): number {
  for (let i = Math.min(from, b.length - pat.length); i >= floor; i--) {
    if (b[i] !== pat[0]) continue;
    let k = 1;
    while (k < pat.length && b[i + k] === pat[k]) k++;
    if (k === pat.length) return i;
  }
  return -1;
}

/** JS \s within Latin-1 (what the old regex reader matched). */
const isWs = (c: number) => c === 32 || (c >= 9 && c <= 13) || c === 160;
const isDigit = (c: number) => c >= 48 && c <= 57;
const isWord = (c: number) => isDigit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

/** The next "12 0 obj" header at or after `from`: its object number and where its body starts. */
function objHeader(b: Uint8Array, from: number): { num: number; after: number } | null {
  for (let k = find(b, OBJ, from); k >= 0; k = find(b, OBJ, k + 1)) {
    if (k + 3 < b.length && isWord(b[k + 3])) continue;
    let i = k - 1;
    const ws1 = i;
    while (i >= from && isWs(b[i])) i--;
    if (i === ws1) continue;
    const g = i;
    while (i >= from && isDigit(b[i])) i--;
    if (i === g) continue;
    const ws2 = i;
    while (i >= from && isWs(b[i])) i--;
    if (i === ws2) continue;
    const e = i;
    while (i >= from && isDigit(b[i])) i--;
    if (i === e) continue;
    let num = 0;
    for (let j = i + 1; j <= e; j++) num = num * 10 + (b[j] - 48);
    return { num, after: k + 3 };
  }
  return null;
}

/** Index of the "stream" keyword (followed by a line end, not part of "endstream") in [start, end), or -1. */
function streamStart(b: Uint8Array, start: number, end: number): number {
  for (let i = find(b, STREAM, start, end); i >= 0; i = find(b, STREAM, i + 1, end)) {
    if (i > 0 && isWord(b[i - 1])) continue;
    const after = b[i + 6];
    if (after === 10 || (after === 13 && b[i + 7] === 10)) return i;
  }
  return -1;
}

/** Hex digits to bytes, skipping anything else; an odd last digit is padded with 0 (PDF rule). */
function hexBytes(h: string): number[] {
  const out: number[] = [];
  let hi = -1;
  for (let i = 0; i < h.length; i++) {
    const c = h.charCodeAt(i);
    const v = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1;
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else {
      out.push(hi * 16 + v);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi * 16);
  return out;
}
const utf16 = (h: string) => {
  const b = hexBytes(h);
  const units: number[] = [];
  for (let i = 0; i + 1 < b.length; i += 2) units.push((b[i] << 8) | b[i + 1]);
  if (b.length === 1) units.push(b[0]);
  return String.fromCharCode(...units);
};
const hexNum = (h: string) => parseInt(h.replace(/[^0-9a-f]/gi, '') || '0', 16);

function parseCMap(s: string): CMap {
  const map = new Map<number, string>();
  const cs = /begincodespacerange\s*<([0-9a-f\s]+)>/i.exec(s);
  const bytes = cs ? Math.max(1, Math.ceil(cs[1].replace(/\s/g, '').length / 2)) : 2;
  for (const block of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const m of block[1].matchAll(/<([0-9a-f\s]+)>\s*<([0-9a-f\s]*)>/gi)) map.set(hexNum(m[1]), utf16(m[2]));
  for (const block of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-f\s]+)>\s*<([0-9a-f\s]+)>\s*(<[0-9a-f\s]*>|\[[^\]]*\])/gi)) {
      const lo = hexNum(m[1]);
      const hi = Math.min(hexNum(m[2]), lo + 65535);
      if (m[3].startsWith('[')) {
        const items = [...m[3].matchAll(/<([0-9a-f\s]*)>/gi)].map((x) => utf16(x[1]));
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, items[c - lo]);
      } else {
        const base = utf16(m[3].slice(1, -1));
        const last = base.charCodeAt(base.length - 1);
        for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return { bytes, map };
}

type Tok = { t: 'num'; v: number } | { t: 'str'; v: number[] } | { t: 'name'; v: string } | { t: 'arr'; v: Tok[] } | { t: 'op'; v: string };

/** Lay out one content stream as text lines. */
function pageText(src: string, fonts: Map<string, CMap | null>): string {
  // Pieces plus the last character written: checking the end of a growing string (endsWith, a /\s$/
  // test, out[out.length - 1]) flattens and rescans it in JS engines, which made dense pages quadratic.
  const parts: string[] = [];
  let last = '';
  const add = (s: string) => {
    if (s) {
      parts.push(s);
      last = s[s.length - 1];
    }
  };
  let font: CMap | null | undefined;
  let size = 12;
  let lastY: number | null = null;
  const stack: Tok[] = [];
  const arrays: Tok[][] = [];
  const push = (x: Tok) => (arrays.length ? arrays[arrays.length - 1].push(x) : stack.push(x));
  const nl = () => {
    if (last && last !== '\n') add('\n');
  };
  const sp = () => {
    if (last && !/\s/.test(last)) add(' ');
  };
  const show = (bytes: number[]) => {
    if (font) {
      for (let i = 0; i < bytes.length; i += font.bytes) {
        let code = 0;
        for (let k = 0; k < font.bytes; k++) code = (code << 8) | (bytes[i + k] ?? 0);
        add(font.map.get(code) ?? '');
      }
    } else if (font === null) {
      // No ToUnicode map: single-byte fonts are usually close to Latin-1; two-byte CID fonts can't be read.
      add(String.fromCharCode(...bytes.filter((b) => b >= 32)));
    } else add(String.fromCharCode(...bytes.filter((b) => b >= 32)));
  };
  const n = src.length;
  let i = 0;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '%') {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }
    if (ch === '(') {
      const bytes: number[] = [];
      let d = 1;
      i++;
      while (i < n && d > 0) {
        const c = src[i];
        if (c === '\\') {
          const e = src[i + 1];
          i += 2;
          if (e === 'n') bytes.push(10);
          else if (e === 'r') bytes.push(13);
          else if (e === 't') bytes.push(9);
          else if (e === 'b') bytes.push(8);
          else if (e === 'f') bytes.push(12);
          else if (e === '\r' || e === '\n') {
            if (e === '\r' && src[i] === '\n') i++;
          } else if (e >= '0' && e <= '7') {
            let oct = e;
            while (oct.length < 3 && src[i] >= '0' && src[i] <= '7') oct += src[i++];
            bytes.push(parseInt(oct, 8) & 255);
          } else if (e !== undefined) bytes.push(e.charCodeAt(0));
          continue;
        }
        if (c === '(') d++;
        else if (c === ')' && --d === 0) {
          i++;
          break;
        }
        bytes.push(c.charCodeAt(0));
        i++;
      }
      push({ t: 'str', v: bytes });
      continue;
    }
    if (ch === '<' && src[i + 1] !== '<') {
      const end = src.indexOf('>', i);
      push({ t: 'str', v: hexBytes(src.slice(i + 1, end < 0 ? n : end)) });
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (ch === '<' || ch === '>') {
      // Inline dictionaries (marked content properties): skip the brackets, keep going.
      i += src[i + 1] === ch ? 2 : 1;
      continue;
    }
    if (ch === '[') {
      arrays.push([]);
      i++;
      continue;
    }
    if (ch === ']') {
      const a = arrays.pop() ?? [];
      push({ t: 'arr', v: a });
      i++;
      continue;
    }
    if (ch === '/') {
      let j = i + 1;
      while (j < n && !/[\s/<>[\]()%{}]/.test(src[j])) j++;
      push({ t: 'name', v: src.slice(i + 1, j) });
      i = j;
      continue;
    }
    const num = /^[+-]?(\d+\.?\d*|\.\d+)/.exec(src.slice(i, i + 32));
    if (num) {
      push({ t: 'num', v: parseFloat(num[0]) });
      i += num[0].length;
      continue;
    }
    let j = i;
    while (j < n && !/[\s/<>[\]()%{}]/.test(src[j])) j++;
    if (j === i) j = i + 1;
    const op = src.slice(i, j);
    i = j;
    const nums = stack.filter((x): x is { t: 'num'; v: number } => x.t === 'num').map((x) => x.v);
    switch (op) {
      case 'Tf': {
        const nm = stack.find((x) => x.t === 'name') as { v: string } | undefined;
        font = nm ? fonts.get(nm.v) : undefined;
        if (nums.length && nums[nums.length - 1] > 0) size = nums[nums.length - 1];
        break;
      }
      case 'Tj':
        for (const x of stack) if (x.t === 'str') show(x.v);
        break;
      case "'":
      case '"':
        nl();
        for (const x of stack) if (x.t === 'str') show(x.v);
        break;
      case 'TJ':
        for (const x of stack)
          if (x.t === 'arr')
            for (const y of x.v) {
              if (y.t === 'str') show(y.v);
              else if (y.t === 'num' && y.v < -200) sp();
            }
        break;
      case 'Td':
      case 'TD':
        // A new line when it moves down; a space only for a jump wider than a few letters (glyph runs
        // like "T" + "est" are positioned with small moves and must stay one word).
        if (nums.length >= 2 && Math.abs(nums[nums.length - 1]) > 0.5) nl();
        else if (nums.length >= 2 && Math.abs(nums[nums.length - 2]) > size * 3) sp();
        break;
      case 'Tm': {
        const y = nums.length >= 6 ? nums[5] : null;
        if (y != null && lastY != null && Math.abs(y - lastY) > 1) nl();
        else sp();
        lastY = y;
        break;
      }
      case 'T*':
        nl();
        break;
      case 'ET':
        sp();
        break;
      case 'BI': {
        // Inline image: skip its data up to EI.
        const ei = src.indexOf('EI', i);
        i = ei < 0 ? n : ei + 2;
        break;
      }
    }
    stack.length = 0;
  }
  return parts.join('');
}

/**
 * An opened PDF, for reading page by page (bulk import): pdfOpen parses the file's objects and page
 * tree once; pdfPageText reads one page. Between pages the caller can yield to the UI, and pages with
 * no text layer (scanned) come back '' so only those go to OCR (ocrPdfPages in ocr.ts).
 *
 * Memory: the doc keeps the file's bytes and each object's dictionary; a page's content streams are
 * inflated when that page is read and dropped after. Fonts' ToUnicode maps are kept (pages share them).
 */
export type PdfDoc = {
  /** Pages in reading order (the page tree). */
  readonly pageCount: number;
  /** Some text layer on the first few pages (false for a scanned PDF; a mixed PDF can still have empty pages later). */
  readonly hasText: boolean;
  /** Password-protected: pdfPageText throws DocTextError('encrypted'). */
  readonly encrypted: boolean;
};

const PDF_STATE = new WeakMap<PdfDoc, { pdf: Pdf; pages: number[] }>();
/** How many pages pdfOpen looks at for hasText. */
const HAS_TEXT_PAGES = 3;

/** Parse a PDF once. Throws DocTextError('unreadable') when it is not a PDF. Does not throw for an encrypted one: check `encrypted`. */
export function pdfOpen(bytes: Uint8Array): PdfDoc {
  if (latin1(bytes.subarray(0, 1024)).indexOf('%PDF') < 0) throw new DocTextError('unreadable');
  const pdf = new Pdf(bytes);
  const pages = pdf.encrypted ? [] : pdf.pages();
  const doc: PdfDoc = { pageCount: pages.length, hasText: false, encrypted: pdf.encrypted };
  PDF_STATE.set(doc, { pdf, pages });
  let hasText = false;
  for (let i = 0; i < Math.min(HAS_TEXT_PAGES, pages.length) && !hasText; i++) hasText = !pdfPageNeedsOcr(pdfPageText(doc, i));
  (doc as { hasText: boolean }).hasText = hasText;
  return doc;
}

/**
 * The text of one page (0-based index), laid out like pdfText: pdfText is these pages, empty ones
 * left out, joined with '\n'. '' for a page with no text layer. Throws DocTextError('encrypted') for a
 * locked file and RangeError for an index outside 0..pageCount-1.
 */
export function pdfPageText(doc: PdfDoc, index: number): string {
  const st = PDF_STATE.get(doc);
  if (!st) throw new DocTextError('unreadable');
  if (doc.encrypted) throw new DocTextError('encrypted');
  if (!(index >= 0 && index < st.pages.length)) throw new RangeError(`page ${index} of ${st.pages.length}`);
  const num = st.pages[index];
  const fonts = st.pdf.fonts(num);
  return tidy(
    st.pdf
      .contents(num)
      .map((c) => pageText(latin1(c), fonts))
      .join('\n'),
  );
}

/**
 * True when a page's text is too thin to be the page (a scanned page with only a stamped page number
 * or header): send it to OCR. 20 letters or digits, the same bar pdfText uses (40) halved for one page.
 */
export function pdfPageNeedsOcr(text: string): boolean {
  let n = 0;
  for (let i = 0; i < text.length && n < 20; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) n++;
  }
  return n < 20;
}

export function pdfText(bytes: Uint8Array): string {
  const doc = pdfOpen(bytes);
  if (doc.encrypted) throw new DocTextError('encrypted');
  const parts: string[] = [];
  for (let i = 0; i < doc.pageCount; i++) {
    const t = pdfPageText(doc, i);
    if (t) parts.push(t);
  }
  const text = parts.join('\n');
  if ((text.match(/[A-Za-z0-9]/g) ?? []).length < 40) throw new DocTextError('no-text');
  return text;
}

/* ------------------------------- Big text files ------------------------------- */

/**
 * One piece of a big text file, cut at the last line end so no line and no character is split.
 *
 * How the import queue reads a 50 MB .txt without holding it all (expo-file-system v58 FileHandle):
 *
 *   const h = new File(uri).open(FileMode.ReadOnly);
 *   let carry: Uint8Array | undefined;
 *   for (;;) {
 *     const bytes = await h.readBytes(1 << 20);          // 1 MB; fewer at the end, empty when done
 *     const r = splitUtf8Lines(bytes, carry, bytes.length === 0);
 *     carry = r.carry;
 *     if (r.text) await handle(r.text);                  // whole lines only
 *     if (!bytes.length) break;
 *     await new Promise((res) => setTimeout(res, 0));    // let the UI breathe
 *   }
 *   h.close();
 *
 * - `carry` is the unfinished last line; pass it back with the next bytes. With `final` it is decoded too.
 * - A line end (byte 0x0A) never occurs inside a UTF-8 character, so cutting after it is always safe.
 * - A "line" longer than `maxCarry` bytes (no line ends at all) is cut at a character boundary instead.
 * - A UTF-8 byte-order mark at the very start is dropped. \r\n stays as it is (tidy and chunkText handle it).
 * - Invalid bytes decode as U+FFFD, not an error. UTF-16 files are not handled (rare for exports).
 */
export function splitUtf8Lines(
  bytes: Uint8Array,
  carry?: Uint8Array | null,
  final = false,
  maxCarry = 1 << 20,
): { text: string; carry: Uint8Array } {
  let buf = bytes;
  if (carry && carry.length) {
    buf = new Uint8Array(carry.length + bytes.length);
    buf.set(carry, 0);
    buf.set(bytes, carry.length);
  } else if (!carry && buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.subarray(3);
  let cut: number;
  if (final) cut = buf.length;
  else {
    cut = buf.lastIndexOf(10) + 1;
    if (cut === 0 && buf.length > maxCarry) cut = utf8Boundary(buf, buf.length);
  }
  return { text: cut ? utf8(buf.subarray(0, cut)) : '', carry: buf.slice(cut) };
}

/** The largest cut <= end that does not split a UTF-8 character (so bytes [0, cut) decode whole). */
export function utf8Boundary(b: Uint8Array, end: number): number {
  end = Math.max(0, Math.min(end, b.length));
  let j = end - 1;
  // Step back over continuation bytes (10xxxxxx), at most 3, to the character's first byte.
  for (let back = 0; j >= 0 && back < 3 && (b[j] & 0xc0) === 0x80; back++) j--;
  if (j < 0) return end;
  const lead = b[j];
  const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return end - j < need ? j : end;
}

const UTF8 = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
function utf8(b: Uint8Array): string {
  if (UTF8) return UTF8.decode(b);
  try {
    return strFromU8(b);
  } catch {
    return latin1(b);
  }
}

/** Collapse runs of spaces, drop empty lines and control characters. */
function tidy(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[  ]+/g, ' ').replace(/\t+/g, '\t').trim())
    .filter(Boolean)
    .join('\n');
}

/** Which reader a picked file needs, from its name and MIME type. */
export function docKind(name: string, mime?: string | null): 'pdf' | 'docx' | 'doc' | 'other' {
  const n = name.toLowerCase();
  if (mime === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.docx') || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (n.endsWith('.doc') || mime === 'application/msword') return 'doc';
  return 'other';
}

/** Split long text into pieces of at most `max` characters on line breaks, so a small on-phone model can read each one. */
export function chunkText(text: string, max = 4000): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur && cur.length + line.length + 1 > max) {
      out.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + line.slice(0, max);
  }
  if (cur) out.push(cur);
  return out;
}
