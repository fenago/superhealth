import { LOG_CAP } from '@/lib/db';
import AsyncStorage from '@/lib/store';
import { requireOptionalNativeModule } from 'expo';

import { activeId } from '@/lib/people';

/**
 * Overnight sound check. The microphone audio is analysed as it arrives and thrown away:
 * only counts are kept (coughs, minutes of snoring, possible breathing pauses). No sound is saved.
 *
 * How it decides, in plain terms:
 * - It learns how quiet the room is, then looks for sounds that stand out from that.
 * - Cough: a sudden, sharp, short burst (0.15–0.7 s) with a lot of high-pitched "noise" in it.
 * - Snore: a low-pitched sound of 0.3–3 s that repeats every 1.5–10 s, at least 3 times in a row.
 * - Possible pause: a steady run of snoring that stops for 10–60 s and then restarts with a loud sound (a gasp).
 * It is a screening count, not a sleep study. A partner, a pet or a TV can be counted too.
 */

export const streamSupported = (() => {
  try {
    return !!(requireOptionalNativeModule('ExpoAudio') as any)?.AudioStream;
  } catch {
    return false;
  }
})();

export type Night = {
  id: string; // start time as text
  start: number;
  end: number;
  coughs: number;
  snoreSec: number;
  pauses: number;
  byHour: Record<number, { c: number; s: number }>;
  /** Minutes of sound really heard. Missing in older nights. */
  heard?: number;
};
/** Heard less than this: the counts say little about the night. */
export const HEARD_LITTLE = 10;

type Event = { start: number; frames: number; peak: number; zcr: number; peakAt: number };

export class NightDetector {
  coughs = 0;
  snoreSec = 0;
  pauses = 0;
  byHour: Record<number, { c: number; s: number }> = {};
  /** Milliseconds of real sound heard (a call or another app can silence the microphone), and when it was last heard. */
  heardMs = 0;
  lastHeard = 0;
  private floor: number | null = null;
  private ev: Event | null = null;
  private quiet = 0;
  private snores: { t: number; dur: number }[] = [];
  private runCounted = 0;
  private carry = new Float32Array(0);

  /** Feed raw mono float32 samples. */
  push(samples: Float32Array, sampleRate: number, now = Date.now()) {
    const n = Math.max(1, Math.round(sampleRate * 0.05)); // 50 ms frames
    let buf = samples;
    if (this.carry.length) {
      buf = new Float32Array(this.carry.length + samples.length);
      buf.set(this.carry);
      buf.set(samples, this.carry.length);
    }
    const frames = Math.floor(buf.length / n);
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      let zc = 0;
      for (let j = i * n; j < (i + 1) * n; j++) {
        const v = buf[j];
        sum += v * v;
        if (j > i * n && (v >= 0) !== (buf[j - 1] >= 0)) zc++;
      }
      const db = 20 * Math.log10(Math.sqrt(sum / n) + 1e-9);
      const t = now - (frames - i) * 50;
      if (db < -120) continue; // digital silence: the microphone was taken away, not a quiet room
      this.heardMs += 50;
      this.lastHeard = t;
      this.frame(db, (zc / n) * (sampleRate / 16000), t); // the limits below are for 16 kHz
    }
    this.carry = buf.slice(frames * n);
  }

  private hour(t: number) {
    const h = new Date(t).getHours();
    return (this.byHour[h] ??= { c: 0, s: 0 });
  }

  private frame(db: number, zcr: number, t: number) {
    if (this.floor === null) this.floor = db;
    // The room's quiet level: follows quiet frames fast, loud frames very slowly.
    if (db < this.floor + 3) this.floor = this.floor * 0.98 + db * 0.02;
    else this.floor += (db - this.floor) * 0.0005;

    const loud = db > this.floor + 10;
    if (loud) {
      this.quiet = 0;
      if (!this.ev) this.ev = { start: t, frames: 0, peak: db, zcr: 0, peakAt: 0 };
      const e = this.ev;
      if (db > e.peak) {
        e.peak = db;
        e.peakAt = e.frames;
      }
      e.frames++;
      e.zcr += zcr;
    } else if (this.ev && ++this.quiet >= 2) {
      this.finish(this.ev, this.floor);
      this.ev = null;
    }
    // A run of snoring that went quiet for over a minute is over.
    const last = this.snores[this.snores.length - 1];
    if (last && t - last.t > 60_000) {
      this.snores = [];
      this.runCounted = 0;
    }
  }

  private finish(e: Event, floor: number) {
    const dur = e.frames * 50;
    const zcr = e.zcr / e.frames;
    const rise = e.peak - floor;
    const last = this.snores[this.snores.length - 1];

    // Possible breathing pause: steady snoring, then 10–60 s of quiet, then a loud restart.
    if (last && this.snores.length >= 5 && e.start - last.t >= 10_000 && e.start - last.t <= 60_000 && rise > 14) {
      this.pauses++;
      this.snores = [];
      this.runCounted = 0;
    }

    if (dur >= 150 && dur <= 700 && rise >= 18 && e.peakAt <= 3 && zcr > 0.08) {
      this.coughs++;
      this.hour(e.start).c++;
      return;
    }
    if (dur >= 300 && dur <= 3000 && zcr < 0.06 && rise < 50) {
      const gap = last ? e.start - last.t : 0;
      if (last && (gap < 1500 || gap > 10_000)) {
        this.snores = [];
        this.runCounted = 0;
      }
      this.snores.push({ t: e.start, dur });
      if (this.snores.length >= 3) {
        // Count the whole run once it is clearly snoring, then each new snore as it comes.
        const fresh = this.snores.slice(this.runCounted);
        const sec = fresh.reduce((a, s) => a + s.dur, 0) / 1000;
        this.snoreSec += sec;
        this.hour(e.start).s += sec;
        this.runCounted = this.snores.length;
      }
    }
  }

  summary(start: number, end = Date.now()): Night {
    return { id: String(start), start, end, coughs: this.coughs, snoreSec: Math.round(this.snoreSec), pauses: this.pauses, byHour: this.byHour, heard: Math.round(this.heardMs / 60_000) };
  }
}

const key = () => `hsl-nights-${activeId()}`;

export async function loadNights(): Promise<Night[]> {
  const s = await AsyncStorage.getItem(key()).catch(() => null);
  return s ? JSON.parse(s) : [];
}

export async function saveNight(n: Night) {
  const list = (await loadNights()).filter((x) => x.id !== n.id);
  list.push(n);
  await AsyncStorage.setItem(key(), JSON.stringify(list.slice(-LOG_CAP)));
  return list;
}

export const hoursOf = (n: Night) => Math.max(0, (n.end - n.start) / 3_600_000);
