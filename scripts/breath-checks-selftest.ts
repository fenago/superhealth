// Self-test for src/lib/breath-math.ts (lung function estimate and sleep-breathing sonar), on made-up signals.
// Run: bun scripts/breath-checks-selftest.ts
import { LUNG, SONAR, SonarMixer, analyzeEffort, analyzeSonar, bestOf, blowState, frameAmps, peakZone, predictedLung, toneWav, type Effort } from '../src/lib/breath-math';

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
const near = (a: number, b: number, share: number) => Math.abs(a - b) <= share * Math.abs(b);

// Repeatable noise.
let seed = 12345;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const white = () => (rnd() * 2 - 1) * Math.sqrt(3); // RMS 1
const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, rnd()))) * Math.cos(2 * Math.PI * rnd());

/* ------------------------------ lung ------------------------------ */

const FS = 16000;
type Blow = { pefLs: number; tau: number; riseS?: number; quietS?: number; totalS?: number; cough?: boolean; gust?: number; gain?: number; noise?: number };

/** A blow: 1 s of quiet room, then flow rising to the peak and decaying; sound amplitude = (flow / K)². */
function blow(b: Blow): { x: Float32Array; fvc: number; fev1: number } {
  const quiet = b.quietS ?? 1;
  const total = b.totalS ?? 6;
  const rise = b.riseS ?? 0.06;
  const noise = b.noise ?? 0.002;
  const x = new Float32Array(Math.round(total * FS));
  let fvc = 0;
  let fev1 = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / FS - quiet;
    let flow = 0;
    if (t >= 0) flow = t < rise ? b.pefLs * (t / rise) : b.pefLs * Math.exp(-(t - rise) / b.tau);
    if (b.cough && t > 0.3 && t < 0.55) flow *= 0.02;
    if (b.gust) flow *= 1 + b.gust * Math.sin(2 * Math.PI * 7 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 23 * t));
    fvc += flow / FS;
    if (t >= 0 && t < 1) fev1 += flow / FS;
    const amp = (flow / LUNG.K) ** 2 * (b.gain ?? 1);
    x[i] = amp * white() + noise * white();
  }
  return { x, fvc, fev1 };
}

{
  const s = blow({ pefLs: 8, tau: 0.55 });
  const e = analyzeEffort(s.x, FS, { quietS: 0.8 });
  ok(e.quality === 'good', `normal blow is good (got ${e.quality}, rise ${e.riseS}, dur ${e.durS})`);
  ok(near(e.pef, 480, 0.08), `peak flow about 480 L/min (got ${e.pef})`);
  ok(near(e.fvc, s.fvc, 0.15), `FVC within 15% of ${s.fvc.toFixed(2)} (got ${e.fvc})`);
  ok(near(e.fev1, s.fev1, 0.15), `FEV1 within 15% of ${s.fev1.toFixed(2)} (got ${e.fev1})`);
  ok(e.fev1 <= e.fvc, 'FEV1 never over FVC');

  const big = analyzeEffort(blow({ pefLs: 10, tau: 0.6 }).x, FS, { quietS: 0.8 });
  ok(big.pef > e.pef, `a harder blow reads higher (${big.pef} > ${e.pef})`);

  const noQuiet = analyzeEffort(s.x, FS);
  ok(near(noQuiet.pef, e.pef, 0.05), `works without a quiet lead-in too (${noQuiet.pef})`);
}
{
  const e = analyzeEffort(blow({ pefLs: 7, tau: 0.5, riseS: 0.6 }).x, FS, { quietS: 0.8 });
  ok(e.quality === 'slowStart', `slow start is caught (got ${e.quality}, rise ${e.riseS})`);
}
{
  const e = analyzeEffort(blow({ pefLs: 8, tau: 0.55, cough: true }).x, FS, { quietS: 0.8 });
  ok(e.quality === 'cough', `a cough in the first second is caught (got ${e.quality})`);
}
for (const gust of [0.3, 0.5, 0.7]) {
  const e = analyzeEffort(blow({ pefLs: 8, tau: 0.7, gust }).x, FS, { quietS: 0.8 });
  ok(e.quality === 'good', `one smooth blow with wind flutter ${gust} is not called a cough or a slow start (got ${e.quality})`);
}
{
  const s = blow({ pefLs: 8, tau: 0.5 });
  const { amps } = frameAmps(s.x, FS);
  const at = (sec: number) => blowState(amps.subarray(90, Math.round(sec * 100)), 0.002);
  ok(!at(1).heard && at(1.5).heard && !at(1.5).over, 'the live screen sees the blow start');
  ok(at(amps.length / 100).over, 'and sees when it is over');
}
{
  const e = analyzeEffort(blow({ pefLs: 8, tau: 0.12 }).x, FS, { quietS: 0.8 });
  ok(e.quality === 'short', `a very short blow is caught (got ${e.quality}, dur ${e.durS})`);
}
{
  const e = analyzeEffort(blow({ pefLs: 8, tau: 0.55, gain: 8 }).x.map((v) => Math.max(-1, Math.min(1, v))), FS, { quietS: 0.8 });
  ok(e.quality === 'clipped', `too loud (clipped) is caught (got ${e.quality})`);
}
{
  // People breathe in during the "quiet" second, and right up to the blow.
  for (const inhale of [0.002, 0.005, 0.01]) {
    const s = blow({ pefLs: 8, tau: 0.55 });
    const clean = analyzeEffort(s.x, FS, { quietS: 0.8 });
    const x = s.x.map((v, i) => (i > 0.2 * FS && i < FS ? v + inhale * white() : v));
    const e = analyzeEffort(x, FS, { quietS: 0.8 });
    ok(e.quality === 'good' && near(e.fvc, clean.fvc, 0.1) && near(e.pef, clean.pef, 0.08), `breathing in first (${inhale}) still reads the same blow (got ${JSON.stringify(e)} vs ${JSON.stringify(clean)})`);
  }
  // A breath in alone, talking-loud room noise: no blow.
  const only = new Float32Array(FS * 6).map((_, i) => (i > 0.2 * FS && i < 1.2 * FS ? 0.0025 : 0.002) * white());
  ok(analyzeEffort(only, FS, { quietS: 0.8 }).quality === 'none', 'breathing in with no blow is "none"');
}
{
  const quiet = new Float32Array(FS * 5).map(() => 0.002 * white());
  ok(analyzeEffort(quiet, FS, { quietS: 0.8 }).quality === 'none', 'silence is "none"');
  ok(analyzeEffort(new Float32Array(10), FS).quality === 'none', 'too little sound is "none"');
}
{
  const g = (pef: number, fev1: number, fvc: number, quality: Effort['quality'] = 'good'): Effort => ({ quality, pef, fev1, fvc, riseS: 0.1, durS: 2 });
  const r = bestOf([g(400, 3, 3.8), g(420, 3.2, 3.6), g(380, 2.9, 4.0), g(600, 4, 5, 'cough')])!;
  ok(r.pef === 420 && r.fev1 === 3.2 && r.fvc === 4.0, `best of the good blows (got ${JSON.stringify(r)})`);
  ok(r.good === 3 && r.repeatable, 'three good, repeatable');
  ok(near(r.ratio, 0.8, 0.01), `FEV1/FVC 0.8 (got ${r.ratio})`);
  ok(!bestOf([g(300, 2, 3), g(450, 3, 4)])!.repeatable, '300 vs 450 is not repeatable');
  const onlyBad = bestOf([g(500, 3, 4, 'slowStart')])!;
  ok(onlyBad.pef === 500 && onlyBad.good === 0, 'with no good blows, the best heard one is shown (flagged by good = 0)');
  ok(bestOf([g(0, 0, 0, 'none')]) === null, 'nothing heard → null');
}
{
  const m = predictedLung({ age: 40, sex: 'M', heightCm: 175 })!;
  ok(near(m.fev1, 4.07, 0.02) && near(m.fvc, 5.11, 0.02) && near(m.pef, 595, 0.02), `NHANES III man 40 y 175 cm (got ${JSON.stringify(m)})`);
  const f = predictedLung({ age: 30, sex: 'F', heightCm: 162 })!;
  ok(near(f.fev1, 3.17, 0.02) && f.fvc > f.fev1 && f.pef > 350 && f.pef < 500, `woman 30 y 162 cm (got ${JSON.stringify(f)})`);
  const kid = predictedLung({ age: 10, sex: 'M', heightCm: 140 })!;
  ok(kid && kid.fev1 > 1.5 && kid.fev1 < 3, `boy 10 y 140 cm (got ${JSON.stringify(kid)})`);
  ok(predictedLung({ age: 40, sex: 'X', heightCm: 170 }) === null, 'no sex → no typical value');
  ok(predictedLung({ age: 40, sex: 'F' }) === null, 'no height → no typical value');
  ok(predictedLung({ age: 5, sex: 'F', heightCm: 110 }) === null, 'under 8 → none');
}
{
  ok(peakZone(450, 500) === 'green', '90% of best is green');
  ok(peakZone(350, 500) === 'yellow', '70% of best is yellow');
  ok(peakZone(200, 500) === 'red', '40% of best is red');
  ok(peakZone(400, 0) === null, 'no best → no zone');
}

/* ------------------------------ sonar ------------------------------ */

const SR = 48000;
const LAMBDA = 343 / SONAR.tone;
type Night = { minutes: number; bpm: number; mm: number; pauses?: [number, number][]; tone?: boolean; motionAt?: number[] };

/** Microphone at 48 kHz: the direct tone, the chest echo (phase follows chest motion), a hum and noise. */
function night(n: Night): SonarMixer {
  const mix = new SonarMixer();
  const total = Math.round(n.minutes * 60 * SR);
  const chunk = 4800;
  const w = 2 * Math.PI * SONAR.tone;
  let breathPhase = 0;
  for (let a = 0; a < total; a += chunk) {
    const x = new Float32Array(Math.min(chunk, total - a));
    for (let k = 0; k < x.length; k++) {
      const i = a + k;
      const t = i / SR;
      const paused = n.pauses?.some(([s, len]) => t >= s && t < s + len);
      if (!paused) breathPhase += (2 * Math.PI * n.bpm) / 60 / SR;
      let d = (n.mm / 1000) * Math.sin(breathPhase);
      if (n.motionAt?.some((m) => t >= m && t < m + 8)) d += 0.02 * Math.sin(2 * Math.PI * 0.5 * t); // turning over
      const tone = n.tone === false ? 0 : 0.3 * Math.cos(w * t) + 0.03 * Math.cos(w * t + (4 * Math.PI * d) / LAMBDA + 0.7);
      x[k] = tone + 0.04 * Math.sin(2 * Math.PI * 300 * t) + 0.003 * gauss();
    }
    mix.push(x, SR);
  }
  return mix;
}

{
  const pauses: [number, number][] = [
    [180, 20],
    [360, 15],
    [480, 12],
  ];
  const m = night({ minutes: 11, bpm: 15, mm: 3, pauses });
  ok(m.snr > SONAR.minToneSnr, `the tone stands out from the reference (snr ${m.snr.toFixed(1)})`);
  ok(Math.abs(m.i.length - 11 * 60 * SONAR.baseRate) <= 1, `10 I/Q samples a second (${m.i.length})`);
  const r = analyzeSonar(m.i, m.q);
  ok(r.rate !== null && Math.abs(r.rate - 15) <= 1, `breathing rate 15/min with a big chest motion (got ${r.rate})`);
  ok(r.pauses === 3, `three pauses found (got ${r.pauses}: ${JSON.stringify(r.pauseAt)})`);
  for (const [s, len] of pauses) ok(r.pauseAt.some((p) => Math.abs(p.s - s) <= 4 && Math.abs(p.len - len) <= 5), `pause at ${s} s for ${len} s found`);
  ok(r.validHours > 0.15, `most of the time is readable (${r.validHours} h)`);
}
{
  const m = night({ minutes: 6, bpm: 12, mm: 0.3 });
  const r = analyzeSonar(m.i, m.q);
  ok(r.rate !== null && Math.abs(r.rate - 12) <= 1, `breathing rate 12/min with a small chest motion (got ${r.rate})`);
  ok(r.pauses === 0, `steady breathing has no pauses (got ${r.pauses})`);
}
{
  const m = night({ minutes: 6, bpm: 20, mm: 2, pauses: [[150, 5]], motionAt: [240] });
  const r = analyzeSonar(m.i, m.q);
  ok(r.rate !== null && Math.abs(r.rate - 20) <= 1.2, `breathing rate 20/min (got ${r.rate})`);
  ok(r.pauses === 0, `a 5-second pause and turning over are not counted (got ${JSON.stringify(r.pauseAt)})`);
}
{
  const m = night({ minutes: 3, bpm: 15, mm: 3, tone: false });
  ok(m.snr < SONAR.minToneSnr, `no tone is noticed (snr ${m.snr.toFixed(1)})`);
}
{
  // Picked up at the start and at the end (the tone covered for a few seconds): the night still counts.
  const mix = new SonarMixer();
  const at = (sec: number, tone: boolean) => {
    const x = new Float32Array(sec * SR).map((_, i) => (tone ? 0.3 * Math.cos((2 * Math.PI * SONAR.tone * i) / SR) : 0) + 0.003 * gauss());
    mix.push(x, SR);
  };
  at(6, false);
  at(30, true);
  at(6, false);
  ok(mix.snr < SONAR.minToneSnr && mix.toneOk, `covered at both ends is still a readable night (${mix.goodBlocks} of ${mix.blocks})`);
  const none = new SonarMixer();
  none.push(new Float32Array(20 * SR).map(() => 0.003 * gauss()), SR);
  ok(!none.toneOk, 'never any tone is not');
}
{
  // An empty bed: a steady tone, nothing breathing.
  const i = Array.from({ length: 1800 }, () => 0.15 + 0.0005 * gauss());
  const r = analyzeSonar(i, i.map(() => 0.0005 * gauss()));
  ok(r.rate === null, `empty bed gives no breathing rate (got ${r.rate})`);
}
{
  const r = analyzeSonar([1, 2, 3], [1, 2, 3]);
  ok(r.rate === null && r.pauses === 0 && r.perHour === null, 'under a minute → nothing');
}
{
  const w = toneWav();
  ok(w.length === 44 + 96000, 'tone file is 1 s of 48 kHz 16-bit mono');
  const v = new DataView(w.buffer);
  ok(Math.abs(v.getInt16(44, true)) <= 1 && Math.abs(v.getInt16(44 + 2 * 47999, true) - Math.round(0.5 * 32767 * Math.sin((2 * Math.PI * 19000 * 47999) / 48000))) <= 1, 'tone loops on a whole number of cycles');
}

console.log(`breath-checks selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
