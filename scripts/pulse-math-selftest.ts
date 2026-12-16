/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Self-test for the fingertip pulse check's signal math (src/lib/pulse-math.ts) on synthetic camera
 * recordings: heart rate variability (RMSSD), the blood-oxygen ratio of ratios and the blood-pressure
 * formula, plus proof that the camera estimates never count as real readings.
 *
 *   bun scripts/pulse-math-selftest.ts
 */
import { BP_ESTIMATE_VITAL, HRV_VITAL, SPO2_ESTIMATE_VITAL, isCameraEstimate, isHrv } from '../src/lib/camera-estimates';
import { BP_MODEL, analyzePulse, bpEstimate, bpFromFeatures, bpWorrying, cleanIntervals, findBeats, hrv, rmssd, spo2, spo2FromRatio, spo2Worrying, type Sample } from '../src/lib/pulse-math';
import { rowsToReadings } from '../src/lib/reading-rows';

declare const process: { exit(code: number): never };
const fs: { readFileSync(p: string, e: string): string } = require('node:fs');

let pass = 0;
let fail = 0;
const ok = (name: string, cond: unknown, extra?: unknown) => {
  if (cond) pass++;
  else {
    fail++;
    console.log(`✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra));
  }
};

// Seeded random, so runs repeat.
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

type Synth = { ibis: number[]; fps?: number; rise?: number; redDc?: number; redAc?: number; blueDc?: number; blueAc?: number; noise?: number; drift?: number; skip?: number[] };
/**
 * A fingertip recording: blood volume rises over `rise` seconds (half cosine) at each beat then drains
 * away; more blood means less light, so each channel dips by its AC part. Drift and noise on top.
 */
function synth(o: Synth): { samples: Sample[]; beats: number[] } {
  const fps = o.fps ?? 30;
  const rise = o.rise ?? 0.18;
  const beats: number[] = [];
  let t = 0.6;
  for (const ms of o.ibis) {
    beats.push(t);
    t += ms / 1000;
  }
  const end = t + 0.5;
  const skip = new Set(o.skip ?? []);
  const vol = (x: number) => {
    let v = 0;
    beats.forEach((b, k) => {
      if (skip.has(k)) return;
      const d = x - b;
      if (d < 0 || d > 2.5) return;
      v += d < rise ? 0.5 - 0.5 * Math.cos((Math.PI * d) / rise) : Math.exp(-(d - rise) / 0.3);
    });
    return v;
  };
  const samples: Sample[] = [];
  for (let i = 0; i * (1 / fps) < end; i++) {
    const x = i / fps + gauss() * 0.0005;
    const v = vol(x);
    const drift = (o.drift ?? 2) * Math.sin(x / 3);
    const n = o.noise ?? 0.03;
    samples.push({
      t: x,
      r: (o.redDc ?? 200) - (o.redAc ?? 2) * v + drift + gauss() * n,
      g: 20 - 0.5 * v + gauss() * n,
      b: (o.blueDc ?? 30) - (o.blueAc ?? 0.6) * v + drift * 0.15 + gauss() * n,
    });
  }
  return { samples, beats };
}
const trueRmssd = (ibis: number[]) => Math.sqrt(ibis.slice(1).reduce((a, x, i) => a + (x - ibis[i]) ** 2, 0) / (ibis.length - 1));

// ---------------------------------------------------------------- HRV
{
  const alt = Array.from({ length: 40 }, (_, i) => (i % 2 ? 860 : 800));
  const { samples, beats } = synth({ ibis: alt });
  const found = findBeats(samples);
  ok('alternating: finds nearly every beat', found.length >= beats.length - 3 && found.length <= beats.length, { found: found.length, beats: beats.length });
  const r = hrv(samples);
  ok('alternating 800/860 ms: RMSSD about 60', r.ok && Math.abs(r.rmssd - 60) <= 8, r);
}
{
  const ibis: number[] = [];
  let x = 900;
  for (let i = 0; i < 38; i++) ibis.push((x = Math.max(700, Math.min(1100, x + gauss() * 35))));
  const want = trueRmssd(ibis);
  const r = hrv(synth({ ibis }).samples);
  ok(`random walk: RMSSD within 15% of ${want.toFixed(1)}`, r.ok && Math.abs(r.rmssd - want) / want <= 0.15, r);
}
{
  // A steady 75 bpm heart: RMSSD near 0, never negative or NaN.
  const r = hrv(synth({ ibis: Array(40).fill(800) }).samples);
  ok('steady rhythm: small RMSSD', r.ok && r.rmssd >= 0 && r.rmssd <= 10, r);
}
{
  // One beat the camera misses (a 1.6 s gap): that interval is rejected, the rest still give the answer.
  const ibis = Array.from({ length: 40 }, (_, i) => (i % 2 ? 860 : 800));
  const r = hrv(synth({ ibis, skip: [20] }).samples);
  ok('missed beat rejected: RMSSD still about 60', r.ok && Math.abs(r.rmssd - 60) <= 10, r);
  const ci = cleanIntervals([0, 0.8, 1.66, 3.26, 4.06, 4.92, 5.72]);
  ok('cleanIntervals flags the doubled interval', ci.good[2] === false && ci.good[0] && ci.good[3], ci);
  ok('rmssd skips pairs touching a bad interval', rmssd([800, 860, 1600, 800, 860], [true, true, false, true, true]).pairs === 2);
}
{
  const flat: Sample[] = Array.from({ length: 900 }, (_, i) => ({ t: i / 30, r: 200 + gauss() * 0.5, g: 20, b: 30 + gauss() * 0.5 }));
  const r = hrv(flat);
  ok('noise only: no HRV number', !r.ok, r);
  ok('8-second recording: too short', (() => { const x = hrv(synth({ ibis: Array(10).fill(800) }).samples); return !x.ok && x.why === 'short'; })());
  // Very uneven beats (like an irregular rhythm, or a moving hand): says so instead of a number.
  const wild = Array.from({ length: 40 }, () => 550 + rnd() * 700);
  const w = hrv(synth({ ibis: wild }).samples);
  ok('very uneven beats: irregular, no number', !w.ok && (w.why === 'irregular' || w.why === 'few-beats'), w);
}
{
  // Noisier camera: still right while the pulse stands well above the noise; says "weak" when it doesn't.
  const alt = Array.from({ length: 40 }, (_, i) => (i % 2 ? 860 : 800));
  const mid = synth({ ibis: alt, noise: 0.3 }).samples;
  const r = hrv(mid);
  ok('noisy (SNR about 7): RMSSD about 60', r.ok && Math.abs(r.rmssd - 60) <= 10, r);
  const bp = bpEstimate(mid, 72);
  ok('noisy: rise time not pulled by noise', bp.ok && Math.abs(bp.rise - 0.59 * 0.18) <= 0.03, bp);
  const bad = analyzePulse(synth({ ibis: alt, noise: 0.8 }).samples, 72);
  ok('too noisy: no HRV, no estimates, reason weak', !bad.hrv.ok && bad.hrv.why === 'weak' && !bad.spo2.ok && !bad.bp.ok, bad);
}
{
  // 60 fps camera, same answer.
  const alt = Array.from({ length: 40 }, (_, i) => (i % 2 ? 860 : 800));
  const r = hrv(synth({ ibis: alt, fps: 60 }).samples);
  ok('60 fps: RMSSD about 60', r.ok && Math.abs(r.rmssd - 60) <= 6, r);
}

// ---------------------------------------------------------------- blood oxygen (estimate)
{
  // Red AC/DC = 2/200 = 0.01, blue AC/DC = 0.6/30 = 0.02 → R = 0.5 → 110 − 12.5 = 97.5.
  const s = synth({ ibis: Array(36).fill(820) }).samples;
  const r = spo2(s);
  ok('ratio of ratios about 0.5', r.ok && Math.abs(r.ratio - 0.5) <= 0.05, r);
  ok('SpO2 estimate about 97-98', r.ok && r.pct >= 96 && r.pct <= 99, r);
  // A bigger red pulse relative to blue → higher ratio → lower estimate.
  const lo = spo2(synth({ ibis: Array(36).fill(820), redAc: 3.6 }).samples);
  ok('higher ratio, lower estimate (about 88)', lo.ok && lo.pct >= 85 && lo.pct <= 91, lo);
  ok('spo2FromRatio is the textbook line', spo2FromRatio(0.4) === 100 && spo2FromRatio(1) === 85);
  const sat = spo2(synth({ ibis: Array(36).fill(820), redDc: 255 }).samples);
  ok('red channel saturated: no estimate', !sat.ok && sat.why === 'saturated', sat);
  const off = spo2(synth({ ibis: Array(36).fill(820), redAc: 8 }).samples);
  ok('impossible ratio: no estimate', !off.ok && off.why === 'out-of-range', off);
}

// ---------------------------------------------------------------- blood pressure (estimate)
{
  ok('average adult → 120/78', JSON.stringify(bpFromFeatures(BP_MODEL.hr0, BP_MODEL.rise0)) === JSON.stringify({ sys: 120, dia: 78 }));
  const fast = bpFromFeatures(72, 0.07);
  const slow = bpFromFeatures(72, 0.15);
  ok('faster rise → higher estimate', fast.sys > 120 && slow.sys < 120 && fast.dia > slow.dia, { fast, slow });
  ok('higher heart rate → higher estimate', bpFromFeatures(100, 0.18).sys > bpFromFeatures(60, 0.18).sys);
  const ext = [bpFromFeatures(180, 0.01), bpFromFeatures(40, 0.5)];
  ok('clamped to 90-180 / 55-110, diastolic below systolic', ext.every((b) => b.sys >= 90 && b.sys <= 180 && b.dia >= 55 && b.dia <= 110 && b.dia <= b.sys - 25), ext);
  const a = bpEstimate(synth({ ibis: Array(36).fill(820), rise: 0.12 }).samples, 73);
  const b = bpEstimate(synth({ ibis: Array(36).fill(820), rise: 0.26 }).samples, 73);
  // A half-cosine upstroke goes from 10% to 90% in 0.59 of its length (plus a little camera smoothing).
  ok('rise time measured from the wave (0.12 s upstroke)', a.ok && Math.abs(a.rise - 0.59 * 0.12) <= 0.03, a);
  ok('rise time measured from the wave (0.26 s upstroke)', b.ok && Math.abs(b.rise - 0.59 * 0.26) <= 0.03, b);
  ok('steeper synthetic pulse → higher estimate', a.ok && b.ok && a.sys > b.sys, { a, b });
  ok('heart rate out of range: no estimate', !bpEstimate(synth({ ibis: Array(36).fill(820) }).samples, 20).ok);
  const all = analyzePulse(synth({ ibis: Array.from({ length: 40 }, (_, i) => (i % 2 ? 860 : 800)) }).samples, 72);
  ok('analyzePulse gives all three', all.hrv.ok && all.spo2.ok && all.bp.ok, all);
}

// ---------------------------------------------------------------- never an alarm, never a real reading
{
  ok('low oxygen estimate gets the check-with-a-real-oximeter line', spo2Worrying(89) && !spo2Worrying(95));
  ok('high BP estimate gets the check-with-a-real-cuff line', bpWorrying(165, 90) && bpWorrying(130, 102) && !bpWorrying(135, 85));
  ok('estimate names are estimates', isCameraEstimate(SPO2_ESTIMATE_VITAL) && isCameraEstimate(BP_ESTIMATE_VITAL));
  ok('real names are not', !isCameraEstimate('Blood pressure') && !isCameraEstimate('Oxygen level') && !isCameraEstimate('Heart rate') && !isCameraEstimate(HRV_VITAL));
  ok('HRV is not heart rate', isHrv(HRV_VITAL) && !isHrv('Heart rate') && !isHrv('Resting heart rate'));
  // Blood pressure trends, the AI profile and proactive "creeping up" read readings: estimates never become one.
  const rows = [
    { name: 'Blood pressure', value_text: '128/82', measured_on: '2026-12-01', created_at: 1 },
    { name: BP_ESTIMATE_VITAL, value_text: '190/120', measured_on: '2026-12-02', created_at: 2 },
    { name: SPO2_ESTIMATE_VITAL, value_text: '85', measured_on: '2026-12-02', created_at: 3 },
  ];
  const rs = rowsToReadings(rows);
  ok('readings: only the real cuff reading', rs.length === 1 && rs[0].sys === 128, rs);
  // Places that match vital names by pattern instead of exactly must skip the estimates (and HRV for heart rate).
  const src = (f: string) => fs.readFileSync(f, 'utf8');
  const weekly = src('src/lib/weekly-run.ts');
  ok('weekly review blood pressure skips estimates', /blood pressure[^\n]*isCameraEstimate\(v\.title\)/.test(weekly));
  const walk = src('src/lib/graph/walk.ts');
  ok('AI walk: oxygen skips estimates', /oxygen\/i\.test[^\n]*!isCameraEstimate/.test(walk));
  ok('AI walk: heart rate skips HRV', /heart rate\/i\.test[^\n]*!isHrv/.test(walk));
  ok('graph checks: HRV is not a heart rate', /heart rate\|pulse\/\.test\(name\) && !isHrv/.test(src('src/lib/graph/integrity.ts')) && /heart rate\|pulse\/\.test\(name\) && !isHrv/.test(src('src/lib/graph-tools/backend.ts')));
  // Exact-name readers stay exact (a substring match here would pick the estimates up).
  ok('readings.ts keys on exact names', /v\.name === 'Blood pressure'/.test(src('src/lib/readings.ts')) && !/includes\('Blood pressure'\)/.test(src('src/lib/readings.ts')));
  ok('reading-rows.ts keys on exact names', /r\.name === 'Blood pressure'/.test(src('src/lib/reading-rows.ts')));
  ok('pulse history keys on exact Heart rate', /v\.name === 'Heart rate'/.test(src('src/lib/graph-gap-rows.ts')));
  // Care rules, needs, proactive, PREVENT and the AI profile never read vitals by name pattern.
  for (const f of ['src/lib/care-rules.ts', 'src/lib/needs.ts', 'src/lib/proactive.ts', 'src/lib/risk/prevent.ts', 'src/lib/ai-profile.ts'])
    ok(`${f}: no vital-name pattern for pressure or oxygen`, !/\.name[^\n]{0,40}(pressure|oxygen)/i.test(src(f)) && !/(pressure|oxygen)[^\n]{0,40}\.test\([^)]*name/i.test(src(f)));
  // The App Store switch exists, with the reason next to it.
  const ce = src('src/lib/camera-estimates.ts');
  ok('CAMERA_ESTIMATES switch documents guideline 1.4.1', /export const CAMERA_ESTIMATES/.test(ce) && /1\.4\.1/.test(ce));
}

{
  const { CAMERA_ESTIMATES } = await import('../src/lib/camera-estimates');
  if (CAMERA_ESTIMATES)
    console.log('⚠️  CAMERA_ESTIMATES is ON (camera blood pressure, oxygen, eye/skin color). OK for internal TestFlight. Turn it OFF in src/lib/camera-estimates.ts before any App Store or external TestFlight submission (Apple guideline 1.4.1).');
}
console.log(`pulse-math: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
