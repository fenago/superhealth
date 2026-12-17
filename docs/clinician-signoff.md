# Clinician sign-off: open clinical questions

These items came out of the clinical safety review of the sensor tools, lab results and coaching. The
MUST and SHOULD fixes are already in the code. The items below are **choices a clinician must confirm
or change** before release. Each one names where it lives, so a change is a small edit.

How to sign off: under each numbered item, write **OK**, or the change you want, plus your initials
and the date.

---

## 1. Stroke check (FAST): arm drift, speech score, eyes-closed self-test

- **Arm drift: 10°** counts as a sign (`DRIFT_DEG`, `src/lib/fast.ts` line 44). The phone measures how
  far it tilts or drops during a 10-second hold (`ARM_SECONDS`, `src/app/(home,you,map,more,ask)/tools/fast.tsx`).
- **Speech: 0.6** word-match score; below it counts as a sign (`SPEECH_MIN`, `src/lib/fast.ts` line 46).
- **Eyes-closed self-test.** The arm test asks the person to close their eyes for 10 seconds. The
  words now say "Have the person hold the phone…" and "If you're alone and feel weak or numb, call 911
  now. Don't do this test" (`armsHow`, `src/i18n/fast.ts`). Is it safe to keep the eyes-closed hold
  at all, for a person who may be having a stroke and could fall?
- Steady and speech results now never reassure: "Still watch the arm yourself", "Still listen: was it
  slurred?" (`armSteady`, `speechOk`).
- **Last known well** (`setNow`, `unknownTime`, `unknownNote`, `noteTime` in `src/i18n/fast.ts`): "They
  were normal just a moment ago" and "Not sure / woke up like this". Please confirm the wording.

## 2. Vitals kit cut-offs (adults only)

`judgeVitals` in `src/lib/vitals-kit.ts`. Format: emergency low / tell low / tell high / emergency high.

| Vital | Emergency low | Tell low | Tell high | Emergency high |
|---|---|---|---|---|
| Pulse (resting, per min) | ≤ 40 | < 50 | > 100 | ≥ 150 |
| Breathing (per min) | ≤ 8 | < 12 | > 20 | ≥ 30 |
| Temperature (°F) | ≤ 95 | < 97 | > 100.3 | ≥ 105 |
| Blood sugar (mg/dL, any time) | ≤ 54 | < 70 | > 180 | ≥ 400 |
| Blood pressure (mmHg) | top < 80 | top < 90 | top ≥ 130 or bottom ≥ 80 | top ≥ 180 or bottom ≥ 120 |

Also confirm:
- **Low blood sugar note** (`lowSugarNote`, `src/i18n/vitals.ts`): half a cup of juice or 4 glucose
  tablets, check again in 15 minutes, 911 if confused, very sleepy or can't swallow. It shows at both
  the "tell" and "emergency" levels.
- **Children and unknown age**: under 18, or no age saved, shows the numbers with no ranges and no
  verdicts, plus `childNote` (baby under 3 months with 100.4 °F / 38 °C or more needs a doctor now).
  Pregnancy and older adults still use adult ranges.
- The emergency card asks people who feel OK to "check again in 5 minutes" (`emergencyNote`).

## 3. Epinephrine auto-injector coach

`src/lib/technique.ts` (`autoInjector`) and `src/i18n/coach.ts` (`ai1`–`ai6`, `mmAi*`).
- **Hold time**: now 10 seconds for every brand (`ai5`: "Some brands say 3 seconds; holding longer is
  OK"). Confirm one 10-second count is right for EpiPen, Auvi-Q, Adrenaclick and generics.
- **Massage step** (`ai6`): "Rub the spot for 10 seconds." Some current leaflets no longer say this.
  Keep or remove?
- **Second dose timing** (`ai6`): "Not better in 5 to 15 minutes? Use a second injector if you have one."
- **Expired pen wording** (`mmAiExpired`: "Carrying one that is expired or cloudy"). Should the app say
  that an expired pen is still better than none in an emergency?
- A fixed red "Call 911 now" button stays on screen on every auto-injector step.

## 4. Insulin pens: hold time by brand, and the safety shot

`src/lib/technique.ts` (`insulinPen`) and `src/i18n/coach.ts` (`ip4`, `ip8`).
- The coach uses **10 seconds for every pen** (`ip8`). Leaflets differ: Novo Nordisk pens about 6 s,
  Lilly KwikPen about 5 s, Sanofi SoloStar 10 s. Keep one safe 10-second count, or go brand by brand?
- **Safety shot** (`ip4`): "dial 2 units". Toujeo SoloStar's leaflet uses a **3-unit** safety test.
  Add a Toujeo-specific line?
- GLP-1 pens (Ozempic, Wegovy, Mounjaro, Zepbound, Victoza, Saxenda, Trulicity…) no longer open the
  insulin coach (`deviceFromText`). Do they need their own coach?

## 5. Eye drops: tear-duct pressure

`ed4` (`src/i18n/coach.ts`), timer 60 s (`src/lib/technique.ts`, `eyeDrops`). The coach says
**1 minute**. Some sources say 2–3 minutes (especially for glaucoma drops). Which one?

## 6. Fasting hours before lab tests

`FASTING_HOURS` in `src/lib/lab-day.ts` (used for the evening reminder and "last food by…").
- **Lipid panel: 9 h.** Some labs say 9–12 h, and many guidelines say a lipid panel often doesn't need
  fasting at all. What should the app say?
- **CMP: 8 h.** Some labs say 12 h.
- The reminder now says: "Take your usual medicines unless you were told not to. On insulin or
  diabetes pills? Ask your doctor what to do." (`nFastBody`, `nFastBodyNamed`, `src/i18n/labday.ts`).

## 7. Skin timeline: retake intervals and the 2-week rule

`src/lib/skin-rules.ts`.
- **Retake every** 3 days (wound, rash), 30 days (mole), 7 days (other) (`RETAKE_DAYS`).
- **No improvement after 2 weeks**: a wound 14+ days old with no "smaller" photo in the last 7 days →
  "Show a doctor soon".
- New "Get care today" rules (S1): spreading redness alone; a fever with any wound or bite; pus with
  pain getting worse; any animal or human bite; a foot wound in someone with diabetes (profile
  condition `c_sugar`, which also includes prediabetes). Confirm, especially whether prediabetes should count.
- A mole that looks **smaller** is now a "size changed" reason to see a doctor, never "healing".

## 8. Weather triggers: statistics and pollen

`src/lib/triggers.ts`.
- A personal link is shown when, after at least **21 logged days** (`MIN_DAYS`), symptom days are
  **1.5×** as likely on trigger days (`MIN_RATIO`) and a one-sided Fisher test gives **p < 0.2**.
- With 5 symptoms × 5 triggers = **25 tests** at p < 0.2, about 5 false links are expected by chance
  for someone with no real pattern. Should the threshold be stricter (for example p < 0.05, or a
  multiple-testing correction)?
- **Pollen threshold**: 50 grains/m³ of any kind (`POLLEN_HIGH`). Heat: feels-like 90 °F (`HEAT_F`).
- New crisis routes: `tip_mood` adds "call or text 988 any time"; `tip_asthma` adds 911 if the
  inhaler isn't helping or lips turn blue; 988 call and text buttons show when low mood is logged on 5
  or more of the last 7 days (`lowMoodDays`). The evening notification is generic.

## 9. Lab critical-value table

`CRITICAL` in `src/lib/lab-urgent.ts`. Any of these (or a lab flag HH, LL, C, CRIT, PANIC or *) marks a
result URGENT: a fixed "Call your doctor today" card with Call doctor and Call 911 buttons on "Your lab
results" and the report screen, and the AI is told to say it first.

| Test (catalog id) | Urgent below | Urgent above |
|---|---|---|
| Potassium (`potassium`) | 2.8 mmol/L | 6.0 mmol/L |
| Sodium (`sodium`) | 120 mmol/L | 160 mmol/L |
| Glucose (`glucose`) | 54 mg/dL | 400 mg/dL |
| Hemoglobin (`hemoglobin`) | 7 g/dL | — |
| Platelets (`platelets`) | 20 ×10³/µL | — |
| INR (`inr`) | — | 5 |
| Calcium (`calcium`) | 6.5 mg/dL | 13 mg/dL |
| Troponin (`troponin`) | — | any value above the lab's range |

Engineer's choices to confirm: the card shows only for results dated in the **last 30 days**
(`recentEnough`, `src/lib/lab-analysis.ts`), so an old critical value doesn't say "call today"; mmol/L
glucose and calcium, g/L hemoglobin and per-µL platelets are converted before comparing.

## 10. Blood type wording

`src/data/blood-types.ts`.
- The "why it matters" line, also used for the AI profile line (`bloodProfileLine`): "if you ever need
  blood, the hospital tests and matches it for you". Confirm the hospital always tests and
  cross-matches first, so the app never suggests a person's own record is enough.
- The Rh pair note now shows only between partners, and only when the Rh-negative partner could be the
  pregnant one (sex not saved counts as "could be"). `pairNone`: "Your doctor still checks Rh early in
  every pregnancy." `pregnancyNeg` adds bleeding, miscarriage, abortion and injury to the belly.

## 11. Face photo sent to a cloud AI

The stroke check's smile photo (`takePhoto`, `src/app/(home,you,map,more,ask)/tools/fast.tsx`) can go to the person's
own cloud AI key (Google or Anthropic) for a droop read, only when they allowed sending health details
(`cloudAllows('health')`). A face photo is **biometric data**. Is that consent enough, or should the
cloud read be removed (phone AI only), or need a separate yes? The skin timeline now uses the same
`cloudAllows('health')` rule for photos.

## 12. Spanish and Haitian Creole: native review of every emergency line

Machine-quality translations written by an engineer. A native-speaking clinician should read every
911, 988 and "get care today" line in:
- `src/i18n/vitals.ts` (`emergencyNote`, `lowSugarNote`, `childNote`, ranges now say "habitual" /
  "abityèl", not "normal")
- `src/i18n/fast.ts` (all of it)
- `src/i18n/coach.ts` (`ai1`–`ai6`)
- `src/i18n/labres.ts` (`urgentTitle`, `urgentBody`)
- `src/i18n/labday.ts` (`nFastBody`, `nFastBodyNamed`)
- `src/i18n/skin.ts` (`urgentTitle`, `urgentBody`, the new `q_*` and `r_*` lines)
- `src/i18n/triggers.ts` (`tip_mood`, `tip_asthma`, `moodCrisis`)
- `src/data/blood-types.ts` (`pregnancyNeg`, `pairRh`, `pairNone`)
- The lab catalog (`src/data/lab-catalog.ts`) is still English only.

---

Sign-off: ______________________ (name, credentials) Date: __________
