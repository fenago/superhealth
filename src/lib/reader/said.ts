/**
 * Said, pasted or typed text, read twice: the rules (said-rules.ts and extract.ts with no AI, instant)
 * and the AI (extract.ts's prompt), checked against each other (crosscheck.ts). you/tell.tsx shows the
 * rules' items at once, then adds what the AI found that is really in the text, and marks any value the
 * two read differently. Nothing is saved until the person taps Save (as before).
 * Measured by scripts/reader-bench-selftest.ts.
 */
import { aiReady, aiState } from '@/lib/ai';
import { extractFacts, type ExtractResult, type Found } from '@/lib/extract';
import { crossCheck, type CrossSpec } from '@/lib/reader/crosscheck';
import { locate, nameIn } from '@/lib/reader/ground';
import { LAB_SPEC, sameLabName } from '@/lib/reader/labs';
import type { CrossCounts, CrossResult, ReaderItem, ReaderKind } from '@/lib/reader/types';

/* ------------------------------ Found ↔ reader items ------------------------------ */

const KIND: Partial<Record<Found['type'], ReaderKind>> = {
  lab: 'lab',
  vital: 'vital',
  medication: 'med',
  allergy: 'allergy',
  condition: 'condition',
  vaccine: 'vaccine',
  procedure: 'procedure',
  none: 'none',
};

/** Which Found field each reader field is. */
const FIELD: Record<string, Record<string, keyof Found>> = {
  lab: { value: 'value', unit: 'detail', range: 'range', flag: 'flag', date: 'date' },
  vital: { value: 'value', unit: 'detail', date: 'date' },
  med: { dose: 'detail', how: 'how', status: 'status', date: 'date' },
  allergy: { reaction: 'detail' },
  condition: { date: 'date' },
  vaccine: { date: 'date' },
  procedure: { date: 'date' },
  none: {},
  other: { type: 'type' },
};

export function foundItem(f: Found, by: ReaderItem['by']): ReaderItem {
  const kind = KIND[f.type] ?? 'other';
  const fields: Record<string, string> = {};
  for (const [k, ff] of Object.entries(FIELD[kind])) fields[k] = String(f[ff] ?? '');
  if (kind === 'other') fields.type = f.type;
  return { kind, name: kind === 'none' ? (f.none ?? '') : f.name, fields, quote: f.said ?? '', confidence: by === 'rules' ? 0.85 : 0.6, by, ref: f.key };
}

/* ------------------------------ what must be in the text ------------------------------ */

const NONE_TOPIC: Record<string, RegExp> = {
  allergies: /alerg|allerg|nkda|nka|al[eè]ji/i,
  meds: /medic|medicine|pills|medikaman/i,
  conditions: /condition|problem|enfermedad|maladi/i,
};
const NEGATION = /\b(no|none|not|don'?t|do not|nkda|nka|sin|ning[uú]n[ao]?|pa|okenn)\b/i;

/** "No known allergies" and the like: the topic and a "no" are in one sentence of the text. */
const noneOnText = (it: ReaderItem, source: string) => {
  const topic = NONE_TOPIC[it.name];
  if (!topic) return null;
  const s = source.replace(/([.!?\n])/g, '$1\u0001').split('\u0001').find((x) => topic.test(x) && NEGATION.test(x));
  if (!s) return null;
  const start = source.indexOf(s);
  return { quote: s.trim(), where: { start, end: start + s.length, line: source.slice(0, start).split('\n').length } };
};

/** Providers, contacts, family history: the name is in the text. Loose facts are sentences, not records: not checked. */
const otherOnText = (it: ReaderItem, source: string) => {
  // A visit is found by its dated header (extract.ts visitsByRules or the AI's date): not by a name.
  if (it.fields.type === 'fact' || it.fields.type === 'visit') return { quote: '' };
  const at = locate(source, it, { span: 2 });
  return at ?? (nameIn(it.name, source) ? { quote: '' } : null);
};

const SPECS: Record<ReaderKind, CrossSpec | null> = {
  lab: { ground: { keyFields: ['value'], sameName: sameLabName, span: 2 }, compare: ['value'], fill: ['unit', 'range', 'flag', 'date'], sameKey: LAB_SPEC.sameKey },
  vital: { ground: { keyFields: ['value'], span: 2 }, compare: ['value'], fill: ['unit', 'date'] },
  med: { ground: { keyFields: ['dose'], span: 2 }, compare: ['dose'], fill: ['dose', 'how', 'status', 'date'] },
  allergy: { ground: { span: 2 }, compare: [], fill: ['reaction'] },
  condition: { ground: { span: 2 }, compare: [], fill: ['date'] },
  vaccine: { ground: { span: 2 }, compare: [], fill: ['date'] },
  procedure: { ground: { span: 2 }, compare: [], fill: ['date'] },
  none: { ground: { custom: noneOnText }, compare: [] },
  other: { ground: { custom: otherOnText }, compare: [] },
  bottle: null,
};
export const saidSpec = (k: ReaderKind) => SPECS[k];

/* ------------------------------ merge ------------------------------ */

export type SaidCheck = { items: Found[]; result: CrossResult; counts: CrossCounts };

/**
 * Merge the rules' items and the AI's items for the same text, as Found items for the confirm list.
 * The rules' loose sentences ("facts") are their no-AI fallback: when the AI answered, its facts replace them.
 */
export function checkSaid(text: string, rules: Found[], ai: Found[]): SaidCheck {
  const ruleRecs = ai.length ? rules.filter((f) => f.type !== 'fact') : rules;
  const byKey = new Map<string, Found>([...ruleRecs.map((f) => [`r:${f.key}`, f] as const), ...ai.map((f) => [`a:${f.key}`, f] as const)]);
  const result = crossCheck(
    text,
    ruleRecs.map((f) => ({ ...foundItem(f, 'rules'), ref: `r:${f.key}` })),
    ai.map((f) => ({ ...foundItem(f, 'ai'), ref: `a:${f.key}` })),
    saidSpec,
  );
  const items = result.items.map((it): Found => {
    const base = byKey.get(it.ref ?? '');
    const f: Found = base ? { ...base } : { key: it.ref ?? it.name, type: 'fact', name: it.name, on: true };
    if (it.by === 'ai') f.key = `ai-${f.key}`;
    const map = FIELD[it.kind] ?? {};
    for (const k of it.filled ?? []) {
      const ff = map[k];
      if (ff) (f as Record<string, unknown>)[ff] = it.fields[k];
    }
    // The rules' reading of a field the AI dropped as not in the text stays as the rules read it.
    if (it.status === 'review' && it.ai) f.check = Object.values(it.ai).join(' ');
    if (it.status === 'suggested' && it.kind !== 'other') f.suggested = true;
    return f;
  });
  // One visit per day: the rules and the AI both found it. Keep the one that names the doctor or reason.
  const visitDays = new Map<string, Found>();
  for (const f of items)
    if (f.type === 'visit' && f.date) {
      const had = visitDays.get(f.date);
      if (!had || (!had.detail && f.detail)) visitDays.set(f.date, f);
    }
  const kept = items.filter((f) => f.type !== 'visit' || !f.date || visitDays.get(f.date) === f);
  return { items: kept, result, counts: result.counts };
}

export type CheckedExtract = ExtractResult & { counts?: CrossCounts; checked: boolean };

/**
 * Read text the fast way first, then check it with the AI. `onRules` gets the rules' items at once (show
 * them); the promise ends with the merged list, or the rules' list when there is no AI, it failed, or
 * `signal` stopped it.
 */
export async function extractChecked(
  text: string,
  opts: {
    onRules?: (r: ExtractResult) => void;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
    /** The document's own day (YYYY-MM-DD), for what the text does not date ("given today", "in 3 months"). */
    docDate?: string;
  } = {},
): Promise<CheckedExtract> {
  const rules = await extractFacts(text, { rulesOnly: true, docDate: opts.docDate });
  if (!aiReady(aiState())) return { ...rules, checked: false };
  opts.onRules?.(rules);
  const ai = await extractFacts(text, { onProgress: opts.onProgress, signal: opts.signal, docDate: opts.docDate }).catch(() => null);
  if (!ai || opts.signal?.aborted || !ai.usedAI || ai.failedChunks >= ai.chunks) return { ...rules, ...(ai ? { failedChunks: ai.failedChunks, chunks: ai.chunks } : {}), checked: false };
  const merged = checkSaid(text, rules.items, ai.items);
  return { ...ai, items: merged.items, counts: merged.counts, checked: true };
}
