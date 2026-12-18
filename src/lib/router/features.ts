/**
 * The router's text features. MUST match training/question-router/features.py exactly: the selftest checks the
 * same strings hash to the same buckets on both sides.
 *   normalize: lower case, accents off (NFD, drop marks), anything not a-z or 0-9 is a space.
 *   features:  "w:"+word, "b:"+word+" "+next, "c:"+3- and 4-letter pieces of "<word>"; FNV-1a 32-bit, mod buckets.
 */
export function routerNormalize(s: string): string {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** FNV-1a over the UTF-8 bytes (features are plain ASCII after routerNormalize). */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function routerFeatures(text: string, buckets: number): number[] {
  const ws = routerNormalize(text).split(' ').filter(Boolean);
  const out: number[] = [];
  const add = (f: string) => out.push(fnv1a(f) % buckets);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    add(`w:${w}`);
    if (i + 1 < ws.length) add(`b:${w} ${ws[i + 1]}`);
    const g = `<${w}>`;
    for (const n of [3, 4]) for (let j = 0; j + n <= g.length; j++) add(`c:${g.slice(j, j + n)}`);
  }
  return out;
}
