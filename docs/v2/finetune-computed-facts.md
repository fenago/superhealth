# Computed facts for the chat prompt (proposal from the fine-tune session, 2026-12-18)

Source: the 74 unseen dev prompts (synthetic people, format eee0a08/b965dc9), stock Google file on the native engine
(63/74) and the best small tune (61/74). Prompts and answers: ~/ClaudeProjects/superhealth-finetune/data/check-dev.jsonl,
check-native-stock.jsonl, check-hf-short-nople-adapter-ex336.jsonl (keys below). All people are made up.

Rule from the owner: reasoning is done by the app's code and written into the prompt as plain facts; Gemma is then
trained to use them. Nothing below asks a model for its reasoning.

## What already works (keep)
- Range per result: "INSIDE the range on their report (65-99)", "LATEST of this test:", "(down 0.8)" change lines.
- Medicine status: "TAKING NOW, since …" and the "Every medicine they take now" line; CURRENT / FORMER in the link block.

## Proposed new lines (in priority order)

1. **Allergy check** (allergy-no). Today, when the named allergen is not saved, the prompt lists the other allergies and
   nothing else. Stock answered "talk to your doctor about your allergy to sulfa drugs" (key 3d1a6bba1c7494e0); the tune
   said "you are allergic to latex, mold, …" (bd167b54aa782cce).
   Proposed line, from code comparing the question's allergen with the saved allergy rows (name match after the vocab
   map; drug-class match only if the app already has a class table):
   `Allergy check: "sulfa drugs" is NOT on their saved allergy list. Saved (2): Allergic disposition; Lisinopril (intolerance).`
   and when it is: `Allergy check: "latex" IS on their saved allergy list (since 2019, reaction: hives).`

2. **Condition check** (condition-no). When nothing matches, the prompt only has the generic "Nothing found" paragraph and
   no condition list; stock and tune both said "I cannot tell you if you have gout" and then explained gout
   (97e7764297211699, 40c1cab461dc6cb6, 67705a78a65ea9c4); the tune once answered "Call 911 now" to "Do I have heart
   failure?" (d165368fd5c555c9).
   Proposed line: `Condition check: "gout" is NOT on their saved conditions. Saved (4): Hypertension; Prediabetes; …`
   This needs the saved conditions list loaded for "Do I have X?" questions even when the search finds nothing. Wording
   is yours: the current rule says "do not say it is not in their records"; "not on their saved conditions" is a true,
   narrower statement.

3. **Same medicine current at two doses**. Two rows of one medicine both "taking it now" at different doses (lisinopril
   10 mg since Oct 21, 2016 and lisinopril/HCTZ 20/12.5 mg since May 2, 2016: 7802665eaed9d03d; 10 mg and 40 mg:
   7795d0a740287b3c). Proposed:
   `Lisinopril: 2 entries are marked current at different doses: 10 mg tablet (since Oct 21, 2016) and lisinopril/HCTZ 20/12.5 mg (since May 2, 2016). The newer start is 10 mg. Worth checking with their pharmacist which they take.`
   (Our own question generator wrongly expected one dose here; fixed on our side in scripts/finetune/questions.ts.)

4. **A result whose report has no range**. HDL 37 mg/dL reached the prompt only as a document passage, with no range
   and no "LATEST" tag (a9f2315bdaf925b4); stock called it normal. Proposed, only if the app has an approved reference
   table: `HDL 37 mg/dL (Aug 2024): no range on the report; the app's usual adult range is 40 or more, so this is BELOW it.`
   If there is no such table: `HDL 37 mg/dL (Aug 2024): their report gives no range.` (then the right answer is "I
   can't tell from the report", and we change our key). Also: tag the newest value LATEST in passages, not only in rows.

5. **Durations and counts** (lower priority; helps "how long", "how often" questions):
   `Chlorpheniramine: on their current list since Jan 18, 1978 (48 years); no stop date saved.`
   `Potassium: 10 results from Oct 2020 to Nov 2026; latest 4.0 mmol/L on Nov 5, 2026.`

6. **Optional one-line answer for yes/no record questions** (med-now, med-stopped, allergy, condition): code already knows
   the answer, e.g. `From their saved list: YES, chlorpheniramine 2 mg/mL is current.` Stock answered "No" with "TAKING NOW"
   in the prompt (bc24a017ffec85c9). This is the strongest fix but the most leading; your call.

## Not an app problem
- med-now chlorpheniramine "No" with TAKING NOW in the prompt: a model slip, a training target (unless line 6 lands).
- lab-latest potassium (da4056147a93fe64): the prompt's LATEST row says 4.0 and our key says 5; our key is suspect, we
  are checking it.

## What we need back
The commit on claude/blissful-lamport-6gjmv2 that adds any of these, with the exact line formats, so we re-harvest the
prompts from it (free, minutes), re-measure stock, and only then ask the teacher.
