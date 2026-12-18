/** Moving car or shaking phone: caught, without false alarms when someone sits still. Made-up signals. bun scripts/still-selftest.ts */
import { clearEnough, movedDuring, RIDE_HOLD_MS, ridingAt, ridingFixes, SHAKE_LIMIT, SHAKE_LIMIT_HELD, shakeShare, shakingNow, type Fix, type Shake } from '../src/lib/still';

let pass = 0;
let fail = 0;
const ok = (name: string, v: unknown) => (v ? pass++ : (fail++, console.log('FAIL', name)));
let seed = 11;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const make = (s: number, f: (t: number) => [number, number, number], hz = 50): Shake[] =>
  Array.from({ length: s * hz }, (_, i) => {
    const [x, y, z] = f(i / hz);
    return { t: (i * 1000) / hz, x, y, z: z - 1 };
  });
const noise = (a: number) => [g() * a, g() * a, g() * a] as [number, number, number];
const sum = (...v: [number, number, number][]) => v.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0]);
const wob = (a: number, hz: number, t: number): [number, number, number] => [a * Math.sin(2 * Math.PI * hz * t), 0, a * 0.5 * Math.cos(2 * Math.PI * hz * t)];

const table = make(30, () => noise(0.002));
const finger = make(30, (t) => sum(noise(0.004), wob(0.008, 9, t)));
const breathing = make(30, (t) => sum(noise(0.003), wob(0.03, 0.25, t)));
const arm = make(30, (t) => sum(noise(0.006), wob(0.025, 6, t), wob(0.03, 0.4, t)));
// A finger pressed on a real phone: the hand's own tremor plus a nudge with each heartbeat. This was called "moving" before.
const realHand = make(30, (t) => sum(noise(0.012), wob(0.035, 8, t), wob(0.02, 1.2, t)));
// The shape of a real recording: a resting hand, with short bursts while the finger finds its place.
const settling = make(60, (t) => sum(noise(0.009), t % 13 < 1 ? noise(0.085) : [0, 0, 0]));
const car = make(30, (t) => sum(noise(0.04), wob(0.08, 12, t), wob(0.1, 1.8, t)));
const bump = make(30, (t) => sum(noise(0.004), t > 10 && t < 10.3 ? noise(0.5) : [0, 0, 0]));

// Speed from the phone's position. Indoors it jumps: that told people on a sofa they were in a car.
const fix = (t: number, speed: number, acc: number, north: number): Fix => ({ t: t * 1000, speed, acc, lat: 26 + north / 111_320, lon: -80 });
ok('one jumpy position is not a ride', !ridingFixes([fix(0, 0, 10, 0), fix(2, 0, 10, 0), fix(4, 12, 12, 24), fix(6, 0, 10, 0)]));
ok('vague indoor positions are not a ride', !ridingFixes([0, 2, 4, 6, 8].map((s) => fix(s, 6, 65, s * 6))));
ok('fast numbers without getting anywhere are not a ride', !ridingFixes([0, 2, 4, 6, 8].map((s) => fix(s, 6, 10, s % 4))));
ok('walking is not a ride', !ridingFixes([0, 2, 4, 6, 8].map((s) => fix(s, 1.5, 8, s * 1.5))));
ok('a real ride is seen', ridingFixes([0, 2, 4, 6, 8].map((s) => fix(s, 13, 8, s * 13))));

ok('on a table', shakeShare(table) === 0 && !shakingNow(table));
ok('finger resting on the camera', shakeShare(finger) === 0 && !shakingNow(finger));
ok('a normal hand holding the phone is not moving', shakeShare(realHand) < 0.1 && !shakingNow(realHand));
ok('a shaky hand needs a clearer signal, a car never counts', clearEnough(0.6, 'phone') && !clearEnough(0.3, 'phone') && !clearEnough(1, 'car') && clearEnough(0.1, null));
ok('a finger finding its place is never called moving', shakeShare(settling) < 0.15 && Array.from({ length: 57 }, (_, i) => settling.filter((x) => x.t < (i + 3) * 1000)).every((x) => !shakingNow(x)));
ok('breathing slowly is not shaking', shakeShare(breathing) === 0);
ok('phone held out at arm’s length', shakeShare(arm, SHAKE_LIMIT_HELD) < 0.1 && !shakingNow(arm, SHAKE_LIMIT_HELD));
ok('car, finger check', shakeShare(car) > 0.9 && shakingNow(car));
ok('car, face check', shakeShare(car, SHAKE_LIMIT_HELD) > 0.34);
ok('one bump does not fail the check', movedDuring({ share: shakeShare(bump), rode: false }) === null);
ok('one bump: no warning a second later', !shakingNow(bump.filter((x) => x.t < 11_500)));
ok('nothing recorded', shakeShare([]) === 0 && !shakingNow([]));
ok('red light still counts as riding', ridingAt(1000, 1000 + RIDE_HOLD_MS - 1) && !ridingAt(1000, 2000 + RIDE_HOLD_MS) && !ridingAt(null, 5));
ok('car wins over shaking', movedDuring({ share: 1, rode: true }) === 'car' && movedDuring({ share: 0.5, rode: false }) === 'phone' && movedDuring({ share: 0.1, rode: false }) === null);
ok('limits in order', SHAKE_LIMIT <= SHAKE_LIMIT_HELD);
console.log(`still: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
