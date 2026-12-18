/** Readings ↔ vitals rows: pure, so scripts/care-selftest.ts checks them with bun (readings.ts saves them). */
export type Reading = { t: number; kind: 'bp' | 'glucose'; sys?: number; dia?: number; pulse?: number; mgdl?: number; fasting?: boolean };

/** The vitals rows a reading becomes (pure; checked by scripts/care-selftest.ts). */
export function readingRows(r: Reading): { name: string; value_text: string; unit: string; context: string | null }[] {
  if (r.kind === 'bp' && r.sys && r.dia) {
    const out = [{ name: 'Blood pressure', value_text: `${r.sys}/${r.dia}`, unit: 'mmHg', context: null as string | null }];
    if (r.pulse) out.push({ name: 'Heart rate', value_text: String(r.pulse), unit: 'bpm', context: 'from the blood pressure cuff' });
    return out;
  }
  if (r.kind === 'glucose' && r.mgdl) return [{ name: 'Blood sugar', value_text: String(Math.round(r.mgdl)), unit: 'mg/dL', context: r.fasting === undefined ? null : r.fasting ? 'fasting' : 'after eating' }];
  return [];
}

/** Vitals rows back into readings (a cuff's pulse joins the pressure taken at the same moment). Pure. */
export function rowsToReadings(rows: { name: string; value_text: string; value_num?: number | null; value2_num?: number | null; measured_at?: number | null; measured_on: string | null; created_at: number; context?: string | null }[]): Reading[] {
  const at = (r: (typeof rows)[number]) => r.measured_at ?? (r.measured_on ? Date.parse(`${r.measured_on}T12:00:00`) : r.created_at);
  const pulses = new Map(rows.filter((r) => r.name === 'Heart rate' && r.measured_at).map((r) => [r.measured_at as number, Number(r.value_num ?? parseFloat(r.value_text))]));
  const out: Reading[] = [];
  for (const r of rows) {
    if (r.name === 'Blood pressure') {
      const [sys, dia] = r.value_text.split('/').map((x) => parseFloat(x));
      if (sys && dia) out.push({ t: at(r), kind: 'bp', sys, dia, pulse: (r.measured_at && pulses.get(r.measured_at)) || undefined });
    } else if (r.name === 'Blood sugar') {
      const mgdl = Number(r.value_num ?? parseFloat(r.value_text));
      if (mgdl) out.push({ t: at(r), kind: 'glucose', mgdl, fasting: r.context === 'fasting' ? true : r.context === 'after eating' ? false : undefined });
    }
  }
  return out.sort((a, b) => b.t - a.t);
}

