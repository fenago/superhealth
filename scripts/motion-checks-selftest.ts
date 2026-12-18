/**
 * Phone checks, pure math (lib/motion-math.ts), on made-up signals. No phone needed.
 * - Walking: cadence, speed from height or a walked distance, step regularity and symmetry
 * - Balance: sway score and area, whichever way the phone is held; Romberg ratio
 * - Reaction time: guesses, lapses and outliers dropped; the median
 * - Heart rate recovery after the 6-minute walk
 * Run: bun scripts/motion-checks-selftest.ts
 */
import {
  analyzeGait,
  analyzeSway,
  heartRateRecovery,
  reactionDelay,
  rombergRatio,
  summarizeReaction,
  type Sample,
} from '@/lib/motion-math';

let fails = 0;
let passes = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passes++;
  else {
    fails++;
    console.error(`✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail));
  }
}

/** Seeded random, so the test is the same every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

/** Walking: a bump each step (size `amp` g), a left/right difference `limp`, along a tilted gravity. */
function walk(opts: { spm: number; seconds: number; hz?: number; amp?: number; limp?: number; noise?: number; jitter?: number; seed?: number }): Sample[] {
  const hz = opts.hz ?? 100;
  const r = rng(opts.seed ?? 1);
  const out: Sample[] = [];
  const stepSec = 60 / opts.spm;
  // Step times, each a little early or late when jitter is set.
  const times: number[] = [];
  for (let t = 0; t < opts.seconds + 2; t += stepSec * (1 + (opts.jitter ?? 0) * gauss(r))) times.push(t);
  const g = [0.3, 0.9, 0.3];
  const gl = Math.hypot(...g);
  for (let i = 0; i < opts.seconds * hz; i++) {
    const t = i / hz;
    let bump = 0;
    times.forEach((s, k) => {
      const d = (t - s) / (stepSec * 0.25);
      bump += (opts.amp ?? 0.3) * (k % 2 ? 1 : 1 - (opts.limp ?? 0)) * Math.exp(-d * d);
    });
    const m = 1 + bump + (opts.noise ?? 0.01) * gauss(r);
    out.push({ t: t * 1000, x: (g[0] / gl) * m, y: (g[1] / gl) * m, z: (g[2] / gl) * m });
  }
  return out;
}

/** Standing: gravity along `down`, slow sway of `mg` milli-g RMS across it (two directions together), plus sensor noise. */
function stand(opts: { mg: number; seconds?: number; down?: number[]; hz?: number; seed?: number; noiseMg?: number }): Sample[] {
  const hz = opts.hz ?? 100;
  const r = rng(opts.seed ?? 7);
  const d = opts.down ?? [0, 1, 0];
  const l = Math.hypot(...d);
  const g = d.map((c) => c / l);
  // Two directions across gravity.
  const ref = Math.abs(g[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cr = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const u0 = cr(g, ref);
  const ul = Math.hypot(...u0);
  const u = u0.map((c) => c / ul);
  const v = cr(g, u);
  const out: Sample[] = [];
  for (let i = 0; i < (opts.seconds ?? 20) * hz; i++) {
    const t = i / hz;
    const a = (opts.mg / 1000) * Math.sin(2 * Math.PI * 0.35 * t);
    const b = (opts.mg / 1000) * Math.sin(2 * Math.PI * 0.5 * t + 1);
    const n = (opts.noiseMg ?? 1) / 1000;
    out.push({
      t: t * 1000,
      x: g[0] + a * u[0] + b * v[0] + n * gauss(r),
      y: g[1] + a * u[1] + b * v[1] + n * gauss(r),
      z: g[2] + a * u[2] + b * v[2] + n * gauss(r),
    });
  }
  return out;
}

// ---------------------------------------------------------------- walking
{
  const w = analyzeGait(walk({ spm: 110, seconds: 30 }), { heightCm: 170, trimSec: 2 });
  check('gait: ok on a clean walk', w.ok, w);
  check('gait: cadence 110 ± 3', Math.abs(w.cadence - 110) <= 3, w.cadence);
  // 110 steps a minute × 1.70 m × 0.414 = 1.29 m/s
  check('gait: speed from height ≈ 1.29 m/s', Math.abs(w.speedMs - 1.29) <= 0.04, w.speedMs);
  check('gait: step length 0.70 m', Math.abs(w.stepM - 0.7) <= 0.01, w.stepM);
  check('gait: steps counted ≈ 110 × 28 s / 60', Math.abs(w.steps - 51) <= 4, w.steps);
  check('gait: clean steps are very regular', w.regularity >= 85, w.regularity);
  check('gait: even steps are symmetric', (w.symmetry ?? 0) >= 85, w.symmetry);
  check('gait: speed from height, not distance', !w.fromDistance);

  const slow = analyzeGait(walk({ spm: 70, seconds: 30, seed: 3 }), { heightCm: 150, trimSec: 2 });
  check('gait: slow walker cadence 70 ± 3', Math.abs(slow.cadence - 70) <= 3, slow.cadence);
  check('gait: slow walker under 0.8 m/s', slow.speedMs < 0.8, slow.speedMs);

  const tall = analyzeGait(walk({ spm: 110, seconds: 30 }), { heightCm: 190, trimSec: 2 });
  check('gait: taller → longer step → faster at the same cadence', tall.speedMs > w.speedMs, [tall.speedMs, w.speedMs]);
  const noHeight = analyzeGait(walk({ spm: 110, seconds: 30 }), { trimSec: 2 });
  check('gait: no height → default 170 cm', Math.abs(noHeight.speedMs - w.speedMs) < 0.01, noHeight.speedMs);

  const dist = analyzeGait(walk({ spm: 100, seconds: 10 }), { distanceM: 10 });
  check('gait: a 10 m walk in 10 s is 1.0 m/s', Math.abs(dist.speedMs - 1.0) <= 0.02 && dist.fromDistance, dist);
  check('gait: step length from distance ≈ 0.6 m', Math.abs(dist.stepM - 0.6) <= 0.05, dist.stepM);

  const limp = analyzeGait(walk({ spm: 110, seconds: 30, limp: 0.3 }), { heightCm: 170, trimSec: 2 });
  check('gait: a limp lowers symmetry', limp.symmetry !== null && limp.symmetry < (w.symmetry ?? 0) - 10, [limp.symmetry, w.symmetry]);
  check('gait: a limp keeps cadence (one step, not one stride)', Math.abs(limp.cadence - 110) <= 4, limp.cadence);

  const shaky = analyzeGait(walk({ spm: 110, seconds: 30, jitter: 0.12, noise: 0.05, seed: 9 }), { heightCm: 170, trimSec: 2 });
  check('gait: uneven steps are less regular', shaky.ok && shaky.regularity < w.regularity - 10, [shaky.regularity, w.regularity]);

  check('gait: too short', analyzeGait(walk({ spm: 110, seconds: 3 })).problem === 'short');
  check('gait: phone rate too slow', analyzeGait(walk({ spm: 110, seconds: 20, hz: 8 })).problem === 'slow');
  check('gait: standing still is not walking', analyzeGait(stand({ mg: 3, seconds: 20 })).problem === 'still');
  check('gait: empty input', analyzeGait([]).ok === false);
}

// ---------------------------------------------------------------- balance
{
  const calm = analyzeSway(stand({ mg: 5 }));
  check('sway: ok standing', calm.ok, calm);
  check('sway: score ≈ 5 mg', Math.abs(calm.rmsMg - 5) <= 1, calm.rmsMg);
  check('sway: area is positive', calm.areaMg2 > 0, calm.areaMg2);
  const wobbly = analyzeSway(stand({ mg: 15, seed: 8 }));
  check('sway: more sway → higher score', wobbly.rmsMg > calm.rmsMg * 2, [wobbly.rmsMg, calm.rmsMg]);
  check('sway: more sway → bigger area', wobbly.areaMg2 > calm.areaMg2 * 4, [wobbly.areaMg2, calm.areaMg2]);
  const tilted = analyzeSway(stand({ mg: 5, down: [0.2, 0.7, 0.68] }));
  check('sway: same score however the phone is held', Math.abs(tilted.rmsMg - calm.rmsMg) <= 0.6, [tilted.rmsMg, calm.rmsMg]);
  const flat = analyzeSway(stand({ mg: 5, down: [0, 0, -1] }));
  check('sway: phone flat works too', Math.abs(flat.rmsMg - calm.rmsMg) <= 0.6, [flat.rmsMg, calm.rmsMg]);
  check('sway: walking around is not standing still', analyzeSway(walk({ spm: 110, seconds: 20 })).problem === 'moving');
  check('sway: too short', analyzeSway(stand({ mg: 5, seconds: 4 })).problem === 'short');
  check('sway: phone rate too slow', analyzeSway(stand({ mg: 5, hz: 8 })).problem === 'slow');
  check('romberg: closed / open', rombergRatio(5, 10) === 2 && rombergRatio(0, 4) === null);
}

// ---------------------------------------------------------------- reaction time
{
  const s = summarizeReaction([250, 260, 240, 255, 270, 245, 30, 2000]);
  check('reaction: guess and lapse dropped', s.dropped.includes(30) && s.dropped.includes(2000) && s.kept.length === 6, s);
  check('reaction: median of the rest', s.medianMs === 253 && s.ok, s.medianMs);
  const o = summarizeReaction([250, 260, 240, 255, 270, 245, 900, 252]);
  check('reaction: a slow outlier dropped by spread', o.dropped.includes(900) && o.medianMs === 252, o);
  check('reaction: too few good taps → not ok', !summarizeReaction([250, 260, 40, 2000, 3000, 50]).ok);
  check('reaction: empty → not ok', !summarizeReaction([]).ok);
  const r = rng(4);
  const delays = Array.from({ length: 200 }, () => reactionDelay(r));
  check('reaction: delays 1.5–4 s and varied', Math.min(...delays) >= 1500 && Math.max(...delays) <= 4000 && new Set(delays).size > 100);
}

// ---------------------------------------------------------------- heart rate recovery
{
  const a = heartRateRecovery(120, 100);
  check('hrr: 120 → 100 is a 20 bpm drop', a.ok && a.drop === 20 && !a.low, a);
  const b = heartRateRecovery(110, 102);
  check('hrr: an 8 bpm drop is low (worth mentioning)', b.ok && b.drop === 8 && b.low, b);
  check('hrr: pulse went up → asks to check again', heartRateRecovery(90, 100).problem === 'rose');
  check('hrr: impossible numbers', heartRateRecovery(400, 100).problem === 'range' && heartRateRecovery(NaN, 80).problem === 'range');
}

console.log(`${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
