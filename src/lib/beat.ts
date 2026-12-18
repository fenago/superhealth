/**
 * Finds a heartbeat in camera color, by its rhythm and never by how red the skin looks.
 *
 * Red alone drifts when the finger moves or the camera changes its brightness, and the drift is bigger than the
 * heartbeat. Both colors drift together but the heartbeat moves them by different amounts, so red against green
 * keeps the beat and drops the drift. Then the slope is compared with itself one beat and two beats later: a real
 * heart repeats, in window after window; noise and a moving hand don't.
 */
export type ColorSample = { t: number; r: number; g: number; b: number };
export type Mix = 'rg' | 'r' | 'g' | 'rgb' | 'gb';
export type BeatFacts = { color: Mix; ok: boolean; bpm: number; quality: number; match: number; agree: number; n: number };

const HZ = 30;
export const BEAT_WIN = 10;
const STEP = 2;
/** How alike one beat and the next must be (1 = identical), how many windows must agree, and by how much (beats). */
export const BEAT_MATCH = 0.5;
export const BEAT_SHARE = 0.7;
/** A weak beat shows only over a long stretch: how alike over the whole recording, with each half finding the same rate. */
export const WHOLE_MATCH = 0.3;
const WHOLE_MIN = 16;
const NEAR = 6;
const FAST = Math.floor((60 * HZ) / 190);
const SLOW = Math.ceil((60 * HZ) / 42);

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1] ?? 0;

/** Running middle average, the same length as the input. */
function smooth(x: number[], win: number): number[] {
  const half = win >> 1;
  const sum = [0];
  for (const v of x) sum.push(sum[sum.length - 1] + v);
  return x.map((_, i) => {
    const a = Math.max(0, i - half);
    const b = Math.min(x.length, i + half + 1);
    return (sum[b] - sum[a]) / (b - a);
  });
}

/** Even steps in time. Camera frames arrive a little early or late. */
function even(s: ColorSample[], v: (x: ColorSample) => number): number[] {
  const out: number[] = [];
  let j = 0;
  for (let t = s[0].t; t <= s[s.length - 1].t; t += 1 / HZ) {
    while (j < s.length - 2 && s[j + 1].t < t) j++;
    const a = s[j];
    const b = s[j + 1];
    const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    out.push(v(a) + (v(b) - v(a)) * k);
  }
  return out;
}

/** The line to look at: rising blood is up, as a share of the light. */
export function mixed(s: ColorSample[], mix: Mix): number[] {
  const log = (x: number) => Math.log(x + 1);
  return even(s, mix === 'rg' ? (x) => log(x.g) - log(x.r) : mix === 'rgb' ? (x) => log(x.g + x.b) - log(x.r) : mix === 'gb' ? (x) => -log(x.g + x.b) : mix === 'r' ? (x) => -log(x.r) : (x) => -log(x.g));
}

/** The rhythm of one window, or null when nothing repeats. */
export function windowBeat(line: number[]): { bpm: number; match: number } | null {
  if (line.length < HZ * 7) return null;
  const s = smooth(line, 3);
  const slope = s.slice(1).map((v, i) => v - s[i]);
  const base = smooth(slope, HZ + 1);
  let d = slope.map((v, i) => v - base[i]);
  const size = median(d.map(Math.abs)) * 1.48;
  if (!(size > 0)) return null;
  // One slip of the finger is many times bigger than a beat: cut it down so it can't decide the answer.
  d = d.map((v) => Math.max(-4 * size, Math.min(4 * size, v)));
  const n = d.length;
  const alike = (lag: number) => {
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let i = 0; i + lag < n; i++) {
      ab += d[i] * d[i + lag];
      aa += d[i] ** 2;
      bb += d[i + lag] ** 2;
    }
    return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
  };
  const ac = Array.from({ length: 2 * SLOW + 3 }, (_, l) => alike(l));
  const score = (l: number) => (ac[l] + Math.max(ac[2 * l - 1], ac[2 * l], ac[2 * l + 1])) / 2;
  const sc = Array.from({ length: SLOW + 1 }, (_, l) => (l < FAST ? -1 : score(l)));
  let best = FAST;
  for (let l = FAST; l <= SLOW; l++) if (sc[l] > sc[best]) best = l;
  // Two beats repeat as well as one does: take the shortest step that is nearly as good, or it reads half.
  for (let l = FAST + 1; l < best; l++)
    if (sc[l] > 0.8 * sc[best] && sc[l] >= sc[l - 1] && sc[l] >= sc[l + 1]) {
      best = l;
      break;
    }
  if (best <= FAST || best >= SLOW) return null;
  const [a, b, c] = [ac[best - 1], ac[best], ac[best + 1]];
  const bend = a - 2 * b + c;
  const lag = best + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / bend)) : 0);
  return { bpm: (60 * HZ) / lag, match: Math.min(1, sc[best]) };
}

const MIXES: Mix[] = ['rg', 'r', 'g'];
/** Green and blue together carry less grain than green alone, which matters when the beat is weak. */
const WHOLE_MIXES: Mix[] = ['rgb', 'rg', 'r', 'gb', 'g'];
/** A color that is nearly black, or stuck at its ceiling, carries no heartbeat. */
const usable = (s: ColorSample[], mix: Mix) => {
  const r = s.reduce((a, x) => a + x.r, 0) / s.length;
  const g = s.reduce((a, x) => a + x.g, 0) / s.length;
  return mix === 'rg' || mix === 'rgb' ? r > 8 && g > 8 : mix === 'r' ? r > 8 : g > 8;
};

/**
 * A weak beat (a light touch, cold hands, thick or dark skin): too faint in any 10 seconds, plain over 20. The whole
 * stretch must repeat AND each half, read by itself, must give the same rate, which noise and a drifting hand don't do.
 */
export function beatWhole(samples: ColorSample[]): { bpm: number; match: number; color: Mix } | null {
  if (samples.length < 2 || samples[samples.length - 1].t - samples[0].t < WHOLE_MIN) return null;
  const found = WHOLE_MIXES.filter((m) => usable(samples, m)).flatMap((color) => {
    const line = mixed(samples, color);
    const w = windowBeat(line);
    if (!w || w.match < WHOLE_MATCH) return [];
    const mid = line.length >> 1;
    const halves = [windowBeat(line.slice(0, mid)), windowBeat(line.slice(mid))];
    return halves.every((h) => h != null && Math.abs(h.bpm - w.bpm) <= NEAR) ? [{ ...w, color }] : [];
  });
  return found.sort((a, b) => b.match - a.match)[0] ?? null;
}

/** What each color says over the whole recording, and whether it is steady enough to show. Best first. */
export function beatFacts(samples: ColorSample[]): BeatFacts[] {
  if (samples.length < 2 || samples[samples.length - 1].t - samples[0].t < BEAT_WIN + 3 * STEP) return [];
  const facts = MIXES.filter((m) => usable(samples, m))
    .flatMap((color) => {
      const line = mixed(samples, color);
      const all: ({ bpm: number; match: number } | null)[] = [];
      // Counted back from the newest frame, so the latest part always counts.
      for (let end = line.length; end - BEAT_WIN * HZ >= 0; end -= STEP * HZ) all.push(windowBeat(line.slice(end - BEAT_WIN * HZ, end)));
      const clear = all.filter((x) => x != null && x.match >= BEAT_MATCH) as { bpm: number; match: number }[];
      if (!clear.length) return [{ color, ok: false, bpm: 0, quality: 0, match: 0, agree: 0, n: all.length }];
      const bpm = median(clear.map((x) => x.bpm));
      const same = clear.filter((x) => Math.abs(x.bpm - bpm) <= NEAR);
      const agree = same.length / all.length;
      const match = median(same.map((x) => x.match));
      const d2 = (v: number) => Math.round(v * 100) / 100;
      return [{ color, ok: all.length >= 3 && agree >= BEAT_SHARE, bpm: Math.round(bpm), quality: d2(Math.max(0, Math.min(1, (match - 0.3) / 0.5))), match: d2(match), agree: d2(agree), n: all.length }];
    })
    .sort((a, b) => Number(b.ok) - Number(a.ok) || b.match * b.agree - a.match * a.agree);
  if (facts[0]?.ok) return facts;
  const weak = beatWhole(samples);
  // Never called very clear, so three looks in a row must agree on it (lib/pulse-run.ts).
  return weak ? [{ color: weak.color, ok: true, bpm: Math.round(weak.bpm), quality: Math.round(Math.min(0.55, 0.35 + (weak.match - WHOLE_MATCH)) * 100) / 100, match: Math.round(weak.match * 100) / 100, agree: 1, n: 2 }, ...facts] : facts;
}

/** The last 10 seconds: the rhythm if there is one, for the number on screen and to tell a finger from a table. */
export function beatNow(samples: ColorSample[]): { bpm: number; match: number; color: Mix } | null {
  const end = samples.at(-1)?.t ?? 0;
  const s = samples.filter((x) => x.t >= end - BEAT_WIN);
  if (s.length < 60 || end - s[0].t < 7.5) return null;
  const found = MIXES.filter((m) => usable(s, m)).flatMap((color) => {
    const w = windowBeat(mixed(s, color));
    return w ? [{ ...w, color }] : [];
  });
  return found.sort((a, b) => b.match - a.match)[0] ?? null;
}
