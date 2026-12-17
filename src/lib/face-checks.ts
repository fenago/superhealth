/**
 * Glue between the FaceSensor native module (modules/face-sensor) and the face-check screens: whether the
 * checks can run here, the live camera frames, and saving each result as a reading in the selected person's
 * record (vitals: the graph is built from them; nothing personal lives only in kv storage).
 * The math is in face-math.ts.
 */
import { timeOf } from '@/lib/number-meaning';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

import { FaceSensor, type FacePhoto, type FaceRGB } from '../../modules/face-sensor';
import { dbAvailable } from '@/lib/db';
import type { FaceMarks, PupilSample, RgbSample } from '@/lib/face-math';
import { activeId } from '@/lib/people';

export { FaceSensor };
export type { FacePhoto, FaceRGB };

/** Saved vital names. */
export const FACE_SYMMETRY_VITAL = 'Face symmetry';
export const PUPIL_VITAL = 'Pupil response';
export const PUPIL_LATENCY_VITAL = 'Pupil response latency';
export const EYE_YELLOW_VITAL = 'Eye yellowness (camera estimate)';
export const PALLOR_VITAL = 'Pallor (camera estimate)';

/** Why a face check can't run here: web, the simulator (no camera), or an app built before the face module. */
export function faceCheckBlocker(): 'web' | 'simulator' | 'build' | null {
  if (Platform.OS === 'web') return 'web';
  if (!Device.isDevice) return 'simulator';
  if (!FaceSensor) return 'build';
  return null;
}

export type LiveFrame = { t: number; found: boolean; rgb: RgbSample; box: [number, number, number, number]; pupil: [number, number]; open: [number, number]; /** The camera's brightness is now kept still (missing in older builds). */ held?: boolean; raw: number[] };

/** The live camera. Returns a stop function, or throws when the camera won't start. */
export function startFaceFrames(camera: 'front' | 'back', landmarks: boolean, onFrames: (f: LiveFrame[]) => void): () => void {
  if (!FaceSensor) throw new Error('unavailable');
  const sub = FaceSensor.addListener('onFrames', (e) =>
    onFrames(
      e.frames.map((r) => ({
        t: r[0],
        found: r[1] === 1,
        rgb: { t: r[0], r: r[2], g: r[3], b: r[4] },
        box: [r[5], r[6], r[7], r[8]],
        pupil: [r[9], r[10]],
        open: [r[11], r[12]],
        held: r.length > 16 ? r[16] === 1 : undefined,
        raw: r,
      })),
    ),
  );
  if (!FaceSensor.start(camera, landmarks)) {
    sub.remove();
    throw new Error('camera');
  }
  return () => {
    sub.remove();
    FaceSensor?.stop();
  };
}

/** Each eye's pupil series from live frames (both eyes kept apart; a missing reading is skipped). */
export function pupilSeries(frames: LiveFrame[], eye: 0 | 1): PupilSample[] {
  return frames.filter((f) => f.found && f.pupil[eye] > 0).map((f) => ({ t: f.t, d: f.pupil[eye], open: f.open[eye] >= 0 ? f.open[eye] : undefined }));
}

const pt = (p: [number, number]) => ({ x: p[0], y: p[1] });
/** Landmarks of a photo in the shape face-math wants. */
export function photoMarks(p: FacePhoto): FaceMarks {
  const eye = (e: FacePhoto['eyeA']) => ({ inner: pt(e.inner), outer: pt(e.outer), top: pt(e.top), bottom: pt(e.bottom) });
  return { mouthA: pt(p.mouthA), mouthB: pt(p.mouthB), eyeA: eye(p.eyeA), eyeB: eye(p.eyeB), yawDeg: p.yaw ?? null };
}

/** The record store, loaded only when a reading is saved or read (the stroke check opens fast). */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const repo = () => require('@/lib/repo') as typeof import('@/lib/repo');

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** One reading into the selected person's record (source: this phone's camera). Resolves false if it couldn't be saved. */
export async function saveFaceVital(v: { name: string; value: number; unit: string; detail: string; context: string; value2?: number | null }): Promise<boolean> {
  if (!dbAvailable) return false;
  const now = new Date();
  try {
    await repo().vitals.add(activeId(), {
      name: v.name,
      value_text: String(v.value),
      value_num: v.value,
      value2_num: v.value2 ?? null,
      unit: v.unit,
      measured_on: ymd(now),
      measured_at: now.getTime(),
      status: 'confirmed',
      source: 'other',
      source_detail: v.detail,
      context: v.context,
    } as never);
    return true;
  } catch (e) {
    console.warn('face check: save failed', e);
    return false;
  }
}

/** Take one reading out of the record. Resolves false if it couldn't be removed. */
export async function removeFaceVital(id: string): Promise<boolean> {
  try {
    await repo().vitals.remove(id);
    return true;
  } catch (e) {
    console.warn('face check: remove failed', e);
    return false;
  }
}

export type SavedReading = { id: string; t: number; value: number; value2: number | null; context: string };
/** Earlier readings of one vital for the person, oldest first. `detail`: only from one kind of check (a watch's heart rate is not a face check). */
export async function faceHistory(personId: string, name: string, detail?: string): Promise<SavedReading[]> {
  if (!dbAvailable) return [];
  try {
    const rows = await repo().vitals.list(personId);
    return rows
      .filter((r) => r.name === name && (!detail || r.source_detail === detail))
      .map((r) => ({ id: r.id, t: timeOf(r as never), value: Number(r.value_num ?? parseFloat(r.value_text)), value2: r.value2_num ?? null, context: r.context ?? '' }))
      .filter((r) => Number.isFinite(r.value) && Number.isFinite(r.t))
      .sort((a, b) => a.t - b.t);
  } catch {
    return [];
  }
}
