/** The pulse screens always say what's happening: no finger, no light, no picture, or counting. bun scripts/pulse-status-selftest.ts */
// @ts-expect-error bun's own module, no types here
import { mock } from 'bun:test';
mock.module('expo', () => ({ requireOptionalNativeModule: () => null }));
mock.module('react-native', () => ({ Platform: { OS: 'ios' } }));
const { lensState, pulseStatus, PULSE_GIVE_UP, PULSE_STUCK } = require('../src/lib/pulse') as typeof import('../src/lib/pulse');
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
eq('finger', pulseStatus('finger', 20, 0.2), { key: 'vitals.pulseHold', noPicture: false, stuck: false, giveUp: false });
eq('lens not covered', pulseStatus('light', 5, 0.2), { key: 'vitals.pulseCover', noPicture: false, stuck: false, giveUp: false });
eq('tips come soon', pulseStatus('light', PULSE_STUCK + 1, 0.2).stuck, true);
eq('dark', pulseStatus('dark', PULSE_STUCK + 1, 0.2).key, 'vitals.pulseDark');
eq('never waits forever', pulseStatus('light', PULSE_GIVE_UP + 1, 0.2).giveUp, true);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
