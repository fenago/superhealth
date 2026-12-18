import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

/** [x, y] in image pixels, origin at the top left. */
export type FacePoint = [number, number];
export type FaceEye = { inner: FacePoint; outer: FacePoint; top: FacePoint; bottom: FacePoint };
export type FaceRGB = [number, number, number];

/**
 * One still photo, read on the phone. A and B are the image's left and right sides.
 * sclera: the brightest part inside both eyes (the whites). white: a white paper next to the face, if seen.
 */
export type FacePhoto = {
  width: number;
  height: number;
  face: [number, number, number, number];
  yaw: number | null; // degrees, 0 = facing the camera
  roll: number | null;
  mouthA: FacePoint;
  mouthB: FacePoint;
  eyeA: FaceEye;
  eyeB: FaceEye;
  sclera?: FaceRGB;
  white?: FaceRGB;
};

/** The average color of a small circle in a photo (x, y, radius 0–1), and a white paper elsewhere in it, if seen. */
export type PhotoColors = { width: number; height: number; target: FaceRGB; white?: FaceRGB };

/**
 * One camera frame: [t (s), face found 0/1, r, g, b (forehead and cheeks), face x, y, w, h (0–1),
 * pupil A, pupil B (share of eye width, −1 = not measured), opening A, opening B (−1 = not measured), then in newer builds: picture width, height, head tilt (degrees),
 * brightness held 0/1].
 */
export type FaceFrame = number[];

type Native = {
  /** Starts the camera: 'front' or 'back'. landmarks: also measure the pupils (slower, sharper frames). */
  start(camera: 'front' | 'back', landmarks: boolean): boolean;
  stop(): void;
  /** Missing in builds from before the live picture. */
  hasPreview?(): boolean;
  /** Camera settings for the check log (iPhone). Missing in older builds. */
  describe?(): Record<string, unknown>;
  /** The running camera's view across the picture's long side, in degrees; 0 when not running. Missing in older builds. */
  fieldOfView?(): number;
  /** Back camera only: the flashlight on or off. */
  torch(on: boolean): void;
  /** Screen brightness 0–1. Resolves to the brightness before, to put back after. */
  setBrightness(level: number): Promise<number>;
  analyzePhoto(uri: string): Promise<FacePhoto | null>;
  photoColors(uri: string, x: number, y: number, radius: number): Promise<PhotoColors | null>;
  addListener(event: 'onFrames', cb: (e: { frames: FaceFrame[] }) => void): { remove(): void };
};

/** null in an app built before this module was added (Expo Go, web, an older build, the simulator's old build). */
export const FaceSensor = requireOptionalNativeModule<Native>('FaceSensor');

/** The live camera picture while start() runs, mirrored like a mirror. Nothing is recorded. null where the build can't show it. */
export const FacePreview: ComponentType<ViewProps> | null = FaceSensor?.hasPreview ? requireNativeViewManager<ViewProps>('FaceSensor') : null;
