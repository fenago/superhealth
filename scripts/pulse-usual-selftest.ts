/** A pulse far from the person's own recent checks is checked again before saving. Made-up numbers. bun scripts/pulse-usual-selftest.ts */
import { farFromUsual, sameTwice } from '../src/lib/pulse-usual';

let pass = 0;
let fail = 0;
const ok = (n: string, v: unknown) => (v ? pass++ : (fail++, console.log('FAIL', n)));
const now = Date.UTC(2026, 5, 1);
const row = (bpm: number, daysAgo: number, detail = 'face_camera', context = 'resting, face camera check, steady rhythm') =>
  ({ id: `${bpm}-${daysAgo}`, name: 'Heart rate', value_text: String(bpm), unit: 'bpm', context, measured_at: now - daysAgo * 86_400_000, source_detail: detail }) as never;

ok('far below the last one', farFromUsual(45, [row(78, 1)], now) === 78);
ok('close to it', farFromUsual(70, [row(78, 1)], now) === null);
ok('far above', farFromUsual(130, [row(78, 1), row(74, 2), row(80, 3)], now) === 78);
ok('nothing to compare with', farFromUsual(45, [], now) === null);
ok('a usual slow pulse is not odd', farFromUsual(48, [row(50, 1), row(52, 3)], now) === null);
ok('old checks do not count', farFromUsual(45, [row(78, 90)], now) === null);
ok('watch rows do not count', farFromUsual(80, [row(45, 0, 'apple_health', 'asleep')], now) === null);
ok('old checks from before the strict rule do not count', farFromUsual(80, [row(45, 1, 'camera', 'resting, fingertip camera check')], now) === null);
ok('twice the same is believed', sameTwice(46, 48) && !sameTwice(46, 70) && !sameTwice(null, 46));
console.log(fail ? `✗ ${fail} failed` : `✓ pulse usual: ${pass} passed`);
process.exit(fail ? 1 : 0);
