/**
 * Synthea CSV reading for the converter (gnn-build-50.md §2d): a streaming line reader (files reach several GB),
 * an RFC 4180 field splitter (DESCRIPTION fields may be quoted and hold commas), and "rows for these people only"
 * by the patient column, parsed in full only for the lines that match.
 */
export type Rec = Record<string, string>;

declare const Bun: { file(p: string): { stream(): AsyncIterable<Uint8Array> } };

/** One CSV line → fields (double quotes, "" escapes). */
export function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(',');
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Every line of a file, streamed (no whole-file string). Lines inside quotes are not joined: Synthea writes none. */
export async function* lines(path: string): AsyncGenerator<string> {
  const dec = new TextDecoder();
  let rest = '';
  for await (const chunk of Bun.file(path).stream()) {
    rest += dec.decode(chunk, { stream: true });
    let i: number;
    let from = 0;
    while ((i = rest.indexOf('\n', from)) >= 0) {
      const l = rest.slice(from, i);
      from = i + 1;
      yield l.endsWith('\r') ? l.slice(0, -1) : l;
    }
    rest = rest.slice(from);
  }
  rest += dec.decode();
  if (rest) yield rest;
}

/** The n-th field of a line when no earlier field is quoted (ids and dates come before any description). */
function fieldAt(line: string, n: number): string {
  let s = 0;
  for (let k = 0; k < n; k++) {
    const c = line.indexOf(',', s);
    if (c < 0) return '';
    s = c + 1;
  }
  const e = line.indexOf(',', s);
  return line.slice(s, e < 0 ? line.length : e);
}

/** All rows of a file (small files: providers, organizations, payers). */
export async function readAll(path: string): Promise<Rec[]> {
  const out: Rec[] = [];
  let head: string[] | null = null;
  for await (const l of lines(path)) {
    if (!l) continue;
    const f = splitCsv(l);
    if (!head) head = f;
    else out.push(Object.fromEntries(head.map((h, i) => [h, f[i] ?? ''])));
  }
  return out;
}

/** The rows of the given people, grouped by person, in file order. `col` is the patient column's name. */
export async function readByPerson(path: string, col: string, people: ReadonlySet<string>): Promise<Map<string, Rec[]>> {
  const out = new Map<string, Rec[]>();
  let head: string[] | null = null;
  let at = -1;
  let safe = true;
  for await (const l of lines(path)) {
    if (!l) continue;
    if (!head) {
      head = splitCsv(l);
      at = head.indexOf(col);
      if (at < 0) throw new Error(`${path}: no ${col} column`);
      continue;
    }
    const pid = safe ? fieldAt(l, at) : '';
    let f: string[] | null = null;
    if (!safe || pid.includes('"')) {
      f = splitCsv(l);
      safe = false;
    }
    const id = f ? f[at] : pid;
    if (!people.has(id)) continue;
    f ??= splitCsv(l);
    const r: Rec = {};
    for (let i = 0; i < head.length; i++) r[head[i]] = f[i] ?? '';
    const xs = out.get(id);
    if (xs) xs.push(r);
    else out.set(id, [r]);
  }
  return out;
}

/** The first `n` living people in patients.csv (after `skip`), in file order. */
export async function pickPeople(path: string, n: number, skip = 0): Promise<Rec[]> {
  const out: Rec[] = [];
  let head: string[] | null = null;
  let seen = 0;
  for await (const l of lines(path)) {
    if (!l) continue;
    const f = splitCsv(l);
    if (!head) {
      head = f;
      continue;
    }
    const r = Object.fromEntries(head.map((h, i) => [h, f[i] ?? ''])) as Rec;
    if (r.DEATHDATE) continue;
    if (seen++ < skip) continue;
    out.push(r);
    if (out.length >= n) break;
  }
  return out;
}
