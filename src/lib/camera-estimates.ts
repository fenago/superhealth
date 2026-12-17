/**
 * Camera estimates of blood oxygen and blood pressure from the fingertip pulse check (tools/pulse.tsx).
 *
 * The owner wants these in the app, clearly labeled "Estimate — not reliable". A phone camera cannot
 * measure either one accurately, so they are saved under their own vital names and never count as real
 * readings: care rules, trends, the weekly review and the AI's answers key on 'Blood pressure' and
 * 'Oxygen level' and skip anything `isCameraEstimate` says yes to (scripts/pulse-math-selftest.ts checks it).
 *
 * APP STORE: Apple App Review guideline 1.4.1 rejects apps that claim to measure blood pressure or blood
 * oxygen with the device's sensors alone. Set CAMERA_ESTIMATES to false before an App Store submission
 * unless the owner decides otherwise. Heart rate and heart rate variability are not affected.
 *
 * Pure: no React Native, so bun selftests can import it.
 */
export const CAMERA_ESTIMATES: boolean = true;
/**
 * Blood pressure and oxygen from the fingertip: OFF. They were never measurements. The pressure number starts at an
 * average adult's 120/78 and moves a little with the pulse; the oxygen number uses a color ratio that no one has
 * checked for this camera, and color methods are known to read wrong on darker skin. The pulse screen points to a cuff.
 */
export const FINGER_ESTIMATES: boolean = false;

export const HRV_VITAL = 'Heart rate variability';
export const SPO2_ESTIMATE_VITAL = 'Blood oxygen (camera estimate)';
export const BP_ESTIMATE_VITAL = 'Blood pressure (camera estimate)';

/** A vital name that is a camera estimate, not a real reading (never a care, trend or alarm input). */
export const isCameraEstimate = (name: unknown): boolean => /\bestimate\b/i.test(String(name ?? ''));

/** Heart rate variability (ms), which a "heart rate" name pattern would otherwise catch. */
export const isHrv = (name: unknown): boolean => /heart rate variability|\bhrv\b/i.test(String(name ?? ''));
