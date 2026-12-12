import type { EmergencyProps, TodayProps, WalkProps } from './types';

/** Web and anything else: no widgets. The .ios and .android files hold the real ones. */
export const widgetsSupported = false;
export async function widgetPillsTaken(_day: string): Promise<number | null> {
  return null;
}
export function syncToday(_p: TodayProps) {}
export function syncEmergency(_p: EmergencyProps) {}
export function startWalk(_p: WalkProps) {}
export function updateWalk(_p: WalkProps) {}
export async function endWalk(_p?: WalkProps) {}
