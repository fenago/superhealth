import { useCallback, useEffect, useState } from 'react';

import { dbAvailable } from '@/lib/db';
import { saveReading } from '@/lib/readings';

/**
 * Saving and reading back the depth-sensor body checks (swelling, breathing, range). Every result is a confirmed
 * row in the person's `vitals` (the graph reads it); `source_detail` says how it was measured (depth_camera,
 * camera_motion, tap_count, body_tracking, phone_motion, tape). Nothing lives only in kv. The math is in depth-math.ts.
 */
export type CheckRow = { id: string; name: string; value: number; unit: string | null; at: number; detail: string | null; context: string | null };

/** Save one result. Returns 'saved', or 'failed' (the screen says so), or null where there is no record (web). */
export async function saveCheck(personId: string, r: { name: string; value: number | string; unit?: string; tool: string; context?: string }): Promise<'saved' | 'failed' | null> {
  try {
    const row = await saveReading(personId, { name: r.name, value: String(r.value), unit: r.unit, tool: r.tool, context: r.context });
    return row ? 'saved' : null;
  } catch (e) {
    console.warn('depth check save', e);
    return 'failed';
  }
}

/** This person's saved results with these names, oldest first ([] where there is no record). */
export async function loadChecks(personId: string, names: readonly string[]): Promise<CheckRow[]> {
  if (!dbAvailable) return [];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const repo = require('@/lib/repo') as typeof import('@/lib/repo');
  const want = new Set(names);
  return (await repo.vitals.list(personId))
    .filter((v) => want.has(v.name))
    .map((v) => ({ id: v.id, name: v.name, value: Number(v.value_num ?? parseFloat(v.value_text)), unit: v.unit, at: v.measured_at ?? v.created_at, detail: v.source_detail ?? null, context: v.context ?? null }))
    .filter((v) => Number.isFinite(v.value))
    .sort((a, b) => a.at - b.at);
}

/** Live version of loadChecks; call `reload()` after saving. */
export function useChecks(personId: string, names: readonly string[]) {
  const key = names.join('|');
  const [rows, setRows] = useState<CheckRow[] | null>(null);
  const [v, setV] = useState(0);
  useEffect(() => {
    let live = true;
    loadChecks(personId, key.split('|'))
      .then((r) => live && setRows(r))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [personId, key, v]);
  const reload = useCallback(() => setV((x) => x + 1), []);
  return { rows, reload };
}
