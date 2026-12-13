import { inflateSync, strFromU8, unzipSync } from 'fflate';

/**
 * Text out of a document, on the phone (nothing is uploaded). Used by the lab report importer.
 *
 * - Word (.docx): a zip of XML. We read word/document.xml and keep paragraph, tab, line-break and
 *   table-cell boundaries so a results table stays one test per line.
 * - PDF: a small text-layer reader. It inflates FlateDecode streams (and object streams), follows
 *   the page tree, decodes fonts through their ToUnicode maps, and lays text out line by line
 *   from the text-positioning operators. It does not do OCR: a scanned PDF has no text layer, and
 *   the caller asks the person for screenshots instead (DocTextError 'no-text').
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
  decoded = new Map<number, Uint8Array | null>();

  constructor(private bytes: Uint8Array) {
    const s = latin1(bytes);
    if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(s.slice(-4096)) || /trailer[\s\S]{0,400}\/Encrypt/.test(s)) throw new DocTextError('encrypted');
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const num = Number(m[1]);
      const start = m.index + m[0].length;
      const end = s.indexOf('endobj', start);
      if (end < 0) break;
      const body = s.slice(start, end);
      const si = body.search(/\bstream\r?\n/);
      if (si >= 0 && body.slice(0, si).includes('<<')) {
        const dataStart = start + si + (body[si + 6] === '\r' ? 8 : 7);
        let dataEnd = s.lastIndexOf('endstream', end);
        if (dataEnd < dataStart) dataEnd = end;
        while (dataEnd > dataStart && (s[dataEnd - 1] === '\n' || s[dataEnd - 1] === '\r')) dataEnd--;
        this.objs.set(num, { dict: body.slice(0, si), stream: bytes.subarray(dataStart, dataEnd) });
      } else this.objs.set(num, { dict: body });
      re.lastIndex = end;
    }
    for (const [, o] of this.objs) if (/\/Type\s*\/XRef\b/.test(o.dict) && /\/Encrypt\b/.test(o.dict)) throw new DocTextError('encrypted');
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

  stream(num: number | null): Uint8Array | null {
    if (num == null) return null;
    if (this.decoded.has(num)) return this.decoded.get(num)!;
    const o = this.objs.get(num);
    const d = o ? this.decode(o) : null;
    this.decoded.set(num, d);
    return d;
  }

  pages(): string[] {
    const out: string[] = [];
    const seen = new Set<number>();
    const walk = (num: number | null, depth: number) => {
      if (num == null || seen.has(num) || depth > 30) return;
      seen.add(num);
      const d = this.objs.get(num)?.dict ?? '';
      if (/\/Type\s*\/Pages\b/.test(d)) for (const k of refList(dictGet(d, 'Kids'))) walk(k, depth + 1);
      else if (/\/Type\s*\/Page\b/.test(d)) out.push(String(num));
    };
    const cat = [...this.objs.entries()].find(([, o]) => /\/Type\s*\/Catalog\b/.test(o.dict));
    if (cat) walk(refNum(dictGet(cat[1].dict, 'Pages')), 0);
    if (!out.length) for (const [n, o] of this.objs) if (/\/Type\s*\/Page\b/.test(o.dict)) out.push(String(n));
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
      const f = this.objs.get(Number(m[2]))?.dict ?? '';
      const tu = this.stream(refNum(dictGet(f, 'ToUnicode')));
      out.set(m[1], tu ? parseCMap(latin1(tu)) : null);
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

function hexBytes(h: string): number[] {
  const s = h.replace(/[^0-9a-f]/gi, '');
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 2) out.push(parseInt((s[i] ?? '0') + (s[i + 1] ?? '0'), 16));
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
  let out = '';
  let font: CMap | null | undefined;
  let size = 12;
  let lastY: number | null = null;
  const stack: Tok[] = [];
  const arrays: Tok[][] = [];
  const push = (x: Tok) => (arrays.length ? arrays[arrays.length - 1].push(x) : stack.push(x));
  const nl = () => {
    if (out && !out.endsWith('\n')) out += '\n';
  };
  const sp = () => {
    if (out && !/[\s]$/.test(out)) out += ' ';
  };
  const show = (bytes: number[]) => {
    if (font) {
      for (let i = 0; i < bytes.length; i += font.bytes) {
        let code = 0;
        for (let k = 0; k < font.bytes; k++) code = (code << 8) | (bytes[i + k] ?? 0);
        out += font.map.get(code) ?? '';
      }
    } else if (font === null) {
      // No ToUnicode map: single-byte fonts are usually close to Latin-1; two-byte CID fonts can't be read.
      out += String.fromCharCode(...bytes.filter((b) => b >= 32));
    } else out += String.fromCharCode(...bytes.filter((b) => b >= 32));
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
  return out;
}

export function pdfText(bytes: Uint8Array): string {
  if (latin1(bytes.subarray(0, 1024)).indexOf('%PDF') < 0) throw new DocTextError('unreadable');
  const pdf = new Pdf(bytes);
  const pages = pdf.pages();
  const parts: string[] = [];
  for (const p of pages) {
    const num = Number(p);
    const fonts = pdf.fonts(num);
    const txt = pdf
      .contents(num)
      .map((c) => pageText(latin1(c), fonts))
      .join('\n');
    parts.push(txt);
  }
  const text = tidy(parts.join('\n\n'));
  if ((text.match(/[A-Za-z0-9]/g) ?? []).length < 40) throw new DocTextError('no-text');
  return text;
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
