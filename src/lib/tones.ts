import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';

/**
 * Pure tones for the hearing screen: one ear at a time (the other channel is silent),
 * at a set loudness in dB below full scale, with soft starts and ends so they don't click.
 */
const RATE = 44100;

function wav(freq: number, db: number, ear: 'left' | 'right', sec = 1): Uint8Array {
  const n = Math.round(RATE * sec);
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const s = (o: number, t: string) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  s(0, 'RIFF');
  v.setUint32(4, 36 + n * 4, true);
  s(8, 'WAVE');
  s(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 2, true); // stereo
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  s(36, 'data');
  v.setUint32(40, n * 4, true);
  const amp = Math.pow(10, db / 20) * 32767;
  const ramp = RATE * 0.05;
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / ramp, (n - i) / ramp);
    const x = Math.round(amp * env * Math.sin((2 * Math.PI * freq * i) / RATE));
    v.setInt16(44 + i * 4, ear === 'left' ? x : 0, true);
    v.setInt16(44 + i * 4 + 2, ear === 'right' ? x : 0, true);
  }
  return new Uint8Array(buf);
}

let dir: Directory | null = null;

export async function prepareTones() {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
  dir = new Directory(Paths.cache, 'tones');
  dir.create({ intermediates: true, idempotent: true });
}

/** Plays one tone and resolves when it has finished. */
export async function playTone(freq: number, db: number, ear: 'left' | 'right') {
  if (!dir) await prepareTones();
  const f = new File(dir!, `t-${freq}-${-db}-${ear}.wav`);
  if (!f.exists) await f.write(wav(freq, db, ear));
  const p = createAudioPlayer({ uri: f.uri });
  p.volume = 1;
  p.play();
  await new Promise((r) => setTimeout(r, 1150));
  p.remove();
}

export function clearTones() {
  try {
    dir?.delete();
  } catch {}
  dir = null;
}
