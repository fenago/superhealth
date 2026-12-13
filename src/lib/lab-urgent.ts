/**
 * Urgent lab results (Labs promise, safety). Pure: scripts/lab-parse-selftest.ts checks it with bun.
 *
 * A result is URGENT when the lab flagged it as critical (HH, LL, C, CRIT, PANIC, *), or when its value
 * crosses the critical-value table below. Then the screens show a fixed card (written in code, never by
 * the AI): call your doctor today, and 911 for feeling very sick. lab-analysis.ts also marks the line
 * "URGENT" so the AI says it first.
 *
 * NEEDS CLINICIAN REVIEW: the critical-value table (docs/clinician-signoff.md). Matched by catalog id.
 */

/** Critical limits in the catalog's unit: urgent when strictly below `low` or strictly above `high`. */
export const CRITICAL: Record<string, { low?: number; high?: number; unit: string }> = {
  potassium: { low: 2.8, high: 6.0, unit: 'mmol/L' },
  sodium: { low: 120, high: 160, unit: 'mmol/L' },
  glucose: { low: 54, high: 400, unit: 'mg/dL' },
  hemoglobin: { low: 7, unit: 'g/dL' },
  platelets: { low: 20, unit: 'x10³/µL' },
  inr: { high: 5, unit: 'ratio' },
  calcium: { low: 6.5, high: 13, unit: 'mg/dL' },
};

const CRIT_FLAG = /^(HH|LL|C|CRIT|PANIC|\*)/i;

/** The value in the table's unit, when the printed unit is a common other one. */
function inTableUnit(id: string, value: number, unit: string | null | undefined): number {
  const u = (unit ?? '').toLowerCase().replace(/\s/g, '');
  if (id === 'glucose' && u.includes('mmol')) return value * 18;
  if (id === 'calcium' && u.includes('mmol')) return value * 4.008;
  if (id === 'hemoglobin' && (u === 'g/l' || (!u && value > 30))) return value / 10;
  // Platelets printed per µL (250000) instead of thousands per µL (250).
  if (id === 'platelets' && value >= 1000) return value / 1000;
  return value;
}

export type UrgentInput = {
  /** The catalog test id (data/lab-catalog.ts), when matched. */
  catalogId?: string | null;
  value: number | null;
  unit?: string | null;
  flag?: string | null;
  /** Where the value sits against its usual range, when known (troponin: any value above it). */
  position?: 'in' | 'above' | 'below' | null;
};

/** True when a single result needs a call to the doctor today. */
export function isUrgentResult(r: UrgentInput): boolean {
  if (r.flag && CRIT_FLAG.test(r.flag.trim())) return true;
  const id = r.catalogId ?? '';
  if (id === 'troponin') return r.position === 'above' || /^H/i.test((r.flag ?? '').trim());
  const lim = CRITICAL[id];
  if (!lim || r.value == null || !Number.isFinite(r.value)) return false;
  const v = inTableUnit(id, r.value, r.unit);
  return (lim.low != null && v < lim.low) || (lim.high != null && v > lim.high);
}

/** What lab-analysis.ts line() appends for the AI: "; URGENT" for an urgent result, else nothing. */
export const urgentTag = (r: UrgentInput): string => (isUrgentResult(r) ? '; URGENT' : '');
