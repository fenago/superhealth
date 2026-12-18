/**
 * How far the phone is from the face, from the front camera: the face's share of the picture's width and the
 * camera's field of view (modules/face-sensor fieldOfView). An adult face (the box the phone's face finder draws)
 * is about FACE_CM wide, so: distance = FACE_CM / (2 · tan(half the view across the picture's width) · share).
 * Faces differ by about a tenth, so this is "about", which is what a reading card at 14 to 16 inches needs.
 * Nothing is recorded or saved: only the face box's size is read, frame by frame.
 */
import { Camera } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';

import { faceCheckBlocker, FaceSensor, startFaceFrames } from '@/lib/face-checks';

/** Width of the face box the phone draws around an adult face, in cm (about cheekbone to cheekbone and a bit). */
export const FACE_CM = 15;
export const CM_PER_INCH = 2.54;

/**
 * Distance in cm, or null when it can't be told. share: face box width over picture width (0–1).
 * fovLong: degrees across the picture's long side. picW, picH: the picture's size (upright).
 */
export function faceDistanceCm(share: number, fovLong: number, picW = 480, picH = 640): number | null {
  if (!(share > 0.02 && share < 1) || !(fovLong > 20 && fovLong < 140)) return null;
  const half = (fovLong / 2) * (Math.PI / 180);
  const long = Math.max(picW, picH);
  // The view across the width: the long side's when the picture lies wide, a narrower one when it stands upright.
  const tanW = picW >= picH ? Math.tan(half) : Math.tan(half) * (picW / long);
  const d = FACE_CM / (2 * tanW * share);
  return d > 5 && d < 300 ? d : null;
}

export type DistanceState = { state: 'starting' | 'noface' | 'closer' | 'farther' | 'good' | 'unavailable'; inches: number | null };

/** The middle value of the last few readings: one jumpy frame doesn't flip the advice. */
export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
}

/** Closer, farther or good for a target band in inches (default 14 to 16). */
export function distanceAdvice(inches: number | null, lo = 14, hi = 16): DistanceState['state'] {
  if (inches === null) return 'noface';
  return inches < lo ? 'farther' : inches > hi ? 'closer' : 'good';
}

/**
 * Live distance from the front camera while `on`. 'unavailable' on web, the simulator, a build without the face
 * module, a build without fieldOfView, or when the camera won't start (then say the distance in words instead).
 */
export function useFaceDistance(on: boolean, lo = 14, hi = 16): DistanceState {
  const [out, setOut] = useState<DistanceState>({ state: 'starting', inches: null });
  const recent = useRef<number[]>([]);
  const can = !faceCheckBlocker() && !!FaceSensor?.fieldOfView;
  useEffect(() => {
    if (!on || !can) return;
    recent.current = [];
    let stop: (() => void) | null = null;
    let gone = false;
    let missed = 0;
    const begin = () => {
      stop = startFaceFrames('front', false, (frames) => {
        const fov = FaceSensor?.fieldOfView?.() ?? 0;
        for (const f of frames) {
          const cm = f.found ? faceDistanceCm(f.box[2], fov, f.raw[13] || undefined, f.raw[14] || undefined) : null;
          if (cm === null) {
            missed++;
            continue;
          }
          missed = 0;
          recent.current = [...recent.current.slice(-9), cm / CM_PER_INCH];
        }
        if (missed > 15) {
          recent.current = [];
          return setOut({ state: 'noface', inches: null });
        }
        if (!recent.current.length) return;
        const inches = Math.round(median(recent.current) * 2) / 2;
        setOut({ state: distanceAdvice(inches, lo, hi), inches });
      });
    };
    Camera.requestCameraPermissionsAsync()
      .then((p) => {
        if (gone) return;
        if (!p.granted) return setOut({ state: 'unavailable', inches: null });
        begin();
      })
      .catch(() => !gone && setOut({ state: 'unavailable', inches: null }));
    return () => {
      gone = true;
      stop?.();
    };
  }, [on, lo, hi, can]);
  return can ? out : { state: 'unavailable', inches: null };
}
