import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { detrend, resample, spectralPeak, steadyRate } from '@/lib/face-math';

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

/** The red or green signal, upside down so a heartbeat is a peak, as a share of its own level. */
const channel = (xs: number[]) => {
  const m = xs.reduce((a, v) => a + v, 0) / (xs.length || 1) || 1;
  return xs.map((v) => 1 - v / m);
};

/**
 * The number to show and save after the 30 seconds, or null. Counting bumps finds a "pulse" in plain camera
 * noise, so the rate must be one clear, steady rhythm (steadyRate). Green helps when red is washed out.
 */
export function pulseRead(samples: Sample[]): { bpm: number; quality: number } | null {
  const { r, g } = resample(samples);
  if (r.length < 30 * 20) return null;
  const reads = [r, g].map((x) => steadyRate((i, n) => channel(x.slice(i, i + n)), x.length)).filter((x) => x != null);
  return reads.sort((a, b) => b.quality - a.quality)[0] ?? null;
}

/** The number shown while measuring: the last 10 seconds, only when the rhythm is clear. */
export function pulseLive(samples: Sample[]): number | null {
  const end = samples.at(-1)?.t ?? 0;
  const { r, g } = resample(samples.filter((s) => s.t >= end - 10));
  if (r.length < 30 * 8) return null;
  const pk = [r, g].map((x) => spectralPeak(detrend(channel(x), 45))).filter((x) => x != null).sort((a, b) => b.snr - a.snr)[0];
  return pk && pk.snr >= 1 ? Math.round(pk.hz * 60) : null;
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
