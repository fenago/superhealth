// Runs the app's own walking math (src/lib/motion-math.ts, unchanged) on LTMM lab walks.
// Usage: bun ltmm_feats.ts <LabWalks dir> > ltmm_feats.json
import { analyzeGait, type Sample } from '../../src/lib/motion-math';
/* eslint-disable @typescript-eslint/no-require-imports */
type Bytes = { length: number; readInt16LE(o: number): number; readInt32LE(o: number): number };
declare const process: { argv: string[]; stderr: { write(s: string): void } };
const fs: { readFileSync(p: string, e?: string): string & Bytes; readdirSync(p: string): string[] } = require('node:fs');
const { readFileSync, readdirSync } = fs;

const dir = process.argv[2];
const out: unknown[] = [];
for (const f of readdirSync(dir).filter((n) => n.endsWith('.hea')).sort()) {
  const hea = readFileSync(`${dir}/${f}`, 'utf8').split('\n');
  const [, nsigS, fsS, nS] = hea[0].trim().split(/\s+/);
  const nsig = +nsigS, fs = +fsS, n = +nS;
  const chans = hea.slice(1, 1 + nsig).map((l) => {
    const p = l.trim().split(/\s+/);
    const m = /^([\d.]+)\((-?\d+)\)/.exec(p[2])!;
    return { gain: +m[1], base: +m[2], name: p[p.length - 1] };
  });
  const age = /#Age:([\d.]+)/.exec(hea.join('\n'))?.[1];
  const sex = /#Sex:(\w)/.exec(hea.join('\n'))?.[1];
  const buf: Bytes = readFileSync(`${dir}/${f.replace('.hea', '.dat')}`);
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const v = [0, 1, 2].map((c) => (buf.readInt16LE((i * nsig + c) * 2) - chans[c].base) / chans[c].gain);
    samples.push({ t: (i * 1000) / fs, x: v[0], y: v[1], z: v[2] });
  }
  // As the gait screen does with no distance given: trim 2 s, at least 10 s, height from sex (or the default 170).
  const r = analyzeGait(samples, { trimSec: 2, minSeconds: 10 });
  out.push({ rec: f.replace('.hea', ''), age: age ? +age : null, sex, ...r, recordSeconds: n / fs });
}
console.log(JSON.stringify(out));
