/**
 * Near-miss word search over the person's passages (pocket-graph pg_tri, a trigram full-text index of pg_passages
 * filled in idle time by fillNearWords). Used only when the exact-word index (pg_fts) finds nothing for a word: a
 * misspelling ("colonscopy"), a name typed differently ("Dr Ramires"), part of a long word.
 *
 * How: the word's three-letter pieces are looked up together (any of them), the best passages by BM25 are read,
 * and a passage counts only when one of its own words is really close to the asked word (most pieces shared,
 * at most two letters different). Never throws: a phone without pg_tri just finds nothing.
 */
import { KNOWN_WORDS, norm } from './vocab';
import type { Sql } from './store';
import { PG_TRI_FILL, PG_TRI_NEXT, PG_TRI_PENDING } from '@/lib/pocket-graph/store/ddl';

const pieces = (w: string) => {
  const s = new Set<string>();
  for (let i = 0; i + 3 <= w.length; i++) s.add(w.slice(i, i + 3));
  return s;
};

/** Letters to change to turn a into b (stops early past `cap`). */
function distance(a: string, b: string, cap = 3): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Is `word` close enough to the asked `q`? Part of a longer word counts when q is 5+ letters; a misspelling when 6+. */
export function nearWord(q: string, word: string): boolean {
  if (word === q) return true;
  if (q.length >= 5 && word.includes(q)) return true;
  // Short words are too easy to confuse ("dose", "nose"), and a correctly spelled word is never another real word
  // ("insulin" is not "inulin"): only the word itself or a longer form of it.
  if (q.length < 6 || KNOWN_WORDS.has(q)) return word.startsWith(q) && word.length - q.length <= 2;
  const a = pieces(q);
  const b = pieces(word);
  let same = 0;
  for (const x of a) if (b.has(x)) same++;
  if (!a.size || same / Math.max(a.size, b.size) < 0.4) return false;
  return distance(q, word, 2) <= (q.length >= 8 ? 2 : 1);
}

/**
 * Passage ids of this person whose words are near `term`, best first. Passages the index doesn't have yet (it is
 * filled in idle time) are read directly, so nothing is missed while it catches up. [] when there is no pg_tri.
 */
export async function nearWordPassages(sql: Sql, person: string, term: string, limit = 20): Promise<string[]> {
  const q = norm(term).replace(/\s+/g, '');
  if (q.length < 4) return [];
  const ps = [...pieces(q)];
  type Hit = { id: string; text: string };
  try {
    const indexed = await sql.all<Hit>(
      `SELECT p.id, p.text FROM (SELECT rowid AS r, bm25(pg_tri) AS b FROM pg_tri WHERE pg_tri MATCH ? ORDER BY b LIMIT 400) t
         JOIN pg_passages p ON p.fts = t.r WHERE p.scope = ? ORDER BY t.b`,
      ps.map((x) => `"${x}"`).join(' OR '),
      person,
    );
    // SQLite counts the pieces in each waiting passage, so only likely ones are read here. A quarter of them is
    // enough: lower() leaves accented letters alone, and a near word shares at least 40%.
    const waiting = await sql.all<Hit>(
      `WITH w AS MATERIALIZED (SELECT p.id, p.text FROM pg_passages p WHERE p.scope = ? AND ${PG_TRI_PENDING})
         SELECT id, text FROM (SELECT id, text, ${ps.map(() => '(instr(lower(text), ?) > 0)').join(' + ')} AS n FROM w) WHERE n >= ? ORDER BY n DESC LIMIT 400`,
      person,
      ...ps,
      Math.max(1, Math.floor(ps.length / 4)),
    );
    const out: string[] = [];
    for (const r of [...indexed, ...waiting]) {
      if (norm(r.text).split(' ').some((w) => nearWord(q, w))) out.push(r.id);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Put the passages pg_tri doesn't have yet into it, a small chunk at a time with a pause between, so other
 * writes and the screen go first. Stops (and can simply be called again) when `stop` says so. Returns how many.
 */
export async function fillNearWords(sql: Sql, o: { chunk?: number; pauseMs?: number; stop?: () => boolean } = {}): Promise<number> {
  let done = 0;
  let below = Number.MAX_SAFE_INTEGER;
  while (!o.stop?.()) {
    const next = await sql.all<{ r: number }>(PG_TRI_NEXT, below, o.chunk ?? 100);
    if (!next.length) break;
    below = next[next.length - 1].r;
    await sql.run(PG_TRI_FILL, below, next[0].r);
    done += next.length;
    await new Promise<void>((r) => setTimeout(r, o.pauseMs ?? 50));
  }
  return done;
}
