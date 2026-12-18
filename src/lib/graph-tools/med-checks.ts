/**
 * "Check these" questions about the medicines list (graph doctor): rows saved before the write guard
 * (src/lib/med-name.ts) are asked about, never deleted silently.
 * - Not a medicine: "Is “What's going on with my overall health” a medicine?" → Remove from my list / Keep
 * - Same medicine: "Rosuvastatin Lee · 40mg …" and "rosuvastatin" → Merge / Keep both
 * - The name: "Rosuvastatin Lee · 40mg · Take 1 tablet…" → "Rosuvastatin 40 mg" → Fix the name / Keep as is
 * Each answer is a graph decision that the medicine rows take (health-graph/decisions.ts), so the price box,
 * the You list and the graph all change, and Undo puts the row back. Removing is a record fix: it never
 * says to stop or change a medicine. Pure (made-up rows in scripts/graph-tools-selftest.ts).
 */
import type { DecisionBody } from '@/lib/pocket-graph/core/decisions';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { cleanMedName, looksLikeMedicine, medKey, niceStrength, splitMedText } from '@/lib/med-name';
import { niceMedName } from '@/lib/said-rules';

import type { ReviewItem } from './types';

export type MedCheckRow = {
  id: string;
  raw_text: string;
  display?: string | null;
  dose_text?: string | null;
  strength?: string | null;
  kind?: string | null;
  status?: string | null;
  sensitive?: number | null;
  stopped_on?: string | null;
  created_at?: number;
  updated_at?: number;
};

/** What a row should be called: "Rosuvastatin 40 mg" (clean name, strength), or '' when it is not a medicine. */
export function fixedMedText(raw: string, personNames: string[]): string {
  if (!looksLikeMedicine(raw)) return '';
  const p = splitMedText(raw);
  const n = niceMedName(cleanMedName(p.name, personNames, { guessTail: true }));
  return [n.charAt(0).toUpperCase() + n.slice(1), p.strength ? niceStrength(p.strength) : ''].filter(Boolean).join(' ');
}

const sup = (r: MedCheckRow) => r.kind === 'supplement' || r.kind === 'herbal';
const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const rich = (r: MedCheckRow) => (/\d/.test(r.raw_text) ? 4 : 0) + (r.dose_text ? 2 : 0) + (r.strength ? 1 : 0);
const ref = (id: string) => `medications:${id}`;

/** The medicine questions for one person's confirmed rows. */
export function medReviewItems(rows: readonly MedCheckRow[], personNames: string[] = []): ReviewItem[] {
  const out: ReviewItem[] = [];
  const live = rows.filter((r) => (r.status ?? 'confirmed') === 'confirmed' && !r.sensitive && String(r.raw_text ?? '').trim());
  const src = { key: 'srcApp', vars: { day: '' } };
  const meds: { r: MedCheckRow; key: string; fixed: string }[] = [];
  for (const r of live) {
    const text = String(r.display || r.raw_text).trim();
    if (!looksLikeMedicine(r.raw_text)) {
      const keep: DecisionBody = { kind: 'confirm', target: { thing: ref(r.id) } };
      out.push({
        id: `med-notmed:${r.id}`,
        type: 'med_fix',
        question: { key: 'qMedNotMed', vars: { name: clip(text) } },
        source: src,
        why: { key: 'whyMedNotMed' },
        nodes: [`r:${ref(r.id)}`],
        yes: { kind: 'not_mine', target: { record: ref(r.id) } },
        no: keep,
        notMine: null,
        labels: { yes: 'medRemove', no: 'medKeep' },
        at: r.updated_at ?? 0,
      });
      continue;
    }
    const fixed = fixedMedText(r.raw_text, personNames);
    const p = splitMedText(r.raw_text);
    meds.push({ r, key: medKey(cleanMedName(p.name, personNames, { guessTail: true })), fixed });
    // Only when words come off the name or directions are glued to it (a capital letter alone is not asked).
    const glued = /\s[·•|]\s/.test(r.raw_text.split(':')[0]);
    if (fixed && (glued || medKey(fixed) !== medKey(r.raw_text)) && fixed.toLowerCase() !== r.raw_text.trim().toLowerCase())
      out.push({
        id: `med-name:${r.id}`,
        type: 'med_fix',
        question: { key: 'qMedName', vars: { a: clip(r.raw_text), b: fixed } },
        source: src,
        why: { key: 'whyMedName', vars: { b: fixed } },
        nodes: [`r:${ref(r.id)}`],
        yes: { kind: 'rename', thing: ref(r.id), name: fixed },
        no: { kind: 'confirm', target: { thing: `medname:${r.id}` } },
        notMine: null,
        labels: { yes: 'medFixName', no: 'medKeepName' },
        at: r.updated_at ?? 0,
      });
  }
  // The same medicine twice, once the person's name and label words are off: asked, never merged silently.
  // Exact same generic name only (medKey): two different medicines are never offered as one.
  const groups = new Map<string, typeof meds>();
  for (const m of meds) {
    if (!m.key) continue;
    const k = `${sup(m.r) ? 's' : 'r'}:${m.key}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // Rows the app already folds on its own (same name as saved) are left to it (repo/dedupe.ts).
    if (new Set(g.map((m) => medKey(m.r.raw_text))).size < 2) continue;
    const [keep, ...rest] = [...g].sort((a, b) => rich(b.r) - rich(a.r) || (a.r.created_at ?? 0) - (b.r.created_at ?? 0));
    for (const o of rest) {
      if (medKey(o.r.raw_text) === medKey(keep.r.raw_text)) continue;
      out.push({
        id: `med-same:${keep.r.id}:${o.r.id}`,
        type: 'duplicate',
        question: { key: 'qMedSame', vars: { a: clip(keep.r.raw_text), b: clip(o.r.raw_text) } },
        source: src,
        why: { key: 'whyMedSame', vars: { name: keep.fixed || keep.r.raw_text } },
        nodes: [`r:${ref(keep.r.id)}`, `r:${ref(o.r.id)}`],
        yes: { kind: 'merge', into: ref(keep.r.id), from: ref(o.r.id) },
        no: { kind: 'reject', target: { edge: { a: ref(keep.r.id), rel: 'same as', b: ref(o.r.id) } } },
        notMine: null,
        labels: { yes: 'medMerge', no: 'medKeepBoth' },
        at: Math.max(keep.r.updated_at ?? 0, o.r.updated_at ?? 0),
      });
    }
  }
  return out;
}

/** Load one person's medicine rows and their name, and build the questions. */
export async function medCheckItems(sql: Pick<Sql, 'all'>, person: string): Promise<ReviewItem[]> {
  const rows = await sql
    .all<MedCheckRow>("SELECT * FROM medications WHERE person_id = ? AND deleted_at IS NULL AND status = 'confirmed' AND stopped_on IS NULL", person)
    .catch(() => [] as MedCheckRow[]);
  if (!rows.length) return [];
  const [p] = await sql.all<{ name: string | null }>('SELECT name FROM people WHERE id = ?', person).catch(() => [] as { name: string | null }[]);
  return medReviewItems(rows, p?.name ? [p.name] : []);
}
