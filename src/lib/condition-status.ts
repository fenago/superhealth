/**
 * A condition that is not confirmed (Foundation: safety). A hospital record can list a working diagnosis
 * ("possible diabetes": FHIR verificationStatus provisional / differential / unconfirmed). It is saved as
 * conditions.clinical_status = 'suspected' (graph/fhir.ts, F3) and must never read as a diagnosis:
 * - AI context says "possible X (not confirmed)" or lists it with the not-confirmed items, never with "your conditions".
 * - The emergency card, check-ins, Home and weather tuning leave it out.
 * - Lists show a "Not confirmed" label, and an edit never turns it into 'active'.
 * Pure: scripts/fhir-meaning-selftest.ts checks it with bun.
 */
export type ClinicalStatus = 'active' | 'resolved' | 'remission' | 'managed' | 'suspected' | 'unknown' | null;

/** True for a condition the record lists as possible, not confirmed. */
export const isUnconfirmed = (r: { clinical_status?: string | null } | null | undefined): boolean => r?.clinical_status === 'suspected';

/** How a condition is written for an AI: an unconfirmed one is never stated as a diagnosis. */
export const conditionForAI = (label: string, unconfirmed: boolean | undefined): string => (unconfirmed ? `possible ${label} (not confirmed)` : label);

/**
 * The status after the person edits a condition and ticks or unticks "resolved". Unticking only
 * removes "resolved" (unknown, null): an edit never makes a condition 'active', so a suspected one
 * can't become a diagnosis by an edit.
 */
export function editedConditionStatus(before: string | null | undefined, resolvedTicked: boolean): ClinicalStatus {
  if (resolvedTicked) return 'resolved';
  if (before === 'resolved') return null;
  return (before as ClinicalStatus) ?? null;
}
