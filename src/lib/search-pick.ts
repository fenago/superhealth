/**
 * How Search (graph.ts searchHealth) picks what to show, kept pure so it can be tested on the Mac
 * (scripts/search-pick-selftest.ts).
 *  - Passages: a big document can fill every top passage ("Hemoglobin" on 1,000 pages). Search asks
 *    the knowledge base for many passages and keeps only the best one (or `perDoc`) per document, so
 *    every document that says the word shows up once.
 *  - Facts from the graph walk: only the ones the walk started from (a direct match) or whose words
 *    contain a word of the search. "Person, insurance: none" is not shown for "Hemoglobin".
 */

/** How many passages Search asks the knowledge base for (then one per document is kept). */
export const SEARCH_PASSAGES = 120;

/** Keep hits in their order (best first), at most `perDoc` for each source. */
export function bestPerSource<T extends { source: string }>(hits: readonly T[], perDoc = 1): T[] {
  const n = new Map<string, number>();
  const out: T[] = [];
  for (const h of hits) {
    const k = n.get(h.source) ?? 0;
    if (k >= perDoc) continue;
    n.set(h.source, k + 1);
    out.push(h);
  }
  return out;
}

const STOP = new Set(
  'a an and are as at be by did do does for from had has have how i in is it me my of on or our show the their them they this to was we what when where which who why with you your all any find search'.split(' '),
);

const fold = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** The words of a search worth matching: lower case, no accents, not "my", "the", "show". */
export function searchWords(query: string): string[] {
  return [...new Set(fold(query).split(/[^\p{L}\p{N}]+/u))].filter((w) => w.length >= 2 && !STOP.has(w));
}

/** Does this text mention a word of the search? A word matches its start too ("hemoglobins", "a1c"). */
export function mentionsSearch(text: string, words: readonly string[]): boolean {
  if (!words.length) return true;
  const hay = fold(text);
  return words.some((w) => {
    // Short words ("a1c", "ldl") must be whole; longer ones may lose an ending ("statins" → "statin").
    if (w.length <= 3) return new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(hay);
    return hay.includes(w) || (w.length >= 6 && hay.includes(w.slice(0, w.length - 2)));
  });
}

/**
 * Documents that say every word of the search, one passage each (the first that does), leaving out the
 * ones already shown. The knowledge base's ranking reads a limited number of passages (its newest and
 * best word matches), so a big report can still crowd out a small one; this makes sure each document
 * that says "Hemoglobin" is listed. Passages are the graph's (graph/store.ts snapshotPassages).
 */
export function docsMentioning<P extends { parent: string; person: string; text: string }>(passages: readonly P[], words: readonly string[], person: string, shown: ReadonlySet<string>, max = 25): P[] {
  if (!words.length) return [];
  const out: P[] = [];
  const done = new Set(shown);
  for (const p of passages) {
    if (out.length >= max) break;
    if (p.person !== person || done.has(p.parent) || !p.parent.startsWith('documents:')) continue;
    if (!words.every((w) => mentionsSearch(p.text, [w]))) continue;
    done.add(p.parent);
    out.push(p);
  }
  return out;
}

/**
 * A fact from the walk is shown when the walk started there (a name, kind or meaning match), or when
 * its own name mentions the search. Not its linked text: the person's card lists everything they have.
 */
export function keepFact(f: { ref: string; label: string }, started: ReadonlySet<string>, words: readonly string[]): boolean {
  if (started.has(f.ref)) return true;
  return mentionsSearch(f.label, words);
}

/**
 * Knowledge-base passages a cloud AI may read (graph.ts graphAsk). Passages from the person's saved
 * documents are their health history: they go to a cloud model only with the "notes" consent
 * (consent.ts cloudAllows('notes')), like notes and chat summaries in the walk. On the phone, all of them.
 */
export function kbHitsForAi<T extends { source: string }>(hits: readonly T[], cloud: boolean, notesAllowed: boolean): T[] {
  if (!cloud || notesAllowed) return [...hits];
  return hits.filter((h) => !h.source.startsWith('documents:'));
}
