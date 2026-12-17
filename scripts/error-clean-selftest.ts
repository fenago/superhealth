/** Errors lose everything personal before they leave the phone. Run: bun scripts/error-clean-selftest.ts */
import { cleanError, cleanMessage, cleanStack } from '@/lib/error-clean';

let bad = 0;
let good = 0;
const ok = (c: boolean, what: string, got?: unknown) => (c ? good++ : (bad++, console.error('✗', what, got ?? '')));

// Nothing personal survives, however it is written.
const personal = ['Metformin', 'metformin', 'Lisinopril', 'HIV', 'positive', 'Rosa', 'Martínez', 'diabetes', 'cancer', 'pregnant', '7.9', '142', '1961', '33101', 'rosa@example.com', '305-555-0142', 'ansyète', 'embarazada', 'Walgreens', 'chest', 'pain'];
const shapes = [(w: string) => `Unexpected token in JSON at position 4: "${w}"`, (w: string) => `no such column: ${w}`, (w: string) => `Failed to save ${w} for user ${w}`, (w: string) => w, (w: string) => `https://example.com/q?name=${w}`, (w: string) => `{"name":"${w}"}`, (w: string) => `at ${w} we failed\n    at ${w}`];
for (const w of personal)
  for (const s of shapes) {
    const x = cleanError(Object.assign(new Error(s(w)), { stack: `Error: ${s(w)}\n    at loadLabs (address at /var/containers/Bundle/Application/AB/SuperHealth.app/main.jsbundle:1:2345)` }));
    const all = `${x.name} ${x.message} ${x.stack}`.toLowerCase();
    for (const part of w.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 1 && p !== 'com')) ok(!new RegExp(`(?<![\\p{L}\\p{N}])${part}(?![\\p{L}\\p{N}])`, 'u').test(all), `hides ${w}`, x);
  }
ok(!/Rosa|HIV/.test(cleanError({ name: 'Rosa HIV Error', message: 'x' }).name), 'a strange name is dropped');
ok(!cleanError({ code: 'Rosa', message: 'x' }).message.includes('Rosa'), 'a strange code is dropped');

// What helps find the problem does survive.
const has = (msg: string, ...parts: string[]) => { const m = cleanMessage(msg); for (const p of parts) ok(m.includes(p), `keeps "${p}"`, m); };
has("undefined is not an object (evaluating 'row.measuredOn')", 'undefined is not an object', 'measuredOn');
has('no such column: value_num', 'no such column', 'value_num');
has('Request failed with status 404', 'Request failed with status 404');
has('database is locked', 'database is locked');
has("Cannot read property 'map' of undefined", 'property map of undefined');
ok(cleanError({ code: 'ERR_CAMERA', message: 'Camera not ready' }).message === '[ERR_CAMERA] Camera not ready', 'keeps a code', cleanError({ code: 'ERR_CAMERA', message: 'Camera not ready' }));
const st = cleanStack('TypeError: Rosa\n    at loadLabs (address at /var/mobile/AB-12/SuperHealth.app/main.jsbundle:1:2345)\n    at anonymous (address at index.android.bundle:1:99)\n    at home with Rosa:1:2');
ok(st.split('\n').length === 2 && st.includes('loadLabs (main.jsbundle:1:2345)') && !/Rosa|mobile/.test(st), 'stack keeps code places only', st);
for (const v of [null, undefined, 5, 'text', {}, [], { message: 5, stack: 5 }]) ok(typeof cleanError(v).message === 'string', 'never throws');
const t0 = performance.now();
cleanError(Object.assign(new Error('x '.repeat(1e6)), { stack: `at ${'a '.repeat(1e5)}`.repeat(3) }));
ok(performance.now() - t0 < 300, 'fast on a huge error', performance.now() - t0);
console.log(`error-clean: ${good} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
