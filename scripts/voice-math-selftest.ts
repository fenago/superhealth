/**
 * Voice check math on made-up signals (sines, cycles with known jitter and shimmer, syllable bursts).
 * Run: bun scripts/voice-math-selftest.ts
 */
import {
  analyzeAah,
  analyzeSentence,
  cyclesOf,
  envelopeDb,
  localPerturbation,
  meteringEnv,
  parseWav,
  phonationTime,
  pitchOf,
  speechRate,
  toMono,
  trendOf,
} from '@/lib/voice-math';

let fails = 0;
let passes = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`);
};
const near = (a: number | null, b: number, tol: number) => a !== null && Math.abs(a - b) <= tol;

// Deterministic noise.
let seed = 12345;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const noise = (n: number, amp: number) => Float32Array.from({ length: n }, () => (rand() * 2 - 1) * amp);

/** A vowel-like signal built cycle by cycle (fundamental + two harmonics), with given periods and sizes. */
function vowel(sr: number, periods: number[], amps: number[]): Float32Array {
  const out: number[] = [];
  for (let c = 0; c < periods.length; c++) {
    const n = Math.round(periods[c] * sr * 1000) / 1000;
    const len = Math.floor(n);
    for (let i = 0; i < len; i++) {
      const ph = (2 * Math.PI * i) / n;
      out.push(amps[c] * (0.6 * Math.sin(ph) + 0.3 * Math.sin(2 * ph + 0.4) + 0.15 * Math.sin(3 * ph + 1.1)));
    }
  }
  return Float32Array.from(out);
}

/** Expected local perturbation of a list (same formula, written out). */
const expected = (xs: number[]) => {
  let d = 0;
  for (let i = 1; i < xs.length; i++) d += Math.abs(xs[i] - xs[i - 1]);
  return (d / (xs.length - 1) / (xs.reduce((a, b) => a + b, 0) / xs.length)) * 100;
};

const pad = (x: Float32Array, sr: number, before: number, after: number, n = 0.001) => {
  const out = noise(Math.round((before + after) * sr) + x.length, n);
  const o = Math.round(before * sr);
  for (let i = 0; i < x.length; i++) out[o + i] += x[i];
  return out;
};

/* --------------------------------- WAV --------------------------------- */
function wav16(samples: number[], sr: number, ch = 1): Uint8Array {
  const data = samples.length * 2;
  const b = new ArrayBuffer(44 + data);
  const dv = new DataView(b);
  const w = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  dv.setUint32(4, 36 + data, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, ch, true);
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * ch * 2, true);
  dv.setUint16(32, ch * 2, true);
  dv.setUint16(34, 16, true);
  w(36, 'data');
  dv.setUint32(40, data, true);
  samples.forEach((s, i) => dv.setInt16(44 + i * 2, Math.round(s * 32767), true));
  return new Uint8Array(b);
}
function wavF32(samples: number[], sr: number): ArrayBuffer {
  const data = samples.length * 4;
  const b = new ArrayBuffer(44 + 8 + data);
  const dv = new DataView(b);
  const w = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  dv.setUint32(4, 44 + data, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 3, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * 4, true);
  dv.setUint16(32, 4, true);
  dv.setUint16(34, 32, true);
  w(36, 'LIST'); // an extra chunk before data, to be skipped
  dv.setUint32(40, 0, true);
  w(44, 'data');
  dv.setUint32(48, data, true);
  samples.forEach((s, i) => dv.setFloat32(52 + i * 4, s, true));
  return b;
}
{
  const w = parseWav(wav16([0, 0.5, -0.5, 1], 22050));
  check('WAV 16-bit: rate and values', w.sampleRate === 22050 && w.samples.length === 4 && near(w.samples[1], 0.5, 0.001) && near(w.samples[2], -0.5, 0.001), w);
  const s = parseWav(wav16([0.2, 0.4, -1, 1], 8000, 2));
  check('WAV stereo → mono average', s.samples.length === 2 && near(s.samples[0], 0.3, 0.001) && near(s.samples[1], 0, 0.001), [...s.samples]);
  const f = parseWav(wavF32([0.25, -0.75], 48000));
  check('WAV float32, extra chunk skipped', f.sampleRate === 48000 && f.samples[0] === 0.25 && f.samples[1] === -0.75, [...f.samples]);
  let threw = false;
  try {
    parseWav(new Uint8Array(20));
  } catch {
    threw = true;
  }
  check('Not a WAV throws', threw);
  check('toMono averages interleaved', toMono(Float32Array.from([1, 0, 0, 1]), 2).join() === '0.5,0.5');
}

/* -------------------------------- Pitch -------------------------------- */
for (const [sr, f] of [
  [16000, 150],
  [48000, 110],
  [44100, 220],
  [16000, 300],
] as const) {
  const n = Math.round(0.04 * sr);
  const fr = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / sr));
  const p = pitchOf(fr, sr);
  check(`Pitch of a ${f} Hz sine at ${sr} Hz`, near(p.f0, f, f * 0.01), p);
}
{
  // Strong 2nd harmonic must not read as double pitch, and the "missing" period must not read as half.
  const sr = 16000;
  const f = 120;
  const fr = Float32Array.from({ length: 640 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * f * i) / sr) + 0.5 * Math.sin((4 * Math.PI * f * i) / sr));
  const p = pitchOf(fr, sr);
  check('Pitch with a strong 2nd harmonic stays at 120 Hz', near(p.f0, 120, 2), p);
  check('Noise is not voiced', pitchOf(noise(640, 0.3), sr).f0 === 0);
}

/* --------------------------- Jitter and shimmer --------------------------- */
{
  const sr = 48000;
  // Steady: 150 Hz for 4 s.
  const P = 1 / 150;
  const n = Math.round(4 / P);
  const x = pad(vowel(sr, Array(n).fill(P), Array(n).fill(0.4)), sr, 1, 1);
  const r = analyzeAah(x, sr);
  check('Steady vowel: phonation time ≈ 4 s', near(r.mpt, 4, 0.15), r);
  check('Steady vowel: pitch ≈ 150 Hz', near(r.pitch, 150, 2), r);
  check('Steady vowel: jitter under 0.2 %', r.jitter !== null && r.jitter < 0.2, r);
  check('Steady vowel: shimmer under 0.5 %', r.shimmer !== null && r.shimmer < 0.5, r);
}
for (const j of [0.01, 0.02]) {
  const sr = 48000;
  const P0 = 1 / 130;
  const periods = Array.from({ length: 700 }, () => P0 * (1 + j * (rand() * 2 - 1)));
  const amps = Array(700).fill(0.4);
  const x = pad(vowel(sr, periods, amps), sr, 0.8, 0.8);
  const r = analyzeAah(x, sr);
  // Only the steady middle (0.5 s in, up to 3 s) is measured, so compare to the same stretch.
  const want = expected(periods);
  check(`Known jitter ±${j * 100}%: measured ≈ ${want.toFixed(2)} %`, r.jitter !== null && Math.abs(r.jitter - want) <= Math.max(0.15, want * 0.2), { got: r.jitter, want });
  check(`Known jitter ±${j * 100}%: shimmer stays low`, r.shimmer !== null && r.shimmer < 1, r);
}
for (const s of [0.05, 0.1]) {
  const sr = 44100;
  const P = 1 / 200;
  const amps = Array.from({ length: 900 }, () => 0.4 * (1 + s * (rand() * 2 - 1)));
  const x = pad(vowel(sr, Array(900).fill(P), amps), sr, 0.8, 0.8);
  const r = analyzeAah(x, sr);
  const want = expected(amps);
  check(`Known shimmer ±${s * 100}%: measured ≈ ${want.toFixed(2)} %`, r.shimmer !== null && Math.abs(r.shimmer - want) <= Math.max(0.3, want * 0.2), { got: r.shimmer, want });
  // Size jumps at cycle edges (only in this made-up signal) nudge the matching a little.
  check(`Known shimmer ±${s * 100}%: jitter stays low`, r.jitter !== null && r.jitter < 0.5, r);
}
{
  const sr = 16000;
  const P = 1 / 180;
  const x = vowel(sr, Array(400).fill(P), Array(400).fill(0.3));
  const cy = cyclesOf(x, sr, 180);
  check('Cycles at 16 kHz: about one per period', cy.periods.length >= 390 && near(cy.periods[10], Math.floor(P * sr) / sr, 0.05 / sr), cy.periods.length);
  check('localPerturbation skips breaks', near(localPerturbation([1, 1, NaN, 2, 2]), 0, 1e-9));
}

{
  // A room with some hiss (about 25 dB below the voice), 12 s at 48 kHz: still steady, and fast.
  const sr = 48000;
  const P = 1 / 120;
  const n = Math.round(12 / P);
  const v = vowel(sr, Array(n).fill(P), Array(n).fill(0.4));
  for (let i = 0; i < v.length; i++) v[i] += (rand() * 2 - 1) * 0.02;
  const t0 = performance.now();
  const r = analyzeAah(pad(v, sr, 1, 1, 0.02), sr);
  const ms = performance.now() - t0;
  check('Hissy room: pitch ≈ 120 Hz, jitter under 1 %, shimmer under 3 %', near(r.pitch, 120, 2) && r.jitter !== null && r.jitter < 1 && r.shimmer !== null && r.shimmer < 3, r);
  check(`12 s at 48 kHz analysed in under 1.5 s (${Math.round(ms)} ms)`, ms < 1500, ms);
}

/* ---------------------------- Phonation time ---------------------------- */
{
  const sr = 16000;
  const P = 1 / 160;
  const a = vowel(sr, Array(Math.round(3 / P)).fill(P), Array(Math.round(3 / P)).fill(0.3));
  const gap = noise(Math.round(0.15 * sr), 0.001);
  const b = vowel(sr, Array(Math.round(2.5 / P)).fill(P), Array(Math.round(2.5 / P)).fill(0.3));
  const joined = new Float32Array(a.length + gap.length + b.length);
  joined.set(a);
  joined.set(gap, a.length);
  joined.set(b, a.length + gap.length);
  const x = pad(joined, sr, 1, 1);
  const ph = phonationTime(envelopeDb(x, sr));
  check('A 0.15 s break inside the aah is joined (≈ 5.65 s)', near(ph.seconds, 5.65, 0.15), ph);
  const loud = pad(vowel(sr, Array(300).fill(P), Array(300).fill(0.3)), sr, 2, 0.5, 0.02);
  check('Noisy room: phonation ≈ 1.9 s', near(phonationTime(envelopeDb(loud, sr)).seconds, 300 * P, 0.15), phonationTime(envelopeDb(loud, sr)));
  check('Silence: no phonation', phonationTime(envelopeDb(noise(sr * 2, 0.001), sr)).seconds === 0);
  // Metering (dBFS every 50 ms): 1 s quiet, 7 s voice, 1 s quiet.
  const levels = [...Array(20).fill(-55), ...Array(140).fill(-18), ...Array(20).fill(-55)].map((d) => d + (rand() - 0.5) * 3);
  check('Metering levels: phonation ≈ 7 s', near(phonationTime(meteringEnv(levels), 0.05).seconds, 7, 0.1), phonationTime(meteringEnv(levels), 0.05));
}

/* ------------------------------ Speaking rate ------------------------------ */
{
  const sr = 16000;
  // 12 syllables: 0.18 s voiced bursts (Hann-shaped), 0.07 s quiet dips, a 0.7 s pause after the 6th.
  const parts: number[] = [];
  const burst = (f: number) => {
    const n = Math.round(0.18 * sr);
    for (let i = 0; i < n; i++) parts.push(0.35 * Math.sin((Math.PI * i) / n) ** 2 * Math.sin((2 * Math.PI * f * i) / sr));
  };
  const quiet = (s: number) => {
    for (let i = 0; i < Math.round(s * sr); i++) parts.push((rand() * 2 - 1) * 0.001);
  };
  for (let k = 0; k < 12; k++) {
    burst(140 + (k % 3) * 15);
    if (k === 5) quiet(0.7);
    else if (k < 11) quiet(0.07);
  }
  const x = pad(Float32Array.from(parts), sr, 1, 1);
  const r = analyzeSentence(x, sr);
  const span = 12 * 0.18 + 10 * 0.07 + 0.7;
  check('Sentence: 12 syllables found', r.syllables === 12, r);
  check(`Sentence: rate ≈ ${(12 / span).toFixed(2)}/s`, near(r.rate, 12 / span, 0.4), r);
  check('Sentence: the 0.7 s pause is counted, short dips are not', near(r.pauseS, 0.7, 0.2), r);
  check('Sentence: pause ratio ≈ 0.2', near(r.pauseRatio, 0.7 / span, 0.08), r);
  // Noise bursts (unvoiced) are not syllables when voicing is checked.
  const hiss: number[] = [];
  for (let k = 0; k < 6; k++) {
    for (let i = 0; i < 0.18 * sr; i++) hiss.push((rand() * 2 - 1) * 0.3);
    for (let i = 0; i < 0.1 * sr; i++) hiss.push((rand() * 2 - 1) * 0.001);
  }
  check('Hiss bursts: no voiced syllables', analyzeSentence(pad(Float32Array.from(hiss), sr, 0.5, 0.5), sr).syllables === 0);
  // Same sentence from metering levels every 50 ms (rough path).
  const env = envelopeDb(x, sr);
  const lv = env.filter((_, i) => i % 5 === 0);
  const m = speechRate(meteringEnv(lv), 0.05);
  check('Metering path: syllables within ±3', Math.abs(m.syllables - 12) <= 3, m);
}

/* ------------------ Real people: long, quiet, or no pause at the ends ------------------ */
{
  const sr = 16000;
  const aah = (sec: number, amp: number) => vowel(sr, Array(Math.round(sec * 130)).fill(1 / 130), Array(Math.round(sec * 130)).fill(amp));
  const long = analyzeAah(pad(aah(22, 0.2), sr, 0.5, 1.2, 0.004), sr);
  check('A 22 s aah is heard (it used to be "no voice")', near(long.mpt, 22, 0.3) && near(long.pitch, 130, 3), long);
  const stop = analyzeAah(pad(aah(12, 0.2), sr, 0, 0, 0.004), sr);
  check('Starting at once and tapping Stop mid-aah still counts', near(stop.mpt, 12, 0.3), stop);
  const soft = analyzeAah(pad(aah(8, 0.02), sr, 0.5, 1.2, 0.002), sr);
  check('A soft voice is heard', near(soft.mpt, 8, 0.3), soft);
  check('A loud fan, no voice: nothing', analyzeAah(noise(sr * 10, 0.2), sr).mpt === 0);
  check('A faint steady hum, no voice: nothing', analyzeAah(pad(aah(10, 0.004), sr, 0, 0, 0.001), sr).mpt === 0);
}

/* -------------------------------- Trend -------------------------------- */
{
  check('Trend: first', trendOf(10, []).kind === 'first');
  check('Trend: about the same', trendOf(10.4, [10, 9.8, 10.2]).kind === 'same');
  const d = trendOf(7, [10, 11, 10]);
  check('Trend: down 30 %', d.kind === 'down' && d.pct === -30, d);
  check('Trend: up', trendOf(14, [10, 10]).kind === 'up');
  check('Trend: uses the last 5 only', trendOf(10, [100, 100, 100, 10, 10, 10, 10, 10]).kind === 'same');
}

console.log(`\n${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
