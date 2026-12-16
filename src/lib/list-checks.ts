import { query } from '@/lib/db';
import { entryReadings } from '@/lib/graph/logged-readings';
import type { Row } from '@/lib/graph/points';
import type { VitalRow } from '@/lib/repo';

/** Results of the checks that keep their own list (hearing, vision, nights), as readings. */
export async function listChecks(personId: string): Promise<VitalRow[]> {
  const rows = await query<Row>("SELECT id, person, kind, at, day, data FROM entries WHERE person = ? AND kind IN ('hearing','vision','night')", personId).catch(() => [] as Row[]);
  return rows.flatMap(entryReadings) as unknown as VitalRow[];
}
