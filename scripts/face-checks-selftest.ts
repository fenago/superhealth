// Self-test for src/lib/face-math.ts (front-camera face checks) on made-up data. Run: bun scripts/face-checks-selftest.ts
import {
  PALLOR_FLAG,
  YELLOW_FLAG,
  droopVerdict,
  faceSymmetry,
  fft,
  parseBaseline,
  symmetryContext,
  labVsWhite,
  lightOnset,
  pallorIndex,
  pinkTissue,
  pupilResponse,
  pupilTrend,
  faceMoved,
  faceGuide,
  faceLine,
  facePlace,
  rppgBpm,
  rppgRead,
  rppgSteady,
  whiteOk,
  yellownessIndex,
  type FaceMarks,
  type Pt,
  type RGB,
  type RgbSample,
} from '../src/lib/face-math';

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

// A seeded random, so the test gives the same answer every run.
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

/* ---------------- FFT ---------------- */
{
  const n = 64;
  const re = Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / n));
  const im = new Array(n).fill(0);
  fft(re, im);
  const p = re.map((v, i) => Math.hypot(v, im[i]));
  ok(Math.abs(p[5] - 32) < 1e-6 && Math.abs(p[59] - 32) < 1e-6 && p[4] < 1e-6, 'FFT finds a pure tone in its bin');
}

/* ---------------- Face symmetry ---------------- */
// A face 1000 px wide, eyes 200 px apart, smiling.
const face = (o: { mouthDrop?: number; lidDrop?: number; tilt?: number; yaw?: number } = {}): FaceMarks => {
  const eye = (cx: number, closeBy = 0) => ({ inner: { x: cx + (cx < 500 ? 35 : -35), y: 400 }, outer: { x: cx + (cx < 500 ? -35 : 35), y: 400 }, top: { x: cx, y: 388 + closeBy }, bottom: { x: cx, y: 412 } });
  const m: FaceMarks = {
    eyeA: eye(400, o.lidDrop ?? 0),
    eyeB: eye(600),
    mouthA: { x: 430, y: 560 + (o.mouthDrop ?? 0) },
    mouthB: { x: 570, y: 560 },
    yawDeg: o.yaw ?? 0,
  };
  if (!o.tilt) return m;
  const a = (o.tilt * Math.PI) / 180;
  const rot = (p: Pt): Pt => ({ x: 500 + (p.x - 500) * Math.cos(a) - (p.y - 450) * Math.sin(a), y: 450 + (p.x - 500) * Math.sin(a) + (p.y - 450) * Math.cos(a) });
  const re = (e: FaceMarks['eyeA']) => ({ inner: rot(e.inner), outer: rot(e.outer), top: rot(e.top), bottom: rot(e.bottom) });
  return { ...m, eyeA: re(m.eyeA), eyeB: re(m.eyeB), mouthA: rot(m.mouthA), mouthB: rot(m.mouthB) };
};
{
  const even = faceSymmetry(face())!;
  ok(even.index < 0.05 && even.score >= 97, `even face scores high (${even.score})`);
  ok(droopVerdict(even).verdict === 'even', 'even face: no droop');
  const tilted = faceSymmetry(face({ tilt: 12 }))!;
  ok(tilted.index < 0.05 && droopVerdict(tilted).verdict === 'even', `a tilted head is not a droop (index ${tilted.index.toFixed(3)})`);
  const droop = faceSymmetry(face({ mouthDrop: 30 }))!; // 30 px = 0.15 of the eye distance
  ok(droop.mouth > 0.14 && droopVerdict(droop).verdict === 'droop', `a corner 15% lower is a droop (score ${droop.score})`);
  ok(droop.score < 50, 'clearly uneven scores under 50');
  const tiltedDroop = faceSymmetry(face({ mouthDrop: 30, tilt: -10 }))!;
  ok(droopVerdict(tiltedDroop).verdict === 'droop', 'a droop on a tilted head is still a droop');
  const lid = faceSymmetry(face({ lidDrop: 14 }))!; // one eye half closed
  ok(droopVerdict(lid).verdict === 'droop', `a half-closed eye counts (eye ${lid.eye.toFixed(2)})`);
  const mild = faceSymmetry(face({ mouthDrop: 13 }))!; // 6.5%: in between
  ok(droopVerdict(mild).verdict === 'unsure', `a small difference is "look yourself" (index ${mild.index.toFixed(2)})`);
  // Their own normal face is a little uneven: with it saved, the same face is not a droop.
  const natural = faceSymmetry(face({ mouthDrop: 18 }))!;
  ok(droopVerdict(natural).verdict !== 'even', 'without a saved normal face, a naturally uneven smile is flagged or unsure');
  ok(droopVerdict(natural, natural).verdict === 'even', 'with the saved normal face, the same smile is even');
  ok(droopVerdict(faceSymmetry(face({ mouthDrop: 18 + 22 }))!, natural).verdict === 'droop', 'a new droop on top of the normal face is found');
  ok(droopVerdict(faceSymmetry(face({ mouthDrop: 30, yaw: 30 }))!).verdict === 'unsure', 'a turned head is unsure, never "even"');
  ok(faceSymmetry({ ...face(), eyeB: face().eyeA }) === null, 'eyes on top of each other: no answer');
}

/* ---------------- Pulse from the face ---------------- */
const facePulse = (bpm: number, o: { secs?: number; noise?: number; amp?: number; motion?: boolean } = {}): RgbSample[] => {
  const out: RgbSample[] = [];
  const secs = o.secs ?? 30;
  let t = 0;
  while (t < secs) {
    const beat = Math.sin(2 * Math.PI * (bpm / 60) * t) + 0.3 * Math.sin(4 * Math.PI * (bpm / 60) * t + 0.5);
    const amp = o.amp ?? 0.25;
    const drift = 4 * Math.sin(2 * Math.PI * 0.05 * t) + 1.5 * Math.sin(2 * Math.PI * 0.25 * t); // light and breathing
    // Moving: the whole face gets brighter and darker together at about 1.3 Hz (all three colors).
    const mot = o.motion ? 1 + 0.012 * Math.sin(2 * Math.PI * 1.3 * t) : 1;
    const nz = () => (o.noise ?? 0.15) * gauss();
    out.push({ t, r: (150 + drift - 0.2 * amp * beat) * mot + nz(), g: (110 + drift - amp * beat) * mot + nz(), b: (90 + drift - 0.1 * amp * beat) * mot + nz() });
    t += 1 / 30 + (rnd() - 0.5) * 0.008; // frames are not perfectly even
  }
  return out;
};
for (const bpm of [55, 72, 96, 130]) {
  const r = rppgBpm(facePulse(bpm));
  ok(r && Math.abs(r.bpm - bpm) <= 2, `face pulse ${bpm} bpm read as ${r?.bpm} (snr ${r?.snr.toFixed(1)} dB, ${r?.method})`);
}
{
  const r = rppgBpm(facePulse(80, { motion: true, amp: 0.2 }));
  ok(r && Math.abs(r.bpm - 80) <= 3, `with head movement the beat still wins (${r?.bpm}, ${r?.method})`);
  const st = rppgSteady(facePulse(66));
  ok(st && Math.abs(st.bpm - 66) <= 2 && st.readings.length >= 5, `sliding windows agree (${st?.bpm}, ${st?.readings.length} windows)`);
  const flat = rppgBpm(facePulse(70, { amp: 0, noise: 0.6 }));
  ok(!flat || flat.quality < 0.4, `no pulse in the signal: no confident number (${flat?.bpm}, q ${flat?.quality.toFixed(2)})`);
  ok(rppgBpm(facePulse(70, { secs: 4 })) === null, 'too short: no number');
}
// The number that gets shown and saved. A person's small movements must never become a made-up (usually low) pulse.
const moving = (bpm: number, amp: number, sway: number, color: number): RgbSample[] => {
  let m = 0, v = 0, m2 = 0, v2 = 0;
  const ph = rnd() * 6.28;
  return Array.from({ length: 900 }, (_, i) => {
    const t = i / 30;
    v = v * 0.97 + gauss() * sway * 0.05;
    m = m * 0.985 + v;
    v2 = v2 * 0.97 + gauss() * color * 0.05;
    m2 = m2 * 0.985 + v2;
    const p = amp * Math.sin((2 * Math.PI * bpm * t) / 60 + ph);
    const k = 1 + m / 100;
    return { t, r: 150 * k + 0.3 * p + gauss() * 0.15, g: 110 * (k + m2 / 100) - p + gauss() * 0.15, b: 95 * (k - m2 / 200) - 0.5 * p + gauss() * 0.15 };
  });
};
for (const [name, sway, color, most] of [['still', 0, 0, 0], ['small movements', 1, 0, 0], ['movement and light changes', 1, 0.3, 3], ['a lot of movement', 3, 1, 3]] as const) {
  let made = 0;
  for (let i = 0; i < 60; i++) if (rppgRead(moving(70, 0, sway, color)).ok) made++;
  ok(made <= most, `no pulse, ${name}: ${made} of 60 made-up numbers (at most ${most})`);
}
for (const [name, amp, sway, color, least] of [['still', 0.4, 0, 0, 57], ['small movements', 0.4, 1, 0, 57], ['movement and light changes', 0.4, 1, 0.1, 54], ['a faint pulse', 0.15, 1, 0, 40]] as const) {
  let right = 0, wrong = 0;
  for (let i = 0; i < 60; i++) {
    const b = 55 + rnd() * 50;
    const r = rppgRead(moving(b, amp, sway, color));
    if (r.ok) Math.abs(r.bpm - b) <= 4 ? right++ : wrong++;
  }
  ok(right >= least && wrong <= 1, `pulse, ${name}: ${right} of 60 right, ${wrong} wrong`);
}
{
  const slow = rppgRead(moving(47, 0.5, 1, 0));
  ok(slow.ok && Math.abs(slow.bpm - 47) <= 2, `a real, clear slow pulse is still read (${JSON.stringify(slow)})`);
  // Breathing and swaying at a slow, steady rhythm, over a real pulse near 80: never a made-up slow number.
  let madeSlow = 0;
  for (let i = 0; i < 60; i++) {
    const at = 43 + rnd() * 14;
    const s = moving(80, 0.25, 1, 0).map((x) => {
      const k = 1 + 0.012 * Math.sin((2 * Math.PI * at * x.t) / 60);
      return { t: x.t, r: x.r * k, g: x.g * (1 + (k - 1) * 0.9), b: x.b * (1 + (k - 1) * 0.8) };
    });
    const r = rppgRead(s);
    if (r.ok && r.bpm < 65) madeSlow++;
  }
  ok(madeSlow === 0, `slow swaying is never read as a slow pulse (${madeSlow} of 60)`);
  const dark = rppgRead(moving(70, 0, 0, 0).map((s) => ({ t: s.t, r: s.r / 4, g: s.g / 4, b: s.b / 4 })));
  ok(!dark.ok && dark.why === 'dark', 'too dark is named');
  const walk = Array.from({ length: 100 }, (_, i) => ({ x: 0.2 + i * 0.003, y: 0.3, w: 0.4 }));
  const mv = rppgRead(moving(70, 0, 1, 0), walk);
  ok(!mv.ok && mv.why === 'moving' && !faceMoved(walk.map((b) => ({ ...b, x: 0.3 }))), 'moving too much is named');
}

/* ---------------- Pupil response ---------------- */
const pupil = (o: { amp?: number; latency?: number; blinks?: boolean; noise?: number } = {}) => {
  const xs: { t: number; d: number; open: number }[] = [];
  const base = 0.36;
  for (let t = 0; t < 5; t += 1 / 30) {
    const since = t - 2 - (o.latency ?? 0.25);
    const d = since > 0 ? base - (o.amp ?? 0.13) * (1 - Math.exp(-since / 0.25)) : base;
    const blink = o.blinks && t > 2.8 && t < 2.95;
    xs.push({ t, d: blink ? 0.05 : d + (o.noise ?? 0.003) * gauss(), open: blink ? 0.02 : 0.32 });
  }
  return xs;
};
{
  const r = pupilResponse(pupil(), 2)!;
  ok(r.ok && Math.abs(r.constrictionPct - 35) < 4, `constriction about 35% (got ${r.constrictionPct})`);
  ok(r.latencyMs != null && r.latencyMs >= 230 && r.latencyMs <= 360, `latency about 250–300 ms (got ${r.latencyMs})`);
  ok(r.maxSpeedPctPerS > 50, `narrowing speed found (${r.maxSpeedPctPerS}%/s)`);
  const b = pupilResponse(pupil({ blinks: true }), 2)!;
  ok(b.ok && Math.abs(b.constrictionPct - r.constrictionPct) < 3, 'a blink is skipped, not counted as a huge narrowing');
  const slow = pupilResponse(pupil({ latency: 0.6 }), 2)!;
  ok(slow.latencyMs! > r.latencyMs! + 250, 'a slower start shows a longer latency');
  const none = pupilResponse(pupil({ amp: 0.002 }), 2)!;
  ok(!none.ok, 'no response: not ok');
  let made = 0;
  let found = 0;
  for (let k = 0; k < 60; k++) {
    for (const n of [0.006, 0.012, 0.025]) if (pupilResponse(pupil({ amp: 0, noise: n }), 2)?.ok) made++;
    if (pupilResponse(pupil({ noise: 0.02 }), 2)?.ok) found++;
  }
  ok(made <= 2, `shaky picture, no response: no made-up number (${made} of 180)`);
  ok(found >= 57, `shaky picture, real response: still found (${found} of 60)`);
  const squint = pupil({ amp: 0 }).map((x) => (x.t > 2.15 ? { ...x, d: x.d * 0.75, open: 0.18 } : x));
  ok(!pupilResponse(squint, 2)?.ok, 'squinting at the flash is not a pupil response');
  ok(!pupilResponse(pupil().map((x) => ({ ...x, d: x.d * 1.3 })), 2)!.ok, 'a dark iris measured as the pupil: no number');
  ok(pupilResponse(pupil().filter((x) => x.t > 1.9), 2) === null, 'no time before the light: no answer');
  const lum = Array.from({ length: 150 }, (_, i) => ({ t: i / 30, lum: (i / 30 >= 2.1 ? 140 : 90) + 0.5 * gauss() }));
  const on = lightOnset(lum, 1.8);
  ok(on != null && Math.abs(on - 2.1) < 0.04, `light onset found from the frames (${on?.toFixed(3)})`);
  ok(lightOnset(lum.map((f) => ({ ...f, lum: 90 })), 1.8) === null, 'no light change: no onset');
  ok(pupilTrend(20, [34, 36, 35]) === 'less' && pupilTrend(34, [34, 36]) === 'same' && pupilTrend(30, []) === null, 'trend vs earlier checks');
}

/* ---------------- Eye and skin color ---------------- */
{
  const white: RGB = [238, 238, 236];
  const whiteSclera: RGB = [228, 226, 222];
  const yellowSclera: RGB = [230, 214, 160];
  ok(whiteOk(white) && !whiteOk([200, 110, 90]) && !whiteOk([60, 60, 60]) && !whiteOk(null), 'white paper check');
  const yw = yellownessIndex(whiteSclera, white);
  const yy = yellownessIndex(yellowSclera, white);
  ok(yw < YELLOW_FLAG && yy >= YELLOW_FLAG, `yellow eyes flag (${yw} vs ${yy})`);
  // Warm indoor light tints everything, white paper included: the paper cancels it.
  const warm = (c: RGB): RGB => [c[0], c[1] * 0.88, c[2] * 0.7];
  const ywWarm = yellownessIndex(warm(whiteSclera), warm(white));
  ok(ywWarm < YELLOW_FLAG && Math.abs(ywWarm - yw) <= 8, `warm light doesn't make white eyes yellow (${ywWarm})`);
  ok(yellownessIndex(warm(whiteSclera), null) > ywWarm, 'without the paper, warm light reads more yellow (why the paper matters)');
  ok(labVsWhite(white, white).L > 99 && Math.abs(labVsWhite(white, white).b) < 0.5, 'white against itself is L*100, b*0');
  const pink: RGB = [205, 105, 110];
  const pale: RGB = [222, 190, 182];
  const pp = pallorIndex(pink, white);
  const pa = pallorIndex(pale, white);
  ok(pp < PALLOR_FLAG && pa >= PALLOR_FLAG, `pale inner eyelid flag (${pp} vs ${pa})`);
  ok(pinkTissue(pink, white) && pinkTissue(pale, white) && pinkTissue(warm(pink), warm(white)), 'inner eyelid, pink or pale, is measured');
  const skins: RGB[] = [[235, 195, 170], [200, 150, 120], [141, 95, 70], [95, 62, 45], [62, 42, 32]];
  ok(skins.every((s) => !pinkTissue(s, white)), `skin of any shade tapped by mistake: no number (${skins.map((s) => pinkTissue(s, white))})`);
  ok(pallorIndex(warm(pale), warm(white)) >= PALLOR_FLAG, 'pale still pale under warm light with the paper');
}

/* ---------------- Saved normal face ---------------- */
{
  const s = faceSymmetry(face({ mouthDrop: 9 }))!;
  const back = parseBaseline(symmetryContext(s, true));
  ok(back && Math.abs(back.mouth - s.mouth) < 0.001 && Math.abs(back.eye - s.eye) < 0.001, 'normal face round-trips through the saved reading');
  ok(parseBaseline(symmetryContext(s, false)) === null && parseBaseline(null) === null, 'a stroke-check reading is not a normal face');
  // x, y, w, h of the picture. The first is like a phone held too far away.
  ok(facePlace([0.33, 0.47, 0.17, 0.23]) === 'far', 'a small, distant face: come closer');
  ok(facePlace([0.3, 0.25, 0.4, 0.4]) === 'ok' && facePlace([0.2, 0.15, 0.6, 0.6]) === 'ok', 'a face filling half the picture is fine');
  const at = (w: number): [number, number, number, number] => [0.5 - w / 2, 0.2, w, w];
  ok(faceGuide(at(0.15)) === 'far' && faceGuide(at(0.45)) === 'ok' && faceGuide(at(0.8)) === 'close', 'says closer, just right, back a little');
  ok(faceGuide(at(0.21), 'far') === 'far' && faceGuide(at(0.21), 'ok') === 'ok' && faceGuide(at(0.69), 'close') === 'close' && faceGuide(at(0.69), 'ok') === 'ok', 'the words do not flicker at the edges');
  ok(faceLine(0.45).at > faceLine(0.45).from && faceLine(0.45).at < faceLine(0.45).to && faceLine(0).at === 0 && faceLine(1).at === 1, 'the dot sits in the good part when the distance is right');
  ok(facePlace([-0.1, 0.2, 0.4, 0.4]) === 'center' && facePlace([0.7, 0.2, 0.35, 0.4]) === 'center', 'half out of the picture: move to the middle');
}

console.log(`face-checks-selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
