import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { EXPIRES_DAYS, type NoticedKind, type ProposedFact } from '@/lib/ai-summary';
import { dbAvailable } from '@/lib/db';
import * as repo from '@/lib/repo';
import { db, type Bind } from '@/lib/repo/base';

/**
 * The "I noticed" inbox: things the app learned (from a chat, a chat summary or a photo) that wait
 * for the person's yes. Design: docs/ai-v2.md, architecture.md §6.
 *
 * - propose(): writes 'suggested' rows with source + source_ref. Nothing is ever confirmed here.
 * - A suggestion that matches anything already known (confirmed, waiting, or turned down) is skipped,
 *   so a "Not right" is never asked again. The match is loose (case, spaces, punctuation, and for
 *   medicines the drug name), on top of the repo's own exact dedupe.
 * - answer(): Yes → confirmed. Not right → rejected (kept, so it's never re-proposed). Edit → the
 *   person's words replace the AI's, then confirmed.
 */
export type NoticedTable = 'medications' | 'allergies' | 'conditions' | 'lab_results' | 'facts';
export type NoticedItem = { table: NoticedTable; id: string; kind: NoticedKind; text: string; source: repo.Source; created_at: number };
export type ProposeFrom = { source: repo.Source; source_ref: string };

const TEXT_COL: Record<NoticedTable, string> = {
  medications: 'raw_text',
  allergies: 'substance',
  conditions: 'label',
  lab_results: "test_key || ' ' || COALESCE(value_text, '')",
  facts: 'text',
};
const TABLE_OF: Record<NoticedKind, NoticedTable> = {
  med: 'medications',
  allergy: 'allergies',
  condition: 'conditions',
  lab: 'lab_results',
  goal: 'facts',
  worry: 'facts',
  money: 'facts',
  life: 'facts',
  symptom: 'facts',
  care: 'facts',
  insurance: 'facts',
  other: 'facts',
};

/** Lowercase letters and digits only. For medicines, the drug name (first word) is enough to match. */
export const looseKey = (kind: NoticedKind, text: string) => {
  const t = text
    .toLowerCase()
    .replace(/^possible:\s*/, '')
    .replace(/[^a-z0-9áéíóúñèò]+/g, ' ')
    .trim();
  return kind === 'med' ? (t.split(' ')[0] ?? t) : t;
};

// ---- change notifications, so badges and the inbox refresh together
let version = 0;
const subs = new Set<() => void>();
const bump = () => {
  version++;
  subs.forEach((f) => f());
};
const useVersion = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => version,
  );

async function known(personId: string, table: NoticedTable, kind: NoticedKind): Promise<Set<string>> {
  const rows = await db().getAllAsync<{ t: string }>(`SELECT ${TEXT_COL[table]} AS t FROM ${table} WHERE person_id = ? AND deleted_at IS NULL`, personId);
  return new Set(rows.map((r) => looseKey(kind, String(r.t ?? ''))));
}

/** Propose facts for the inbox. Returns the rows actually added (duplicates and turned-down ones are skipped). */
export async function propose(personId: string, facts: ProposedFact[], from: ProposeFrom): Promise<{ table: NoticedTable; id: string }[]> {
  if (!dbAvailable || !facts.length) return [];
  const added: { table: NoticedTable; id: string }[] = [];
  const src = { source: from.source, source_ref: from.source_ref.slice(0, 120) };
  try {
    await repo.transaction(async () => {
      for (const f of facts) {
        const table = TABLE_OF[f.kind];
        const label = f.kind === 'lab' ? `${f.test ?? ''} ${f.value ?? ''}` : f.text;
        if ((await known(personId, table, f.kind)).has(looseKey(f.kind, label))) continue;
        let row: { id: string } | null = null;
        if (table === 'medications') row = await repo.medications.suggest(personId, { raw_text: f.text, ...src });
        else if (table === 'allergies') row = await repo.allergies.suggest(personId, { substance: f.text, ...src });
        else if (table === 'conditions') row = await repo.conditions.suggest(personId, { label: f.text, category: 'condition', ...src });
        else if (table === 'lab_results' && f.test && f.value !== undefined)
          row = await repo.labResults.suggest(personId, { test_key: f.test, value: f.value, value_text: String(f.value), unit: f.unit ?? null, ...src });
        else if (table === 'facts') {
          const days = EXPIRES_DAYS[f.kind];
          row = await repo.facts.suggest(personId, {
            kind: f.kind as repo.FactKind,
            text: f.text,
            promise: f.promise ?? null,
            expires_at: days ? Date.now() + days * 86_400_000 : null,
            ...src,
          });
        }
        if (row) added.push({ table, id: row.id });
      }
    });
  } catch (e) {
    console.warn('noticed.propose failed', e);
  }
  if (added.length) bump();
  return added;
}

const KIND_OF_TABLE: Record<Exclude<NoticedTable, 'facts'>, NoticedKind> = {
  medications: 'med',
  allergies: 'allergy',
  conditions: 'condition',
  lab_results: 'lab',
};

/** Waiting suggestions, newest first. */
export async function listNoticed(personId: string, limit = 3): Promise<{ items: NoticedItem[]; total: number }> {
  if (!dbAvailable) return { items: [], total: 0 };
  const parts: string[] = [];
  const params: Bind[] = [];
  for (const table of Object.keys(TEXT_COL) as NoticedTable[]) {
    const kind = table === 'facts' ? 'kind' : `'${KIND_OF_TABLE[table]}'`;
    const live = table === 'facts' ? ' AND (expires_at IS NULL OR expires_at > ?)' : '';
    parts.push(
      `SELECT '${table}' AS tbl, id, ${kind} AS kind, ${TEXT_COL[table]} AS text, source, created_at FROM ${table} WHERE person_id = ? AND status = 'suggested' AND deleted_at IS NULL${live}`,
    );
    params.push(personId);
    if (live) params.push(Date.now());
  }
  const rows = await db().getAllAsync<{ tbl: NoticedTable; id: string; kind: NoticedKind; text: string; source: repo.Source; created_at: number }>(
    `${parts.join(' UNION ALL ')} ORDER BY created_at DESC`,
    ...params,
  );
  return {
    items: rows.slice(0, limit).map((r) => ({ table: r.tbl, id: r.id, kind: r.kind, text: r.text, source: r.source, created_at: r.created_at })),
    total: rows.length,
  };
}

const REPO = {
  medications: repo.medications,
  allergies: repo.allergies,
  conditions: repo.conditions,
  lab_results: repo.labResults,
  facts: repo.facts,
} as const;

/** The person's answer. 'edit' saves their own words and confirms. */
export async function answerNoticed(item: Pick<NoticedItem, 'table' | 'id' | 'kind'>, answer: 'yes' | 'no' | { edit: string }) {
  if (!dbAvailable) return;
  const r = REPO[item.table];
  try {
    if (answer === 'no') await r.reject(item.id);
    else {
      if (typeof answer === 'object') {
        const t = answer.edit.trim().slice(0, 200);
        if (t) {
          if (item.table === 'medications') await repo.medications.update(item.id, { raw_text: t, rxcui: null, display: null });
          else if (item.table === 'allergies') await repo.allergies.update(item.id, { substance: t });
          else if (item.table === 'conditions') await repo.conditions.update(item.id, { label: t });
          else if (item.table === 'facts') await repo.facts.update(item.id, { text: t });
          else if (item.table === 'lab_results') {
            const n = parseFloat(t.replace(/^[a-z0-9]+\s+/i, '').replace(',', '.'));
            if (Number.isFinite(n)) await repo.labResults.update(item.id, { value: n, value_text: String(n) });
          }
        }
      }
      await r.confirm(item.id);
    }
  } finally {
    bump();
    const { refreshMemory } = await import('@/lib/memory');
    refreshMemory().catch(() => {});
  }
}

/** Remove suggestions the person has just saved another way (for example from the pill-photo screen). */
export async function dropNoticed(rows: { table: NoticedTable; id: string }[]) {
  if (!dbAvailable || !rows.length) return;
  for (const x of rows) await REPO[x.table].forget(x.id).catch(() => {});
  bump();
}

/** The inbox for one person: up to `limit` items and the total waiting. */
export function useNoticed(personId: string, limit = 3) {
  const v = useVersion();
  const [state, setState] = useState<{ items: NoticedItem[]; total: number }>({ items: [], total: 0 });
  const refresh = useCallback(() => {
    listNoticed(personId, limit)
      .then(setState)
      .catch(() => setState({ items: [], total: 0 }));
  }, [personId, limit]);
  useEffect(refresh, [refresh, v]);
  return { ...state, refresh };
}
