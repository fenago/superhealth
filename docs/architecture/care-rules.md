# Care rules: what is due, and why

Status: built December 15, 2026. NEEDS CLINICIAN REVIEW before launch. Promises: **Labs** (blood, urine and home tests) and
**Doctor** (visits and imaging). Consumed by the next steps engine ([next-steps-engine.md](next-steps-engine.md) §2d).

## In plain words

Given what we know about a person (age, sex, conditions, medicines, smoking, family history, past tests and lab numbers),
the app lists which tests and visits are due, why they fit this person, what each one tells you, and the cheapest way to
get it without insurance. Doing a test also fills missing facts in the person's health graph ("feed the beast"), so a test
that completes a score such as PREVENT ranks higher among rules of the same clinical priority.

The rules are fixed, sourced data a clinician can read line by line. Never AI, never a diagnosis.

## Files

| File | What it holds |
|---|---|
| `src/data/care-rules.ts` | The 55 rules, the scores they unlock (`SCORES`), test education (`TEST_EDU`), no-insurance cost notes (`COST_NOTES`), reason phrases (`reasonText`), word lists for conditions and medicine classes. Pure data. |
| `src/lib/care-rules.ts` | The pure evaluator: `evaluate(person, today)`, the engine entry `dueRules(f, today)`, `oneDraw`, `cashOptions`, `scoreReadiness`, `forPublicSurfaces`, `worthKnowing`. No React Native, no network. |
| `scripts/care-rules-selftest.ts` | Data integrity (every id points at a real test, every rule sourced, educated and in 3 languages) and about 30 synthetic people across the life course, all without insurance. `bun scripts/care-rules-selftest.ts` |

## A rule

```ts
{
  id, kind, priority,              // kind: screening | monitoring-condition | monitoring-medicine | risk-input | baseline | optional | genetic
  who: { minAge, maxAge, minAgeBySex, sex, conditionsAny, conditionsNone, medsAny, smoker, pregnant,
         postmenopausal, familyAny, riskAny, bmiMin, factRange, noneOnFile },
  orWho?: Who[],                   // also fits when any of these fits (FH: LDL 190+ OR early heart disease in family)
  tests: [{ key, name, how, catalog, labTest, labcorp, homeTest, intervalMonths | once, doneBy, gap, edu, cost }],
  afterStart?: { med, dueWeeksMin, dueWeeksMax },   // check N weeks after starting a medicine
  intervalBy?: { fact, atOrAbove, months, elseMonths }, // A1c: 3 months above goal, 6 at goal
  feeds, unlocks, sources: [{ org, title, year, grade, url }],
  sensitive?, onRequest?, requestOnly?, review?, reviewNote?,
  why: { en, es, ht },
}
```

- **Tests point at real things**: `catalog` = `lab-catalog.ts` ids, `labTest` = `lab-tests.ts` (Jason Health, Quest,
  Labcorp cash prices), `labcorp` = `labcorp-ondemand.json` slugs, `homeTest` = `home-tests.ts`. A lab part the
  Jason/Quest list cannot sell is flagged in `gap` (UACR, Lp(a), hepatitis C, INR, lithium level, FH, pharmacogenomics).
- **Any option satisfies a rule**: colon screening is FIT yearly OR stool DNA every 3 years OR colonoscopy every 10.
  The most up-to-date option wins.
- **Done** comes from `lastDone[test.key]`, `lastDone[rule.id]`, or the dates of all `doneBy` facts (a panel is as old as
  its oldest required part).

## Keys (aligned with the engine)

`feeds`, `doneBy` and score inputs use the engine's `labKeyOf` keys: the `ranges.ts` range key when there is one
(`a1c, glu, ldl, chol, tg, hdl, egfr, tsh, vitd, b12, k, na, hgb`), else the `lab-catalog.ts` id
(`u-urine-albumin-creatinine-ratio`, `alt`, `ast`, `platelets`, `lipoprotein-a`, `hepatitis-c-antibody`…). Vitals are
`sbp`, `dbp`, `bmi`. Visits and imaging use their own keys (`colorectal_screen`, `mammogram`, `retina_exam`…).
Two lab facts have no catalog id yet: `lithium-level`, `tb-igra`. Scores: `prevent-10y`, `fib4`, `kfre`, `cac-risk`.

## Statuses

| Status | Meaning |
|---|---|
| `overdue` | Done before, and the next date has passed. Or a post-start check whose window has passed. |
| `due` | Never done (or no date known), or due today, or inside a post-start window. |
| `soon` | Next date within 60 days, or a post-start window that has not opened yet. |
| `ok` | Done and not due for more than 60 days. Listed after everything else. |
| `worth-knowing` | Genetic tests and talk-first choices (PSA, grade C). Never "due", never in notifications or on Home. |

`dueRules` adds `not-applicable` when asked (`includeNotApplicable`).

**Order**: actionable before `worth-knowing` before `ok`; then clinical `priority` (1 medicine safety … 5 nice to have);
then data value (`missingFacts` + 2 × scores it completes); then overdue before due before soon.

**Minors**: under 18 gets nothing from this module (`minor: true`). Kids' care stays with the well-child picks in
`src/lib/insights.ts`. **Unknown age**: no age-based rules. **Unknown BMI** for "overweight": the rule is kept and marked
`unsure: ['bmi']`, so the app asks for weight and height (which itself feeds PREVENT).

## What each item carries

`rule`, `status`, `promise` (Labs or Doctor), `via` (the test option), `lastDate`, `nextDate`, `feeds`, `unlocks`,
`missingFacts`, `completes`, `unsure`, `sensitive`, `reasons` (age, condition, medicine, family, score, nothing on file,
asked: render with `reasonText(r, lang)`), `edu` (`what`, `tells`, `prep` in en/es/ht), `cash` (cheapest cash offer per
orderable part, Jason Health first on a tie; Labcorp OnDemand for parts Jason/Quest don't sell), `costNote` (free or
low-cost place to go for visits and imaging: health centers, CDC breast and cervical program, Medicare at 65, free HIV
testing; never an invented price).

`oneDraw(items)` merges every due lab item into one blood draw (catalog ids, Jason/Quest tests, Labcorp slugs, the facts it
fills, the gaps). Sensitive items are left out unless asked.

## Privacy

`sensitive: true` on HIV, hepatitis B and C, syphilis, chlamydia and gonorrhea, pregnancy tests, lithium (implies a mental
health condition) and every genetic rule. `forPublicSurfaces(items)` drops them and every `worth-knowing` item: use it for
Home and notifications. Same rule as `lab-catalog.ts` and `src/lib/sensitive.ts`.

## Life course covered (selftest personas, no insurance)

| Who | Due (abridged) |
|---|---|
| 25, man or woman, nothing on file | baseline panel (CBC, CMP, lipids, A1c: "baseline, not a USPSTF rule"), HIV once, hepatitis C once, blood pressure every 3 years; women: Pap from 21 |
| 23, woman, sexually active | chlamydia and gonorrhea yearly, Pap |
| 30, woman | HPV or Pap (30-65), baseline, HIV, hepatitis C |
| 40 | cholesterol (USPSTF statin risk), PREVENT inputs (eGFR, A1c, UACR), yearly blood pressure, Lp(a) once; diabetes screen with BMI 25+; women: mammogram every 2 years |
| 45 | colon screening starts (FIT, stool DNA or colonoscopy) |
| 50-55 | colon (A), mammogram, cervical, cholesterol, PREVENT inputs, diabetes screen; PSA talk at 55-69 (worth knowing) |
| Diabetes, any adult age | A1c every 3 or 6 months, kidney (eGFR + UACR) yearly, eye exam yearly, foot exam yearly, cholesterol yearly, FIB-4 liver labs, PREVENT inputs from 30; calcium score when PREVENT is borderline or intermediate |
| 65+ | bone density (women), AAA ultrasound once (men 65-75 who ever smoked), mammogram to 74, colon to 75 |
| Smokers 50-80, 20 pack-years | low-dose lung CT yearly |
| Medicines | ACE/ARB or diuretic: potassium and kidney yearly; ACE/ARB also 1-4 weeks after starting; spironolactone: potassium every 4 months and 1-2 weeks after starting; metformin: B12 every 2 years, eGFR yearly; statin: lipids 4-12 weeks after starting, then yearly; levothyroxine: TSH yearly and 6-8 weeks after a dose change; warfarin: INR monthly; lithium: level, TSH, kidney every 6 months; amiodarone: TSH and liver every 6 months |
| Genetic (worth knowing) | BRCA family-history questions; FH gene test (LDL 190+ or early heart disease in family); pharmacogenomics (clopidogrel, warfarin, statin); carrier screening when planning or pregnant; a genetic panel only when asked |

## Rules and sources

55 rules: screening 22, monitoring-medicine 13, monitoring-condition 9, genetic 5, risk-input 4, baseline 1, optional 1.
31 are marked `review: true`.

| Rule | Kind | Priority | Source | Sensitive | Review |
|---|---|---|---|---|---|
| `diabetes-screen` | screening | 3 | USPSTF 2021 (B) |  | yes |
| `lipids-statin-risk` | screening | 3 | USPSTF 2022 (B); ACC/AHA 2026 |  | yes |
| `bp-screen-40` | screening | 3 | USPSTF 2021 (A) |  |  |
| `bp-screen-18` | screening | 4 | USPSTF 2021 (A) |  |  |
| `colorectal-45` | screening | 2 | USPSTF 2021 (B) |  |  |
| `colorectal-50` | screening | 2 | USPSTF 2021 (A) |  |  |
| `colorectal-family` | screening | 2 | US Multi-Society Task Force 2017 |  | yes |
| `cervical-21` | screening | 2 | USPSTF 2018 (A) |  |  |
| `cervical-30` | screening | 2 | USPSTF 2018 (A) |  |  |
| `breast-40` | screening | 2 | USPSTF 2024 (B) |  |  |
| `lung-ldct` | screening | 2 | USPSTF 2021 (B) |  |  |
| `osteoporosis-65` | screening | 3 | USPSTF 2025 (B) |  | yes |
| `osteoporosis-postmeno` | screening | 3 | USPSTF 2025 (B) |  | yes |
| `aaa-men` | screening | 2 | USPSTF 2019 (B) |  |  |
| `hep-c-once` | screening | 3 | USPSTF 2020 (B) | yes |  |
| `hep-b-risk` | screening | 3 | USPSTF 2020 (B) | yes | yes |
| `hiv-once` | screening | 3 | USPSTF 2019 (A) | yes |  |
| `hiv-risk-yearly` | screening | 3 | USPSTF 2019 (A) | yes | yes |
| `syphilis-risk` | screening | 3 | USPSTF 2022 (A) | yes | yes |
| `chlamydia-gonorrhea` | screening | 3 | USPSTF 2021 (B) | yes |  |
| `latent-tb-risk` | screening | 4 | USPSTF 2023 (B) |  | yes |
| `pregnancy-infections` | screening | 1 | USPSTF 2019 (A) HIV, 2019 (A) hepatitis B, 2025 (A) syphilis | yes | yes |
| `prevent-inputs` | risk-input | 3 | ACC/AHA 2026; AHA PREVENT 2024 |  | yes |
| `weight-height` | risk-input | 4 | AHA PREVENT 2024 |  |  |
| `lpa-once` | risk-input | 4 | ACC/AHA 2026; NLA 2024 |  |  |
| `cac-borderline` | risk-input | 3 | ACC/AHA 2026 (Level 1) |  | yes |
| `dm-a1c` | monitoring-condition | 2 | ADA 2026 §6 |  |  |
| `dm-kidney` | monitoring-condition | 2 | ADA 2026 §11 |  |  |
| `dm-lipids` | monitoring-condition | 3 | ADA 2026 §10 |  | yes |
| `dm-eye` | monitoring-condition | 2 | ADA 2026 §12 |  |  |
| `dm-foot` | monitoring-condition | 3 | ADA 2026 §12 |  |  |
| `dm-liver-fib4` | monitoring-condition | 4 | ADA 2026 §4 |  | yes |
| `ckd-monitor` | monitoring-condition | 2 | KDIGO 2024 |  | yes |
| `htn-labs` | monitoring-condition | 3 | AHA/ACC 2025 |  | yes |
| `htn-uacr` | monitoring-condition | 3 | AHA/ACC 2025; KDIGO 2024 |  | yes |
| `acearb-start` | monitoring-medicine | 1 | AHA/ACC 2025; KDIGO 2024; FDA label |  | yes |
| `acearb-yearly` | monitoring-medicine | 2 | FDA labels; KDIGO 2024 |  | yes |
| `mra-potassium` | monitoring-medicine | 1 | FDA label; AHA/ACC/HFSA 2022 |  | yes |
| `mra-start` | monitoring-medicine | 1 | FDA label |  |  |
| `metformin-b12` | monitoring-medicine | 3 | ADA 2026 §9; FDA label |  | yes |
| `metformin-kidney` | monitoring-medicine | 2 | FDA label |  |  |
| `statin-start` | monitoring-medicine | 2 | AHA/ACC 2018; ADA 2026 §10 |  |  |
| `statin-yearly` | monitoring-medicine | 3 | AHA/ACC 2018; ADA 2026 §10 |  | yes |
| `levothyroxine-tsh` | monitoring-medicine | 2 | ATA 2014; FDA label |  |  |
| `levothyroxine-change` | monitoring-medicine | 2 | ATA 2014 |  |  |
| `warfarin-inr` | monitoring-medicine | 1 | FDA label; CHEST 2012 |  | yes |
| `lithium-monitor` | monitoring-medicine | 1 | FDA label; NICE CG185 | yes | yes |
| `amiodarone-monitor` | monitoring-medicine | 2 | FDA label |  | yes |
| `baseline-panel` | baseline | 5 | none: baseline, not a USPSTF rule |  | yes |
| `brca-risk-tool` | genetic | 4 | USPSTF 2019 (B) | yes |  |
| `genetic-panel-request` | genetic | 5 | none: person asks | yes | yes |
| `fh-genetic` | genetic | 4 | JACC expert panel 2018; ACC/AHA 2026 | yes | yes |
| `pgx-optional` | genetic | 5 | FDA Table of Pharmacogenetic Associations | yes | yes |
| `carrier-screening` | genetic | 4 | ACOG Committee Opinion 691 (2017) | yes | yes |
| `psa-talk` | optional | 5 | USPSTF 2018 (C) |  | yes |

Every URL is in the rule. Checked on 2026-12-15: all USPSTF pages load; every DOI resolves to the cited title (Crossref);
the ADA 2026 Standards (Diabetes Care 49, Suppl 1) and the 2026 ACC/AHA dyslipidemia guideline (JACC, March 13, 2026)
were confirmed by search. Each rule's `reviewNote` says what to check.

## Open questions for a clinician

1. **Baseline panel**: should the app offer CBC + CMP + lipids + A1c to adults with nothing on file at all? It is honest
   ("baseline, not a USPSTF rule"), but USPSTF does not recommend a routine CBC or CMP.
2. **HIV at 15-17**: USPSTF starts at 15; the app gives no adult screenings under 18. Keep it that way?
3. **PREVENT age**: the 2026 guideline uses PREVENT from 30; the rule starts at 40 (USPSTF statin age), and at 30 only
   with diabetes. Start everyone at 30?
4. **Intervals the sources leave open**: lipids every 5 years; diabetes screen every 3; bone density every 2; hepatitis B,
   syphilis, HIV-with-risk and TB repeats; BMP yearly with hypertension or ACE/ARB; spironolactone potassium every 4
   months; warfarin INR monthly (the person's clinic schedule should win); B12 every 2 years on metformin.
5. **A1c goal**: 7% is the default "at goal" line for the 3- vs 6-month interval. Older or frail people often have a
   higher goal. Should the person's own goal (if we learn it) override?
6. **Asian American adults**: USPSTF and ADA suggest diabetes screening at BMI 23+. The app has no ancestry field.
   Add one (optional), or screen at 23 for everyone who chooses to share it?
7. **Hepatitis B**: USPSTF screens people at increased risk; CDC (2023) says test all adults once. Which to follow?
8. **CKD stage**: KDIGO checks more often at lower eGFR or higher albuminuria. Should the interval use the last eGFR and
   UACR (as A1c does)?
9. **Lp(a)**: the 2026 guideline says measure once in every adult, so it is a due item (low priority, rides along with
   another draw), not "worth knowing". Agree?
10. **Genetic tests**: FH (LDL 190+ or early heart disease in family), pharmacogenomics (clopidogrel, warfarin, statin),
    carrier screening (planning or pregnant) are shown as "worth knowing", always with "talk to a genetic counselor or
    doctor". Right triggers? Should FH also require high LDL when only the family history is known?
11. **Pregnancy tests** are on a 9-month clock; they should be "once per pregnancy, at the first visit". Needs a
    pregnancy start date in the profile.
12. **Diuretic starts**: only an ACE inhibitor or ARB start date triggers the 1-4 week potassium check. Add thiazide and
    loop diuretics?
13. **Spanish and Haitian Creole** text is a draft by the team and needs a fluent reviewer (plain-language-writer).

## How the engine uses it

```ts
import { dueRules, forPublicSurfaces } from '@/lib/care-rules';
const due = dueRules(stepFacts, todayLocal()); // DueRule[]: rule, state, lastDone, dueOn, via, missing, completes, reasons, edu, cash, costNote, sensitive
```

Differences from the architect's sketch in next-steps-engine.md §2d, on purpose:
- `who` is data, not a function, so a clinician can review it and the selftest can check it.
- The interval lives on each test option (`intervalMonths` or `once`), because one rule can be met several ways.
- `promise` is derived from the test (lab or home: Labs; visit or imaging: Doctor), and `orderable` is `labTest`.
- States add `worth-knowing` for genetic and talk-first items.
- `StepFactsLike` reads only the fields listed in the code; extra optional fields (`family`, `risks`, `packYears`,
  `quitYearsAgo`, `pregnant`, `postmenopausal`, `requested`, `lastDone`, `scores`) light up more rules when `facts.ts`
  starts filling them. `scores['prevent-10y']` (percent) drives the calcium score rule.

## Adding a rule

1. Add it to `CARE_RULES` with a source URL you opened, grade and year. Unsure about an interval → `review: true` and a
   `reviewNote`.
2. Point tests at real ids. If Jason/Quest can't sell it, say so in `gap`; for a visit or imaging test, set `cost`.
3. Add a `TEST_EDU` entry (or reuse one with `edu`), and `why` in en, es and ht.
4. Add a persona to the selftest and run `bun scripts/care-rules-selftest.ts`, `npx tsc --noEmit`, and eslint.

## Possible side effects: when a pair is asked about (src/lib/health-graph/learn-facts.ts, med-start.ts)

The on-phone model ranks "ask your doctor or pharmacist if it could be related" pairs; two fixed rules decide what it may
ask. **NEEDS CLINICIAN REVIEW.**

- A medicine and a symptom are asked about once, however many records each has (its best-scoring pair).
- A symptom that clearly began before the medicine is left out, only when the source's own words state the medicine's
  start (a new dose or a restart with its own date is a start too). A fill, written, import or added date rules nothing
  out. Month or year only: left out only when it is earlier at that precision. The same symptom recorded again after the
  start still counts, by that later record.

Test: `bun scripts/pg-learn-selftest.ts` (section 16).

## Family history → earlier screenings (src/lib/family-screening.ts)

Pure rules over the family part of the graph (`conditions` rows with category `family_history`: relative, side,
onset age). Each step says whose history and what to ask ("Because of your dad's colon cancer at 52, ask your doctor
about starting colon screening ... at 42"), never a diagnosis, in English, Spanish and Haitian Creole, with sources:
colon (USMSTF 2017: first-degree relative under 60 or two relatives → colonoscopy every 5 years from 40 or 10 years
before the youngest diagnosis), breast (ACR 2023 / USPSTF 2024), BRCA and Lynch counseling (USPSTF 2019, NCCN,
Amsterdam II; **sensitive**: never in notifications or on Home, AI only with the person's consent), prostate (ACS),
diabetes (ADA 2026), early heart disease (ACC/AHA 2018, Lp(a) per NLA 2024), AAA (SVS 2018). `familyFlags` feeds the
`FamilyFlag[]` these care rules take. A learned prior from license-filtered Hetionet (`src/data/family-kg.ts`,
built by `training/family-kg/plausibility.py`, CC0/CC BY only) only adds "tell your doctor about it" for a family
condition no rule names; it is never quoted as a fact or used in a reason. The AI reaches it through the
`family_screenings` tool on the `prevention` skill. Test: `bun scripts/family-screening-selftest.ts` (88 checks).
