# PREVENT heart risk (`src/lib/risk/prevent.ts`)

## What it is, in plain words

PREVENT is the American Heart Association's way to estimate how likely a person is to have a first heart attack, stroke or heart failure. It gives two answers:

- **10-year risk**, for ages 30 to 79.
- **30-year risk**, for ages 30 to 59 only.

Each answer covers three outcomes:

- **Total CVD**: any of the outcomes below.
- **ASCVD**: heart attack or stroke.
- **Heart failure (HF)**.

The answer is a chance, such as "15 out of 100 people like you". It is not a diagnosis.

The code is plain TypeScript, with no React Native and no network. It runs on the phone and under `bun`. The entry point is `computePrevent(input, options)`, which never throws. Anything it can't compute comes back as `null` with a reason.

## Sources

| What | Source | Where in it |
|---|---|---|
| The equations | Khan SS, Matsushita K, Sang Y, et al. *Development and Validation of the American Heart Association's PREVENT Equations.* Circulation 2024;149:430-449. https://doi.org/10.1161/CIRCULATIONAHA.123.067626 | Supplemental Excel, Tables S12A-J (sex-specific logistic models) |
| HbA1c correction (2026-10-14) | Correction: Circulation 2026;154(17):e665. https://doi.org/10.1161/CIR.0000000000001491 (PubMed 42872321). AHA FAQ "PREVENT Equations Update", Oct 14 2026: https://professional.heart.org/-/media/PHD-Files/Guidelines-and-Statements/PREVENT/PREVENT-Update-FAQ-101426.pdf | Only the HbA1c add-on and full models changed (Tables S12C, S12E, S12H, S12J; paper Table 3 "Glycemic Status") |
| The numbers we ship | R package **preventr 0.12.2** (Martin Mayer, MIT license), `R/sysdata.rda`, https://github.com/martingmayer/preventr. It is built from the supplement Excel with the erratum applied (NEWS 0.12.1). | Data frames `base_10yr`, `uacr_10yr`, `hba1c_10yr`, `sdi_10yr`, `full_10yr` and the matching `_30yr` ones |
| Cross-check | The AHA authors' own R code, **AHAprevent 1.0.0** (Krishnan, Petito, Huang, Khan; 2024; this is from before the erratum). Copy read from https://github.com/demetra-health/pyAHAPrevent/blob/HEAD/references/AHAprevent/R/AHA_prevent_equations.R (the original repo, AHA-DS-Analytics/PREVENT, is no longer public). | `pred_risk_base/uacr/hba1c/sdi/full`, plus the `adjust()`, `sdicat()` and `mmol_conversion()` helpers, and the range checks |
| Ranges and missing data | AHA "PREVENT Equations FAQ": https://professional.heart.org/en/-/media/PHD-Files/Guidelines-and-Statements/PREVENT/PREVENT-FAQs-FINAL.pdf | "How should the PREVENT equations be used in patients with incomplete data…" |
| Test vectors | preventr `tests/testthat/test-estimate_risk.R` (named tests) and `tests/testthat/_snaps/estimate_risk.md` (snapshots) | See "Tests" below |

### How the coefficients were checked

1. We parsed `sysdata.rda` with the Python `rdata` reader and generated the TypeScript tables by script. No number was typed by hand.
2. We parsed all 60 equations in the authors' AHAprevent R code (5 variants x 2 horizons x 2 sexes x 3 outcomes) and compared them term by term: 1,602 terms.
   - 1,553 match exactly.
   - 1 differs by rounding. Base 10-year, female, total CVD, "SBP >=110": 0.3600781 in the supplement and 0.360078 in the R code. We keep the supplement value.
   - The other 48 are the HbA1c terms. In every HbA1c and full model, the AHAprevent code puts the "diabetes" coefficient on people without diabetes, and the other way round. preventr swapped these for the 2026 erratum. The swap is exactly what the AHA update FAQ describes: only the HbA1c models change, and the effect is small. We follow the corrected version.
3. All 60 published preventr vectors (every variant, sex, horizon and outcome) match to 3 decimals. So does every snapshot vector we used.

## Inputs

| Input | Unit | Allowed range | Source of range | Used by |
|---|---|---|---|---|
| Age | years | 30-79 (30-year: 30-59) | Paper, AHA FAQ, AHAprevent | all |
| Sex | female / male | | | separate equations |
| Total cholesterol | mg/dL (or mmol/L) | 130-320 (3.36-8.28) | AHAprevent, preventr | CVD, ASCVD |
| HDL cholesterol | mg/dL (or mmol/L) | 20-100 (0.52-2.59) | AHAprevent, preventr | CVD, ASCVD |
| Systolic BP | mm Hg | 90-200 | AHAprevent (preventr chooses 180; we follow the authors) | all |
| On BP medicine | yes/no | | | all |
| On statin | yes/no | | | CVD, ASCVD |
| Diabetes | yes/no | | | all |
| Current smoker | yes/no | | | all |
| eGFR | mL/min/1.73 m2 | 15-140 | preventr (AHAprevent only requires > 0) | all |
| BMI | kg/m2 | 18.5-39.9 | AHA FAQ (">39.9" is out of range), AHAprevent (< 40) | HF only |
| UACR (optional) | mg/g | 0-25000; below 0.1 is raised to 0.1 | AHAprevent `adjust()`; upper limit from preventr | add-on |
| HbA1c (optional) | % | 4.5-15 | preventr (the equations allow down to 3) | add-on |
| SDI decile (optional) | 1-10 | whole numbers | AHAprevent `sdicat()` | add-on |

- Cholesterol in mmol/L uses the authors' factor, 0.02586 mmol/L per mg/dL. A mmol/L value goes straight into the equations, with no round trip.
- The mmol/L range edges are the mg/dL edges converted and rounded to 2 decimals, as preventr does.

### Out-of-range values

- **Required values (default)**: no estimate. This matches the AHA calculator, whose FAQ says it "will not generate a risk estimate". The value goes into `warnings`, not `missing`, because a lab test won't fix it.
- **Clamping** (`clampToRange: true`): cholesterol, HDL, SBP, BMI or eGFR is moved to the nearest edge and a warning is added. This follows the AHA FAQ: risk "could still be estimated with the closest in-range value but may represent an over- or under-estimate". Age is never clamped.
- **Optional values**: an optional value that is out of range is dropped, as if it wasn't given, with a warning. This is preventr's behavior with `optional_strict = FALSE`.
- **No winsorizing**: the equations do no winsorizing of their own. SBP, BMI and eGFR enter as piecewise-linear splines, with knots at 110 mm Hg, 30 kg/m2 and 60.
- **Effect of each input**: a bad or missing value only blocks the outcomes that use it, as in the AHAprevent code.
  - Lipids or statin: total CVD and ASCVD are blocked, but HF is still given.
  - BMI: only HF is blocked.

### Term coding

This follows the footnotes to Table S12 and the authors' code:

- Age: (age - 55)/10. The 30-year models also use its square.
- Non-HDL: TC - HDL, in mmol/L, minus 3.5.
- HDL: (HDL in mmol/L - 1.3)/0.3.
- SBP: (min(SBP, 110) - 110)/20 and (max(SBP, 110) - 130)/20.
- BMI: (min(BMI, 30) - 25)/5 and (max(BMI, 30) - 30)/5.
- eGFR: (min(eGFR, 60) - 60)/-15 and (max(eGFR, 60) - 90)/-15.
- Interaction terms:
  - BP medicine x upper SBP spline
  - statin x non-HDL
  - age x each of these: non-HDL, HDL, upper SBP spline, diabetes, smoking, upper BMI spline, lower eGFR spline
- Add-on terms:
  - SDI deciles 4-6 and 7-10, compared with 1-3
  - ln(UACR)
  - HbA1c - 5.3, split by diabetes status
  - a "missing" indicator for each optional input
- Risk = 1 / (1 + e^-(sum of coefficient x term)).

## Variants

There are five variants: `base`, `uacr`, `hba1c`, `sdi` and `full`. preventr picks one this way, and we do the same:

| Optional inputs given | Variant |
|---|---|
| none | base |
| exactly one | that add-on |
| two or three | full, using the "missing" term for any absent one |

`options.variant` forces a variant. The result always reports `variant`.

## Outputs

`computePrevent()` returns:

- **`risks`**: six entries (10 and 30 years x CVD, ASCVD, HF). Each holds a probability from 0 to 1, or `null` with a `reason`. `tenYear` and `thirtyYear` give quick lookups.
- **`missing`**: required inputs that are absent and that block at least one estimate. This drives "get this lab test" offers. For example, no eGFR gives `['egfr']`, which a kidney panel would fill.
- **`optionalMissing`**: UACR, HbA1c and SDI when not given. Each would make the estimate more personal; UACR and HbA1c are cheap lab tests.
- **`warnings`**: every out-of-range value and what was done with it.
- **30-year above 59**: `null`, with the reason "30-year risk is only estimated for ages 30-59". The authors' code returns NA here. preventr computes it with a warning; we don't.

## Risk categories

| Function | Cut points | Source |
|---|---|---|
| `totalCvdCategory(10-yr total CVD)` | <5% low, 5-<7.5% borderline, 7.5-<20% intermediate, >=20% high | These are the older ACC/AHA cut points. Diao JA et al., JAMA 2024;332(12):989-1000 (doi:10.1001/jama.2024.12537) applied them to **PREVENT ASCVD**. No AHA guideline defines total-CVD categories, so we use them for total CVD only because the task asked for it. Label them as a convention, not a guideline. |
| `HYPERTENSION_TOTAL_CVD_THRESHOLD` = 7.5% | 10-yr total CVD >= 7.5% counts as "increased risk" for Stage 1 hypertension | 2025 AHA/ACC High Blood Pressure Guideline, as stated in the AHA PREVENT FAQ |
| `ascvdCategory(10-yr ASCVD)` | <3% low, 3-<5% borderline, 5-<10% intermediate, >=10% high | 2026 ACC/AHA Dyslipidemia Guideline, as stated in the AHA PREVENT FAQ (statin decisions) |

- The AHA FAQ says no guideline sets a cut point for high 30-year total CVD risk.
- For 30-year ASCVD, the FAQ gives one cut point, >= 10%, for adults 30-59 whose 10-year ASCVD risk is low (<3%).

## Tests

Run `bun scripts/prevent-selftest.ts`. It prints `✓ prevent: N passed, 0 failed` and exits 1 on any failure.

- **60 published vectors** from preventr's named tests, each to 3 decimals:
  - The test person: 50 years old, SBP 160, on BP medicine, TC 200, HDL 45, no statin, diabetes, non-smoker, eGFR 90, BMI 35.
  - Both sexes, all five variants (HbA1c 9.2, UACR 92, SDI decile 3), 10 and 30 years, all three outcomes.
- **18 snapshot vectors** (10-year): ages 75 and 67 with mixed inputs. These cover full, HbA1c and UACR models, SDI decile 10, no diabetes, smoking and statin.
- **Units**: the mmol/L path matches mg/dL exactly. Rounded mmol/L lab values give the same 3-decimal answer. Out-of-range mmol/L values are caught.
- **Edge cases**:
  - age 29, 80 and absent; age 59 and 60 at the 30-year cut
  - missing eGFR, BMI or lipids, and the `missing` list
  - empty input
  - SBP 210, blocked and clamped; BMI 45; age never clamped
  - an invalid optional value dropped; UACR 0 raised to 0.1; a forced variant
  - category edges and half-up rounding

## Limitations

- **US-derived.** PREVENT was built and tested on US adults, mostly in cohorts and health systems, and it doesn't use race. It may be off for people outside the US or groups not well represented in the data. The AHA says advice on international use is still to come.
- **Not for people who already have heart disease, a stroke or heart failure.** It is for primary prevention only.
- **Not a diagnosis, and not for showing what treatment would do.** The AHA FAQ says the equations "are not intended to calculate change in risk" when inputs change with treatment.
- **Ages 30-79 only, and 30-year risk only up to 59.**
- **SDI comes from a ZIP code.** This module takes the decile as an input and doesn't look up ZIP codes.
- **Unverified pieces.** We couldn't download the corrected supplement Excel or the erratum text directly: ahajournals.org blocks automated downloads, and the erratum is not open access. The HbA1c fix rests on two things: preventr 0.12.1/0.12.2, which cites the erratum and the AHA FAQ, and our own term-by-term check that the only change is the documented HbA1c swap. The SBP upper limit of 200, the eGFR range of 15-140 and the HbA1c floor of 4.5 come from the authors' code or preventr, as noted above. We could not read them on the AHA calculator page, which blocks automated access.
