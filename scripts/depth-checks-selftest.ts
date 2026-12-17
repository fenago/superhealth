// Self-test for src/lib/depth-math.ts (depth-sensor body checks). Run: bun scripts/depth-checks-selftest.ts
import {
  angleAt,
  areaChangePct,
  autoOutline,
  bend,
  bestAngle,
  breathingRate,
  depthUnder,
  forwardHead,
  girthAt,
  jointAngle,
  measureLeg,
  mmPerPixel,
  mmPerPixelFromCoin,
  outlineSize,
  rangeFromGravity,
  rangeVitalName,
  shoulderRaise,
  tapRate,
  weekChange,
  woundVital,
  type P2,
  type P3,
} from '../src/lib/depth-math';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};
const near = (a: number | null | undefined, b: number, tol: number) => a != null && Math.abs(a - b) <= tol;

// ---- 1. pixels → mm
ok(near(mmPerPixel(0.25, 1500), 0.1667, 0.001), '25 cm away, focal 1500 px → 0.167 mm/px');
ok(Number.isNaN(mmPerPixel(0, 1500)), 'no depth → NaN');
const circle = (cx: number, cy: number, r: number, n = 64): P2[] => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos((i / n) * 2 * Math.PI), y: cy + r * Math.sin((i / n) * 2 * Math.PI) }));
// A 20 mm spot at 0.1 mm/px is 200 px across.
const s = outlineSize(circle(500, 500, 100), 0.1);
ok(near(s?.lengthMm, 20, 0.2) && near(s?.widthMm, 20, 0.3), `circle 20 mm length/width (got ${s?.lengthMm}/${s?.widthMm})`);
ok(near(s?.areaMm2, Math.PI * 100, 3), `circle area ≈ 314 mm² (got ${s?.areaMm2})`);
const rect = outlineSize([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 100 }, { x: 0, y: 100 }], 0.1);
ok(near(rect?.areaMm2, 300, 1), 'rectangle 30×10 mm area 300');
ok(near(rect?.widthMm, 19, 0.2), `rectangle width at a right angle to its longest line (the diagonal) (got ${rect?.widthMm})`);
ok(outlineSize([{ x: 0, y: 0 }], 0.1) === null, 'too few points → null');
ok(near(mmPerPixelFromCoin({ x: 0, y: 0 }, { x: 242.6, y: 0 }, 'quarter'), 0.1, 0.0005), 'quarter 242.6 px → 0.1 mm/px');
// Depth under an outline: a 4×4 grid, the spot area at 0.2 m, the rest at 0.5 m.
const grid = { w: 4, h: 4, depth: [0.5, 0.5, 0.5, 0.5, 0.5, 0.2, 0.2, 0.5, 0.5, 0.2, 0.2, 0.5, 0.5, 0.5, 0.5, 0.5] };
ok(near(depthUnder([{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 }], grid, { w: 400, h: 400 }), 0.2, 0.001), 'median depth inside the outline');
ok(near(depthUnder([{ x: 190, y: 190 }, { x: 210, y: 190 }, { x: 205, y: 210 }], grid, { w: 400, h: 400 }), 0.2, 0.001), 'tiny outline uses depth near its middle');
// Auto outline: a 20×20 grid of skin color with a 6×6 dark spot.
const W = 20;
const rgb: number[] = [];
for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) rgb.push(...(i >= 7 && i < 13 && j >= 7 && j < 13 ? [90, 40, 40] : [220, 180, 160]));
const auto = autoOutline(rgb, W, W, { x: 200, y: 200 }, { w: 400, h: 400 });
const autoSize = auto ? outlineSize(auto, 0.1) : null;
ok(near(autoSize?.areaMm2, 120 * 120 * 0.01, 2), `auto outline finds the 12×12 mm spot (got ${autoSize?.areaMm2})`);
const flat = new Array(W * W * 3).fill(200);
// Dark brown skin, a slightly redder spot, grainy picture; then the same skin with no spot.
const grain = (i: number) => (((i * 7919) % 13) - 6) / 3;
const onSkin = (skin: number[], spot: number[]) =>
  Array.from({ length: W * W * 3 }, (_, i) => {
    const p = Math.floor(i / 3);
    const inSpot = Math.hypot((p % W) - W / 2, Math.floor(p / W) - W / 2) < W * 0.12;
    return (inSpot ? spot : skin)[i % 3] + grain(i);
  });
ok(autoOutline(onSkin([60, 40, 30], [72, 42, 33]), W, W, { x: 200, y: 200 }, { w: 400, h: 400 }) !== null, 'a faint spot on dark skin is outlined');
ok(autoOutline(onSkin([60, 40, 30], [60, 40, 30]), W, W, { x: 200, y: 200 }, { w: 400, h: 400 }) === null, 'dark skin with no spot → null');
ok(autoOutline(flat, W, W, { x: 200, y: 200 }, { w: 400, h: 400 }) === null, 'no spot → null');
const wv = woundVital('p1', { lengthMm: 20, widthMm: 12.34, areaMm2: 188.6, perimeterMm: 60, method: 'depth' }, new Date(2026, 11, 15, 9).getTime());
ok(wv.name === 'Wound size' && wv.value_text === '189' && wv.unit === 'mm²' && wv.measured_on === '2026-12-15', 'wound vital row');
ok(wv.external_id === 'wound:p1' && wv.source_detail === 'depth_camera' && wv.context === '20 × 12.3 mm', 'wound vital: found again by photo, how it was measured, length × width');
ok(areaChangePct(100, 80) === -20 && areaChangePct(0, 5) === null, 'area change %');

// ---- 2. leg swelling: a cylinder of radius 4 cm (circumference 25.1 cm) standing on a floor at y = -1
const leg = (r: number, coverage = 360): P3[] => {
  const pts: P3[] = [];
  for (let y = 0; y <= 0.35; y += 0.004)
    for (let a = 0; a < coverage; a += 4) pts.push({ x: 0.3 + r * Math.cos((a * Math.PI) / 180), y: -1 + y, z: 0.1 + r * Math.sin((a * Math.PI) / 180) });
  for (let i = 0; i < 200; i++) pts.push({ x: Math.random(), y: -1, z: Math.random() }); // the floor
  return pts;
};
const L = leg(0.04);
const g = girthAt(L, -1, 0.1);
ok(near(g?.circumferenceCm, 25.1, 0.4), `ankle circumference of a 4 cm cylinder ≈ 25.1 cm (got ${g?.circumferenceCm})`);
const m = measureLeg(L, -1);
ok(m.ok && near(m.volumeMl, Math.PI * 16 * 26, 30), `leg volume ≈ ${Math.round(Math.PI * 16 * 26)} mL (got ${m.volumeMl})`);
ok(near(measureLeg(L).ankleCm, 25.1, 0.6), 'floor found from the scan when not detected');
const half = measureLeg(leg(0.04, 180), -1);
ok(!half.ok && half.coverageDeg <= 200, `half a scan is not trusted (coverage ${half.coverageDeg})`);
const D = 86_400_000;
const wc = weekChange([
  { at: 0, value: 24 },
  { at: 7 * D, value: 25.5 },
  { at: 8 * D, value: 26 },
]);
ok(wc?.delta === 2 && wc.days === 8, `week change vs ~7 days back (got ${JSON.stringify(wc)})`);
ok(weekChange([{ at: 0, value: 1 }, { at: D, value: 2 }]) === null, 'no week-old value → null');

// ---- 3. breathing: 15 breaths a minute (0.25 Hz), 60 s at ~30 Hz with jitter, drift and noise
const breath = (bpm: number, secs = 60, noise = 0.0005) => {
  const out: { t: number; v: number }[] = [];
  for (let t = 0; t < secs * 1000; t += 30 + Math.random() * 8) out.push({ t, v: 0.4 + 0.003 * Math.sin((2 * Math.PI * bpm * t) / 60000) + t * 1e-7 + (Math.random() - 0.5) * noise });
  return out;
};
for (const bpm of [8, 15, 24, 40]) {
  const r = breathingRate(breath(bpm));
  ok(r.ok && Math.abs(r.bpm - bpm) <= 1, `${bpm} breaths/min (got ${r.bpm}, quality ${r.quality})`);
}
const short = breathingRate(breath(15, 10));
ok(!short.ok, 'under 15 s of signal is not trusted');
const noisy = breathingRate(Array.from({ length: 1800 }, (_, i) => ({ t: i * 33, v: Math.random() })));
ok(!noisy.ok || noisy.quality < 0.4, `pure noise has low quality (${noisy.quality})`);
ok(tapRate([0, 4000, 8000, 12000, 16000]) === 15 && tapRate([0, 1]) === null, 'tap count rate');

// ---- 4. angles
const o = { x: 0, y: 0, z: 0 };
ok(near(angleAt({ x: 1, y: 0, z: 0 }, o, { x: 0, y: 1, z: 0 }), 90, 0.01), 'right angle');
ok(bend({ x: 0, y: 1, z: 0 }, o, { x: 0, y: -1, z: 0 }) === 0, 'straight limb bends 0');
ok(bend({ x: 0, y: 1, z: 0 }, o, { x: 1, y: 0, z: 0 }) === 90, 'elbow at a right angle bends 90');
ok(shoulderRaise(o, { x: 0, y: -1, z: 0 }, { x: 0, y: -2, z: 0 }) === 0, 'arm at side = 0');
ok(shoulderRaise(o, { x: 1, y: 0, z: 0 }, { x: 0, y: -2, z: 0 }) === 90, 'arm out to the side = 90');
ok(shoulderRaise(o, { x: 0, y: 1, z: 0 }, { x: 0, y: -2, z: 0 }) === 180, 'arm straight up = 180');
ok(forwardHead(o, { x: 0, y: 1, z: 0 }) === 0, 'upright head = 0');
ok(forwardHead(o, { x: 0, y: 1, z: Math.tan(Math.PI / 9) }) === 20, 'head 20° forward');
ok(rangeFromGravity({ x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: -1 }) === 90, 'phone turned 90° along the limb');
const joints = { right_arm_joint: o, right_forearm_joint: { x: 0.3, y: 0, z: 0 }, right_upLeg_joint: { x: 0, y: -0.5, z: 0 }, right_hand_joint: { x: 0.3, y: 0.3, z: 0 } };
ok(jointAngle('shoulder_right', joints) === 90, 'ARKit shoulder raise 90');
ok(jointAngle('elbow_right', joints) === 90, 'ARKit elbow bend 90');
ok(jointAngle('knee_left', joints) === null, 'missing joints → null');
ok(bestAngle([{ t: 0, deg: 80 }, { t: 1000, deg: 120 }, { t: 2000, deg: 118 }, { t: 3000, deg: 400 }]) === 120, 'best angle skips a one-second spike');
ok(rangeVitalName('shoulder_right') === 'Range: right shoulder', 'vital name');

console.log(`depth-checks selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
