# Fall-risk signal (checked on open data)

What ships: `src/lib/fall-risk.ts` (`fallRiskNudge(personId)`, pure `assessFallRisk`), `src/lib/fall-risk-data.ts`
(cut-points with sources), `src/lib/fall-risk-meds.ts` (medicines linked to falls). A plain-words RISK signal, never a
fall prediction, a percentage or a diagnosis. Test: `bun scripts/fall-risk-selftest.ts`.

**Result in one line:** a learned model did not beat the published cut-points by a real margin, so the app ships the
cut-points (CDC STEADI TUG 12 s, walking speed 1.0 m/s, STEADI chair-stand norms), with a bias correction for the
phone's height-based speed estimate, and the balance sway line from HBEDB as a supporting sign only.

Datasets, licenses, checksums and citations: [LICENSES.md](LICENSES.md). The data never left the training machine.

## Files

| File | What |
| --- | --- |
| `dl.sh`, `hb.sh` | Downloads (public URLs, retries; HBEDB in 6 parallel streams) |
| `ltmm_feats.ts` | Runs the app's `analyzeGait` (src/lib/motion-math.ts, unchanged) on the LTMM lab walks |
| `hbedb_feats.ts` | Converts HBEDB force-plate trials to what a chest-held phone would read, then runs the app's `analyzeSway` |
| `train.py` | Tables, single-feature AUCs, published cut-points, logistic models with person-level CV, bootstrap CIs, calibration, HBEDB reference ranges |
| `out/metrics.json` | All numbers below (aggregates only, no per-person rows) |

Run on the machine: `bun training/fall-risk/ltmm_feats.ts <ltmm>/LabWalks > out/ltmm_feats.json`,
`bun training/fall-risk/hbedb_feats.ts <hbedb> -1 > out/hbedb_feats.json`, then `nice -n 19 python3 -I train.py`
(paths in `train.py` point at `~/work/fall`). Re-running the repo copies reproduced the machine's feature files exactly.

## Feature mapping (train = serve)

| App reading (unit) | How the app computes it | Training source | Same math? |
| --- | --- | --- | --- |
| Walking speed (m/s) | distance / time when given, else cadence × 0.414 × height | LTMM `base(velocity)`, GSTRIDE 4-m gait speed (measured); also the app formula on GSTRIDE cadence + height, and on LTMM cadence with the app's 170 cm default | measured = app with distance; formula = app without distance |
| Cadence (steps/min) | `analyzeGait` autocorrelation, phone in pocket or hand | LTMM lower-back accelerometer through `analyzeGait` (bun, unchanged code); GSTRIDE foot IMU strides/min × 2 | LTMM yes; GSTRIDE different sensor, same quantity |
| Step regularity (%) | `analyzeGait` Ad1 | LTMM lower back through `analyzeGait` | yes |
| Timed up and go (s) | `tugEnd`, phone or tap | LTMM and GSTRIDE clinician-timed TUG (3 m) | same test; app says 10 ft (3.05 m) |
| Chair stands in 30 s | `countChairStands` | none (Mendeley set skipped, see LICENSES.md); GSTRIDE has only the SPPB 5-times chair index | STEADI norms kept |
| Balance sway (RMS milli-g, eyes closed, feet together, phone to chest, 20 s) | `analyzeSway` | HBEDB force plate, eyes closed, firm and foam, converted (below), 5–26.5 s of each 60 s trial | app code on converted signal |

**Placement differences and how they are handled**

- *Magnitude-based walking math.* `analyzeGait` uses the size of the acceleration, so sensor orientation does not
  matter; the lower back (LTMM) sees one bump per step like a pocket or hand does. All 73 LTMM walks gave a clean
  rhythm (`ok`). A foot sensor (GSTRIDE) sees one bump per *stride*, so its raw signal was not fed to the phone math;
  its own strides/min × 2 is used for cadence.
- *Height-based speed is biased high in older adults.* With no walked distance, the app assumes a step of 41.4% of
  height. Against measured speed it read +0.24 m/s too fast (GSTRIDE, real heights) and +0.21 m/s (LTMM, 170 cm
  default). At the 1.0 m/s line it flagged only 47% of GSTRIDE fallers (LTMM: 2 of 69 people). Moving the line to
  1.15 m/s for height-based readings gives sensitivity 0.90 / specificity 0.52 (GSTRIDE), close to the measured
  1.0 m/s line (0.86 / 0.51). `fall-risk.ts` reads the saved reading's context ("walked 10.0 m in …" = measured).
- *Balance sway, force plate → phone.* Inverted-pendulum model: horizontal COM acceleration a = −F/m (the force sign was
  picked by the data: the right sign makes COM smoother than COP, step energy ratio 0.42 vs 3.7), COM = COP + (h/g)·a with
  h = 0.55 × height, chest at 0.72 × height turning with the body at the ankle; a body-fixed accelerometer reads
  (h_chest/h)·a/g − COM/h per axis. This is approximate, and HBEDB stance is its own standard stance, not feet
  together; a hand-held phone adds a little tremor (mostly removed by the app's 0.2 s smoothing). So the line is set
  well above the converted values: 18 milli-g is above the median of adults 60+ standing on FOAM with eyes closed
  (17.6), while on firm ground the 60+ median is 4.6 and 95th percentile 7.2. Sway counts only as a supporting sign.

## Results (past fallers; AUC with 95% bootstrap CI, 2,000 resamples)

Cohorts: LTMM 77 people (33 fallers = 2+ falls in the past year, mean age 78); GSTRIDE 163 (86 fell in the past
year, mean age 83).

| Feature | LTMM | GSTRIDE | Pooled |
| --- | --- | --- | --- |
| Walking speed, measured | 0.67 (0.53–0.79) | 0.80 (0.73–0.86) | 0.77 (0.71–0.82) |
| Walking speed, app formula | 0.74 (0.60–0.85) (170 cm) | 0.78 (0.71–0.85) | — |
| TUG | 0.71 (0.59–0.82) | 0.81 (0.74–0.88) | 0.78 (0.72–0.83) |
| Cadence | 0.74 (0.61–0.86) (app math) | 0.71 (0.63–0.79) | 0.71 (0.65–0.78) |
| Step regularity (app math) | 0.61 (0.47–0.74) | — | — |
| Step symmetry (app math) | 0.49 (0.39–0.60) | — | — |

LTMM also records falls in the 6 months after testing: walking speed 0.63, TUG 0.67, cadence 0.69 (CIs 0.50–0.82).

**Published cut-points (pooled, 224 people with both tests):** TUG ≥ 12 s (STEADI) sensitivity 0.73 / specificity 0.73;
speed < 1.0 m/s 0.74 / 0.63; speed < 0.8 m/s (the app's old slow-gait line) 0.56 / 0.84; TUG ≥ 13.5 s 0.59 / 0.83;
either of speed < 1.0 or TUG ≥ 12: 0.81 / 0.57. Counting the two (0, 1, 2) gives AUC 0.74 (0.68–0.80).

**Learned models (logistic regression, 20 × 5-fold person-level CV, one row per person):**

| Model | CV AUC | vs STEADI count, same people | Calibration slope | Brier (base) |
| --- | --- | --- | --- | --- |
| Pooled speed + TUG | 0.76 (0.70–0.83) | +0.02 (−0.01 to +0.05) | 0.92 | 0.197 (0.249) |
| Pooled speed + TUG + age + sex | 0.76 (0.70–0.82) | +0.02 (−0.01 to +0.05) | 0.87 | 0.200 |
| Pooled speed + TUG + cadence | 0.76 (0.70–0.83) | +0.03 (−0.01 to +0.06) | 0.89 | 0.198 |
| GSTRIDE speed + TUG + cadence + stride CV | 0.79 (0.71–0.86) | +0.02 (−0.02 to +0.07) | 0.83 | 0.187 (0.250) |
| LTMM speed + TUG + cadence + regularity | 0.68 (0.54–0.80) | +0.02 (−0.11 to +0.13) | 0.59 | 0.227 (0.247) |

Trained on one dataset, tested on the other (speed + TUG): LTMM→GSTRIDE 0.81 (STEADI count 0.77);
GSTRIDE→LTMM 0.68 (STEADI count 0.67). Every gain over the cut-points has a CI that includes zero, so the cut-points
ship. Fallers are about half of each cohort, far more than among people using the app, which is one more reason the
app never shows a percentage.

**Balance sway (HBEDB, phone-equivalent milli-g, adults 60+):** eyes closed firm: median 4.6, 90th 6.8, 95th 7.2
(n = 76); eyes closed foam: median 17.6, 90th 21.9 (n = 72). Against falls in the past year (19 of 76): AUC 0.60
(0.44–0.76) on firm ground, 0.64 (0.49–0.80) on foam. Weak, so sway only adds a supporting line.

## What the app does with it (src/lib/fall-risk.ts)

- Uses the latest reading of each check from the last 12 months. Null with no walking speed, chair stand, TUG or
  sway reading (every walking check also saves a speed; pace and regularity have no published cut-point).
- *Higher*: TUG ≥ 12 s, or walking speed below 1.0 m/s (measured) / 1.15 m/s (height-based), or chair stands below
  the STEADI norm for age and sex (60+ with sex set). "Your walking speed and chair stands suggest a higher chance of
  falling. Worth mentioning to your doctor — a balance check or physical therapy can help."
- *Some*: only supporting signs (sway above 18, or a change from the person's own usual from
  `personalBaselineChanges`: speed, pace, regularity or chair stands lower; TUG or sway higher), or medicines linked
  to falls.
- *Steady*: checks on file and nothing flagged.
- Medicines (STEADI-Rx and AGS Beers 2023): sedatives and sleep medicines, benzodiazepines, opioids, antidepressants,
  antipsychotics, seizure and nerve-pain medicines, muscle relaxants, first-generation antihistamines and other
  anticholinergics, alpha blockers and clonidine, sulfonylureas and insulin, and any blood pressure medicine started
  in the last 6 weeks. "Ask your doctor or pharmacist whether they could play a part, and keep taking them as
  prescribed until you talk." Medicines marked sensitive are not named.

## Not done / limits

- No 30-second chair stand data (Mendeley blocked by a bot check), so chair stands use the STEADI norms unchanged.
- Labels are mostly self-reported past falls (cross-sectional); the only forward-looking label (LTMM 6 months) is
  small. This checks the cut-points; it does not prove they predict a fall for one person.
- The sway conversion is a model, not a measurement next to a phone. A study with a phone and a force plate at the
  same time would replace it.
- Words live in `src/i18n/fallrisk.ts` (English, Spanish, Haitian Creole shipped; other languages through the app's
  usual locale files and on-phone translation). `fallRiskNudge` uses the app's saved language.
