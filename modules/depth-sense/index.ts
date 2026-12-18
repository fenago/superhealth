import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

/** What this phone can measure. On Android every flag is false for now (ARCore Depth isn't wired up yet). */
export type DepthCaps = { platform: 'ios' | 'android'; ar: boolean; depth: boolean; body: boolean; motion: boolean; /** The front camera can follow the chest too (missing in older builds). */ front?: boolean };

/** A photo with what's needed to turn pixels into millimeters (portrait, pixels from the top left). */
export type DepthPhoto = {
  uri: string;
  width: number;
  height: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  /** gridW × gridH depths in meters, row by row (0 = unsure). Missing without LiDAR. */
  depth?: number[];
  gridW?: number;
  gridH?: number;
  /** rgbW × rgbH colors (r, g, b, 0–255), row by row, for the automatic outline. */
  rgb?: number[];
  rgbW?: number;
  rgbH?: number;
};

export type DepthMode = 'photo' | 'scan' | 'breath' | 'body';
export type SampleEvent = { nativeEvent: { kind: 'depth' | 'motion'; samples: [number, number][] } };
export type BodyEvent = { nativeEvent: { t: number; tracked: boolean; joints: Record<string, [number, number, number]> } };
export type StatusEvent = { nativeEvent: { state: 'running' | 'scanning' | 'unsupported' | 'error' | 'interrupted'; message: string; mode: DepthMode; points?: number } };

export type DepthViewProps = ViewProps & {
  mode: DepthMode;
  /** 'breath' only. */
  facing?: 'back' | 'front';
  onSample?: (e: SampleEvent) => void;
  onBody?: (e: BodyEvent) => void;
  onStatus?: (e: StatusEvent) => void;
};

/** The view's functions, reached through a ref. */
export type DepthViewRef = {
  capture(): Promise<DepthPhoto>;
  startScan(): Promise<void>;
  stopScan(): Promise<{ points: number[]; floorY: number | null }>;
};

type Native = { capabilities(): DepthCaps };

/** null in an app built before this module was added (Expo Go, web, an older build). */
export const DepthSense = requireOptionalNativeModule<Native>('DepthSense');

/** The live camera view (null where the module isn't in the build). */
export const DepthSenseView: ComponentType<DepthViewProps & { ref?: unknown }> | null = DepthSense ? requireNativeViewManager<DepthViewProps>('DepthSense') : null;

const NONE: DepthCaps = { platform: 'ios', ar: false, depth: false, body: false, motion: false };

/** This phone's depth abilities; all false when the module is missing. */
export function depthCaps(): DepthCaps {
  try {
    return DepthSense?.capabilities() ?? NONE;
  } catch {
    return NONE;
  }
}
