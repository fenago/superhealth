/**
 * A whole camera pulse check, start to finish, on made-up signals: it finishes early when it can, gives a faint
 * signal more time, and looking every 2 seconds must not make up numbers. bun scripts/pulse-run-selftest.ts
 */
// @ts-expect-error bun's own module, no types here
import { mock } from 'bun:test';
import { rppgRead, type RgbSample } from '../src/lib/face-math';
import { afterLook, lookDue, newRun, FACE_MAX, FINGER_MAX, FINGER_WINDOW, RUN_FIRST, RUN_WINDOW, type Look } from '../src/lib/pulse-run';
import { clearEnough } from '../src/lib/still';
mock.module('expo', () => ({ requireOptionalNativeModule: () => null }));
mock.module('react-native', () => ({ Platform: { OS: 'web' } }));
const { pulseFacts, pulseNow, wave } = require('../src/lib/pulse') as typeof import('../src/lib/pulse');

let pass = 0;
let fail = 0;
const ok = (v: unknown, name: string) => (v ? pass++ : (fail++, console.log('FAIL', name)));
let seed = 17;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

type Moved = 'phone' | 'car' | null;
const finger = (s: RgbSample[]): Look | null => pulseFacts(s).find((f) => f.ok) ?? null;
const face = (s: RgbSample[]): Look | null => {
  const r = rppgRead(s);
  return r.ok ? r : null;
};
/** The same steps the screens take (hooks/use-finger-pulse.ts, tools/face-pulse.tsx). */
function check(all: RgbSample[], read: (s: RgbSample[]) => Look | null, moved: Moved = null, max = read === finger ? FINGER_MAX : FACE_MAX, win = read === finger ? FINGER_WINDOW : RUN_WINDOW): { look: Look | null; at: number } {
  const run = newRun();
  for (let t = RUN_FIRST; t <= max + 1; t += 0.33) {
    if (!lookDue(run, t)) continue;
    const r = read(all.filter((s) => s.t <= t && s.t >= t - win));
    const said = afterLook(run, t, r && clearEnough(r.quality, moved) ? r : null, max);
    if (said === 'stop') return { look: null, at: t };
    if (said !== 'more') return { look: said, at: t };
  }
  return { look: null, at: max };
}

const N = 92 * 30;
/** Fingertip: red and green with a pulse `amp`, hand drift, camera noise; `clip` cuts red off at 255. */
const tip = (bpm: number, amp: number, drift: number, clip = false) => {
  let m = 0, v = 0;
  return Array.from({ length: N }, (_, i) => {
    const t = i / 30;
    v = v * 0.97 + g() * drift * 0.05;
    m = m * 0.985 + v;
    const w = (2 * Math.PI * bpm * t) / 60;
    const p = amp * (Math.sin(w) + 0.45 * Math.sin(2 * w + 0.8));
    const r = (clip ? 262 : 170) + m - p + g() * 0.1;
    return { t, r: Math.min(255, r), g: 45 + (m - p) * 0.3 + g() * 0.05, b: 20 + g() * 0.05 };
  });
};
const skin = (bpm: number, amp: number, sway: number, color: number) => {
  let m = 0, v = 0, m2 = 0, v2 = 0;
  return Array.from({ length: N }, (_, i) => {
    const t = i / 30;
    v = v * 0.97 + g() * sway * 0.05;
    m = m * 0.985 + v;
    v2 = v2 * 0.97 + g() * color * 0.05;
    m2 = m2 * 0.985 + v2;
    const p = amp * Math.sin((2 * Math.PI * bpm * t) / 60);
    const k = 1 + m / 100;
    return { t, r: 150 * k + 0.3 * p + g() * 0.15, g: 110 * (k + m2 / 100) - p + g() * 0.15, b: 95 * (k - m2 / 200) - 0.5 * p + g() * 0.15 };
  });
};
const TRIES = 150;
function many(name: string, make: (bpm: number) => RgbSample[], read: typeof finger, real: boolean, least: number, most: number, moved: Moved = null, bpm = () => 52 + rnd() * 70) {
  let right = 0, wrong = 0, secs = 0;
  for (let i = 0; i < TRIES; i++) {
    const b = bpm();
    const r = check(make(b), read, moved);
    if (r.look && real && Math.abs(r.look.bpm - b) <= 4) {
      right++;
      secs += r.at;
    } else if (r.look) wrong++;
  }
  console.log(`${name}: ${right} right, ${wrong} wrong of ${TRIES}${right ? `, in ${Math.round(secs / right)} s` : ''}`);
  ok(right >= least && wrong <= most, name);
}
many('finger, no pulse', () => tip(70, 0, 0), finger, false, 0, 1);
many('finger, no pulse, hand moving', () => tip(70, 0, 1), finger, false, 0, 2);
many('finger, pulse', (b) => tip(b, 1, 0.2), finger, true, 148, 0);
many('finger, pulse, shaky hand', (b) => tip(b, 1, 0.5), finger, true, 140, 1, 'phone');
many('finger, faint pulse', (b) => tip(b, 0.3, 0.1), finger, true, 140, 1);
many('finger, red too bright', (b) => tip(b, 1, 0.2, true), finger, true, 145, 1);
/** A red finger whose beat is a fraction of a percent (thick skin, cold hands, a hard press): reading 10 seconds at a time misses most of these. */
const weakRed = (bpm: number, amp: number) => {
  let dr = 0, p = rnd();
  return Array.from({ length: N }, (_, i) => {
    p += (bpm / 1800) * (1 + 0.03 * Math.sin(i / 19));
    dr += g() * 0.0006;
    const x = p % 1;
    const v = amp * (Math.exp(-(((x - 0.2) / 0.09) ** 2)) + 0.35 * Math.exp(-(((x - 0.5) / 0.12) ** 2)));
    return { t: i / 30, r: 190 * (1 + dr - 0.55 * v) + g() * 0.06, g: 40 * (1 + dr - v) + g() * 0.06, b: 25 * (1 + dr - 0.95 * v) + g() * 0.06 };
  });
};
many('red finger, weak beat', (b) => weakRed(b, 0.004), finger, true, 130, 1);
many('red finger, no beat', () => weakRed(70, 0), finger, false, 0, 1);
many('finger, in a car: never', (b) => tip(b, 1, 0.2), finger, true, 0, 0, 'car');
many('face, no pulse', () => skin(70, 0, 0, 0), face, false, 0, 1);
many('face, no pulse, moving', () => skin(70, 0, 1, 0), face, false, 0, 1);
many('face, no pulse, moving and light changes', () => skin(70, 0, 1, 0.3), face, false, 0, 7);
many('face, no pulse, phone shaking', () => skin(70, 0, 3, 1), face, false, 0, 5, 'phone');
many('face, pulse', (b) => skin(b, 0.4, 1, 0), face, true, 145, 1);
many('face, pulse, shaky hand', (b) => skin(b, 0.4, 1, 0), face, true, 130, 1, 'phone');
many('face, faint pulse', (b) => skin(b, 0.15, 1, 0), face, true, 105, 2);

many('finger, a truly slow pulse', (b) => tip(b, 1, 0.2), finger, true, 140, 1, null, () => 44 + rnd() * 8);
many('face, a truly slow pulse', (b) => skin(b, 0.4, 0.5, 0), face, true, 120, 2, null, () => 45 + rnd() * 7);

// The line on screen: with red at its ceiling it would be flat, so the other color is drawn.
const bright = tip(72, 1, 0, true).slice(0, 360);
const spread = (x: number[]) => Math.max(...x) - Math.min(...x);
ok(spread(wave(bright, 'r').slice(40)) < spread(wave(bright, pulseNow(bright).mix!).slice(40)), 'the line uses a color that shows the beat');

// A tan finger, not a red one (red barely above green), with the camera changing its brightness and the finger
// slipping: what a phone whose light is far from the lens sees, and the case the old "must be red" rule refused.
const tan = (bpm: number, amp: number) => {
  let m = 0, v = 0, step = 0, phase = rnd() * 6;
  return Array.from({ length: N }, (_, i) => {
    const t = i / 30;
    v = v * 0.97 + g() * 0.04;
    m = m * 0.99 + v;
    if (i % 260 === 0) step = g() * 12;
    phase += ((2 * Math.PI * bpm) / 60 / 30) * (1 + g() * 0.03);
    const p = Math.sin(phase) + 0.45 * Math.sin(2 * phase + 0.8);
    const k = 1 + (m + step) / 200;
    return { t, r: 202 * k - amp * p + g() * 0.06, g: 174 * k - amp * 0.35 * p + g() * 0.06, b: 104 * k - amp * 0.2 * p + g() * 0.06 };
  });
};
many('tan finger, pulse', (b) => tan(b, 0.6), finger, true, 140, 1);
// Very faint: some get no number and a retry. None may get a wrong one.
many('tan finger, faint pulse', (b) => tan(b, 0.3), finger, true, 100, 1);
many('tan surface, no pulse', () => tan(70, 0), finger, false, 0, 1);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
