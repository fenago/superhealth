import { dbAvailable, query, serialWrite } from '@/lib/db';
import { db, now, uuid } from '@/lib/repo/base';
import type { LogEntry, NextStep, StepEventName, StepFeatures, Surface } from './types';

/**
 * What the person did with each card (table step_log), so the next ones fit them better. It stays on this phone: never in
 * a prompt, a backup or anything sent, with no names and no health values. Deleted with the person. Not a health record,
 * so it does not wake the graph (serialWrite, not repo write). Without a database (web), it lasts until the page closes.
 */
const DAY = 86_400_000;
const KEEP_DAYS = 180;
const memory = new Map<string, LogEntry[]>();

const featuresOf = (s: string | null | undefined): StepFeatures | null => {
  if (!s) return null;
  try {
    const f = JSON.parse(s) as StepFeatures;
    return f && typeof f === 'object' ? f : null;
  } catch {
    return null;
  }
};

export async function loadLog(person: string): Promise<LogEntry[]> {
  const rows = dbAvailable
    ? await query<Omit<LogEntry, 'features'> & { features: string | null }>(`SELECT id, step_id AS stepId, promise, source, event, surface, sig, features, at FROM step_log WHERE person_id = ? AND (at > ? OR event = 'not_for_me') ORDER BY at`, person, now() - KEEP_DAYS * DAY).catch((e) => {
        console.warn('step log', e);
        return [];
      })
    : [];
  return [...rows.map((r) => ({ ...r, features: featuresOf(r.features) })), ...(memory.get(person) ?? [])];
}

/**
 * "Forget what the app learned": the step numbers saved with each event go, so the person's own reweighting
 * (rank.ts stepWeights) starts again. The events stay: "Not for me" and Done are the person's own choices.
 */
export async function forgetStepLearning(person: string): Promise<void> {
  memory.set(person, (memory.get(person) ?? []).map((e) => ({ ...e, features: null })));
  if (dbAvailable) await serialWrite(() => db().runAsync('UPDATE step_log SET features = NULL WHERE person_id = ?', person));
}

export type LoggedStep = Pick<NextStep, 'id' | 'promise' | 'source' | 'sig'> & Partial<Pick<NextStep, 'impact' | 'effort' | 'dollarsPerYear' | 'overdueDays' | 'route'>>;

const KIND: Partial<Record<string, string>> = { rule: 'proactive', risk: 'predictive', price: 'prescriptive', result: 'prescriptive', urgent: 'prescriptive' };

/** One event. Returns it, so Undo can take it back. */
export async function logStep(person: string, s: LoggedStep, event: StepEventName, surface: Surface, extra: { rank?: number; priority?: number } = {}): Promise<LogEntry> {
  const f: StepFeatures = { impact: s.impact, effort: s.effort, dollarsPerYear: s.dollarsPerYear, overdueDays: s.overdueDays };
  const e: LogEntry = { id: dbAvailable ? uuid() : `${now()}-${Math.random()}`, stepId: s.id, promise: s.promise, source: s.source, event, surface, sig: s.sig, at: now(), features: f };
  const keep = () => void memory.set(person, [...(memory.get(person) ?? []), e]);
  // Marked Done by the person: an AI answer whose button led here counts as one that helped (answer-feedback.ts).
  if (event === 'done') {
    // Loaded here only: the chat's code stays out of the next-steps list.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require('@/lib/answer-feedback') as typeof import('@/lib/answer-feedback')).stepDoneAfterAnswer(person, { route: s.route, promise: s.promise });
    } catch {
      // Learning from it is extra: the step is still logged.
    }
  }
  if (!dbAvailable) {
    keep();
    return e;
  }
  const features = JSON.stringify(f);
  await serialWrite(async () => {
    await db().runAsync(
      'INSERT INTO step_log (id, person_id, step_id, promise, kind, source, event, surface, rank, priority, sig, features, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      e.id, person, s.id, s.promise, KIND[s.source] ?? 'proactive', s.source, event, surface, extra.rank ?? null, extra.priority ?? null, s.sig, features, e.at,
    );
    if (event === 'shown') await db().runAsync("DELETE FROM step_log WHERE person_id = ? AND at < ? AND event != 'not_for_me'", person, e.at - KEEP_DAYS * DAY);
  }).catch((err) => {
    // Still respected until the app closes, even if the phone could not save it.
    console.warn('step log', err);
    keep();
  });
  return e;
}

export async function unlogStep(person: string, id: string): Promise<void> {
  memory.set(person, (memory.get(person) ?? []).filter((e) => e.id !== id));
  if (dbAvailable) await serialWrite(() => db().runAsync('DELETE FROM step_log WHERE id = ? AND person_id = ?', id, person));
}
