/** kb-selftest's grade for one question (wanted rows in the first 8 hits; never; not covered), shared by the planner tests. */
import type { KbQ } from '../kb-testset/questions';

type Hit = { source: string; text: string };
const K = 8;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function grade(q: KbQ, hits: readonly Hit[], r?: { covered: boolean; missing: string[] }): boolean {
  const top = hits.slice(0, K);
  const wants = [
    ...(q.records ?? []).map((ref) => (h: Hit) => h.source === ref),
    ...(q.passages ?? []).map((p) => (h: Hit) => h.source === p.doc && norm(h.text).includes(norm(p.has))),
  ];
  if (wants.length) {
    const ranks = wants.map((w) => top.findIndex(w) + 1);
    if (ranks.filter(Boolean).length * 2 < wants.length || !ranks.some(Boolean)) return false;
  }
  if (q.never?.length && top.some((h) => q.never!.includes(h.source))) return false;
  if (q.notCovered && r && r.covered && !r.missing.length) return false;
  return true;
}
