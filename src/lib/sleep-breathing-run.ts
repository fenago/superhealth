import { createAudioPlayer, requestRecordingPermissionsAsync, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { requireOptionalNativeModule } from 'expo';
import * as Device from 'expo-device';
import { useSyncExternalStore } from 'react';

import { SONAR, SonarMixer, analyzeSonar, toneWav, type SonarResult } from '@/lib/breath-math';
import { activeId } from '@/lib/people';
import { saveReading } from '@/lib/readings';
import { startSession, stopSession } from '@/lib/session-store';

/**
 * Breathing during sleep with no wearable (active sonar). Kept outside any screen so it keeps going
 * when you leave the screen (Home shows a docked bar to come back).
 * The speaker loops a 19 kHz tone; the microphone stream is mixed down to a slow I/Q signal as it
 * arrives (src/lib/breath-math.ts) and the sound itself is thrown away. Nothing is recorded to a file.
 * In the morning the night's breathing rate and pauses per hour go into the person's health record.
 */
export const VITAL_RATE = 'Sleep breathing rate';
export const VITAL_PAUSES = 'Breathing pauses per hour (phone estimate)';

type Live = { running: boolean; since: number; rate: number | null; pauses: number; toneOk: boolean | null };

let live: Live = { running: false, since: 0, rate: null, pauses: 0, toneOk: null };
let mixer: SonarMixer | null = null;
let stream: any = null;
let sub: { remove: () => void } | null = null;
let player: AudioPlayer | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let personId = 'me';
let countedTo = -1;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const set = (p: Partial<Live>) => {
  live = { ...live, ...p };
  emit();
};

export function useSleepBreathingLive(): Live {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => live,
    () => live,
  );
}

export const sonarSupported = (() => {
  try {
    // A real phone only: on a simulator with no microphone input, starting the stream aborts the app.
    return Device.isDevice && !!(requireOptionalNativeModule('ExpoAudio') as any)?.AudioStream;
  } catch {
    return false;
  }
})();

function toneFile(): File {
  const dir = new Directory(Paths.cache, 'tones');
  dir.create({ intermediates: true, idempotent: true });
  const f = new File(dir, `sonar-${SONAR.tone}.wav`);
  if (!f.exists) f.write(toneWav());
  return f;
}

/** Starts the tone and the microphone. Returns a problem to show, or ''. */
export async function startSleepBreathing(): Promise<string> {
  if (live.running) return '';
  if (!sonarSupported) return 'app';
  const p = await requestRecordingPermissionsAsync();
  if (!p.granted) return 'mic';
  const M = requireOptionalNativeModule('ExpoAudio') as any;
  if (!M?.AudioStream) return 'app';
  personId = activeId();
  countedTo = -1;
  mixer = new SonarMixer();
  try {
    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      allowsBackgroundRecording: true,
      shouldPlayInBackground: true,
      shouldRouteThroughEarpiece: false,
    });
    player = createAudioPlayer({ uri: toneFile().uri });
    player.loop = true;
    player.volume = 1;
    player.play();
    stream = new M.AudioStream({ sampleRate: 48000, channels: 1, encoding: 'float32' });
    sub = stream.addListener('audioStreamBuffer', (b: { data: ArrayBuffer; sampleRate: number }) => mixer?.push(new Float32Array(b.data), b.sampleRate));
    await stream.start();
  } catch (e: any) {
    cleanup();
    return e?.message ?? 'start';
  }
  const since = Date.now();
  await activateKeepAwakeAsync('sleep-breathing').catch(() => {});
  set({ running: true, since, rate: null, pauses: 0, toneOk: null });
  startSession({ kind: 'sleepbreath', label: 'Breathing check', since, route: '/tools/sleep-breathing' });
  let ticks = 0;
  timer = setInterval(() => {
    if (!mixer) return;
    ticks++;
    // After about 5 seconds, and from then on: is the tone reaching the microphone? Moving the phone can fix it.
    if (mixer.i.length >= SONAR.baseRate * 5) {
      const toneOk = mixer.snr >= SONAR.minToneSnr || mixer.toneOk;
      if (toneOk !== live.toneOk) set({ toneOk });
    }
    // Every minute, a look at the last 12 minutes for the live numbers. Pauses are counted once each:
    // only those starting after the last one counted and at least 2 minutes ago (so they are complete).
    if (ticks % 12 === 0) {
      const from = Math.max(0, mixer.i.length - SONAR.baseRate * 720);
      const r = analyzeSonar(mixer.i.slice(from), mixer.q.slice(from));
      const off = from / SONAR.baseRate;
      const upTo = mixer.i.length / SONAR.baseRate - 120;
      let pauses = live.pauses;
      for (const p of r.pauseAt) {
        const at = off + p.s;
        if (at > countedTo && at <= upTo) {
          pauses++;
          countedTo = at + p.len;
        }
      }
      set({ rate: r.rate ?? live.rate, pauses });
    }
  }, 5000);
  return '';
}

function cleanup() {
  if (timer) clearInterval(timer);
  timer = null;
  sub?.remove();
  sub = null;
  try {
    stream?.stop();
    stream?.release?.();
  } catch {}
  stream = null;
  try {
    player?.pause();
    player?.remove();
  } catch {}
  player = null;
}

export type NightResult = SonarResult & { saved: 'saved' | 'failed' | null; toneOk: boolean };

/**
 * Stops, works out the night and saves it (30 minutes of readable time or more).
 * Returns null if it ran under 10 minutes.
 */
export async function stopSleepBreathing(): Promise<NightResult | null> {
  const m = mixer;
  const since = live.since;
  cleanup();
  mixer = null;
  deactivateKeepAwake('sleep-breathing').catch(() => {});
  await setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false }).catch(() => {});
  const toneOk = m?.toneOk ?? false;
  set({ running: false });
  stopSession('sleepbreath');
  if (!m || Date.now() - since < 10 * 60_000) return null;
  const r = analyzeSonar(m.i, m.q);
  let saved: NightResult['saved'] = null;
  if (toneOk && r.perHour !== null) {
    const hours = `${r.validHours.toFixed(1)} h read of ${(r.minutes / 60).toFixed(1)} h, speaker tone and microphone`;
    try {
      const a = r.rate !== null ? await saveReading(personId, { name: VITAL_RATE, value: String(Math.round(r.rate)), unit: '/min', context: hours, tool: 'sleep-breathing' }) : null;
      const b = await saveReading(personId, { name: VITAL_PAUSES, value: String(r.perHour), unit: '/h', context: `${r.pauses} pauses of 10 s or more, ${hours}`, tool: 'sleep-breathing' });
      saved = a || b ? 'saved' : null;
    } catch {
      saved = 'failed';
    }
  }
  return { ...r, saved, toneOk };
}
