# Graph coverage: personal data outside the graph

Rule (AGENTS.md): **all personal data goes into the graph.** Every input is saved as a row of a table the
graph is built from, and kv / AsyncStorage holds only settings and screen state. This page lists where that
is not true yet (December 2026), ranked by what the person loses, and the plan to close each gap.

Guard: `bun scripts/graph-coverage-selftest.ts` (add `--list` to see every write site and its key). It finds
every kv write in `src/` (`.setItem`, SecureStore, `appendToList`, `multiSet`, `INSERT INTO kv`), works out the
key, and fails on a key that is not classified. It also checks that every table the graph reads exists in
`repo/schema.ts`, and that every table made in `src/lib` is either read by the graph or listed with a reason.
When a gap below is closed, delete its entry from `KEYS` / `TABLES` in the test (the test prints a note for
allowlist entries with no write left).

## What the graph reads today

- **Record tables** (`POINT_SOURCES`, `src/lib/graph/points.ts`, turned into records by
  `src/lib/health-graph/records.ts`): people, conditions, allergies, medications, med_prices, prescriptions,
  care_contacts, contact_events, visit_summaries, lab_reports, lab_results, vitals, vaccines, procedures,
  coverages, bills, care_orders, documents, facts, loose_facts, chat_summaries.
- **Side tables** (`graph/store.ts` `loadSnapshot`): provenance, graph_links.
- **Series**: `entries` (all of them; one series point per kind for the walk, readings and monthly averages in pg_*) and `symptom_days` (Triggers checklist).
  `entries` is filled by `db.ts` `logInfo`: any kv write to `hsl-doses-<pid>-<day>`,
  `hsl-mood|nights|hearing|vision|journal-<pid>`, `hsl-checkins`, `hsl-readings`, `hsl-wins`, `hsl-refills`
  becomes rows. So those keys are in the graph, but the last four are pinned to person `me` (see G8, G9, G2).

## Fixed (2026-12-15)

- **G1 body basics:** every save also writes Height/Weight/Waist/BMI vitals and lifestyle facts (`bodyRecords`, `syncBodyOnce`). The kv blob stays as the form's copy.
- **G3 typed lab results:** `addLabEntries` writes `lab_results` (test_key = range key) for all 13 tests; `loadLabHistory` reads them back; the old list is copied once. kv only on web.
- **G8 check-ins:** `hsl-checkins-<pid>` for family members (db.ts logs them under that person); "me" keeps the old key.
- **G9 readings:** `loadReadings(person)` reads that person's vitals; snaps save vitals rows; the meter no longer saves twice; the old phone-wide list is copied into "me" once, then removed. kv only on web.

- **All other gaps (G2, G4–G7, G10–G21, T1–T4), same day:** refills → prescriptions (`src/lib/refills.ts`); lab-day plan → care_orders + contact_events (`lab-plan.ts`, closed by a matching report); visit summaries → visit_summaries (`visit-store.ts`); visit questions → facts; last triage → loose_facts + contact_events; stroke checks → contact_events/loose_facts; emergency card → loose_facts, coverages, care_contacts; needs, step goal, high deductible → facts; ZIP → people.zip; none answers → answered_none; steps and steadiness → vitals; skin spots → conditions; receipt prices → med_prices; dose times and none answers read by the graph builder; pulse and pharmacy read their records. Every move copies existing data once (flag `hsl-*-graph`). `scripts/graph-coverage-selftest.ts`: **0 known gaps**. The table below is kept as the record of what was moved.

## The gaps, ranked by value to the person

"Loses" says what the heart score (PREVENT inputs, `docs/architecture/prevent.md`), the next-step offers
(`next-steps-engine.md`) and AI answers cannot see today.

| # | Key / table | Where | What | Per person? | Loses | Should become | Migration (one time, on upgrade) |
|---|---|---|---|---|---|---|---|
| G3 | `hsl-lab-history`, `hsl-lab-history-<pid>` | `src/data/ranges.ts:204` (`addLabEntries`, Lab tests tool `tools/lab-tests.tsx:154`) | Typed lab results, 13 tests | yes | Only a1c, glu, ldl, tg, hdl, egfr, vitd also reach `lab_results` (via the form). **Total cholesterol** (a PREVENT input), TSH, B12, K, Na, Hgb live only here: heart score, lab trends, "is my TSH OK?" and lab re-test offers miss them | `lab_results` (test_key, value, unit, observed_on from `t`, source `typed`) | Copy every entry not already in `lab_results` (same test_key + day + value); then the screen reads `lab_results` |
| G9 | `hsl-readings` | `src/lib/readings.ts:18` (meter tool) | BP and sugar readings | **no** (always `me`) | A family member's BP lands in **my** series (wrong person); every reading is counted twice (it is also a `vitals` row via `saveReading`), so trends and the SBP the heart score picks can double | `vitals` only (already written); drop the list | For each `entries` row of `src_key='hsl-readings'` with no matching `vitals` row (same measured_at), add one for `me`; then delete the entries rows and stop writing the key |
| G1 | `hsl-body-<pid>` | `src/lib/body-basics.ts:170` | Height, weight, waist, smoking, drinking, active days | yes | Records are written too (`writeBodyRecords`), but screens read the blob, so an edit made in the record is not seen. BMI and smoking are PREVENT inputs | `vitals` (height, weight, waist) and `loose_facts` (lifestyle tags) as the only copy | `syncBodyOnce` already copies; then read from records and delete the blob. **In progress (main).** |
| G8 | `hsl-checkins` | `tools/checkin.tsx:50` | Evening mood, energy, pain, note | **no** (`me`) | A caregiver's check-in for mom is filed under the caregiver; pain trend and "how have I been?" answers wrong | `entries` with the real person: key `hsl-checkins-<pid>` added to `logInfo` | Existing rows stay on `me` (who they were for was never saved); new check-ins use the per-person key |
| G2 | `hsl-refills` | `tools/refills.tsx:44`, `tools/pill-scan.tsx:346` | Medicine, pill count, per day, fill date | **no** (`me`) | Refill offers and "runs out in N days" use the blob, not the medicine; the refill is not linked to the medicine or pharmacy in the graph; other people's refills go to `me` | `prescriptions` (medication_id, last_filled_on, days_supply = count / perDay, next_fill_on) | Match each refill to a `medications` row by name (`parseMed`), else add the medicine; write the prescription; reminders keep their ids |
| G4 | `hsl-lab-visit` | `src/lib/lab-day-run.ts:79` | Lab-day plan: tests, lab, date, fasting | no | The "ordered, then result" loop (`next-steps-engine.md` line 115) cannot close: the graph never sees the planned draw, so the result is not linked to it and the offer keeps showing | `care_orders` kind `lab` (what = tests, to_contact = the lab, due_by = date, state `open`), fasting as a note | Copy the one saved plan if its date is today or later |
| G5 | `hsl-visits` | `tools/visit.tsx:124` | Doctor-visit summaries (reason, diagnosis, medicine changes, follow-ups, warning signs) | no | Facts and a document are written, but the structured summary (follow-up dates, warning signs) is only here; nudges read it (`proactive.ts`) | `visit_summaries` + a `contact_events` visit row | Copy each of the up to 20 saved summaries to `visit_summaries` (summary = plain, follow_up, found = diagnosis) for the active person at copy time (`me` if unknown) |
| T1 | table `med_doses` | `src/lib/dose-times.ts` | When each medicine is taken (times, as needed) | yes | "When do I take X?", missed-dose context and the dose series cannot say what was planned | Props on the medicine point (read `med_doses` in `points.ts` `medications.more` and `records.ts` props) | None: the table already has the data |
| T2 | tables `record_none`, `answered_none` | `src/lib/you.ts`, `repo/extra.ts` | "No known allergies / medicines / conditions" and other "none" answers | yes | Answers cannot say "no known allergies"; offers and check-ins keep asking | Fact points ("No known drug allergies") from these tables in `POINT_SOURCES` | None: read in place |
| G12 | `hsl-needs-v1` | `src/lib/needs.ts:138` | What the person came for (doctor, medicine, labs) | no | Offers cannot rank by the promise the person chose | `facts` kind `goal` with `promise` set (column exists) | Copy for `me` |
| G7 | `hsl-last-triage` | `src/lib/care-loop.ts:36` | Last "where to go" answer: problem and place | no | The graph never learns that the person had a cold and was sent to urgent care; "how did it go?" answers are lost | `loose_facts` (happened_on, "Asked where to go for a cold: urgent care"); the "how did it go" answer as `contact_events` | Copy the one saved answer if under 7 days old |
| G10 | `hsl-ins-under-<pid>` | `src/lib/profile.ts:52,73` | "High deductible or copays" | yes | Cash-price and sliding-fee offers treat the person as fully covered | `facts` kind `insurance` ("High deductible or copays"), read like VA in `va-coverage.ts` | Copy each `1` |
| G11 | `hsl-zip` | `src/lib/onboarding.ts:66` | ZIP code | no | `people.zip` (in the person point's label) is never set; near-me prices and clinics use the blob only | `people.zip` for `me` | Copy if `people.zip` is empty |
| G15 | `hsl-ice-<pid>` | `src/lib/emergency.ts:128` | Emergency card fields the record lacks: implanted devices, insurance text, notes, a doctor typed only here | yes | A pacemaker or insulin pump is invisible to answers and to "is this safe for me?" | Devices → `loose_facts` (or a `procedures` row when dated); insurance → `coverages`; a typed doctor → `care_contacts` | Copy each non-empty field once; the card keeps only name, language, Lock Screen choice |
| G6 | `hsl-visit-questions` | `src/lib/visit-prep.ts:104` | Questions for an upcoming visit, by calendar event | no | Visit prep answers and the visit summary cannot link "what I meant to ask" | `facts` kind `care`, linked to the visit when it is saved | Copy lists whose event is in the future |
| T3 | table `snap_items` | `src/lib/snap-store.ts` | Skin spots and photos, "for my doctor" vitals cards, receipt price snaps | yes | Skin spot changes are not symptoms in the graph; what the person actually paid at the counter never reaches `med_prices` | skin_spot → `conditions` category `symptom` (photos as documents, already); price_snap → `med_prices` (seller, cents, kind `paid`); vitals card stays a view | Copy spots and price snaps; keep the table for the photo timeline |
| T4 | table `steady_checks` | `src/lib/sensor-store.ts` | Steadiness (tremor) checks | yes | Tremor trend absent from answers | `vitals` name `Steadiness` (device series, like Health readings) | Copy rows |
| G14 | `hsl-steplog` | `src/lib/progress.ts:84` | Steps per day beyond Apple's 7 days | no | Activity trend in answers stops at 7 days unless Health is synced into `vitals` | `vitals` name `Steps`, source `healthkit` / `health_connect` (device series) | Copy days not already in `vitals` |
| G13 | `hsl-step-goal` | `tools/steps.tsx:84` | Daily step goal | no | Goals are not part of the person's picture | `facts` kind `goal` | Copy if not 7000 (the default) |
| G16 | `hsl-fast-last-well` | `tools/fast.tsx:140` | Stroke check: time last seen well | no | An emergency is not in the history | `contact_events` kind `er` when 911 was called, else `loose_facts` | None (minutes-long value); write going forward |
| G17 | `hsl-pulse` | `tools/pulse.tsx:80` | Camera pulse history (60) | no | Nothing (each reading is also a `vitals` row); the list is a stale second copy | Screen reads `vitals`; drop the key | Delete after the screen moves |
| G18 | `hsl-pharmacy` | `src/lib/pharmacy.ts:94` | Chosen pharmacy and place | no | Nothing (also saved to `care_contacts`); arrival reads the blob | Arrival reads the `care_contacts` row; keep only the geofence id | Delete after the move |
| G19 | `hsl-start-answered-v1`, `hsl-invite-v1` | `src/lib/onboarding.ts:56`, `components/first-run.tsx:967` | Which start / profile questions were answered (incl. "none") | no | A "none" answer is not a fact (see T2) | "none" → `answered_none`; the rest is UI state (reclassify as setting) | Write `answered_none` for steps answered with no record |
| G20 | `hsl-health-got-v1` | `src/lib/onboarding.ts:216` | Which health-store kinds came in | no | Little; the readings themselves are `vitals` | Reclassify as setting once Health rows carry their source (they do) | None |
| G21 | `hsl-learn-prefs` | `src/lib/learning.ts:25` | What the app may learn about the person | no | Answers cannot explain "why don't you know X?" | Stays a setting; the AI reads it as a setting fact (`skills.ts` `SETTING_FACTS`) | None |

Not gaps (classified in the test): settings and consents, caches of public data (prices, drug classes, lab
words, translations), notification ids, migration flags, screen state, the AI brief cache, and the web build's
stand-ins for SQLite tables (`hsl-profile*`, `hsl-memory-*`, `hsl-you-web-v1`, `hsl-snap-items`, …: web has
no database and no graph). Derived tables (`weekly_reviews`, `graph_vectors`, `field_history`, `conflicts`,
`document_parts`, import progress) are outputs or bookkeeping, not inputs.

## Plan

Each move follows one pattern, the one body basics uses (`syncBodyOnce`):

1. **Write** the new input as a record (with `source` and, for copies, provenance `migrated`).
2. **Copy once** on upgrade: a function `moveX(pid)` guarded by a kv flag `graph-move-<gap>-v1[-<pid>]`,
   idempotent (match before insert), run after the database is ready, in one transaction per person.
3. **Read** from the record in every screen, nudge and offer.
4. **Stop writing** the key; one release later delete it (never before the copy has committed).
5. Remove the key from the test's allowlist.

Phases (each one ships on its own; nothing here needs a schema version bump: every target table exists):

- **Phase 1, wrong person and the heart score:** G1 (in progress), G3, G9, G8. These change numbers the
  person sees today (double readings, missing total cholesterol, another person's BP).
- **Phase 2, the three promises' loops:** G2 refills → prescriptions (Medicine), G4 lab plan → care_orders
  (Labs), G5 visits → visit_summaries (Doctor), T1 dose times, G7 triage. After this, `proactive.ts` and the
  next-steps engine read only records.
- **Phase 3, the profile:** T2, G12, G10, G11, G15, G6. Small copies; most are one value per person.
- **Phase 4, sensors and tidy-up:** T3, T4, G14, G13, G16, then drop the duplicate blobs G17, G18 and
  reclassify G19 to G21 as settings.

Risks: copies of person-less lists (G8, G9, G2, G5) can only be filed under `me`; say so in the change history
rather than guess. Matching refills to medicines by name can miss; unmatched ones become new medicines with
source `migrated` so the person can merge them in "Check these".

Test limits: the scan sees direct writes and the wrappers listed in `DYNAMIC`; a new wrapper whose key is a
parameter fails until it is listed. Files and SQLite tables outside `src/lib` are not scanned.

## Size, growth and backup (2026-12-16)

Measured with `bun scripts/db-growth-bench.ts` (made-up person with a full chart, a watch and daily checks, 13 readings a day):

| Years | Readings | Records | Graph + search | Full graph rebuild (Mac) |
|---|---|---|---|---|
| 0 | 46 | 0.9 MB | 9.3 MB | 0.3 s |
| 1 | 4,791 | 2.9 MB | 12.8 MB | 0.3 s |
| 5 | 23,771 | 10.9 MB | 16.3 MB | 0.4 s |
| 10 | 47,496 | 20.9 MB | 20.6 MB | 0.6 s |

Photos and documents are separate files. **Back up my record** (`backup.ts`, More tab and the first start screen) puts the
database and those files in one file locked with the person's password (SQLCipher); restore checks it, then swaps it in
(`repo/db-swap.ts`) and keeps the previous record until the new one has opened. Rules: `scripts/backup-selftest.ts`.
