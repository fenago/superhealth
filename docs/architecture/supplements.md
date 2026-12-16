# Vitamins and supplements knowledge layer

Status: built December 15, 2026 (mobile engineer). Educational only. **Needs clinician review** before any screen
shows it; Spanish and Haitian Creole are drafts for a native reviewer. Promise: **Labs** (a test offered because of a
supplement or medicine feeds the graph) and **Medicine** (interactions with what the person takes). Part of the
next steps engine ([next-steps-engine.md](next-steps-engine.md)).

## In plain words

The owner asked: "If I have a vitamin, what is it known to address?" plus a vitamins section, and to be proactive:
which vitamins this person may be low in, which test checks it, and what to ask. This layer answers all of it in
code, with sources, and never says "you have" or "take this". Every line ends with "Ask your doctor or pharmacist."

## Files

| File | What it holds |
|---|---|
| `src/data/supplement-facts.ts` | 20 supplements: what each is known to address (evidence strong/good/modest/weak), what it does **not** do, who tends to run low (triggers), the test that checks it (lab-catalog id + ranges key), the NIH ODS upper limit, too-much risks, interactions/cautions, lab-test interference, the owner's own Health Super List row, sources with URLs, and `review` flags. |
| `src/lib/supplements.ts` | Pure evaluator: `supplementInsights(person, today)`, `personTriggers`, `matchSupplement`, `supplementCard` (the "what is it known to address" card), `supplementSection` (the vitamins list). |
| `scripts/supplements-selftest.ts` | Data integrity, matching, six personas and wording checks. `bun scripts/supplements-selftest.ts` |

Supplements covered: vitamin D, B12, folic acid, iron, magnesium, calcium, fish oil, biotin, vitamin C, zinc,
potassium, multivitamin, vitamin K2, creatine, melatonin, turmeric, ashwagandha, St. John's wort, red yeast rice,
berberine.

## The evaluator

```ts
supplementInsights(
  { age, sex, pregnantOrPlanning?, diet?, conditions[], medicines[], supplements[], labs: Record<key,{value,date}>,
    plannedTests?, littleSun?, darkSkin?, bmi? },
  today,
) → SupplementInsight[]   // { supplement, name, kind, why {en,es,ht}, test?, because[], sources[], grade?, rank, sensitive, review? }
```

- **Medicines** map through `src/lib/kb/vocab.ts` (`genericName`, `BRANDS`, `CLASS_WORDS`), so "Glucophage XR",
  "Prilosec", "Coumadin" and "water pill" all match.
- **Supplements** match on whole words ("Vitamin D3 + K2" gives both D and K2; "prenatal" counts as folic acid and a
  multivitamin).
- **Labs** accept a lab-catalog id (`vitamin-b12`) or a ranges key (`b12`). Ranges come from `lab-catalog.ts`
  (`catalogRange`), not `ranges.ts`, which loads native storage at runtime. A recent (1 year) level in the usual
  range silences "may be low"; a recent low level makes the line stronger.
- `plannedTests` (lab ids or words like "thyroid") moves a lab-interference line to the very top: "biotin before a
  thyroid test".

### Kinds and ranking (safety first)

| Rank | Kind | Example |
|---|---|---|
| 0 | interaction / caution (high), or lab interference with a planned test | levothyroxine + calcium; warfarin + fish oil; biotin + upcoming TSH |
| 10 | interaction / caution (medium) | melatonin + sleep medicine |
| 20 | lab-interference | biotin and troponin; creatine and eGFR |
| 30 | what-it-does, USPSTF grade A | folic acid 0.4 to 0.8 mg for anyone who could become pregnant |
| 39 to 50 | may-be-low (with a test ranks first; strong triggers before "some") | metformin → B12 test |
| 45 | check-level | takes vitamin D, no level on file |
| 90 | what-it-does | what each thing they take is known to do, and not do |

### Triggers (descriptive, matched against the graph)

Medicines: metformin, acid reducers (PPIs, H2 blockers), loop/thiazide diuretics, potassium-raising blood pressure
medicines, blood thinners, warfarin, thyroid hormone, statins, seizure medicines, steroids, serotonergic medicines,
birth control, HIV medicines, transplant medicines, diabetes medicines, binding antibiotics, bisphosphonates,
digoxin, sedatives. Person: vegan, vegetarian, 65 or older, heavy periods, pregnant or planning, bariatric surgery,
gut absorption conditions, pernicious anemia, kidney disease, kidney stones, liver disease, little sun, darker skin,
BMI 30 or more, heavy drinking.

### Privacy

Lines triggered by pregnancy or pregnancy planning are `sensitive: true` (the request said `sensitive: false`; this
follows the app's rule that pregnancy is private: never on Home, a lock screen or a cloud prompt). The folic acid
line for a woman of childbearing age who has not said she is planning is not sensitive.

## Honesty rules built in

- USPSTF 2022: vitamins, minerals and multivitamins do not have enough proof to prevent heart disease or cancer.
  This is in the "does not" list for vitamin D, folic acid, calcium, vitamin C and multivitamins.
- USPSTF 2021: not enough proof to screen people with no symptoms for low vitamin D. Age, skin and sun triggers add
  "Experts do not agree on testing people who feel fine" and ask the doctor *whether* a test makes sense.
- The owner's ratings are kept word for word (`owner`), including the Skip ratings for biotin and for calcium,
  multivitamins and vitamin E as heart protection.

## Sources

NIH Office of Dietary Supplements fact sheets (vitamin D, B12, folate, iron, magnesium, calcium, omega-3, biotin,
vitamin C, zinc, potassium, multivitamins, vitamin K, exercise/creatine, ashwagandha); NIH NCCIH (melatonin,
turmeric, St. John's wort, red yeast rice, goldenseal); MedlinePlus (berberine); USPSTF (vitamins for CVD and cancer
2022, folic acid 2023 grade A, vitamin D screening 2021, falls 2024, fractures 2018, iron in pregnancy 2024);
Endocrine Society 2024 vitamin D guideline; FDA biotin interference; FDA levothyroxine label; the owner's Health Super
List. URLs are in `SOURCES` in `supplement-facts.ts`.

## Marked for review

- Whole entries: **vitamin C** (glucose sensor and guaiac stool test interference come from device labels and lab
  references, not the ODS sheet), **berberine** (no ODS sheet; MedlinePlus and NCCIH goldenseal).
- Single lines: biotin and hormone tests (PSA, testosterone, estradiol, hCG), turmeric with blood thinners,
  ashwagandha with sedatives.

## Not done here (other owners)

- The skill entry in `src/lib/skills.ts` (AGENTS.md rule) and the skills map: outside this task's files.
- Wiring into the next steps engine (`build.ts`), screens and `src/i18n`: the texts live in the data file until a
  screen uses them.
- `approved-links.ts` still holds its own short SUPPLEMENTS list; a later step can point it at these ids.
