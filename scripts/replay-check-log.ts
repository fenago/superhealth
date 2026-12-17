/**
 * Runs a check log someone sent (lib/check-log.ts) through the app's own math: bun scripts/replay-check-log.ts <file.json>
 * Never put a log in the repo: it holds a person's heartbeat.
 */
import { rppgFacts, rppgRead, type RgbSample } from '../src/lib/face-math';
// @ts-expect-error bun's own module, no types here
import { mock } from 'bun:test';
mock.module('expo', () => ({ requireOptionalNativeModule: () => null }));
mock.module('react-native', () => ({ Platform: { OS: 'ios' } }));
const { pulseFacts } = require('../src/lib/pulse') as typeof import('../src/lib/pulse');

const file = process.argv[2];
if (!file) throw new Error('Give the log file');
declare const Bun: { file(p: string): { json(): Promise<any> } };
const { frames = [], columns = [], ...head } = (await Bun.file(file).json()) as { kind: string; frames?: number[][]; columns?: string[]; looks?: unknown[] };
console.log(JSON.stringify({ ...head, looks: undefined }, null, 1));
for (const l of head.looks ?? []) console.log('look', JSON.stringify(l));
if (frames.length) {
  const col = (n: string) => frames.map((f) => f[columns.indexOf(n)]);
  const t = col('t');
  const gaps = t.slice(1).map((v, i) => v - t[i]);
  console.log(`${frames.length} frames in ${t.at(-1)!.toFixed(1)} s; longest gap ${Math.max(...gaps).toFixed(2)} s`);
  for (const n of columns.slice(1)) {
    const x = col(n).filter(Number.isFinite);
    const m = x.reduce((a, v) => a + v, 0) / x.length;
    console.log(`${n.padEnd(7)} mean ${m.toFixed(2)}  lowest ${Math.min(...x).toFixed(2)}  highest ${Math.max(...x).toFixed(2)}`);
  }
  const s: RgbSample[] = frames.filter((_, i) => head.kind !== 'face' || col('found')[i] === 1).map((f) => ({ t: f[0], r: f[columns.indexOf('r')], g: f[columns.indexOf('g')], b: f[columns.indexOf('b')] }));
  for (let end = 20; end <= t.at(-1)!; end += 4) {
    const w = s.filter((x) => x.t <= end && x.t >= end - 30);
    console.log(`to ${end} s:`, JSON.stringify(head.kind === 'face' ? { read: rppgRead(w), facts: rppgFacts(w) } : pulseFacts(w)));
  }
}
