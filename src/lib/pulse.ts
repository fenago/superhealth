import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { beatFacts, BEAT_MATCH, beatNow, beatWhole, mixed, type Mix } from '@/lib/beat';
import { detrend, resample, spectralPeak, steadyFacts } from '@/lib/face-math';

/**
 * Fingertip pulse (photoplethysmography). The native PulseSensor (nativemods/) streams the average color
 * of each camera frame with the flashlight on. Here we check a finger is covering the lens, clean the
 * red signal and count heartbeats. A wellness check, not a medical device.
 */
type PulseNative = {
  start(): boolean;
  stop(): void;
  /** Camera settings for the check log. Missing in older builds. */
  describe?(): Record<string, unknown>;
  addListener(event: 'onSamples', cb: (e: { samples: number[][] }) => void): { remove(): void };
};
const Native = Platform.OS === 'web' ? null : requireOptionalNativeModule<PulseNative>('PulseSensor');
export const pulseSupported = !!Native;

/**
 * One frame. `clip`: share of the picture where red is at its ceiling. `set`: goes up each time the camera's
 * brightness is changed. `held`: the brightness is now kept still. The last three are missing in older builds.
 */
export type Sample = { t: number; r: number; g: number; b: number; clip?: number; set?: number; held?: boolean; uneven?: number };

/**
 * Could this be a finger? Only a hint for the screen: whether it is one is decided by the heartbeat (lib/beat.ts).
 * It used to insist on deep red. On phones whose light sits far from the lens, and on darker skin, a finger is a tan
 * glow, and people were told to cover the camera while their pulse was plainly in the picture.
 * The same numbers as `finger` in nativemods/PulseSensor.
 */
export function fingerOn(s: Sample) {
  return s.r > 25 && s.r > s.g * 1.05 && s.r > s.b * 1.2;
}
/** Light shining right through a finger: the old way of reading red works well on these. */
const deepRed = (xs: Sample[]) => xs.filter((s) => s.r > 70 && s.r > s.g * 1.4 && s.r > s.b * 1.4).length > xs.length * 0.9;

/** What the camera sees, in words, so the screen can say what's wrong. */
export function lensState(s: Sample): 'finger' | 'dark' | 'light' {
  if (fingerOn(s)) return 'finger';
  return s.r + s.g + s.b < 60 ? 'dark' : 'light';
}

/**
 * Surely a finger over the lens, not a room under warm lamps (which is just as orange): a covered lens gives one smooth
 * glow, a room has light and dark parts. Older builds don't send `uneven`; there the heartbeat decides (use-finger-pulse).
 */
export const SMOOTH = 0.7;
export const fingerSure = (s: Sample) => fingerOn(s) && s.uneven != null && s.uneven >= 0 && s.uneven < SMOOTH;

export type PulseLens = 'none' | 'finger' | 'dark' | 'light';
/** Seconds without a finger before the screen gives the fuller tips, and before it stops by itself. */
export const PULSE_STUCK = 8;
export const PULSE_GIVE_UP = 75;

/**
 * What to say while measuring. `frameAge`: seconds since the last camera picture (null = none yet);
 * `since`: seconds since Start. The screen must never sit there without saying what's wrong.
 */
export function pulseStatus(lens: PulseLens, since: number, frameAge: number | null, sure = false) {
  const noPicture = since > 3 && (frameAge == null || frameAge > 3);
  const key = noPicture ? 'vitals.pulseNoPicture' : lens === 'none' ? 'vitals.pulseStarting' : lens === 'finger' ? (sure ? 'vitals.pulseGot' : 'vitals.pulseHold') : lens === 'dark' ? 'vitals.pulseDark' : 'vitals.pulseCover';
  return { key, tip: lens === 'dark' ? 'vitals.pulseDarkTip' : 'vitals.pulseLens', noPicture, stuck: !noPicture && !(lens === 'finger' && sure) && since > PULSE_STUCK, giveUp: since > PULSE_GIVE_UP } as const;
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

/** The line on the screen: slow drift removed, jitter smoothed, each heartbeat a peak. */
export function wave(samples: Sample[], mix: Mix): number[] {
  if (samples.length < 10) return [];
  const line = mixed(samples, mix);
  const trend = movingAvg(line, 36);
  return movingAvg(line.map((v, i) => v - trend[i]), 3);
}

/** The red or green signal, upside down so a heartbeat is a peak, as a share of its own level. */
const channel = (xs: number[]) => {
  const m = xs.reduce((a, v) => a + v, 0) / (xs.length || 1) || 1;
  return xs.map((v) => 1 - v / m);
};

/**
 * The number to show and save, or null. Counting bumps finds a "pulse" in plain camera noise, so the rate must be
 * one clear, steady rhythm (lib/beat.ts, or steadyRate for a deep red finger).
 */
export function pulseRead(samples: Sample[]): { bpm: number; quality: number } | null {
  const best = pulseFacts(samples).find((x) => x.ok);
  return best ? { bpm: best.bpm, quality: best.quality } : null;
}

/** What each way of reading says and why it did or didn't count, the one to trust first (also for the check log). */
export function pulseFacts(samples: Sample[]): { how: 'beat' | 'steady'; color: Mix; ok: boolean; bpm: number; quality: number; [k: string]: unknown }[] {
  const beat = beatFacts(samples).map((f) => ({ how: 'beat' as const, ...f }));
  if (beat[0]?.ok || !deepRed(samples)) return beat;
  const s = resample(samples);
  if (s.r.length < 30 * 20) return beat;
  const steady = (['r', 'g'] as const).flatMap((color) => {
    const f = steadyFacts((i, n) => channel(s[color].slice(i, i + n)), s[color].length);
    return f ? [{ how: 'steady' as const, color, ...f }] : [];
  });
  return [...steady.filter((f) => f.ok).sort((a, b) => b.quality - a.quality), ...beat, ...steady.filter((f) => !f.ok)];
}

/** How clear the heartbeat is right now, in words the screen can show. */
export type Signal = 'none' | 'faint' | 'clear';

/** The number shown while measuring: the last 10 seconds, only when the rhythm is clear. */
export const pulseLive = (samples: Sample[]): number | null => pulseNow(samples).bpm;
export function pulseNow(samples: Sample[]): { bpm: number | null; signal: Signal; mix: Mix | null } {
  const end = samples.at(-1)?.t ?? 0;
  const s = samples.filter((x) => x.t >= end - 10);
  const beat = beatNow(s);
  if (beat && beat.match >= BEAT_MATCH) return { bpm: Math.round(beat.bpm), signal: 'clear', mix: beat.color };
  const { r, g } = resample(s);
  if (r.length < 30 * 8) return { bpm: null, signal: 'none', mix: null };
  if (deepRed(s)) {
    const pk = ([['r', r], ['g', g]] as const).flatMap(([mix, x]) => { const p = spectralPeak(detrend(channel(x), 45)); return p ? [{ ...p, mix }] : []; }).sort((a, b) => b.snr - a.snr)[0];
    if (pk && pk.snr >= 1) return { bpm: Math.round(pk.hz * 60), signal: 'clear', mix: pk.mix };
  }
  // Too weak for 10 seconds: the last 20 may still show it.
  const weak = beatWhole(samples.filter((x) => x.t >= end - 20));
  if (weak) return { bpm: Math.round(weak.bpm), signal: 'clear', mix: weak.color };
  return { bpm: null, signal: 'faint', mix: null };
}

/** The camera's settings right now, for the check log. */
export function pulseCamera(): Record<string, unknown> {
  try {
    return Native?.describe?.() ?? {};
  } catch {
    return {};
  }
}

export function startPulse(onSamples: (s: Sample[]) => void): () => void {
  if (!Native) return () => {};
  const sub = Native.addListener('onSamples', (e) => onSamples(e.samples.map(([t, r, g, b, clip, set, held, uneven]) => ({ t, r, g, b, clip, set, held: held == null ? undefined : held === 1, uneven }))));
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
