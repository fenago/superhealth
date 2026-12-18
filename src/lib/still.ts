/**
 * Is the phone still enough for a check? Pure math (scripts/still-selftest.ts); the sensors are in hooks/use-moving.ts.
 * - shaking: quick movement left after taking away gravity and slow tilting, in half-second pieces
 * - riding: the phone's speed, when location is already allowed (a smooth highway barely shakes a phone)
 */
export type Shake = { t: number; x: number; y: number; z: number };
export type Moving = 'still' | 'phone' | 'car';

/**
 * In g. Was 0.03, then 0.06: both scolded people who were sitting still. In a real recording a hand at rest measured
 * 0.017 on average with short bursts to 0.15 as the finger found its place: at 0.1 that person is never told they are
 * moving, and a car still is. While the heartbeat is clear the screen says nothing at all (hooks/use-finger-pulse.ts).
 */
export const SHAKE_LIMIT = 0.1;
/** Phone held out in front of the face. */
export const SHAKE_LIMIT_HELD = 0.1;
/** Faster than walking or an easy jog (m/s; about 9 mph). */
export const RIDE_SPEED = 4;
/** Still riding for this long after the last fast moment: a red light. */
export const RIDE_HOLD_MS = 60_000;
/** More of the recording than this spent shaking, and the number can't be trusted. */
export const SHAKE_SHARE = 0.34;

/** Strength of quick shaking (g) in each half second. Times in ms. */
export function shakes(xs: readonly Shake[]): number[] {
  if (xs.length < 5) return [];
  const out: number[] = [];
  const t0 = xs[0].t;
  let i = 0;
  for (let k = 0; i < xs.length; k++) {
    const part: Shake[] = [];
    while (i < xs.length && xs[i].t < t0 + (k + 1) * 500) part.push(xs[i++]);
    if (part.length < 4) continue;
    // Take away the straight line through the piece: gravity, plus slow tilting or breathing.
    const n = part.length;
    const mid = (n - 1) / 2;
    let den = 0;
    for (let j = 0; j < n; j++) den += (j - mid) ** 2;
    let e = 0;
    for (const a of ['x', 'y', 'z'] as const) {
      let m = 0;
      let s = 0;
      for (const p of part) m += p[a] / n;
      for (let j = 0; j < n; j++) s += ((j - mid) * part[j][a]) / den;
      for (let j = 0; j < n; j++) e += (part[j][a] - m - s * (j - mid)) ** 2 / n;
    }
    out.push(Math.sqrt(e));
  }
  return out;
}

/** Share of a recording spent shaking over the limit (0 to 1). */
export function shakeShare(xs: readonly Shake[], limit = SHAKE_LIMIT): number {
  const s = shakes(xs);
  return s.length ? s.filter((v) => v > limit).length / s.length : 0;
}

/** Right now: at least half of the last 3 seconds shaking. One bump or tap doesn't count. */
export function shakingNow(xs: readonly Shake[], limit = SHAKE_LIMIT): boolean {
  if (!xs.length) return false;
  const end = xs[xs.length - 1].t;
  const s = shakes(xs.filter((x) => end - x.t <= 3000));
  return s.length >= 4 && s.filter((v) => v > limit).length * 2 >= s.length;
}

/** One position from the phone. `speed` in m/s, `acc` in meters. */
export type Fix = { t: number; speed: number | null; acc: number | null; lat: number; lon: number };
/** Indoors a phone's position jumps around and reports a speed nobody is going: fixes this vague don't count. */
const FIX_ACC = 25;
/** This many in a row, over at least this long. */
const FIX_N = 4;
const FIX_MS = 6000;

/**
 * Really riding: several good positions in a row, all fast, and the phone truly got somewhere. One jumpy position
 * told people on a sofa they were in a moving car.
 */
export function ridingFixes(fixes: readonly Fix[]): boolean {
  const last = fixes.slice(-FIX_N);
  if (last.length < FIX_N || last.some((f) => (f.speed ?? -1) < RIDE_SPEED || f.acc == null || f.acc > FIX_ACC)) return false;
  const a = last[0];
  const b = last[last.length - 1];
  const secs = (b.t - a.t) / 1000;
  if (secs * 1000 < FIX_MS) return false;
  const rad = Math.PI / 180;
  const meters = Math.hypot((b.lat - a.lat) * 111_320, (b.lon - a.lon) * 111_320 * Math.cos(a.lat * rad));
  return meters >= Math.max(2 * FIX_ACC, 0.6 * RIDE_SPEED * secs);
}

/** Speeds (m/s) with their times: riding now, or within the last minute. Unknown speeds come as null or below 0. */
export function ridingAt(lastFast: number | null, now: number): boolean {
  return lastFast != null && now - lastFast <= RIDE_HOLD_MS;
}

/**
 * How clear a camera pulse must be to count (0 to 1). A shaky hand only raises the bar: the signal itself decides.
 * In a moving car nothing counts, because the road has a steady rhythm of its own.
 */
export const SHAKY_QUALITY = 0.5;
export const clearEnough = (quality: number, moved: 'phone' | 'car' | null) => (moved === 'car' ? false : moved === 'phone' ? quality >= SHAKY_QUALITY : true);

/** At the end of a check: why the reading can't be trusted, or null when it can. */
export function movedDuring(o: { share: number; rode: boolean }): 'phone' | 'car' | null {
  return o.rode ? 'car' : o.share > SHAKE_SHARE ? 'phone' : null;
}
