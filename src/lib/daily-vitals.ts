import * as repo from '@/lib/repo';
import type { VitalRow } from '@/lib/repo';

/**
 * One reading per day (or per sample) in the person's vitals, kept up to date: a day's total (flights
 * climbed, minutes in daylight, time outside…) grows during the day, so the same row is updated
 * instead of a new one being added. Rows are found by `external_source` + `external_id` (for example
 * 'healthkit' + 'flights:2026-12-15', or 'manual' + 'outdoors:life-space:2026-12-15').
 * A row the person deleted or said no to is never brought back or changed.
 */
export type DailyVital = {
  name: string;
  value_text: string;
  value_num?: number | null;
  value2_num?: number | null;
  unit: string | null;
  measured_on: string; // YYYY-MM-DD, local
  measured_at: number;
  external_source: 'healthkit' | 'health_connect' | 'manual';
  external_id: string;
  source: 'healthkit' | 'health_connect' | 'other';
  source_detail?: string | null;
  source_ref?: string | null;
  context?: string | null;
  device?: string | null;
};

export type Known = Map<string, VitalRow>;
const keyOf = (src: string | null | undefined, id: string) => `${src ?? ''}:${id}`;

/** Every row of the person that came from somewhere with an id (deleted and rejected ones too). */
export async function knownVitals(personId: string): Promise<Known> {
  const rows = await repo.vitals.list(personId, { status: ['suggested', 'confirmed', 'rejected'], includeDeleted: true }).catch(() => [] as VitalRow[]);
  return new Map(rows.filter((r) => r.external_id).map((r) => [keyOf(r.external_source, r.external_id!), r]));
}

/** Adds the reading, or updates it when its value changed. Returns what happened. */
export async function upsertVital(personId: string, v: DailyVital, known?: Known): Promise<'added' | 'updated' | 'same' | 'kept'> {
  const k = known ?? (await knownVitals(personId));
  const hit = k.get(keyOf(v.external_source, v.external_id));
  if (hit) {
    if (hit.deleted_at || hit.status === 'rejected') return 'kept';
    if (hit.value_text === v.value_text && (hit.context ?? null) === (v.context ?? null)) return 'same';
    const [a, b] = repo.vitalNumbers(v.value_text);
    const patch = { value_text: v.value_text, value_num: v.value_num !== undefined ? v.value_num : a, value2_num: v.value2_num !== undefined ? v.value2_num : b, measured_at: v.measured_at, context: v.context ?? null, device: v.device ?? null };
    await repo.vitals.update(hit.id, patch as never, 'import');
    k.set(keyOf(v.external_source, v.external_id), { ...hit, ...patch } as VitalRow);
    return 'updated';
  }
  // Leave out empty fields, so the numbers are worked out from the text when not given.
  const input = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  const row = await repo.vitals.add(personId, { ...input, status: 'confirmed' } as never);
  k.set(keyOf(v.external_source, v.external_id), row);
  return 'added';
}

/** Local YYYY-MM-DD. */
export const ymd = (d: Date | number) => new Date(d).toLocaleDateString('en-CA');
