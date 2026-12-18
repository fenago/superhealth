import { requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { requireOptionalNativeModule } from 'expo';
import * as Device from 'expo-device';
import { useSyncExternalStore } from 'react';

import { NightDetector, saveNight, type Night } from '@/lib/night-sound';
import { startSession, stopSession } from '@/lib/session-store';

/**
 * The overnight listener, kept outside any screen so it keeps going when you leave the screen
 * (Home shows a docked bar to come back). Sound is measured and thrown away; only counts are kept.
 */
type Live = { running: boolean; since: number; coughs: number; snoreSec: number; pauses: number };

let live: Live = { running: false, since: 0, coughs: 0, snoreSec: 0, pauses: 0 };
let det: NightDetector | null = null;
let stream: any = null;
let sub: { remove: () => void } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const set = (p: Partial<Live>) => {
  live = { ...live, ...p };
  emit();
};

export function useNightLive(): Live {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => live,
    () => live,
  );
}

/** With less sound heard than this, the night is kept with a note: counts of nothing must not read as a quiet night. */
const MIN_HEARD_MS = 10 * 60_000;

/** Starts listening. Returns 'mic' (not allowed), 'app' (needs the full app on a phone), 'start' (would not start), or ''. */
export async function startNight(): Promise<string> {
  if (live.running) return '';
  const p = await requestRecordingPermissionsAsync();
  if (!p.granted) return 'mic';
  const M = requireOptionalNativeModule('ExpoAudio') as any;
  if (!M?.AudioStream) return 'app';
  // A simulator has no real microphone: the live stream throws a native error JS can't catch and closes the app.
  if (!Device.isDevice) return 'app';
  det = new NightDetector();
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: true, shouldPlayInBackground: true });
    stream = new M.AudioStream({ sampleRate: 16000, channels: 1, encoding: 'float32' });
    sub = stream.addListener('audioStreamBuffer', (b: { data: ArrayBuffer; sampleRate: number }) => det?.push(new Float32Array(b.data), b.sampleRate));
    await stream.start();
  } catch (e: any) {
    cleanup();
    det = null;
    console.warn('night: microphone did not start', e?.message);
    return 'start';
  }
  const since = Date.now();
  await activateKeepAwakeAsync('night').catch(() => {});
  set({ running: true, since, coughs: 0, snoreSec: 0, pauses: 0 });
  startSession({ kind: 'night', label: 'Listening', since, route: '/tools/night' });
  let ticks = 0;
  // Update the counts every few seconds and save as it goes, in case the phone closes the app.
  timer = setInterval(() => {
    if (!det) return;
    set({ coughs: det.coughs, snoreSec: det.snoreSec, pauses: det.pauses });
    if (++ticks % 60 === 0) saveNight(det.summary(live.since, det.heardMs > MIN_HEARD_MS ? det.lastHeard : undefined)).catch(() => {});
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
}

/** Stops and saves. Returns the saved list, or null if it ran under 10 minutes. */
export async function stopNight(): Promise<Night[] | null> {
  const d = det;
  const since = live.since;
  cleanup();
  det = null;
  deactivateKeepAwake('night').catch(() => {});
  await setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false }).catch(() => {});
  set({ running: false });
  stopSession('night');
  // The night ends when the microphone last heard something, so lost hours don't count as quiet ones.
  if (d && Date.now() - since > MIN_HEARD_MS) return saveNight(d.summary(since, d.heardMs > MIN_HEARD_MS ? d.lastHeard : undefined));
  return null;
}
