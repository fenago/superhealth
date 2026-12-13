/**
 * Video visit vitals kit (tools/vitals-kit.tsx): the numbers a person gathers in two minutes before
 * a video visit, and calm words for each one. Pure (no phone needed), tested by
 * scripts/sensor-camera-selftest.ts.
 *
 * Never a diagnosis. Each value is only:
 * - ok:        in the usual range for a resting adult,
 * - tell:      outside it, so "Tell the doctor about this",
 * - emergency: far outside it, so the existing 911 card shows.
 *
 * NEEDS CLINICIAN REVIEW: the cut-offs below are common adult triage numbers, written down by an
 * engineer. A clinician should confirm them (and what to do for children, pregnancy and older adults).
 */
export type VitalId = 'pulse' | 'breath' | 'temp' | 'bp' | 'glucose';
export type VitalLevel = 'ok' | 'tell' | 'emergency';

export type KitValues = {
  pulse?: number | null;
  breath?: number | null;
  /** Always stored in °F. */
  tempF?: number | null;
  sys?: number | null;
  dia?: number | null;
  glucose?: number | null;
};

export type VitalJudgement = { id: VitalId; level: VitalLevel; why: 'low' | 'high' | 'ok' };

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** One verdict per value given. */
export function judgeVitals(v: KitValues): VitalJudgement[] {
  const out: VitalJudgement[] = [];
  const add = (id: VitalId, val: number | null, lowE: number, lowT: number, highT: number, highE: number) => {
    if (val == null) return;
    const level: VitalLevel = val <= lowE || val >= highE ? 'emergency' : val < lowT || val > highT ? 'tell' : 'ok';
    out.push({ id, level, why: level === 'ok' ? 'ok' : val < lowT ? 'low' : 'high' });
  };
  // Resting pulse: usual 60–100. Very slow or very fast at rest is an emergency.
  add('pulse', n(v.pulse), 40, 50, 100, 150);
  // Breaths a minute at rest: usual 12–20.
  add('breath', n(v.breath), 8, 12, 20, 30);
  // Temperature in °F: fever from 100.4; 105 or more, or 95 or less, is an emergency.
  add('temp', n(v.tempF), 95, 97, 100.3, 105);
  // Blood pressure: the worse of the top and bottom numbers.
  const sys = n(v.sys);
  const dia = n(v.dia);
  if (sys != null || dia != null) {
    const e = (sys != null && (sys >= 180 || sys < 80)) || (dia != null && dia >= 120);
    const tl = (sys != null && (sys >= 140 || sys < 90)) || (dia != null && dia >= 90);
    out.push({ id: 'bp', level: e ? 'emergency' : tl ? 'tell' : 'ok', why: e || tl ? (sys != null && sys < 90 ? 'low' : 'high') : 'ok' });
  }
  // Blood sugar (mg/dL), any time of day: under 70 is low, over 250 is high.
  add('glucose', n(v.glucose), 54, 70, 250, 400);
  return out;
}

/** True when any value belongs on the 911 card. */
export const hasEmergency = (js: VitalJudgement[]) => js.some((j) => j.level === 'emergency');

/**
 * A typed temperature as °F. Accepts "101.2", "38.5" (read as °C when it can only be Celsius), or a
 * unit the person picked. null for anything that can't be a body temperature.
 */
export function tempToF(text: string, unit: 'F' | 'C' | 'auto' = 'auto'): number | null {
  const m = String(text).replace(',', '.').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = Number(m[0]);
  let f: number;
  if (unit === 'C' || (unit === 'auto' && v >= 30 && v <= 45)) f = (v * 9) / 5 + 32;
  else f = v;
  f = Math.round(f * 10) / 10;
  return f >= 85 && f <= 115 ? f : null;
}

/** "128/82" or "128 over 82" → { sys, dia }. */
export function parseBP(text: string): { sys: number; dia: number } | null {
  const m = String(text).match(/(\d{2,3})\s*(?:\/|over|sobre|sou)\s*(\d{2,3})/i);
  if (!m) return null;
  const sys = Number(m[1]);
  const dia = Number(m[2]);
  if (sys < 50 || sys > 300 || dia < 20 || dia > 200 || dia >= sys) return null;
  return { sys, dia };
}

/** A typed whole number in a plausible range, else null. */
export function plainNumber(text: string, lo: number, hi: number): number | null {
  const m = String(text).replace(',', '.').match(/\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = Number(m[0]);
  return v >= lo && v <= hi ? Math.round(v) : null;
}
