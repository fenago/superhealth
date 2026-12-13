# Profile schema: edge cases and gaps

Date: 2026-12-13. Owner: architect. Status: proposal for build 29.

Goal from the owner: the profile is the core of the app. Anything a person says, pastes,
photographs or uploads has a place to go, nothing gets lost, and every fact can say where it came
from.

Read against: `src/lib/repo/schema.ts` at `61186be` (v2 + `ensureLabSchema` with the new lab
report columns + `YOU_DDL`), the in-flight care-team columns in
`.claude/worktrees/agent-a544777044c776fda/src/lib/repo/schema.ts` (`CARE_TEAM_COLS`, not merged
yet), `src/lib/repo/dedupe.ts`, `extra.ts`, `photos.ts`, `forget.ts`, `src/lib/db.ts`, and the
AsyncStorage stores in `src/lib/*.ts`.

Status words: **exists** (the schema handles it), **partial** (some columns, real holes),
**missing**. Priority: **must** = build 29, **later** = after.

---

## 0. Five things that shape every answer below

1. **CHECK constraints are frozen.** SQLite cannot change a CHECK without rebuilding the table,
   and we only allow additive changes. These enums cannot grow:
   `people.relation`, `people.insurance`, `people.sex`, `conditions.category`,
   `allergies.severity`, `care_contacts.kind`, `documents.kind`, `contact_events.kind`,
   `facts.kind`, `med_prices.kind`, `record_none.what`, `lab_reports.file_kind`,
   every `status` (suggested | confirmed | rejected) and every `source`
   (typed | interview | photo | barcode | chat | ai | healthkit | migrated | other).
   Pattern: write the nearest allowed value (usually `other`) in the checked column and the real
   value in a new free TEXT column (`kind_detail`, `role`, `subkind`). Validate enums in
   TypeScript. **No new CHECK constraints on enum columns, in new tables or new columns.**
2. **Provenance today is thin.** `source` is a channel, `source_ref` is an unstructured string
   (`chatId`, `"visit"`, `photo:pill:<time>`, `report:<id>`, `"tell-me-about-you"`). `photoRef()`
   in `ai-learn.ts` makes a string that points at no `documents` row, so a fact read from a pill
   bottle cannot find its photo. When duplicates merge, `dedupe.ts` keeps only the *source kinds*
   of the loser in kv (`prov:<table>:<id>` → `["photo","chat"]`), soft-deletes the loser, and the
   7-day purge then removes it. The loser's `source_ref` and any value that differed are gone.
3. **There is no source store for text.** `documents.file_path` is NOT NULL and `documents.kind`
   has no `email` / `pasted_text` / `pdf` / `prescription` / `eob` / `discharge`. A pasted email
   has nowhere to live except `visit_summaries.raw_text` or a loose fact.
4. **Chat turns are not kept.** `ai-learn.ts` holds the last 16 turns in a queue for a limited time,
   then keeps only `chat_summaries`. A fact that says "from chat X" cannot show the sentence.
5. **Some profile data still lives outside the tables:** blood pressure and sugar readings
   (`hsl-readings`), the saved pharmacy (`hsl-pharmacy`), the emergency card (`hsl-ice-<pid>`),
   household (web), consent (kv). These are not covered by provenance, person delete, or export.

The fix for 2 to 4 is one spine, described in section 1. Everything after it hangs facts on that
spine.

---

## 1. Provenance: every fact links to its source, with confidence and a decision

**Status: partial.** `status` (suggested/confirmed/rejected) exists on most health tables and is
good. Missing: a real link to the source row, the exact quote, confidence, who decided and when,
and more than one source per fact.

### 1a. `documents` becomes the universal source (must)

"Store first, extract second": every paste, share-sheet text, email, PDF, photo, voice note and
finished chat creates a `documents` row *before* any extraction runs. Then nothing is lost even
if extraction fails or is wrong: the raw text stays in `extracted_text`.

```sql
-- ADD COLUMN when missing (ensureSourceSchema)
ALTER TABLE documents ADD COLUMN subkind TEXT;       -- email | pasted_text | pdf | prescription | eob | discharge | referral | visit_notes | voice_note | chat | insurance_card_back | id_card | other
ALTER TABLE documents ADD COLUMN origin TEXT;        -- paste | share_sheet | camera | files | mail | voice | chat | healthkit
ALTER TABLE documents ADD COLUMN title TEXT;         -- email subject, file name, "Pill bottle"
ALTER TABLE documents ADD COLUMN sender_name TEXT;   -- "Maria L., Labcorp Patient Services"
ALTER TABLE documents ADD COLUMN sender_email TEXT;
ALTER TABLE documents ADD COLUMN received_at INTEGER;-- when the email/letter was sent, not when saved
ALTER TABLE documents ADD COLUMN text_hash TEXT;     -- sha256 of normalized text: the same paste twice = one document
ALTER TABLE documents ADD COLUMN page_count INTEGER;
ALTER TABLE documents ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN extract_state TEXT; -- pending | done | failed | skipped
CREATE INDEX IF NOT EXISTS docs_hash ON documents (person_id, text_hash) WHERE text_hash IS NOT NULL AND deleted_at IS NULL;
```

Rules: `kind` gets the nearest allowed value (`other` for email/paste, `lab_report` for a lab
PDF). Text-only documents use `file_path = ''` (NOT NULL cannot be relaxed additively; `photoUri`
already returns null for empty paths). Writers set `text_hash` and look it up first, so pasting the
same Labcorp email twice links to the first document.

### 1b. `provenance` table replaces kv `prov:*` (must)

```sql
CREATE TABLE IF NOT EXISTS provenance (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  entity_table TEXT NOT NULL,          -- 'medications', 'lab_results', 'care_contacts', ...
  entity_id TEXT NOT NULL,
  field TEXT,                          -- null = the whole row; 'phone_ext' = one field
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  chat_id TEXT,                        -- when the source is a chat with no document yet
  quote TEXT,                          -- the exact words/line that produced it (<= 500 chars)
  value_seen TEXT,                     -- the value this source gave (for conflicts, section 2)
  confidence REAL,                     -- 0..1 from the extractor; 1 for typed
  extractor TEXT,                      -- user | device_ai | cloud_ai | parser | healthkit | migration
  decision TEXT NOT NULL DEFAULT 'pending', -- pending | confirmed | declined | superseded (no CHECK)
  decided_at INTEGER,
  source_deleted INTEGER NOT NULL DEFAULT 0, -- 1 when the document was deleted (we still know it existed)
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS prov_entity ON provenance (entity_table, entity_id);
CREATE INDEX IF NOT EXISTS prov_doc ON provenance (document_id) WHERE document_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prov_person ON provenance (person_id, decision);
```

- One row per (fact, source). The same metformin seen in a photo, a chat and typed = one
  `medications` row, three `provenance` rows.
- Row `status` stays the summary that drives hubs and the AI; `provenance.decision` records each
  source's yes/no. "Declined" on a source does not delete a fact another source confirmed.
- The quote is what makes chat provenance survive without storing whole transcripts (see 1c).
- Backfill on first open: for every row with `source_ref`, write one provenance row (parse
  `report:<id>`, `doc:<id>`, chat ids; keep unparseable refs in `quote`). Copy kv `prov:*` into
  rows with `extractor` from the source kind. Keep the kv keys one release for rollback.
- Convention for all new `source_ref` values: `doc:<id>`, `chat:<id>`, `report:<id>`,
  `visit:<id>`, `event:<id>`. `photoRef()` must create a `documents` row and return `doc:<id>`.

### 1c. Chat transcripts (later)

Keeping every chat turn on the phone would make "show me the message" exact, but it is a lot of
sensitive text to hold. Build 29: keep the quote in `provenance` plus `chat_summaries`. Later,
an opt-in `chat_messages (id, person_id, chat_id, role, text, at)` table with its own retention
setting. Rejected for now: storing every turn by default.

---

## 2. Duplicates, conflicts and correction history

**Status: partial.** `dedupe.ts` merges meds, conditions and allergies well, but it fills only
empty fields, so a conflicting value is dropped silently ("10 mg" from the bottle vs "20 mg" typed:
one of them disappears). Losers are soft-deleted then purged, and links to them break. No edit
history anywhere.

Must:

```sql
-- keep merged rows findable, and re-point links
ALTER TABLE medications ADD COLUMN merged_into TEXT;
ALTER TABLE conditions  ADD COLUMN merged_into TEXT;
ALTER TABLE allergies   ADD COLUMN merged_into TEXT;
ALTER TABLE care_contacts ADD COLUMN merged_into TEXT;

CREATE TABLE IF NOT EXISTS field_history (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  entity_table TEXT NOT NULL, entity_id TEXT NOT NULL,
  field TEXT NOT NULL,
  old_value TEXT, new_value TEXT,
  changed_by TEXT NOT NULL,            -- user | merge | extract | import | undo
  provenance_id TEXT,                  -- the source that caused it, when not the user
  changed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fh_entity ON field_history (entity_table, entity_id, changed_at);

CREATE TABLE IF NOT EXISTS conflicts (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  entity_table TEXT NOT NULL, entity_id TEXT NOT NULL, field TEXT NOT NULL,
  current_value TEXT, other_value TEXT,
  other_provenance_id TEXT,
  state TEXT NOT NULL DEFAULT 'open',  -- open | kept_current | took_other | both_true
  resolved_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS conflicts_open ON conflicts (person_id, state);
```

Rules:
- Merge sets `merged_into` on the loser, moves its provenance rows to the winner, and writes a
  `conflicts` row for every field where both had different non-empty values. The "I noticed"
  inbox shows open conflicts ("Bottle says 10 mg, you typed 20 mg. Which is right?").
- `both_true` covers real cases: a dose that changed (old one becomes history, not an error).
- Purge must not hard-delete rows that are `merged_into` targets of live provenance for 30 days.
- Lab results are not deduped by value: two labs, two values, both true (section 10).

---

## 3. Family members and caregivers

**Status: partial.** `person_id` is on every health table with `ON DELETE CASCADE`: good, keep it
mandatory on every new table. Gaps:

| Gap | Proposal | Priority |
|---|---|---|
| `relation` CHECK has no sibling, grandparent, grandchild, client (for a paid caregiver) | `people ADD COLUMN relation_detail TEXT`; write `other` + detail | must |
| Only `birth_year`; pediatric doses and lab ranges need age in months | `people ADD COLUMN birth_date TEXT` (partial ISO, section 18) | must |
| Gender identity and pronouns separate from sex for lab ranges | `people ADD COLUMN gender TEXT, pronouns TEXT` | later |
| Deceased relative (still matters for family history) | `people ADD COLUMN deceased_on TEXT` | later |
| A caregiver outside the household (home aide, adult child in another city) | a `care_contacts` row with `role = 'caregiver'`, plus `can_share INTEGER` | later |
| Data keyed by person outside tables (`hsl-profile-<pid>`, `hsl-memory-<pid>`, `hsl-ice-<pid>`, readings) | move into tables, or include in person delete and export | must (delete path), later (move) |
| One shared pediatrician for three kids = three rows | acceptable for build 29; later `contact_people (contact_id, person_id)` | later |
| A family member's condition is also *my* family history | derive at read time from `people` + `conditions`, never copy | later |

---

## 4. Doctors, organizations and contact methods

**Status: partial, improving.** In flight (`CARE_TEAM_COLS`): `specialty`, `role`, `practice`,
`fax`, `email`, `hours`, `organization`, `department`, `phone_ext`, `related_ref`, review fields.
That covers the Labcorp staff member in one row. Remaining gaps:

| Gap | Proposal | Priority |
|---|---|---|
| Former doctors (moved, retired, switched) | `care_contacts ADD COLUMN active INTEGER NOT NULL DEFAULT 1, ended_on TEXT, end_reason TEXT` | must |
| Several doctors in one specialty | already works via `role`; `is_primary` means "main for this role" (document it) | exists |
| Portal URL vs website | `ADD COLUMN portal_url TEXT` | must |
| `kind` CHECK has no billing office, insurer, imaging center, dentist | write `other`/`clinic`, real type in `role` | must (rule) |
| "Labcorp" typed 6 ways; one organization with many contacts | build 29: normalize `organization` text on write (trim, case-fold, known-alias map). Later: `organizations (id, name, kind, npi, phone, fax, url)` + `care_contacts ADD COLUMN org_id` | must (normalize), later (table) |
| More than one phone (main, billing, after-hours) or email | later: `contact_methods (id, contact_id, kind, value, ext, label, hours, preferred)`. Build 29: one of each in columns, extra ones in `notes` | later |
| `related_ref` holds one link; a rep can touch several reports | use `provenance` (section 1) for every link; keep `related_ref` as "first seen" | must |
| NPI on a person vs on an organization (type 1 vs 2) | `ADD COLUMN npi_type TEXT` | later |

Keep `phone` digits-only plus `phone_ext` separate so tap-to-call can dial `tel:+1555...,,123`.

---

## 5. Insurance, or the lack of it

**Status: missing.** Only `people.insurance` (one enum) and free-text `facts` of kind `insurance`.
No member ID, plan, dates, or card link. Coverage changes often for our users (Medicaid churn,
job change), and uninsured periods matter for prices.

```sql
CREATE TABLE IF NOT EXISTS coverages (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                  -- none | medicaid | medicare | employer | marketplace | chip | va | tricare | discount_card | other
  payer TEXT, plan_name TEXT, plan_type TEXT,  -- HMO | PPO | EPO | HDHP
  member_id TEXT, group_number TEXT,
  rx_bin TEXT, rx_pcn TEXT, rx_group TEXT,
  subscriber_name TEXT, subscriber_relation TEXT,   -- self | spouse | parent
  rank INTEGER NOT NULL DEFAULT 1,     -- 1 primary, 2 secondary
  start_on TEXT, end_on TEXT,          -- partial ISO; open end = current
  member_phone TEXT, deductible_cents INTEGER, oop_max_cents INTEGER,
  card_front_doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  card_back_doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'confirmed', source TEXT NOT NULL DEFAULT 'typed', source_ref TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS cov_person ON coverages (person_id, end_on) WHERE deleted_at IS NULL;
```

- "No insurance" is a row with `kind = 'none'` and dates, so "uninsured since March" is kept.
- `people.insurance` stays as the quick summary; a writer updates it from the current rank-1
  coverage. Never the other way.
- Member and group IDs stay on the phone. They are never sent to cloud AI by default (add to the
  consent switch list).
- Priority: **must.**

---

## 6. Pharmacies, prescriptions and what is actually taken

**Status: partial.** `medications` has `raw_text`, `rxcui`, `dose_text`, `started_on`,
`stopped_on`, `pharmacy_id`, `prescriber_id`, `monthly_cost_cents`; `med_doses` holds times;
`contact_events` kind `fill` exists. The saved pharmacy lives in kv `hsl-pharmacy`, not in
`care_contacts`.

Gaps and proposals:

```sql
ALTER TABLE medications ADD COLUMN kind TEXT;         -- rx | otc | supplement | herbal | device_supply
ALTER TABLE medications ADD COLUMN strength TEXT;     -- "10 mg"
ALTER TABLE medications ADD COLUMN form TEXT;         -- tablet | capsule | pen | inhaler ...
ALTER TABLE medications ADD COLUMN sig TEXT;          -- directions as written ("1 tab by mouth daily")
ALTER TABLE medications ADD COLUMN taking TEXT;       -- yes | no | sometimes | as_needed | never_started
ALTER TABLE medications ADD COLUMN stop_reason TEXT;  -- side_effect | cost | doctor_stopped | finished | other: text
ALTER TABLE medications ADD COLUMN reason TEXT;       -- what it is for ("blood pressure")
ALTER TABLE medications ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS prescriptions (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  medication_id TEXT REFERENCES medications(id) ON DELETE SET NULL,
  rx_number TEXT, drug_text TEXT,      -- as printed on the label
  ndc TEXT, quantity TEXT, days_supply INTEGER,
  refills_total INTEGER, refills_left INTEGER,
  written_on TEXT, last_filled_on TEXT, expires_on TEXT, next_fill_on TEXT,
  prescriber_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL, prescriber_text TEXT,
  pharmacy_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,  -- the bottle photo
  status TEXT NOT NULL DEFAULT 'confirmed', source TEXT NOT NULL DEFAULT 'typed', source_ref TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS rx_med ON prescriptions (medication_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS rx_number ON prescriptions (person_id, pharmacy_id, rx_number) WHERE rx_number IS NOT NULL;
```

- A prescription is a piece of paper or a label; a medication is what the person takes. One
  medication can have many prescriptions over time (new Rx number each year, mail-order and
  retail at once). A script never filled is a prescription with no fills and `taking = 'never_started'`.
- Taking differently from the label ("I take half") lives in `med_doses` + `sig` vs `dose_text`:
  `sig` is what the doctor wrote, `dose_text` is what the person does.
- Preferred pharmacy: `care_contacts kind = 'pharmacy', is_primary = 1`. Mail-order:
  `role = 'mail_order'`. Move the `hsl-pharmacy` kv into this row (keep the geofence data in kv).
- Supplements: `kind = 'supplement'`; dedupe must not merge "vitamin D" with an Rx ergocalciferol.
- Priority: medications columns **must**; `prescriptions` **must** (bottle photos already
  produce Rx numbers and refills that have nowhere to go).

---

## 7. Allergies, intolerances and "none known"

**Status: partial.** `substance`, `rxcui`, `reaction`, `severity` exist. `record_none` handles
"no known allergies" for allergies, meds and conditions only (CHECK).

```sql
ALTER TABLE allergies ADD COLUMN type TEXT;      -- allergy | intolerance | side_effect | sensitivity
ALTER TABLE allergies ADD COLUMN category TEXT;  -- drug | food | environment | latex | insect | contrast | other
ALTER TABLE allergies ADD COLUMN onset_on TEXT;
ALTER TABLE allergies ADD COLUMN verified TEXT;  -- self | doctor | tested
ALTER TABLE allergies ADD COLUMN note TEXT;

CREATE TABLE IF NOT EXISTS answered_none (
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  what TEXT NOT NULL,   -- drug_allergies | food_allergies | surgeries | hospitalizations | family_history | supplements | devices | ...
  answered_at INTEGER NOT NULL,
  PRIMARY KEY (person_id, what)
);
```

- `record_none` stays for its three values; new kinds go to `answered_none` (no CHECK). Readers
  union both.
- "No drug allergies" is not "no allergies": a peanut allergy with NKDA is common. Use
  `drug_allergies` vs `food_allergies` in new answers.
- Adding a real allergy clears the matching "none" automatically, and the UI says so.
- "Penicillin, made me sick to my stomach" should land as `type = 'intolerance'` with the quote in
  provenance, not as a severe allergy.
- Priority: **must** (allergy type is safety-relevant for the emergency card).

---

## 8. Conditions and family history

**Status: partial.** `label`, `code` (form codes), `category` (condition, symptom,
family_history...), `since`, `note`. No end, no relative.

```sql
ALTER TABLE conditions ADD COLUMN clinical_status TEXT;  -- active | resolved | remission | managed | suspected | unknown
ALTER TABLE conditions ADD COLUMN resolved_on TEXT;
ALTER TABLE conditions ADD COLUMN icd10 TEXT;            -- 'code' is taken by form codes
ALTER TABLE conditions ADD COLUMN relative TEXT;         -- mother | father | sister | maternal_grandmother ...
ALTER TABLE conditions ADD COLUMN relative_person_id TEXT; -- when the relative is also in people
ALTER TABLE conditions ADD COLUMN onset_age INTEGER;     -- "my dad had a heart attack at 52"
ALTER TABLE conditions ADD COLUMN diagnosed_by_id TEXT;
ALTER TABLE conditions ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0;
```

- Family history today is one row per form checkbox (`f_*`) with no relative. "Diabetes in
  mother and brother" should be two rows. Dedupe key for family history must include `relative`.
- `since` stays (partial ISO); `onset_age` covers "since I was 30".
- "Suspected" covers "my doctor thinks maybe" without claiming a diagnosis.
- Priority: `clinical_status`, `resolved_on`, `relative`, `onset_age`, `sensitive` **must**;
  `icd10`, `diagnosed_by_id` later.

---

## 10. Labs

**Status: partial, strong on capture.** The lab branch keeps nearly every printed field:
specimen/control/account IDs, timestamps, performing labs, ordering provider and NPI, previous
reference text, lab notes, calculated flag, catalog id, `report_status` at report level. Gaps:

| Edge case | Status | Proposal | Priority |
|---|---|---|---|
| Qualitative results (Negative, Reactive, "Clear", "Few") | partial (`value_text`) | `ADD COLUMN result_type TEXT` (numeric, qualitative, text, titer, ratio) and `interpretation TEXT` normalized: normal, high, low, abnormal, critical, positive, negative | must |
| Values like `<0.5`, `>60`, `>=90` | missing (parsed to number, sign lost) | `ADD COLUMN comparator TEXT` | must |
| Ranges by sex or age | partial (`ref_text` printed) | printed range wins; when absent use the catalog and record `ref_source TEXT` (report, catalog) | must |
| Unit conversion, trend across labs | partial (`printed`) | `ADD COLUMN value_canon REAL, unit_canon TEXT` filled from the catalog; charts use canon, screens show printed | later |
| Corrected or amended report | partial (report-level status only) | `lab_reports ADD COLUMN supersedes_report_id TEXT`; `lab_results ADD COLUMN result_status TEXT` (final, preliminary, corrected, amended, pending, cancelled) and `supersedes_id TEXT`. Superseded results stay, hidden from trends | must |
| Same report imported twice (PDF and photo) | missing | match on (`lab_company`, `specimen_id`) then `documents.text_hash`; link the second document to the same report | must |
| Pending results ("TNP", "Pending", "See below") | missing | result row with null value, `result_status = 'pending'`; re-import fills it | must |
| Same test from different labs | exists (`catalog_id`, `loinc`, `lab_id`, `performing_lab_code`) | charts mark a lab change; never dedupe across labs | exists |
| Sensitive results (HIV, hepatitis, STI, pregnancy hCG, drug screen, genetic) | missing | `lab_results ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0`, `lab_reports ADD COLUMN sensitive ...`; set from the catalog on import. Effect in section 16 | must |
| Specimen type (urine vs serum glucose) | partial (catalog id) | `ADD COLUMN specimen TEXT` (blood, urine, stool, swab, saliva) for catalog misses | later |
| Collected time zone | partial (`collected_at` "Local") | store as `YYYY-MM-DDTHH:MM` plus `lab_reports ADD COLUMN tz TEXT` (IANA, from the phone at import) | later |
| Lab values mentioned in chat ("my A1c was 7.2 last month") | in flight on profile branch | a normal `lab_results` row, `status = 'suggested'`, no `report_id`, provenance quote; never merged into a report | must |
| `lab_reports.document_ids` JSON | partial | keep, but also write `provenance` rows so deleting a document finds its reports | must |

---

## 11. Vitals: Apple Health vs typed

**Status: partial, split in two.** `vitals` table (text value, date only) and kv `hsl-readings`
(blood pressure and sugar log) hold overlapping data.

```sql
ALTER TABLE vitals ADD COLUMN value_num REAL;
ALTER TABLE vitals ADD COLUMN value2_num REAL;      -- diastolic
ALTER TABLE vitals ADD COLUMN measured_at INTEGER;  -- ms; measured_on stays for date-only entries
ALTER TABLE vitals ADD COLUMN context TEXT;         -- fasting | after_meal | resting | left_arm ...
ALTER TABLE vitals ADD COLUMN external_id TEXT;     -- HealthKit sample UUID
ALTER TABLE vitals ADD COLUMN device TEXT;          -- "Omron", "Apple Watch"
CREATE UNIQUE INDEX IF NOT EXISTS vitals_ext ON vitals (person_id, external_id) WHERE external_id IS NOT NULL;
```

- The partial unique index is safe on old phones (all existing rows have null `external_id`).
- HealthKit stays the store for high-volume data (steps, heart rate). We copy only what the
  person asks to keep or what feeds a promise (BP, weight, glucose), with `source = 'healthkit'`.
  Re-sync is idempotent through `external_id`.
- A typed reading and the same reading from HealthKit within 2 minutes is one reading: keep the
  HealthKit row, link the typed one via provenance.
- Priority: columns **must** (cheap); moving `hsl-readings` into `vitals` later.

---

## 12. Appointments, referrals and orders not yet done

**Status: partial.** `contact_events` (visit, telehealth, call, fill, lab_draw, er) has `at` but
no status, so a scheduled visit and a past one look the same. `visit_summaries.follow_up`,
`.tests` and `lab_reports.ordered_items` are JSON text with no state. Add-to-calendar exists but
the calendar event id is not saved.

```sql
ALTER TABLE contact_events ADD COLUMN state TEXT;        -- scheduled | done | cancelled | no_show | rescheduled
ALTER TABLE contact_events ADD COLUMN reason TEXT;
ALTER TABLE contact_events ADD COLUMN end_at INTEGER;
ALTER TABLE contact_events ADD COLUMN location TEXT;
ALTER TABLE contact_events ADD COLUMN calendar_event_id TEXT;
ALTER TABLE contact_events ADD COLUMN reminder_ids TEXT; -- JSON
ALTER TABLE contact_events ADD COLUMN order_id TEXT;     -- the order it fulfils

CREATE TABLE IF NOT EXISTS care_orders (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- referral | lab | imaging | procedure | follow_up | other
  what TEXT NOT NULL,                 -- "Cardiology", "Lipid panel", "Recheck in 3 months"
  from_contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
  to_contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
  to_text TEXT,
  ordered_on TEXT, due_by TEXT,
  state TEXT NOT NULL DEFAULT 'open', -- open | scheduled | done | cancelled | expired
  auth_number TEXT,                   -- prior auth / referral number
  done_ref TEXT,                      -- report:<id> | event:<id>
  visit_summary_id TEXT, document_id TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed', source TEXT NOT NULL DEFAULT 'typed', source_ref TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS orders_open ON care_orders (person_id, state, due_by) WHERE deleted_at IS NULL;
```

- Old rows: `state` null means "done if `at` is in the past, scheduled if future".
- A lab order closes when a report with a matching test arrives (`done_ref = report:<id>`). This
  is the loop that connects the Doctor promise to the Labs promise.
- Priority: **must** (orders and follow-ups are the most common "lost" item after a visit).

---

## 13. Immunizations, procedures, hospitalizations, devices

| Item | Status | Proposal | Priority |
|---|---|---|---|
| Vaccine dose number and series | missing | `vaccines ADD COLUMN dose_number INTEGER, series_doses INTEGER, next_due_on TEXT` | must |
| Vaccine detail (lot, maker, site, given where, CVX) | missing | `ADD COLUMN cvx TEXT, lot TEXT, manufacturer TEXT, site TEXT, given_by TEXT, document_id TEXT` | later |
| "I think I had it as a kid" | partial | `given_on` partial ISO + `status = 'suggested'` | exists |
| Procedure vs surgery vs hospitalization vs ER stay | missing | `procedures ADD COLUMN kind TEXT` (surgery, procedure, hospitalization, er, imaging), `end_on TEXT` (discharge), `facility TEXT`, `facility_id TEXT`, `reason TEXT`, `body_site TEXT`, `laterality TEXT` | must (`kind`, `end_on`, `facility`, `reason`) |
| Discharge papers | missing | `documents.subkind = 'discharge'` linked by provenance to the procedure | must (via 1a) |
| Devices and implants (pacemaker, stent, IUD, joint, pump, CGM, hearing aid) | missing | `devices (id, person_id, kind, name, model, udi, implanted_on, removed_on, mri_safe TEXT, facility, document_id, status, source, source_ref, times)` | later (emergency-card value; small table) |

---

## 14. Social history, loose facts and goals

**Status: partial, overlapping.** `facts` (goal, worry, money, life, symptom, care, insurance,
other; CHECK) and `loose_facts` (text, date, `source_label`, plus `category` in flight: fear,
preference, lifestyle, caregiving, access, goal, other) both hold "things worth remembering".

- Decide one home: new loose things go to `loose_facts`; `facts` stays for AI-learned short-lived
  context with `expires_at`. Document this in `docs/data-v2.md`.
- Structured social history the doctor asks about every visit (tobacco, alcohol, drugs, exercise,
  job, work schedule, transport, housing, food, language, literacy, disability access):

```sql
CREATE TABLE IF NOT EXISTS social_history (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,          -- tobacco | alcohol | drugs | exercise | work | schedule | transport | housing | food | access | sexual_health | other
  value_text TEXT NOT NULL,     -- "Quit 2019, 1 pack a day for 10 years"
  value_code TEXT,              -- never | former | current | ...
  as_of TEXT, sensitive INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'confirmed', source TEXT NOT NULL DEFAULT 'typed', source_ref TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
```

- Goals: `loose_facts.category = 'goal'` for build 29; target and progress later.
- Priority: one-home rule **must**; `social_history` later (loose facts with a category hold it
  until then, so nothing is lost).

---

## 15. Documents and money

**Status: partial.** `documents` has bill and insurance-card kinds; `contact_events.cost_cents`,
`medications.monthly_cost_cents` and `med_prices` exist. Bill photos are read
(`photoRef('bill')`) but there is no table for what is owed.

```sql
CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'bill',  -- bill | eob | receipt | estimate
  from_contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL, from_text TEXT,
  account_number TEXT, service_on TEXT, statement_on TEXT, due_on TEXT,
  billed_cents INTEGER, insurance_paid_cents INTEGER, adjustment_cents INTEGER,
  you_owe_cents INTEGER, paid_cents INTEGER,
  state TEXT NOT NULL DEFAULT 'owed', -- owed | paid | disputed | payment_plan | charity_applied | collections | not_mine
  event_id TEXT, coverage_id TEXT, eob_id TEXT,  -- an EOB row links to its bill
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'confirmed', source TEXT NOT NULL DEFAULT 'typed', source_ref TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS bills_open ON bills (person_id, state, due_on) WHERE deleted_at IS NULL;
```

- Money is in integer cents everywhere. Never floats.
- An EOB is not a bill ("this is not a bill" is printed on it); keep both and link them.
- Priority: **must** (bill photos already arrive; affordability is two of the three promises).
  Payment history (`payments`) later.

---

## 16. Consent, sharing, sensitive data and deletion

| Item | Status | Proposal | Priority |
|---|---|---|---|
| Sensitive flag | missing | `sensitive` columns above (labs, reports, conditions, meds, documents, social history). Sensitive rows are left out of: share/export by default, the emergency card, cloud AI context, other family members' screens. On-device AI may read them only when the person is asking about that item | must |
| Share log (share button and add-to-calendar exist) | missing | `share_log (id, person_id, what TEXT, entity_refs TEXT, channel TEXT, included_sensitive INTEGER, at INTEGER)` | later |
| Cloud AI consent | exists (kv, per key, five switches) | add member/group IDs and sensitive rows to the switch list | must |
| Soft delete + 7-day purge | exists for most tables | add every new table to the purge lists (`HEALTH_TABLES`/`YOU_TABLES` or a new list). `med_doses`, `record_none` are hard-delete: fine | must |
| Purge leaves files on disk | **bug** | when a `documents` row is purged, delete its file under `Paths.document/health/`. Today only "forget everything" removes files | must |
| Deleting a document: what happens to facts from it | missing | confirmed facts stay (`provenance.source_deleted = 1`, quote kept unless the person asks "forget what came from it"); suggested facts from only that document are deleted | must |
| Delete one family member | partial | FK cascade covers tables; also delete their kv keys (`hsl-profile-<pid>`, `hsl-memory-<pid>`, `hsl-ice-<pid>`), entries, files | must |
| "Forget this" on a declined suggestion | partial | rejected rows are kept to stop re-proposals; store only a hash of the normalized text on "forget", not the text | later |
| Export (JSON, PDF summary, FHIR) | missing | later; the provenance table makes a faithful export possible | later |
| Forget everything | exists (`forget.ts`: files, key, AsyncStorage, DB) | none | exists |

---

## 18. Time zones and partial dates

**Status: partial.** Row timestamps are UTC ms integers: correct. Clinical dates are TEXT with no
rule for "2020" or "last July".

Rules (must; no schema change except where noted):
- Every clinical date column holds **partial ISO**: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. It sorts
  correctly as text and length tells precision. One helper, `partialDate(input, said_at)`, used by
  every writer; a validator in the self-test flags anything else.
- Relative phrases are resolved against when they were said, not when they are read. "Last July"
  said on 2026-12-13 becomes `2026-07`. The original phrase stays in `provenance.quote`.
- Approximate ("around 2015", "when I was a kid") is a partial date plus the phrase in the quote;
  "when I was a kid" with a known birth year becomes a year range in the quote only, no fake date.
- Wall-clock things (dose times, appointment times) stay local wall time plus `tz` (IANA) where
  travel matters: `contact_events ADD COLUMN tz TEXT` (must, it feeds calendar export).

---

## 19. Free text "anything else" with structured tags

**Status: partial.** `loose_facts` + `category` (one value). The whole paste is not kept unless a
screen chose to keep it.

- With section 1a, the whole paste is always kept as a document; leftovers that do not fit any
  table become `loose_facts` rows linked by provenance. That is the "nothing gets lost" guarantee.
- Tags: `loose_facts ADD COLUMN tags TEXT` (JSON array, e.g. `["labcorp","billing","callback"]`)
  for build 29 (must, one column). A normalized `tags (entity_table, entity_id, tag)` table later.

---

## 20. Migrations: additive and safe on existing phones

Current pattern: `getDB()` runs v1/v2 migrations by `user_version`, then `ensureLabSchema`,
`purgeSoftDeleted`, `ensureYouTables` on every open, each in its own try/catch. It works. Rules
to keep it working while two branches add columns:

1. **One registry, not one function per branch.** `ADD_COLUMNS: Record<table, [col, type][]>`
   plus `NEW_TABLES_DDL[]` in `schema.ts`, applied by one `ensureAdditive(d)`. Merges then
   conflict only on array lines, never on logic, and two branches adding the same column name
   show up as a duplicate key in review (for example `organization` or `sensitive`).
2. **Wrap each table's additions in a transaction** so a crash cannot leave half the columns.
3. **ADD COLUMN limits:** no PRIMARY KEY or UNIQUE; NOT NULL needs a non-null DEFAULT; a
   REFERENCES column must default to NULL. Prefer plain TEXT/INTEGER/REAL and enforce in TS.
4. **No CHECK on enum-like columns** (section 0). Old builds after an OTA rollback must treat
   unknown values as "other", not crash.
5. **Unique indexes only where old rows cannot collide**: partial indexes on new columns
   (`WHERE external_id IS NOT NULL`). A failing `CREATE UNIQUE INDEX` is caught and silently
   missing today, so dedupe would quietly break.
6. **Order matters:** `ensureCareTeamColumns` alters `loose_facts`, so it must run after
   `YOU_DDL` (it does today). New registry runs after all CREATEs.
7. **Startup cost:** every open runs `PRAGMA table_info` per table. Fine at a dozen tables; gate
   it with a kv stamp (`schema-additive = <hash of registry>`) so it runs once per app version.
   This matters given the open first-run freeze reports.
8. **Backfills** (provenance from `source_ref`, kv `prov:*`, `hsl-pharmacy`) run once, guarded by
   a kv flag, idempotent (deterministic ids + `INSERT OR IGNORE`), and in the background after
   first paint, not inside `getDB()`.
9. **Purge lists:** every new soft-deletable table is added to a purge list in the same change.
10. Bump `user_version` only for something that cannot be additive (a table rebuild). None is
    proposed here.

---

## Worked example: the Labcorp email

A person pastes an email from a Labcorp patient services rep with three results, her name, phone
with extension, and email.

1. `documents`: `kind = 'other'`, `subkind = 'email'`, `origin = 'paste'`, `file_path = ''`,
   `extracted_text` = the whole email, `sender_name`, `sender_email`, `received_at`, `text_hash`.
   A second paste of the same text finds this row by hash.
2. `lab_reports`: `lab_company = 'Labcorp'`, dates if present, `report_status = 'final'` or
   pending. Linked to the document via provenance.
3. `lab_results` × 3: `status = 'suggested'` until confirmed; `comparator`, `result_type`,
   `interpretation`; `sensitive` from the catalog. One provenance row each, quoting the line.
4. `care_contacts`: `kind = 'lab'`, `name` = her name, `organization = 'Labcorp'`,
   `department = 'Patient Services'`, `phone`, `phone_ext`, `email`, `role = 'lab_staff'`,
   `related_ref = 'report:<id>'`. Provenance quotes her signature block.
5. Anything else ("call us before Friday to reschedule the urine test") becomes a
   `care_orders` row (`kind = 'lab'`, `state = 'open'`, `due_by`) or a `loose_facts` row with
   tags. Nothing is left only in the paste, and the paste itself is still there.

---

## Must-haves for build 29 (summary)

Non-negotiable for "nothing gets lost":
1. **`documents` as the universal source** (1a): new columns, text-only documents, `text_hash`
   dedupe, store first and extract second, `photoRef()` creates a real document.
2. **`provenance` table** (1b) with quote, confidence, decision; backfill from `source_ref` and
   kv `prov:*`; `source_ref` convention `doc:/chat:/report:/visit:/event:`.
3. **Conflicts and history** (2): `merged_into`, `field_history`, `conflicts`; merge stops
   dropping differing values.
4. **Additive migration rules** (20): one registry, no CHECKs, transaction per table, run-once
   stamp, purge lists, background backfills.

Structure needed for build 29:
5. `coverages` table (5).
6. Medication columns + `prescriptions` table; preferred pharmacy moved into `care_contacts` (6).
7. Allergy `type`/`category`; `answered_none` (7).
8. Condition `clinical_status`, `resolved_on`, `relative`, `onset_age` (8).
9. Labs: `result_type`, `interpretation`, `comparator`, `ref_source`, `result_status`,
   `supersedes_id`/`supersedes_report_id`, specimen-id re-import dedupe, pending rows,
   chat-mentioned values as suggested rows (10).
10. `sensitive` flag on labs, reports, conditions, meds, documents, and its rules (16).
11. `care_orders` + `contact_events.state`/`calendar_event_id`/`tz` (12, 18).
12. `bills` table (15).
13. Care contacts `active`/`ended_on`/`end_reason`/`portal_url`, organization name normalizing (4).
14. Vitals numeric columns + HealthKit `external_id` (11); vaccine `dose_number`; procedure
    `kind`/`end_on`/`facility`/`reason` (13); `loose_facts.tags` (19).
15. Bugs to fix: purge deletes document files; person delete removes kv/entries/files.
16. Partial-date and time-zone rules with one helper and a self-test check (18).

Later: chat transcript storage (opt-in), `organizations` and `contact_methods` tables,
`contact_people` for shared doctors, `devices`, `social_history`, canonical lab units, vaccine
lot/site detail, `share_log`, export, normalized tags, moving `hsl-readings` into `vitals`.

## Rejected

- Rebuilding tables to widen CHECK enums: not additive, risky on phones with data. Use detail
  columns instead.
- One generic EAV table for every fact: easy to write, hard to query and chart, and weak for the
  AI. Typed tables plus one generic `provenance` table is the middle path.
- Storing full chat transcripts by default: too much sensitive text for the value; the quote in
  provenance covers the need.
- Syncing any of this to Supabase: the profile stays on the phone (encrypted). Nothing here
  changes that.
