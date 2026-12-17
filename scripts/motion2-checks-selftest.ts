/**
 * Motion and vibration checks, pure math (lib/motion-checks-math.ts), on made-up signals. No phone needed.
 * - 30-second chair stand: counts stands at different paces and phone tilts; CDC STEADI norms
 * - Timed Up and Go: finds when the person sat down; the 12-second line
 * - Heartbeat vibrations: heart rate within 3 a minute; regular vs very uneven beats; noise is "unclear"
 * - Foot vibration feel: plan, score, silent checks, flag
 * Run: bun scripts/motion2-checks-selftest.ts
 */
import {
  analyzeScg,
  chairStandNorm,
  chairStandVerdict,
  countChairStands,
  FOOT_CATCH,
  FOOT_MAX,
  footFlag,
  footPlan,
  footScore,
  tugEnd,
  tugRisk,
  type FootAnswer,
  type Sample,
} from '@/lib/motion-checks-math';

let fails = 0;
let passes = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passes++;
  else {
    fails++;
    console.error(`✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail));
  }
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

/** Builds phone readings (g) from an up-down acceleration in m/s², with gravity along a tilted axis. */
function phone(vertMs2: (t: number) => number, seconds: number, rate: number, tilt: [number, number, number], noise: number, seed: number, extra?: (t: number) => [number, number, number]): Sample[] {
  const r = rng(seed);
  const m = Math.hypot(...tilt);
  const u = tilt.map((v) => v / m) as [number, number, number];
  const out: Sample[] = [];
  for (let i = 0; i < seconds * rate; i++) {
    const t = i / rate;
    const f = 1 + vertMs2(t) / 9.81; // feels heavier when speeding up upward
    const e = extra?.(t) ?? [0, 0, 0];
    out.push({ t: 1000 + t * 1000, x: u[0] * f + e[0] + noise * gauss(r), y: u[1] * f + e[1] + noise * gauss(r), z: u[2] * f + e[2] + noise * gauss(r) });
  }
  return out;
}

// ---------------------------------------------------------------- chair stands
/** Smooth rise of `h` m over `up` s, hold, sit over `down` s, hold: acceleration of a cosine move. */
function chairCycle(period: number, h = 0.45, up = 0.9, down = 1.0) {
  const hold = (period - up - down) / 2;
  const move = (tt: number, d: number, sign: number) => sign * (h / 2) * (Math.PI / d) ** 2 * Math.cos((Math.PI * tt) / d);
  return (t: number) => {
    const p = t % period;
    if (p < up) return move(p, up, 1);
    if (p < up + hold) return 0;
    if (p < up + hold + down) return move(p - up - hold, down, -1);
    return 0;
  };
}
for (const [period, tilt, seed] of [
  [2.5, [0, -1, 0], 1],
  [2.0, [0.3, -0.9, 0.3], 2],
  [3.5, [0, -0.7, -0.7], 3],
  [4.5, [-0.2, -0.95, 0.1], 4],
] as [number, [number, number, number], number][]) {
  const xs = phone(chairCycle(period), 30, 100, tilt, 0.02, seed);
  const expect = Math.ceil(30 / period - 1e-9);
  const r = countChairStands(xs);
  check(`chair stands: ${period}s a stand → ${expect}`, r.ok && Math.abs(r.stands - expect) <= 1, { got: r.stands, expect });
}
{
  const still = phone(() => 0, 30, 100, [0, -1, 0], 0.01, 9);
  const r = countChairStands(still);
  check('chair stands: sitting still counts 0', r.ok && r.stands === 0, r);
  check('chair stands: too few readings', countChairStands(phone(() => 0, 30, 10, [0, -1, 0], 0, 1)).problem === 'slow');
  check('chair stands: stopped early', countChairStands(phone(chairCycle(2.5), 5, 100, [0, -1, 0], 0.01, 1)).problem === 'short');
}
check('norm: woman 72 below 10', chairStandNorm(72, 'F') === 10);
check('norm: man 62 below 14', chairStandNorm(62, 'M') === 14);
check('norm: woman 92 below 4', chairStandNorm(92, 'F') === 4);
check('norm: none under 60', chairStandNorm(45, 'M') === null);
check('norm: none without sex', chairStandNorm(70, '') === null);
check('verdict: 9 stands, woman 72 → below', chairStandVerdict(9, 72, 'F') === 'below');
check('verdict: 10 stands, woman 72 → ok', chairStandVerdict(10, 72, 'F') === 'ok');
check('verdict: 50 years → no norm', chairStandVerdict(5, 50, 'F') === 'nonorm');

// ---------------------------------------------------------------- Timed Up and Go
/** Wait `pre` s after Go, stand (1.2 s), walk with 2 steps a second for `walk` s, sit (1.2 s), still for 4 s. */
function tug(pre: number, walk: number, seed: number) {
  const total = pre + 1.2 + walk + 1.2 + 4;
  const r = rng(seed);
  const steps = (t: number): [number, number, number] => {
    if (t < pre) return [0, 0, 0];
    if (t < pre + 1.2) return [0.25 * Math.sin(2 * Math.PI * (t - pre)), 0, 0];
    if (t < pre + 1.2 + walk) return [0.1 * Math.sin(2 * Math.PI * 2 * t), 0.15 * Math.sin(2 * Math.PI * 1 * t) + 0.05 * r(), 0];
    if (t < pre + 2.4 + walk) return [0.3 * Math.sin(2 * Math.PI * (t - pre - 1.2 - walk)), 0, 0];
    return [0, 0, 0];
  };
  return { xs: phone((t) => (t >= pre && t < pre + 2.4 + walk ? 3 * Math.sin(2 * Math.PI * 2 * t) : 0), total, 100, [0.1, -0.95, 0.2], 0.008, seed, steps), expect: pre + 2.4 + walk };
}
for (const [walk, seed] of [
  [6, 1],
  [10.5, 2],
  [16, 3],
] as [number, number][]) {
  const { xs, expect } = tug(0.6, walk, seed);
  const r = tugEnd(xs, xs[0].t);
  check(`TUG: ${expect.toFixed(1)} s`, r.ok && Math.abs((r.seconds ?? 0) - expect) <= 0.6, { got: r.seconds, expect });
}
check('TUG: no movement', tugEnd(phone(() => 0, 15, 100, [0, -1, 0], 0.005, 4), 1000).problem === 'nomove');
{
  const { xs } = tug(0.5, 30, 5);
  const cut = xs.filter((s) => s.t < 1000 + 20000);
  check('TUG: still walking, no stop yet', tugEnd(cut, cut[0].t).problem === 'nostop');
}
check('TUG: 12 s is the fall-risk line', tugRisk(12) && !tugRisk(11.9));

// ---------------------------------------------------------------- Heartbeat vibrations
/** Beats at the given gaps: a 14 Hz ring (the valve snap) plus a smaller one 0.28 s later, with breathing and noise. */
function scg(gaps: number[], seed: number, beatG = 0.012) {
  const onsets: number[] = [];
  let at = 0.4;
  for (const g of gaps) {
    onsets.push(at);
    at += g;
  }
  const seconds = Math.min(at, 30);
  const r = rng(seed);
  const out: Sample[] = [];
  const rate = 100;
  for (let i = 0; i < seconds * rate; i++) {
    const t = i / rate;
    let b = 0;
    for (const o of onsets) {
      const d = t - o;
      if (d >= 0 && d < 0.12) b += beatG * Math.exp(-d / 0.035) * Math.sin(2 * Math.PI * 14 * d);
      const d2 = d - 0.28;
      if (d2 >= 0 && d2 < 0.1) b += 0.4 * beatG * Math.exp(-d2 / 0.03) * Math.sin(2 * Math.PI * 12 * d2);
    }
    const breath = 0.02 * Math.sin(2 * Math.PI * 0.25 * t);
    out.push({ t: 5000 + t * 1000, x: 0.01 * Math.sin(2 * Math.PI * 0.25 * t) + 0.0015 * gauss(r), y: 0.02 + 0.0015 * gauss(r), z: -(1 + b + breath) + 0.0015 * gauss(r) });
  }
  return out;
}
const regular = (bpm: number, n: number, jitter: number, seed: number) => {
  const r = rng(seed);
  return Array.from({ length: n }, () => (60 / bpm) * (1 + jitter * gauss(r)));
};
for (const [bpm, seed] of [
  [52, 1],
  [68, 2],
  [85, 3],
  [110, 4],
] as [number, number][]) {
  const res = analyzeScg(scg(regular(bpm, 70, 0.03, seed), seed));
  check(`SCG: ${bpm} a minute`, res.ok && Math.abs((res.bpm ?? 0) - bpm) <= 3, res);
  check(`SCG: ${bpm} regular`, res.ok && res.irregular === false, res);
}
{
  const r = rng(77);
  const gaps = Array.from({ length: 60 }, () => 0.45 + 0.85 * r());
  const res = analyzeScg(scg(gaps, 7));
  check('SCG: very uneven beats → irregular', res.ok && res.irregular === true, res);
}
{
  const res = analyzeScg(scg(regular(70, 70, 0.03, 8), 8, 0));
  check('SCG: no beats → unclear', !res.ok && res.problem === 'unclear', res);
  const short = scg(regular(70, 10, 0.03, 9), 9);
  check('SCG: too short', analyzeScg(short).problem === 'short');
  const slow = scg(regular(70, 40, 0.03, 9), 9).filter((_, i) => i % 4 === 0);
  check('SCG: 25 readings a second is too slow', analyzeScg(slow).problem === 'slow');
}

// ---------------------------------------------------------------- Foot vibration feel
{
  const plan = footPlan(rng(3));
  check('foot plan: 8 buzzes and 3 silent checks', plan.filter((p) => p.level >= 0).length === FOOT_MAX && plan.filter((p) => p.level < 0).length === FOOT_CATCH);
  check('foot plan: never starts silent', plan[0].level === 0);
  const lv = plan.filter((p) => p.level >= 0).map((p) => p.level);
  check('foot plan: strongest first', lv.every((l, i) => i === 0 || l >= lv[i - 1]));
  check('foot plan: random waits 1.2 to 3 s', plan.every((p) => p.waitMs >= 1200 && p.waitMs <= 3000));
  const answer = (feelUpTo: number, falseTaps: number): FootAnswer[] => {
    let f = falseTaps;
    return plan.map((p) => ({ ...p, felt: p.level < 0 ? f-- > 0 : p.level <= feelUpTo }));
  };
  const all = footScore(answer(3, 0));
  check('foot score: felt all 8', all.score === 8 && all.weakestFelt === 3 && all.reliable);
  const half = footScore(answer(1, 0));
  check('foot score: felt only the two strongest → 4', half.score === 4 && half.weakestFelt === 1);
  const none = footScore(answer(-1, 0));
  check('foot score: felt none', none.score === 0 && none.weakestFelt === -1);
  const guessy = footScore(answer(3, 2));
  check('foot score: 2 taps on silent checks → not reliable', !guessy.reliable && guessy.falseAlarms === 2);
  check('foot flag: both feel all → no flag', !footFlag(all, all));
  check('foot flag: one foot half → flag', footFlag(all, half));
  check('foot flag: 8 vs 6 → no flag', !footFlag(all, footScore(answer(2, 0))));
  check('foot flag: 8 vs 5 (one foot clearly less) → flag', footFlag(all, { ...all, score: 5 }));
  check('foot flag: unreliable answers never flag alone', !footFlag(guessy, null));
}

// ---------------------------------------------------------------- real hands: leaning, shuffling, coughing, off-center sensors
{
  // Slow stands (5 and 6 s each) while the chest, and the phone on it, leans up to 55 degrees.
  const lean = (period: number, up: number, deg: number) => {
    const r = rng(31);
    const acc = chairCycle(period, 0.45, up, up);
    const hold = (period - 2 * up) / 2;
    return Array.from({ length: 3000 }, (_, i): Sample => {
      const t = i / 100;
      const p = t % period;
      const q = p - up - hold;
      const bend = p < up * 0.8 ? Math.sin((Math.PI * p) / (up * 0.8)) ** 2 : q >= 0 && q < up ? Math.sin((Math.PI * q) / up) ** 2 : 0;
      const th = 0.26 + (deg * Math.PI * bend) / 180;
      const f = -(1 + acc(t) / 9.81);
      return { t: t * 1000, x: 0.02 * gauss(r), y: f * Math.cos(th) + 0.02 * gauss(r), z: f * Math.sin(th) + 0.02 * gauss(r) };
    });
  };
  for (const [period, up] of [[2.5, 1], [5, 1.8], [6, 2.2]])
    for (const deg of [0, 20, 40, 55]) {
      const n = countChairStands(lean(period, up, deg)).stands;
      check(`chair stands: ${period}s a stand, leaning ${deg} degrees`, Math.abs(n - Math.ceil(30 / period)) <= 1, n);
    }
}
{
  /** Read like the screen does, every half second. Walk `walk` s with steps of `amp` g; the sensor rests at `bias` g. */
  const live = (o: { amp?: number; bias?: number; twitch?: number; pause?: boolean; sits?: boolean }) => {
    const r = rng(17);
    const end = 24;
    const xs = Array.from({ length: 34 * 50 }, (_, i): Sample => {
      const t = i / 50;
      const busy = t > 1 && (o.sits === false || t < end) && !(o.pause && t > 11 && t < 12);
      const m = 1 + (busy ? (o.amp ?? 0.15) * (Math.sin(2 * Math.PI * 1.8 * t) + 0.4 * Math.sin(2 * Math.PI * 3.6 * t + 1)) : 0);
      const n = t >= end && (t - end) % 1.7 < 0.25 ? (o.twitch ?? 0.01) : 0.015;
      return { t: t * 1000, x: n * gauss(r), y: -m * (o.bias ?? 1) + n * gauss(r), z: n * gauss(r) };
    });
    for (let k = 60; k <= xs.length; k += 25) {
      const res = tugEnd(xs.slice(0, k), 0);
      if (res.ok) return res.seconds ?? null;
    }
    return null;
  };
  const near24 = (s: number | null) => s != null && Math.abs(s - 24) <= 1;
  for (const [name, o] of Object.entries({ 'sensor rests at 1.04 g': { bias: 1.04 }, 'sensor rests at 0.95 g': { bias: 0.95 }, 'soft shuffle': { amp: 0.05 }, 'twitches after sitting': { twitch: 0.12 }, 'one-second pause at the turn': { pause: true }, 'shuffle with a pause': { amp: 0.05, pause: true } }))
    check(`TUG live: ${name}`, near24(live(o)), live(o));
  check('TUG live: never sat → no time', live({ sits: false }) === null);
}
{
  const jolt = (xs: Sample[], from: number, len: number, g: number) => {
    const r = rng(5);
    return xs.map((s) => (s.t >= 5000 + from * 1000 && s.t < 5000 + (from + len) * 1000 ? { ...s, z: s.z + g * gauss(r) } : s));
  };
  for (const bpm of [55, 70, 95]) {
    const one = analyzeScg(jolt(scg(regular(bpm, 70, 0.03, bpm), bpm), 12, 0.8, 0.15));
    check(`SCG: ${bpm} a minute with one cough`, one.ok && Math.abs((one.bpm ?? 0) - bpm) <= 3 && !one.irregular, one);
    const start = analyzeScg(jolt(scg(regular(bpm, 70, 0.03, bpm), bpm), 0, 1.5, 0.3));
    check(`SCG: ${bpm} a minute, hand moving at the start`, start.ok && Math.abs((start.bpm ?? 0) - bpm) <= 3, start);
  }
  // The phone says "20 seconds left" and "10 seconds left": its own speaker shakes the sensor.
  const spoke: [number, number][] = [[15000, 17500], [25000, 27500]];
  for (const bpm of [52, 68, 85, 110]) {
    const talked = jolt(jolt(scg(regular(bpm, 70, 0.03, bpm), bpm), 10, 2.2, 0.06), 20, 2.2, 0.06);
    const got = analyzeScg(talked, spoke);
    check(`SCG: ${bpm} a minute while the phone counts down out loud`, got.ok && Math.abs((got.bpm ?? 0) - bpm) <= 3 && !got.irregular, got);
  }
  check('SCG: the countdown alone is no heartbeat', !analyzeScg(jolt(jolt(scg(regular(70, 70, 0.03, 8), 8, 0), 10, 2.2, 0.06), 20, 2.2, 0.06), spoke).ok);
  let made = 0;
  for (let k = 0; k < 100; k++) {
    const r = rng(900 + k);
    let xs = scg(regular(70, 70, 0.03, 100 + k), 100 + k, 0);
    for (let at = r(); at < 29; at += 0.4 + 1.6 * r()) xs = jolt(xs, at, 0.05 + 0.2 * r(), 0.004 + 0.04 * r() * r());
    if (analyzeScg(xs).ok) made++;
  }
  check('SCG: fidgeting with no heartbeat makes a number in at most 5 of 100', made <= 5, made);
}

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
