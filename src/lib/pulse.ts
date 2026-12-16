import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

/**
 * Fingertip pulse (photoplethysmography). The native PulseSensor (nativemods/) streams the average color
 * of each camera frame with the flashlight on. Here we check a finger is covering the lens, clean the
 * red signal and count heartbeats. A wellness check, not a medical device.
 */
type PulseNative = {
  start(): boolean;
  stop(): void;
  addListener(event: 'onSamples', cb: (e: { samples: number[][] }) => void): { remove(): void };
};
const Native = Platform.OS === 'web' ? null : requireOptionalNativeModule<PulseNative>('PulseSensor');
export const pulseSupported = !!Native;

export type Sample = { t: number; r: number; g: number; b: number };

/** A finger over the lens with the light on looks red: much more red than green or blue. */
export function fingerOn(s: Sample) {
  return s.r > 70 && s.r > s.g * 1.4 && s.r > s.b * 1.4;
}

/** What the camera sees, in words, so the screen can say what's wrong. */
export function lensState(s: Sample): 'finger' | 'dark' | 'light' {
  if (fingerOn(s)) return 'finger';
  return s.r + s.g + s.b < 60 ? 'dark' : 'light';
}

export type PulseLens = 'none' | 'finger' | 'dark' | 'light';
/** Seconds without a finger before the screen gives the fuller tips, and before it stops by itself. */
export const PULSE_STUCK = 8;
export const PULSE_GIVE_UP = 120;

/**
 * What to say while measuring. `frameAge`: seconds since the last camera picture (null = none yet);
 * `since`: seconds since Start. The screen must never sit there without saying what's wrong.
 */
export function pulseStatus(lens: PulseLens, since: number, frameAge: number | null) {
  const noPicture = since > 3 && (frameAge == null || frameAge > 3);
  const key = noPicture ? 'vitals.pulseNoPicture' : lens === 'none' ? 'vitals.pulseStarting' : lens === 'finger' ? 'vitals.pulseHold' : lens === 'dark' ? 'vitals.pulseDark' : 'vitals.pulseCover';
  return { key, noPicture, stuck: !noPicture && lens !== 'finger' && since > PULSE_STUCK, giveUp: since > PULSE_GIVE_UP } as const;
}

function movingAvg(xs: number[], win: number) {
  const out: number[] = new Array(xs.length);
  let sum = 0;
  const q: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    q.push(xs[i]);
    sum += xs[i];
    if (q.length > win) sum -= q.shift()!;
    out[i] = sum / q.length;
  }
  return out;
}

/** The cleaned pulse wave: slow drift removed, jitter smoothed. Inverted so each heartbeat is a peak. */
export function wave(samples: Sample[]): number[] {
  if (samples.length < 10) return [];
  const span = samples.at(-1)!.t - samples[0].t;
  const fps = Math.max(10, Math.min(60, (samples.length - 1) / Math.max(span, 0.1)));
  const red = samples.map((s) => s.r);
  const trend = movingAvg(red, Math.round(fps * 1.2));
  const detrended = red.map((v, i) => trend[i] - v);
  return movingAvg(detrended, Math.max(2, Math.round(fps / 10)));
}

/** Beats per minute from the last `seconds` of samples, with a rough quality score (0–1). */
export function bpm(samples: Sample[], seconds = 12): { bpm: number; quality: number } | null {
  if (samples.length < 30) return null;
  const end = samples.at(-1)!.t;
  const win = samples.filter((s) => s.t >= end - seconds);
  if (win.length < 30 || end - win[0].t < seconds * 0.7) return null;
  const w = wave(win);
  const sd = Math.sqrt(w.reduce((a, v) => a + v * v, 0) / w.length);
  if (sd < 0.02) return null;
  const peaks: number[] = [];
  for (let i = 2; i < w.length - 2; i++) {
    const v = w[i];
    if (v > 0.35 * sd && v >= w[i - 1] && v >= w[i - 2] && v > w[i + 1] && v > w[i + 2]) {
      const t = win[i].t;
      if (!peaks.length || t - peaks.at(-1)! >= 0.33) peaks.push(t); // at most 180 bpm
    }
  }
  if (peaks.length < 5) return null;
  const gaps = peaks.slice(1).map((t, i) => t - peaks[i]).filter((g) => g >= 0.33 && g <= 2);
  if (gaps.length < 4) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const steady = gaps.filter((g) => Math.abs(g - med) / med < 0.2).length / gaps.length;
  return { bpm: Math.round(60 / med), quality: steady };
}

export function startPulse(onSamples: (s: Sample[]) => void): () => void {
  if (!Native) return () => {};
  const sub = Native.addListener('onSamples', (e) => onSamples(e.samples.map(([t, r, g, b]) => ({ t, r, g, b }))));
  const ok = Native.start();
  if (!ok) {
    sub.remove();
    throw new Error('The camera could not start. Close other camera apps and try again.');
  }
  return () => {
    sub.remove();
    Native.stop();
  };
}
