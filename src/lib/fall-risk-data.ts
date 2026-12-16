/**
 * Cut-points for the fall-risk nudge (fall-risk.ts), with where each comes from. Checked against open datasets in
 * training/fall-risk (README.md there has the full numbers; LICENSES.md the attributions):
 * - LTMM (PhysioNet, ODC-By 1.0, 77 people with clinical data, 33 fallers = 2+ falls in the past year) and
 *   GSTRIDE (Zenodo 10.5281/zenodo.6883292, CC BY 4.0, 163 people, 86 with a fall in the past year).
 * - A logistic model (walking speed + up-and-go) reached a cross-validated AUC of 0.76 (95% CI 0.70–0.83) against
 *   0.74 for simply counting the two published cut-points below; the gain (+0.02, CI −0.01 to +0.05) is not real
 *   evidence of a better model, so the app ships the published cut-points as the rule, not the model.
 * - HBEDB (PhysioNet, ODC-By 1.0, 163 people) gives the balance sway reference, converted from force plate to what a
 *   phone held to the chest would read (approximate; see README).
 * Never a prediction or a percentage: these only decide which plain sentence to show.
 */

export const FALL_RISK_VERSION = 'fall-risk-1 (2026-12)';

export const FALL_CUTS = {
  /** Timed Up and Go: 12 s or longer (CDC STEADI). Pooled check: sensitivity 0.73, specificity 0.73 for past fallers. */
  tugS: 12,
  /**
   * Walking speed below 1.0 m/s when it was measured over a walked distance (Studenski et al., JAMA 2011;
   * Montero-Odasso et al., J Gerontol A 2005). Pooled check: sensitivity 0.74, specificity 0.63.
   */
  speedMeasuredMs: 1.0,
  /**
   * Walking speed estimated from step rhythm and height (no distance given): the app's step-length rule
   * (41.4% of height) read 0.21–0.24 m/s faster than the measured speed in both older-adult datasets, so the
   * same 1.0 m/s line sits at 1.15 m/s here (GSTRIDE: sensitivity 0.90, specificity 0.52, close to 0.86 / 0.51
   * for the measured 1.0 m/s line).
   */
  speedEstimatedMs: 1.15,
  /**
   * Balance sway, feet together and eyes closed, phone to the chest (RMS milli-g): above 18 is more sway than half
   * of adults 60 and over show standing on a FOAM pad with eyes closed (HBEDB, converted; the 60+ firm-ground
   * median is 4.6 and 95th percentile 7.2). The high line covers the differences (feet together, phone in the hand,
   * conversion error), so it only counts as a supporting sign, never on its own as a higher chance.
   */
  swayMg: 18,
  /** Readings older than this are not used. */
  maxAgeDays: 365,
} as const;

/** HBEDB reference ranges for the balance sway score (phone-equivalent milli-g), eyes closed, adults 60+. */
export const SWAY_REFERENCE_60PLUS = {
  firm: { n: 76, p50: 4.55, p90: 6.75, p95: 7.22 },
  foam: { n: 72, p50: 17.55, p90: 21.9, p95: 24.04 },
} as const;

/** Sources shown with the nudge: i18n keys (src/i18n/fallrisk.ts). */
export const FALL_RISK_SOURCE_KEYS = ['fallrisk.src_steadi', 'fallrisk.src_beers', 'fallrisk.src_speed', 'fallrisk.src_data'] as const;
