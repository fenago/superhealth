/** The pulse screens always say what's happening: no finger, no light, no picture, or counting. bun scripts/pulse-status-selftest.ts */
// @ts-expect-error bun's own module, no types here
import { mock } from 'bun:test';
mock.module('expo', () => ({ requireOptionalNativeModule: () => null }));
mock.module('react-native', () => ({ Platform: { OS: 'ios' } }));
const { lensState, pulseLive, pulseRead, pulseStatus, PULSE_GIVE_UP, PULSE_STUCK } = require('../src/lib/pulse') as typeof import('../src/lib/pulse');
let fail = 0;
let pass = 0;
const eq = (name: string, a: unknown, b: unknown) => {
  if (JSON.stringify(a) === JSON.stringify(b)) return void pass++;
  fail++;
  console.log(`FAIL ${name}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
eq('lit fingertip', lensState({ t: 0, r: 220, g: 40, b: 20 }), 'finger');
eq('light off or pressed hard', lensState({ t: 0, r: 12, g: 6, b: 5 }), 'dark');
eq('room', lensState({ t: 0, r: 120, g: 115, b: 110 }), 'light');
eq('starting', pulseStatus('none', 1, null).key, 'vitals.pulseStarting');
eq('camera never sends a picture', pulseStatus('none', 4, null).key, 'vitals.pulseNoPicture');
eq('picture stops midway', pulseStatus('finger', 20, 5).key, 'vitals.pulseNoPicture');
eq('finger found', pulseStatus('finger', 20, 0.2, true).key, 'vitals.pulseGot');
eq('finger found: nothing to fix', pulseStatus('finger', 20, 0.2, true).stuck, false);
eq('maybe a finger', pulseStatus('finger', 2, 0.2).key, 'vitals.pulseHold');
eq('lens not covered', pulseStatus('light', 5, 0.2).key, 'vitals.pulseCover');
eq('lens not covered yet: no scolding', pulseStatus('light', 5, 0.2).stuck, false);
eq('tips come soon', pulseStatus('light', PULSE_STUCK + 1, 0.2).stuck, true);
eq('dark', pulseStatus('dark', PULSE_STUCK + 1, 0.2).key, 'vitals.pulseDark');
eq('never waits forever', pulseStatus('light', PULSE_GIVE_UP + 1, 0.2).giveUp, true);
// The saved number: never made up from camera noise or a moving hand, and right when there is a pulse.
let seed = 3;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const tip = (bpm: number, amp: number, noise: number, drift: number) => {
  let m = 0;
  let v = 0;
  return Array.from({ length: 930 }, (_, i) => {
    const t = i / 30;
    v = v * 0.97 + gauss() * drift * 0.05;
    m = m * 0.985 + v;
    const w = (2 * Math.PI * bpm * t) / 60;
    // A real fingertip wave: a fast rise and the small second bump.
    return { t, r: 215 + m - amp * (Math.sin(w) + 0.45 * Math.sin(2 * w + 0.8) + 0.15 * Math.sin(3 * w)) + gauss() * noise, g: 40 + gauss() * noise, b: 20 };
  });
};
const run = (name: string, amp: number, noise: number, drift: number, least: number, most: number) => {
  let right = 0;
  let wrong = 0;
  for (let i = 0; i < 80; i++) {
    const b = 50 + rnd() * 70;
    const r = pulseRead(tip(b, amp, noise, drift));
    if (r && amp && Math.abs(r.bpm - b) <= 4) right++;
    else if (r) wrong++;
  }
  const good = right >= least && wrong <= most;
  console.log(`${name}: ${right} right, ${wrong} wrong of 80`);
  eq(name, good, true);
};
run('no pulse, camera noise', 0, 0.05, 0, 0, 1);
run('no pulse, more noise', 0, 0.3, 0, 0, 1);
run('no pulse, hand moving', 0, 0.1, 1, 0, 2);
run('pulse, still', 1, 0.1, 0, 78, 0);
run('pulse, hand moving', 1, 0.1, 0.5, 70, 1);
run('faint pulse', 0.3, 0.1, 0.1, 70, 1);
eq('live number', Math.abs((pulseLive(tip(72, 1, 0.1, 0)) ?? 0) - 72) <= 3, true);
eq('too short: no number', pulseRead(tip(72, 1, 0.1, 0).slice(0, 300)), null);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
