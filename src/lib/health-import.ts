import * as repo from '@/lib/repo';
import { externalSource, isAvailable, readRange, markSynced, type HealthSample, type HealthType } from '@/lib/health-source';

/**
 * Copy readings from the phone's health store (Apple Health or Health Connect) into the person's
 * vitals, so they show on the You tab, in the doctor report and to the AI.
 *
 * - Only blood pressure, weight, blood sugar, resting heart rate and oxygen; the latest one per type
 *   per day, for the last `days` days.
 * - Each row keeps where it came from and the store's own id in `source_ref`
 *   ("healthkit:<uuid>" or "health_connect:<record id>"). A reading already saved, or one the person
 *   deleted or said no to, is never saved again.
 * - The store and its id are also in `external_source` / `external_id` (unique per person, so a
 *   re-sync can't save a sample twice), and `measured_at` keeps the time.
 * - `source` is 'healthkit' (iPhone) or 'health_connect' (Android). The repo stores the Android one
 *   as source 'other' + source_detail 'health_connect' (the v1 CHECK on `source`; repo/base.ts).
 */
const KINDS: { type: HealthType; name: string; text: (s: HealthSample) => string; unit: string }[] = [
  { type: 'bloodPressure', name: 'Blood pressure', text: (s) => `${s.value}/${s.value2}`, unit: 'mmHg' },
  { type: 'weight', name: 'Weight', text: (s) => String(Math.round(s.value * 10) / 10), unit: 'lb' },
  { type: 'glucose', name: 'Blood sugar', text: (s) => String(Math.round(s.value)), unit: 'mg/dL' },
  { type: 'restingHeartRate', name: 'Resting heart rate', text: (s) => String(Math.round(s.value)), unit: 'bpm' },
  { type: 'oxygen', name: 'Oxygen level', text: (s) => String(Math.round(s.value)), unit: '%' },
];

const ymd = (d: Date) => d.toLocaleDateString('en-CA');
export const refFor = (id: string) => `${externalSource}:${id}`;

/** Keep the newest sample of each local day (samples arrive newest first). */
export function latestPerDay(xs: HealthSample[]): HealthSample[] {
  const seen = new Set<string>();
  return xs.filter((s) => {
    const d = ymd(s.end);
    if (seen.has(d)) return false;
    seen.add(d);
    return true;
  });
}

/** Returns how many new readings were saved. Safe to call often: duplicates are skipped. */
export async function importHealthReadings(personId: string, days = 30): Promise<number> {
  if (!isAvailable()) return 0;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  // Every row, including deleted and rejected ones, so nothing comes back after the person removed it.
  const have = await repo.vitals.list(personId, { status: ['suggested', 'confirmed', 'rejected'], includeDeleted: true }).catch(() => []);
  const known = new Set([
    ...have.map((r) => r.source_ref).filter(Boolean),
    ...have.filter((r) => r.external_id).map((r) => `${r.external_source ?? externalSource}:${r.external_id}`),
  ]);
  let added = 0;
  for (const k of KINDS) {
    const xs = latestPerDay(await readRange(k.type, from, to)).filter((s) => k.type !== 'bloodPressure' || s.value2 != null);
    for (const s of xs) {
      const ref = refFor(s.id);
      if (known.has(ref)) continue;
      await repo.vitals.add(personId, {
        name: k.name,
        value_text: k.text(s),
        unit: k.unit,
        measured_on: ymd(s.end),
        measured_at: s.end.getTime(),
        status: 'confirmed',
        source: externalSource,
        source_ref: ref,
        external_source: externalSource,
        external_id: s.id,
      });
      known.add(ref);
      added++;
    }
  }
  markSynced();
  return added;
}
