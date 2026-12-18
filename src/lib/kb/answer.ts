/**
 * Answers from the knowledge base (graph-core.md §0e), the NotebookLM way: the AI gets numbered
 * passages from the person's own documents and records, answers only from them and cites each claim
 * [n]; every citation opens the source at that passage. After the answer, `checkCitations` checks in
 * code that each cited sentence's numbers and dates are really in the passage it cites, so a made-up
 * value is caught instead of shown as fact. Pure.
 */
import type { KbHit, KbResult } from './search';

export type KbCite = { n: number; ref: string; passage: string; title: string; date: string | null; page: number | null; quote?: string };

/** The passages as numbered sources for the prompt, starting at `n0`; skips sources already given. */
export function kbSources(r: KbResult, n0: number, skip: Set<string> = new Set(), max = 8): { text: string; cites: KbCite[] } {
  const cites: KbCite[] = [];
  const lines: string[] = [];
  const seenSource = new Map<string, number>();
  for (const h of r.hits) {
    if (cites.length >= max) break;
    if (skip.has(h.source)) continue;
    // At most two passages from one long document, so one report does not crowd out the rest.
    const c = seenSource.get(h.source) ?? 0;
    if (c >= 2) continue;
    seenSource.set(h.source, c + 1);
    const n = n0 + cites.length;
    cites.push({ n, ref: h.source, passage: h.id, title: h.title, date: h.date, page: h.page, quote: h.quote });
    // A medicine list in an old note ("CURRENT MEDICATIONS: Glucophage 500 …") was current THEN: the model read it as
    // now and listed a medicine stopped years ago.
    const then = h.date && MED_LIST.test(h.text) ? ` (a medicine list from ${h.date}: what they took THEN; the saved medicine list says what they take now)` : '';
    lines.push(`[${n}] ${where(h)}${then}: "${trim(h)}"`);
  }
  if (!lines.length) return { text: '', cites };
  const links = r.links
    .filter((l) => l.rel !== 'mentioned with' && l.rel !== 'about')
    .slice(0, 8)
    .map((l) => `- ${l.aName} ${l.rel} ${l.bName}${l.until ? ` (until ${l.until})` : ''}`);
  return {
    text:
      `Passages from their own documents and records. Answer only from these and the facts above; put the number of the passage after each claim, like [${n0}]. Quote values exactly as written. If they do not answer the question, say you could not find it in what you searched, and that they can look with Search or in their documents.\n` +
      lines.join('\n') +
      (links.length ? `\nHow these connect in their records:\n${links.join('\n')}` : ''),
    cites,
  };
}

const MED_LIST = /\b(current|active|home)\s+(medications|medicines|meds)\b|\bmedication list\b|\bmedicamentos actuales\b|\bmedikaman\b/i;

const where = (h: KbHit) => [h.source.startsWith('documents:') ? h.title : h.kind.replace(/_/g, ' '), h.page ? `page ${h.page}` : '', h.date ?? '', h.unconfirmed ? 'NOT CONFIRMED (possible only)' : ''].filter(Boolean).join(', ');

/** The passage, cut to about 600 characters around the line that matched. */
function trim(h: KbHit): string {
  const t = h.text.replace(/\s+\n/g, '\n').trim();
  if (t.length <= 600) return t.replace(/\n+/g, ' / ');
  const at = h.quote ? Math.max(0, t.indexOf(h.quote)) : 0;
  const s = Math.max(0, at - 200);
  return `${s > 0 ? '…' : ''}${t.slice(s, s + 600).replace(/\n+/g, ' / ')}…`;
}

/** Numbers and dates in a piece of text, normalized ("7.40" → "7.4", "03/14/2025" → "2025-03-14"). */
export function valuesIn(s: string): Set<string> {
  const out = new Set<string>();
  for (const m of s.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/g)) out.add(`${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`);
  for (const m of s.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) out.add(m[0]);
  for (const m of s.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/g, ' ').matchAll(/(?<![\w.])\d+(?:[.,]\d+)?(?![\w])/g)) out.add(String(Number(m[0].replace(',', '.'))));
  return out;
}

export type CiteCheck = { sentences: number; cited: number; unsupported: { sentence: string; n: number[]; values: string[] }[] };

/**
 * Checks an answer against the passages it cites: each sentence with [n] must have its numbers
 * (values, doses, dates) in one of the cited passages. Years alone and list numbers are ignored.
 */
export function checkCitations(answer: string, passages: Map<number, string>): CiteCheck {
  const sentences = answer.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());
  const res: CiteCheck = { sentences: sentences.length, cited: 0, unsupported: [] };
  for (const s of sentences) {
    const ns = [...s.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1]));
    if (!ns.length) continue;
    res.cited++;
    const said = [...valuesIn(s.replace(/\[\d{1,2}\]/g, ''))].filter((v) => !/^(19|20)\d\d$/.test(v) && !/^\d$/.test(v));
    const have = new Set(ns.flatMap((n) => [...valuesIn(passages.get(n) ?? '')]));
    const missing = said.filter((v) => !have.has(v));
    if (missing.length || ns.some((n) => !passages.has(n))) res.unsupported.push({ sentence: s.trim(), n: ns, values: missing });
  }
  return res;
}
