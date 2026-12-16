// Turns HBEDB force-plate trials into what a phone held to the chest would read, then runs the app's own
// sway math (analyzeSway, src/lib/motion-math.ts, unchanged).
// Inverted-pendulum model: COM = COP + (h_com/g)·a_com (a_com = horizontal force / mass); a rigid body turning at
// the ankle puts the chest (h_c) at (h_c/h_com)·COM. A body-fixed accelerometer reads the horizontal acceleration
// minus the gravity share from leaning: f = (h_c/h_com)·a/g - COM/h_com (in g, per axis).
// Usage: bun hbedb_feats.ts <hbedb dir> <sign +1|-1> > out.json
import { analyzeSway, type Sample } from '../../src/lib/motion-math';
/* eslint-disable @typescript-eslint/no-require-imports */
type Bytes = { length: number; readInt16LE(o: number): number; readInt32LE(o: number): number };
declare const process: { argv: string[]; stderr: { write(s: string): void } };
const fs: { readFileSync(p: string, e?: string): string & Bytes; readdirSync(p: string): string[] } = require('node:fs');
const { readFileSync } = fs;

const dir = process.argv[2];
const sign = +(process.argv[3] ?? 1);
const G = 9.81;
const info = readFileSync(`${dir}/BDSinfo.txt`, 'utf8').trim().split('\n').map((l) => l.split('\t'));
const head = info[0];
const col = (r: string[], k: string) => r[head.indexOf(k)];
const out: unknown[] = [];
let smoothCom = 0, smoothCop = 0;
for (const r of info.slice(1)) {
  const rec = col(r, 'Trial');
  let hea: string[];
  let buf: Bytes;
  try {
    hea = readFileSync(`${dir}/${rec}.hea`, 'utf8').split('\n');
    buf = readFileSync(`${dir}/${rec}.dat`);
  } catch { continue; }
  const [, nsigS, fsS, nS] = hea[0].trim().split(/\s+/);
  const nsig = +nsigS, fs = +fsS, n = +nS;
  if (buf.length < n * nsig * 4) continue;
  const ch = hea.slice(1, 1 + nsig).map((l) => {
    const p = l.trim().split(/\s+/);
    const m = /^([\d.]+)\((-?\d+)\)/.exec(p[2])!;
    return { gain: +m[1], base: +m[2], name: p[p.length - 1] };
  });
  const idx = (name: string) => ch.findIndex((c) => c.name === name);
  const val = (i: number, c: number) => (buf.readInt32LE((i * nsig + c) * 4) - ch[c].base) / ch[c].gain;
  const height = +col(r, 'Height') / 100, mass = +col(r, 'Weight');
  if (!(height > 1) || !(mass > 20)) continue;
  const hCom = 0.55 * height, hC = 0.72 * height;
  const iFx = idx('Fx'), iFy = idx('Fy'), iX = idx('COPx'), iY = idx('COPy');
  const raw = [] as { ax: number; ay: number; cx: number; cy: number }[];
  for (let i = 0; i < n; i++) raw.push({ ax: (sign * val(i, iFx)) / mass, ay: (sign * val(i, iFy)) / mass, cx: val(i, iX) / 100, cy: val(i, iY) / 100 });
  const mx = raw.reduce((a, b) => a + b.cx, 0) / n, my = raw.reduce((a, b) => a + b.cy, 0) / n;
  const pts = raw.map((p) => {
    const comX = p.cx - mx + (hCom / G) * p.ax, comY = p.cy - my + (hCom / G) * p.ay;
    return { fx: ((hC / hCom) * p.ax) / G - comX / hCom, fy: ((hC / hCom) * p.ay) / G - comY / hCom, comX, copX: p.cx - mx };
  });
  // Sign check: the right force sign makes COM smoother than COP (sum of squared sample-to-sample steps).
  for (let i = 1; i < pts.length; i++) {
    smoothCom += (pts[i].comX - pts[i - 1].comX) ** 2;
    smoothCop += (pts[i].copX - pts[i - 1].copX) ** 2;
  }
  // The app: 20 s stand, first 1.5 s trimmed. Take 5 s to 26.5 s of the 60 s trial (settled).
  const samples: Sample[] = [];
  for (let i = Math.round(5 * fs); i < Math.min(n, Math.round(26.5 * fs)); i++) {
    const { fx, fy } = pts[i];
    samples.push({ t: (i * 1000) / fs, x: fx, y: fy, z: Math.sqrt(Math.max(0, 1 - fx * fx - fy * fy)) });
  }
  const s = analyzeSway(samples);
  out.push({
    rec, subject: +col(r, 'Subject'), vision: col(r, 'Vision'), surface: col(r, 'Surface'), age: +col(r, 'Age'), sex: col(r, 'Gender'),
    height: height * 100, falls12m: +col(r, 'Falls12m'), nmed: +col(r, 'Nmedication'), bestT: +col(r, 'Best_T'), fes: col(r, 'FES_S'),
    ok: s.ok, problem: s.problem ?? null, rmsMg: s.rmsMg, areaMg2: s.areaMg2,
  });
}
process.stderr.write(`sign ${sign}: COM/COP step energy ${(smoothCom / smoothCop).toFixed(3)} (below 1 = the right sign)\n`);
console.log(JSON.stringify(out));
