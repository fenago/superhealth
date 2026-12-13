/**
 * NEEDS CLINICIAN REVIEW before launch.
 *
 * Stroke check (FAST: Face, Arms, Speech, Time) decision rules for tools/fast.tsx. Pure: no phone
 * APIs, so scripts/sensor-motion-selftest.ts can check it with bun.
 *
 * Safety rules, enforced here and tested:
 * - ANY positive sign (a "yes" answer, a droop the AI saw, an arm that drifted, speech that didn't
 *   match) means "Call 911 now".
 * - The check never says "you are fine". With no signs found, it still says to call 911 if worried,
 *   because stroke signs can come and go.
 * - The phone's measurements can only ADD a warning sign. They can never cancel what the person saw.
 */
import type { Sample } from '@/lib/tremor';

export type YesNo = 'yes' | 'no' | null;
export type Sign = 'face' | 'arm' | 'speech';

export type ArmResult = { driftDeg: number; ok: boolean };
export type FastInput = {
  /** "Does one side of the face droop?" */
  face: YesNo;
  /** Rough symmetry read of the selfie by the AI, when it could run. */
  faceAuto?: 'droop' | 'even' | 'unsure' | null;
  /** Phone held out, eyes closed, 10 seconds per arm. */
  armLeft?: ArmResult | null;
  armRight?: ArmResult | null;
  /** "Did an arm drift down or feel weak?" */
  arm?: YesNo;
  /** "Was speech slurred or strange?" */
  speech: YesNo;
  /** 0..1, how well the spoken sentence matched (null when not tried or nothing was heard). */
  speechScore?: number | null;
};

export type FastDecision = {
  call911: boolean;
  signs: Sign[];
  /** The headline to show. There is no "you are fine" key on purpose. */
  key: 'fast.callNow' | 'fast.noSigns';
};

/** An arm whose gravity direction moved this much while held out counts as drifting. */
export const DRIFT_DEG = 10;
/** Spoken sentence match below this (when words were heard) counts as a speech sign. */
export const SPEECH_MIN = 0.6;

/** Mean direction of gravity over a stretch of samples. */
function meanVec(s: Sample[]) {
  const n = s.length || 1;
  return { x: s.reduce((a, p) => a + p.x, 0) / n, y: s.reduce((a, p) => a + p.y, 0) / n, z: s.reduce((a, p) => a + p.z, 0) / n };
}

/**
 * How far the phone tilted while held out (accelerometer, g). Compares gravity's direction in the
 * first 1.5 seconds (after a 1-second settle) with the last 1.5 seconds. An arm that sinks or turns
 * tilts the phone. Needs about 6+ seconds of samples.
 */
export function armDrift(s: Sample[]): ArmResult {
  if (s.length < 10) return { driftDeg: 0, ok: false };
  const t0 = s[0].t;
  const t1 = s[s.length - 1].t;
  if (t1 - t0 < 6000) return { driftDeg: 0, ok: false };
  const first = s.filter((p) => p.t >= t0 + 1000 && p.t < t0 + 2500);
  const last = s.filter((p) => p.t > t1 - 1500);
  if (first.length < 3 || last.length < 3) return { driftDeg: 0, ok: false };
  const a = meanVec(first);
  const b = meanVec(last);
  const na = Math.hypot(a.x, a.y, a.z);
  const nb = Math.hypot(b.x, b.y, b.z);
  if (na < 0.3 || nb < 0.3) return { driftDeg: 0, ok: false };
  const cos = Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (na * nb)));
  return { driftDeg: (Math.acos(cos) * 180) / Math.PI, ok: true };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

/**
 * How well what was heard matches the sentence: the share of the sentence's words heard, in order
 * (longest common subsequence of words). 1 = every word. null when nothing was heard.
 */
export function speechMatch(target: string, heard: string): number | null {
  const a = norm(target);
  const b = norm(heard);
  if (!b.length) return null;
  if (!a.length) return 0;
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length] / a.length;
}

/** The decision. Any positive sign → call 911. Never "fine". */
export function fastDecision(i: FastInput): FastDecision {
  const signs: Sign[] = [];
  if (i.face === 'yes' || i.faceAuto === 'droop') signs.push('face');
  const drift = [i.armLeft, i.armRight].some((a) => !!a && a.ok && a.driftDeg >= DRIFT_DEG);
  if (i.arm === 'yes' || drift) signs.push('arm');
  if (i.speech === 'yes' || (i.speechScore != null && i.speechScore < SPEECH_MIN)) signs.push('speech');
  return signs.length ? { call911: true, signs, key: 'fast.callNow' } : { call911: false, signs, key: 'fast.noSigns' };
}

/** "Last known well" shown big for paramedics: minutes since, and the clock time. */
export function sinceText(lastWell: number, now: number): { minutes: number; hours: number; mins: number } {
  const minutes = Math.max(0, Math.round((now - lastWell) / 60_000));
  return { minutes, hours: Math.floor(minutes / 60), mins: minutes % 60 };
}
