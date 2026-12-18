/**
 * Pure helpers for moving the last profile-type kv values into the graph's records
 * (docs/architecture/graph-coverage.md: G10 high deductible, G11 ZIP, G12 what the person came for,
 * G13 step goal, G14 steps per day, G19 "none" answers, T4 steadiness checks).
 * No React Native imports: checked by scripts/graph-gaps-profile-selftest.ts with bun.
 */
import type { NeedId } from '@/lib/needs';

type FactLike = { kind: string; text: string };

/* ---------------- G12: what the person came for → facts kind goal, with its promise ---------------- */

/** The words saved for each need (the AI reads them) and the promise it belongs to. */
export const NEED_FACT: Record<NeedId, { text: string; promise: 'doctor' | 'medicine' | 'labs' | null }> = {
  doctor: { text: 'Came for: seeing a doctor', promise: 'doctor' },
  sick: { text: 'Came for: care when sick', promise: 'doctor' },
  care: { text: 'Came for: ongoing care', promise: 'doctor' },
  medicine: { text: 'Came for: lower medicine prices', promise: 'medicine' },
  labs: { text: 'Came for: lab tests', promise: 'labs' },
  bills: { text: 'Came for: help with medical bills', promise: null },
  understand: { text: 'Came for: understanding health information', promise: null },
  storm: { text: 'Came for: help in a storm or disaster', promise: null },
};
const NEED_BY_TEXT = new Map(Object.entries(NEED_FACT).map(([id, f]) => [f.text.toLowerCase(), id as NeedId]));

/** The goal facts for these needs, in order, no repeats. */
export function needFacts(ids: string[]): { id: NeedId; text: string; promise: 'doctor' | 'medicine' | 'labs' | null }[] {
  return [...new Set(ids)].filter((id): id is NeedId => id in NEED_FACT).map((id) => ({ id, ...NEED_FACT[id] }));
}
/** The needs read back from saved facts (only goal facts written by needFacts count). */
export function needsFromFacts(rows: FactLike[]): NeedId[] {
  const out: NeedId[] = [];
  for (const r of rows) {
    if (r.kind !== 'goal') continue;
    const id = NEED_BY_TEXT.get(r.text.trim().toLowerCase());
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}
export const isNeedFact = (r: FactLike) => r.kind === 'goal' && NEED_BY_TEXT.has(r.text.trim().toLowerCase());

/* ---------------- G10: high deductible or copays → facts kind insurance ---------------- */

export const UNDER_TEXT = 'High deductible or copays';
/** The one fact the "High deductible or copays" box owns (other insurance sentences are left alone, so unticking works). */
export const isUnderSwitchFact = (r: FactLike) => r.kind === 'insurance' && r.text.trim().toLowerCase() === UNDER_TEXT.toLowerCase();

/* ---------------- G11: ZIP → people.zip ---------------- */

/** Five digits, or '' when it isn't a ZIP. */
export const cleanZip = (z: string | null | undefined) => {
  const d = String(z ?? '').replace(/\D/g, '');
  return d.length >= 5 ? d.slice(0, 5) : '';
};
/** The ZIP to copy into people.zip: only when the record has none and the old value is a real ZIP. */
export const zipToCopy = (kv: string | null | undefined, row: string | null | undefined): string | null => (cleanZip(row) ? null : cleanZip(kv) || null);

/* ---------------- G13: daily step goal → facts kind goal ---------------- */

export const DEFAULT_STEP_GOAL = 7000;
export const stepGoalText = (n: number) => `Step goal: ${Math.round(n)} steps a day`;
const STEP_GOAL_RE = /^Step goal: (\d{3,6}) steps a day$/i;
export const isStepGoalFact = (r: FactLike) => r.kind === 'goal' && STEP_GOAL_RE.test(r.text.trim());
/** The newest saved step goal (rows in saved order, oldest first), else undefined. */
export function stepGoalOf(rows: FactLike[]): number | undefined {
  let g: number | undefined;
  for (const r of rows) {
    const m = r.kind === 'goal' ? STEP_GOAL_RE.exec(r.text.trim()) : null;
    if (m) g = Number(m[1]);
  }
  return g;
}
/** The old kv goal is copied only when it isn't the default. */
export const stepGoalToCopy = (kv: string | null | undefined): number | null => {
  const n = parseInt(kv ?? '', 10);
  return Number.isFinite(n) && n > 0 && n !== DEFAULT_STEP_GOAL ? n : null;
};

/* ---------------- G14: steps per day → vitals name Steps ---------------- */

export type StepRow = { id: string; day: string; steps: number };
/**
 * What to write for a steps log: days not in the record are added; a day whose count grew (the day isn't over
 * yet) is raised. A smaller count never lowers a saved day.
 */
export function stepsPlan(have: StepRow[], log: Record<string, number>): { add: { day: string; steps: number }[]; raise: { id: string; steps: number }[] } {
  const byDay = new Map<string, StepRow>();
  for (const r of have) {
    const old = byDay.get(r.day);
    if (!old || r.steps > old.steps) byDay.set(r.day, r);
  }
  const add: { day: string; steps: number }[] = [];
  const raise: { id: string; steps: number }[] = [];
  for (const [day, n] of Object.entries(log).sort(([a], [b]) => a.localeCompare(b))) {
    const steps = Math.round(n);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(steps) || steps <= 0) continue;
    const r = byDay.get(day);
    if (!r) add.push({ day, steps });
    else if (steps > r.steps) raise.push({ id: r.id, steps });
  }
  return { add, raise };
}
/** Steps rows back to the day → steps map the badges and Wrapped use (largest per day). */
export function stepsLog(rows: { measured_on: string | null; value_num?: number | null; value_text: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (!r.measured_on) continue;
    const n = r.value_num ?? parseFloat(r.value_text);
    if (Number.isFinite(n)) out[r.measured_on] = Math.max(out[r.measured_on] ?? 0, Math.round(n));
  }
  return out;
}
export const stepsExternalId = (day: string) => `steps-${day}`;

/* ---------------- T4: steadiness checks → vitals name Steadiness ---------------- */

/** One steadiness check as a vitals row (device series: the phone's motion sensor). */
export function steadyVital(c: { id: string; at: number; mode: string; rmsMg: number; freqHz: number | null }) {
  const day = new Date(c.at).toLocaleDateString('en-CA');
  return {
    name: 'Steadiness' as const,
    value_text: String(Math.round(c.rmsMg * 10) / 10),
    unit: 'mg',
    measured_on: day,
    measured_at: c.at,
    context: c.freqHz != null ? `${c.mode}; ${Math.round(c.freqHz * 10) / 10} Hz` : c.mode,
    external_id: `steady-${c.id}`,
    device: 'phone motion sensor',
  };
}

/* ---------------- G19: "none" answers in the start questions → answered_none ---------------- */

export type NoneStep = 'meds' | 'conditions';
/**
 * Steps of the start questions that were answered with "none": marked answered, yet nothing was saved for them.
 * (The start screen marks meds only for a list or "I take none", and conditions only once something was picked.)
 */
export function noneFromStart(answered: string[], has: { meds: boolean; conditions: boolean }): NoneStep[] {
  return (['meds', 'conditions'] as const).filter((s) => answered.includes(s) && !has[s]);
}
