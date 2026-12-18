# Graph core: the architecture of Super Health version 2

Status: Phase 0 design, December 13, 2026. This document comes first; Phase 1 code follows it.
Read with: [docs/v2-plan.md](../v2-plan.md), [skills-map.md](skills-map.md), the test set in [scripts/graph-testset/](../../scripts/graph-testset/).

> **Update, December 18, 2026.** The code has moved on to **one graph** ([graph-db-v3.md](graph-db-v3.md)): the
> PocketGraph engine (`src/lib/pocket-graph/`) builds the graph from the records into `pg_*` tables in the same
> encrypted SQLite file, and Ask is one function, `askContext` (`src/lib/graph.ts`). §0a and §0c below describe
> today's code. The rest of this document (§1 to §14, `graph_links`, `graph_vectors`, the older walk in
> `src/lib/graph/walk.ts`) is the Phase 0–2 design, kept as history; where it differs from graph-db-v3.md, v3 wins.

## 0. In plain words (start here)

Written for the owner, December 15, 2026. The diagrams are Mermaid: GitHub and most Markdown viewers draw them as pictures.

### 0a. Where the graph lives

The graph is **one encrypted SQLite database on the phone** (SQLCipher, `useSQLCipher` in `app.json`). Nothing of it lives on a Super Health server. Inside that one file:

| Part | What it is | Where |
|---|---|---|
| **Records** (the truth) | One row per thing the person added: medicines, lab results, doctors, conditions, allergies, vitals, documents, visits, bills, notes. About 35 tables. Everything else is built from these. | `medications`, `lab_results`, `care_contacts`, ... (`src/lib/repo/schema.ts`) |
| **The graph** (dots and lines) | One dot per real thing ("metformin", whatever the bottle says) and per record; lines such as "prescribed by", "filled at", "in report", "same as", each with the words that prove it | `pg_nodes`, `pg_edges`, `pg_proof`, `pg_names`, `pg_mentions`, built by PocketGraph (`src/lib/pocket-graph/`) with the health plug-in (`src/lib/health-graph/`) |
| **Text and search** | Documents cut into passages with their page; word search and meaning search over them | `pg_passages`, `pg_fts` (words), `pg_vectors` (meaning numbers from EmbeddingGemma) |
| **The person's fixes and history** | "Same", "not mine", "rename", "this link is wrong", applied again after every rebuild; and why each dot is there, with undo | `pg_decisions`, `pg_changes`, `pg_runs` |
| **Settings only** | Screen state and settings, never health data | `kv` |

**PocketGraph** is the generic graph engine (derive, schema check, decisions, query layer, search). It is open source; a public copy lives at github.com/fenago/pocket-graph. The health words, codes (LOINC, RxNorm, NPI) and link rules stay in Super Health as a plug-in. The graph can always be rebuilt from records plus the person's fixes.

**EmbeddingGemma is not the graph.** It is a small model that writes the meaning numbers, and turns a question into numbers so they can be compared. Delete it and the graph is untouched: search falls back to exact words, and the numbers can be rebuilt. **Gemma 4 is not the graph either.** It writes answers from facts the graph hands it, and it never changes a record on its own.

```mermaid
flowchart TB
  IN["What you add<br/>photos, PDFs, chat, typing, Apple Health, hospital files"] --> RD["Readers<br/>pull out facts"]
  RD --> OK{"You confirm?"}
  OK -- "yes, or a reader with no AI" --> DB
  OK -- "not yet" --> SUG["Saved as 'suggested'"] --> DB
  subgraph DB["The graph: one SQLite database on your phone"]
    R["Records<br/>source, date, status"]
    L["Links<br/>who made each one"]
    V["Meaning numbers"]
  end
  EG["EmbeddingGemma<br/>(on the phone)"] -- "writes" --> V
  S["Search"] -- "reads" --> DB
  A["Ask"] -- "reads" --> DB
```

### 0b. Readers: how facts get in

A **reader** is the code that turns something you add into records. Some readers use no AI at all; some use the AI you chose (Gemma 4 on the phone, or your own Google or Anthropic key). Reader quality decides graph quality, so the rule is: **use a reader with no AI whenever one can do the job, and let the AI read only what nothing else can, with you checking it.**

| What you add | Reader | AI? | How it is checked |
|---|---|---|---|
| Labcorp, Quest, Sonora Quest, Mayo, MyChart lab PDFs | Layout readers (`lab-parse*.ts`) read the PDF's own text | **No** | Exact text; self-tests on real layouts (`labcorp-selftest`, `lab-readers-selftest`) |
| Hospital records (FHIR "download my record", Blue Button) | `graph/fhir.ts`, `records-import.ts` | **No** | Structured file; every record saved as suggested, with its source |
| Apple Health / Health Connect readings | `health-import.ts` | **No** | Numbers straight from the phone |
| Scanned page or photo of text | Apple Vision / ML Kit text recognition (`ocr.ts`), then the layout readers | **No** (OCR is not a language model) | Same layout readers |
| Typing, the get-to-know-you interview, forms | Saved as typed | **No** | You typed it |
| Lab photos, unknown lab layouts | `lab-import.ts`: the AI fills a strict JSON shape, code cleans it | **Yes** | Review screen: you see every row and fix misreads; `possiblyMissed` flags numbers on the page that no row used |
| Pill bottles, pharmacy receipts | `snap-parse.ts`: the AI reads the photo into JSON, code checks it against the label text | **Yes** | You confirm before it is saved |
| Pasted text, voice, visit notes, chat | `extract.ts` | **Yes** | A confirm list: nothing is saved until you switch it on and tap Save |
| Matching a new name to something you already have | `graph/builder.ts`: by name first, then by meaning | Meaning numbers only | Anything unsure becomes a suggested "same as" link for you to confirm |

**Readers that check each other (2026-12-15).** Where a no-AI reader and the AI can both read the same thing, they now check each other (`src/lib/reader/`):

1. **Rules first, at once.** The no-AI reader's rows show right away, and the person can act on them.
2. **The AI reads after, in the background,** at a quiet moment (`low`), and the person can stop it. On Gemma it takes about 10 s for said text, 15 s for a bottle and 35–40 s for a lab page on a Mac.
3. **Grounding** (`ground.ts`). An AI row is kept only if its words and its value are really on the page. The check allows for scan slips (O/0, l/1, S/5, "4,1"), and a value must stand alone (7.4 is not found inside 17.4). An AI field that is not on the page is emptied.
4. **Cross-check** (`crosscheck.ts`). If both readers found a row and they agree, it is marked high confidence. A row only the rules found is kept. A row only the AI found, and grounded, becomes a "possibly missed" suggestion that is off until the person turns it on. If the two disagree, the rules value is kept and the row is marked for review with both values shown. The AI never silently overwrites anything.
5. **Privacy.** With a cloud key, lines naming private tests (HIV, STD, pregnancy, drug screens; `isSensitiveName`) are taken out of the text before it is sent, and those rows are not checked. Gemma on the phone sees everything.

Where it runs: lab PDFs and photos (`lab-photo.tsx`: after an exact read, plus grounding of the AI's own reads against the file or OCR text), pill bottles (`cabinet.tsx`: the label OCR text checks the AI's photo read), and said or pasted text (`tell.tsx`: rules list at once, then the AI merge).

Measured on the made-up test set with Gemma 4 E4B (`reader-bench-selftest`, precision / recall / value right):

| Reader | Rules only | AI only | Cross-checked |
|---|---|---|---|
| Labs, known layouts (17 cases) | 100 / 100 / 100 | 90.3 / 91.2 / 73.1 | 94.4 / 100 / 100 |
| Labs, photos and unknown layouts (5) | 100 / 82.4 / 100 | 100 / 100 / 79.4 | 100 / 100 / 85.3 |
| Pill bottles (7) | 100 / 100 / 100 | 100 / 100 / 57.1 | 100 / 100 / 100 |
| Said or pasted (17) | 100 / 79.2 / 100 | 100 / 100 / 87.5 | 100 / 100 / 100 |

The check caught 2 AI values that were not on the page and emptied 18 made-up AI fields. It wrongly dropped nothing. The AI found 6 rows the rules missed (said text; a scanned photo). The leftover noise is in suggestions and flags, never in saved values: a lab code glued to a name ("Sodium, S MCR"), "24" against "24 %", a "Reference range" line read as a test. The cross-checked floors are in `AI_FLOORS` and apply only when a model is set.

### 0c. What Ask talks to

Ask never reads the database in bulk, and Gemma 4 never talks to EmbeddingGemma. The app's code sits in between. Updated December 18, 2026 to match the code (`askAI` in `src/lib/ai-ask.ts`, `askContext` in `src/lib/graph.ts`):

```mermaid
sequenceDiagram
  participant You
  participant App as App code (askAI, askContext)
  participant EG as EmbeddingGemma
  participant DB as SQLite graph (pg_ tables)
  participant G4 as Gemma 4 (or your key)
  You->>App: "Is my A1c getting better?"
  App->>App: 1. red-flag check (911 / 988), in code
  App->>App: 2. whose question is it? (you, a family profile, someone else)
  App->>EG: turn the question into numbers
  EG-->>App: meaning numbers
  App->>DB: 3. search four ways: things named, exact words, meaning, links 1-2 steps out
  DB-->>App: ranked records, things, links and passages
  App->>App: 4. privacy filter (nothing private to a cloud key)
  App->>DB: 5. facts worked out in code: trends, visits, costs, allergy clashes
  DB-->>App: numbered facts, then 6. document passages with page and date
  App->>G4: the numbered facts + the skills that fit + your question
  G4-->>App: answer citing [1], [2]
  Note over G4,DB: While answering, Gemma 4 may call read-only tools<br/>(search_health_history runs askContext again). Each tool is app code that reads SQLite.
  App-->>You: 8. answer + chips for the facts it cited
```

| Step | What happens | Where |
|---|---|---|
| 1 | Red-flag check on the raw question, so the 911 / 988 card shows whatever the AI says | `ai-ask.ts` `detectRedFlags` |
| 2 | Whose question: the asker, a family profile, or someone with no records here (never answered from the asker's rows) | `graph.ts` `whoIsAsked` |
| 3 | `kbSearch` → `searchKb`: four rankings joined by reciprocal rank fusion | `kb/phone.ts`, `kb/search.ts` |
| 4 | `forAudience` drops private links and notes for a cloud AI; `scrubPrivate` is the last guard on the whole prompt | `graph.ts` |
| 5 | `codeFacts`, `trends`, `upcoming`, `owed`, `allergyClash`, `goalChecks` and others: sentences worked out in code, so a small model doesn't do the math | `graph.ts` `askContext` |
| 6 | Document passages, numbered after the facts, each with page and date | `kb/answer.ts` `kbSources` |
| 7 | Gemma 4 (or the person's own key) writes from the numbered facts | `ai-ask.ts` `runAI` |
| 8 | Only facts the answer cited with [n] become "From your records" chips. `checkCitations` checks each cited sentence's numbers and dates; any not found are listed under the answer | `ai-ask.ts`, `kb/answer.ts` |

If the graph is still building, or the search takes more than 4 seconds, the answer uses the records directly. The whole graph step is capped at 10 seconds.

Search uses the same `searchKb` without Gemma 4: the hits are shown to you as cards.

### 0d. What a real graph database would add, and what we take from it

A server graph database (Neo4j, Amazon Neptune, a medical knowledge graph) keeps itself trustworthy with a few habits. SQLite on the phone is the right store for us: a person has thousands of records, not billions, and the walk takes milliseconds. These are the habits, and where we stand on each:

| What graph databases do | Super Health now (2026-12-15) | Where |
|---|---|---|
| **A schema for links:** only certain link types between certain kinds ("prescribed by" goes medicine → doctor) | Every link type has the kinds allowed at each end. A link is checked when it is saved (`addLink`), stored links that don't fit are not walked, and the graph doctor lists database links with the wrong kind at an end (a pharmacy saved as the prescriber) | `integrity.ts` `LINK_RULES`, `linkFits` |
| **Standard codes** so the same thing is one node (RxNorm, LOINC, NPI) | Every lab result gets its LOINC when saved (from the catalog test it matches; "HbA1c" and "Hemoglobin A1c" both get 4548-4), and older results are backfilled once. Medicines match by RxNorm, care contacts by NPI, when present. The check shows how many things carry a code | `loincOf`, `codeOf`, repo `labResults.add`, backfill `lab_loinc` |
| **Entity resolution:** merge duplicates | Matched by code first, then cleaned name. Two different RxNorm codes are never merged; an old stopped course is history, not a duplicate; a lab result is a duplicate only with the same test, day and value. Each group gets a "same as" link so the walk sees one thing, and the graph doctor lists it for the person to merge | `sameThings`, `sameAsEdges` |
| **Provenance on every fact and link** | Every meaning-number row (`graph_vectors`) now stores its record's kind, status, date, sensitive flag and source. Status changes update the row without re-embedding. Photo rows keep the document's title and date as text. Rows marked sensitive are never matched for a cloud AI, even if a record were mislabeled | `store.ts` `metaOf`, `VectorIndex.isSensitive` |
| **Time on facts:** valid from / valid to | Links have `valid_from` / `valid_until`. A stopped medicine ends its prescriber and pharmacy links; a care contact marked former ends theirs. Ended links count half in the walk, and the fact says "(until Jun 1, 2026)" | `linkUntil`, `linkEnded`, walk |
| **Integrity checks** (constraint violations, orphans) | The graph doctor, on the phone (Health map → Check my health map): links to records that are gone, links that break the rules, saved ids that point at deleted rows, duplicates, impossible values (blood pressure with the top below the bottom, an A1c of 72%, dates in the future) and stale facts ("no regular doctor" with a doctor saved, insurance that ended, a stopped medicine marked "taking"). Links the app made are fixed at once; anything the person made is only listed. Tested in `scripts/graph-integrity-selftest.ts` | `checkGraph`, `graph.ts` `graphCheck` |
| **Measured extraction quality** | The reader test set: cases with known right answers and a scorecard per reader, with a floor so quality can't drop silently. AI readers run on it when a local Gemma is set up on the Mac | `scripts/reader-testset/`, `scripts/reader-bench-selftest.ts` |


### 0e. The knowledge base: one dot per real thing, every link with proof (2026-12-15)

The walk above reads the records as they are and links them on every question. That works, but rows are
the dots (three metformin rows are three dots), keywords are matched by hand, links are rebuilt each time
and a citation points at a row, not at the words. The knowledge base (`src/lib/kb/`) is built the way
NotebookLM is: every source is kept whole and cut into passages that remember their page; answers come
only from passages and cite them; and on top sits a real graph of things, each link with its proof.
Everything lives in the same encrypted SQLite on the phone (SQLCipher with FTS5; sqlite-vec when the
vectors outgrow plain search). No server, no new database.

```mermaid
flowchart LR
  R[Records<br/>labs, medicines, visits, bills…] --> B[build.ts]
  D[Documents<br/>PDFs, photos' words, hospital files, notes] --> B
  B --> S[kb_sources]
  S --> P[kb_passages<br/>page + character offsets]
  B --> T[kb_things<br/>one per real thing, with codes]
  T --- N[kb_names<br/>brand, generic, HbA1c, Dr. Patel]
  P -- kb_mentions<br/>exact words --> T
  T -- kb_links<br/>typed, valid from/until --> T
  P -- kb_proof --> T
  P --> F[kb_fts<br/>FTS5 BM25]
  P --> V[kb_vectors<br/>EmbeddingGemma]
```

| Table | What it holds |
|---|---|
| `kb_sources` | One per document and per record: kind, title, date, private or not |
| `kb_passages` | Each source cut into passages of about 500 characters, never mid-line, with page number and character offsets; a record is one passage (its one-line description) |
| `kb_things` | One per real thing. Medicines by ingredient (Glucophage, Glucophage XR and metformin are one), lab tests by catalog test / LOINC (HbA1c = A1c), doctors by NPI or name ("Dr. Anita Patel" = "Anita Patel MD"), conditions by their main words ("Diabetes mellitus type 2" = "Type 2 diabetes"). State: current, past (stopped, former doctor) or only mentioned in a document |
| `kb_names` | Every name a thing goes by, for finding it in questions and documents |
| `kb_mentions` | Which passages name which thing, with the exact words, misspellings included ("metforman") |
| `kb_records` | Which record rows belong to which thing (every A1c result → the A1c test) |
| `kb_links` / `kb_proof` | Thing → thing links (prescribed by, filled at, for, tested at, ordered by, mentioned with…), with confidence, valid from / until, who made it, and the passages that prove it |
| `kb_fts` | FTS5 full-text index (Porter stemming, accents ignored) over passages, their section heading and source title |
| `kb_vectors` | EmbeddingGemma meaning-numbers per passage; kept when the text did not change |

**How a question is answered** (`search.ts`). Four ways of finding, each a ranked list, joined by
reciprocal rank fusion (each list adds 1 / (60 + rank)), so no hand-tuned weights:

1. **Things named in the question**, longest words first, with spelling fixes, brand ↔ generic and other names → their records newest first, and the document passages that name them.
2. **Exact words**: FTS5 BM25, with the question's words widened the same way ("sugar" → glucose, "presión alta" → hypertension).
3. **Meaning**: EmbeddingGemma vectors, once the model is on the phone.
4. **The graph**: links one step out (two when the question asks about more than the named thing: "which pharmacy fills my blood pressure medicine") by recursive SQL, with each link's proof passages.

Time words reorder or filter: "last" puts newest first, "now" sinks stopped medicines and former doctors,
"since 2022" and "in 2023" filter by date. Only the person's own rows are read. For a cloud AI, private
passages never leave and are not called missing. A question word nothing has ("colonoscopy" with no
colonoscopy) is reported as missing, so the AI says it is not in their records instead of guessing.

**Cited answers** (`answer.ts`). The AI gets the passages numbered, with source, page and date, and must
cite each claim [n]. A citation opens the document scrolled to that passage, highlighted, with its page
(`document-viewer.tsx`). `checkCitations` (`kb/answer.ts`) checks in code that every number and date in
a cited sentence is in the passage it cites. **Wired into Ask on 2026-12-18** (`ai-ask.ts`): the sources are
the prompt's own "[n]" lines (`numberedSources`); a number also passes when it is in a line the app worked out in
code (trends, visits, costs), in the question, or is the day or month of a cited date. Anything else is listed
under the answer ("Check these numbers: …", `voice.cxCheckNumbers` in English, Spanish and Haitian Creole); the
answer itself is never hidden. Counts only (no health data) go to `citeStatus` for status lines and bug reports.
Tested in `scripts/kb-unit-selftest.ts`.

**Kept up to date** (`phone.ts`, `write.ts` `syncKb`). A signature of every table's row count and newest
change; when it changes, the person's knowledge base is built again from the records (so it can never
drift from them), but only what changed is read again and saved: passages whose text did not change keep
the names found in them (while the names looked for are the same), and saving compares short keys per
row and writes only the rows that differ, so ten new documents re-index ten documents. The rows stored
are exactly those of a build from nothing (`scripts/kb-scale-selftest.ts` checks it). Building gives the
JS thread back every ~16 ms and saves in batched transactions; `onKbProgress` reports "1,240 of 3,000"
for a status line; a bulk import holds rebuilds with `kbBatch(person, fn)` (or `pauseKb` / `resumeKb`)
and one rebuild runs at the end. Meaning-numbers are kept per passage text and added in the background.
Ask waits at most 4 seconds for a rebuild, otherwise answers from the records directly.

**Measured** (`scripts/kb-selftest.ts`) on a made-up person with five years of diabetes care
(`scripts/kb-testset/`): a few hundred documents (lab reports in Labcorp and Quest layouts, a long
VA-style record export, visit notes, pill bottles, bills, Spanish and voice notes with misspellings) and
about 200 questions with known answers: lookups, trends, multi-step, time, synonyms, misspellings,
Spanish, documents, not-in-records, private, and another family member's records. Floors in the script;
the numbers are in §14 ("What we measured: the knowledge base").

## 1. The idea in one paragraph

A person's health is a set of things (medicines, doctors, tests, conditions, bills, visits) and the ties between them. Super Health already stores those things as rows in an encrypted SQLite database, and many rows already point at each other. Version 2 treats the database as a **knowledge graph**:
- Every input adds points and links.
- Every question starts by finding the right points with the full **EmbeddingGemma 2**, then walks 1 to 2 links out.
- Every action writes its result back.

Gemma 4 then answers from that small, exact set of facts and shows where each fact came from.

## 2. Rules that do not bend

1. **One source of truth.** The graph is the SQLite tables plus three new tables (section 5). There is no second copy. The v1 JSON graph blob (`src/lib/graph.ts`, key `graph-<person>`) is migrated in and retired.
2. **On the phone.** Points, links and vectors live in the SQLCipher database. No graph server, and no AI on a Super Health server.
3. **Suggested until confirmed.** Anything the AI adds has `status = 'suggested'` and a provenance row (which photo, which words). The person confirms with a tap. This is the pattern v1 already uses.
4. **Approved content is read-only.** Meaning ("what does A1c measure", "biotin can throw off thyroid tests") comes only from the approved layer, which a clinician reviews. The person's points link to it but never change it. The AI may not invent a health link (treats, monitors, can affect) on its own.
5. **One person at a time.** Every query has a `person_id`. A walk never crosses into another family member's graph.
6. **Sensitive stays put.** Rows marked `sensitive = 1` (HIV, STD, pregnancy and drug-screen results) are left out of every walk that feeds a cloud AI, every notification and the Home card.
7. **Math in code.** Dates due, prices, savings, ranges and trends are worked out in TypeScript and handed to the model as facts. The model never does arithmetic.

## 3. Points: every row is a point

A point is a row, addressed by a **ref**: `<table>:<id>`, for example `medications:7f3a…`. A registry in code (`POINT_SOURCES`) says, for each table, its kind, how to write its one-line label, its date and its searchable text. It's a TypeScript registry rather than a SQL view, so it can be type-checked and tested, and so labels can use the app's own formatting.

| Table | Point kind | Label example | Date |
|---|---|---|---|
| people | person | "Maria, 54" | — |
| conditions (category = condition / symptom / family_history / diet / about) | condition, symptom, family history, diet, about | "Type 2 diabetes" | since |
| allergies | allergy | "Penicillin: hives" | created |
| medications, `kind` = rx / otc / **supplement** / herbal / device_supply | medicine, supplement | "Metformin 500 mg, twice a day" | started_on |
| med_doses | (attribute of the medicine, not a point) | — | — |
| med_prices | price | "Metformin, Cost Plus, $4.20 for 60" | checked_at |
| prescriptions | prescription | "Rx 1234567, 2 refills left" | written_on |
| care_contacts (doctor, clinic, chc, pharmacy, lab, urgent care, hospital, telehealth…) | doctor, clinic, pharmacy, lab… | "Dr. Anita Patel, family medicine" | — |
| contact_events | visit, call, fill, lab draw, ER | "Visit, Jan 5" | at |
| visit_summaries | visit summary | "Jan 5: A1c up, add walking" | visited_on |
| lab_reports | lab report | "Labcorp report, Jan 3" | collected_on |
| lab_results | lab result | "A1c 7.4% (range 4.8–5.6)" | observed_on |
| vitals | vital | "Blood pressure 138/86" | measured_on |
| vaccines, procedures | vaccine, procedure | "Flu shot, Oct 2026" | given_on, done_on |
| coverages | coverage | "Medicaid, member ID on file" | start_on |
| bills | bill | "Hospital bill, $1,240 owed" | statement_on |
| care_orders | order or referral | "Referral to eye doctor, due by Mar 1" | ordered_on |
| documents | document (photo, PDF, letter, voice note) | "Pill bottle photo, Mar 2" | created_at |
| facts, loose_facts | goal, worry, money, life… | "Wants to stop insulin" | created_at |
| chat_summaries | chat summary | "Week of Dec 1: asked about cheaper inhalers" | period_end |
| entries (logs) | **one series point per kind**, not one per entry | "Blood pressure readings: 42, last Dec 12" | last entry |

The `entries` table holds thousands of logged readings, so in the walk each (person, kind) series is one point, and its numbers are read by code when the walk reaches it (trend, last value, count).

**In the graph database (pg_*) every reading counts (2026-12-16).** It used to skip series points, so watch readings, steps, hearing, vision, mood, night sounds and doses never reached it. Now `graph/logged-readings.ts` turns both sources into readings: this month and last month one by one, older months one record per reading kind (average, or total for counts, with the range and how many). The raw rows are never thinned. `scripts/logged-readings-selftest.ts` follows each kind from the saved row to the graph.

**Not points:** kv (settings), provenance, field_history, conflicts, answered_none and record_none. They are bookkeeping, but the walk reads provenance for evidence (section 8).

## 4. Links

### 4a. Links the database already has (read live, never copied)

A second registry, `FK_LINKS`, names each foreign key as a link with a plain verb:

| From | Column | Link | To |
|---|---|---|---|
| medications | prescriber_id | prescribed by | care_contacts |
| medications | pharmacy_id | filled at | care_contacts |
| med_prices | medication_id | price of | medications |
| prescriptions | medication_id | prescription for | medications |
| prescriptions | prescriber_id / pharmacy_id | written by / filled at | care_contacts |
| contact_events | contact_id | with | care_contacts |
| visit_summaries | event_id | summary of | contact_events |
| lab_results | lab_id | tested at | care_contacts |
| lab_results | report_id | in report | lab_reports |
| care_orders | from_contact_id / to_contact_id | ordered by / sent to | care_contacts |
| bills | from_contact_id | billed by | care_contacts |
| bills | event_id / coverage_id | for visit / under coverage | contact_events / coverages |
| coverages | card_front_doc_id / card_back_doc_id | card photo | documents |
| any row with document_id, or a provenance row | — | came from | documents |
| every row | person_id | belongs to | people |

Some rows hold a name as text instead of an id: `visit_summaries.doctor`, `lab_reports.ordering_doctor`, `prescriptions.prescriber_text` and `bills.from_text`. The builder resolves these to a care_contacts row (section 7). Until then the walk matches them by name.

### 4b. The new `graph_links` table: links the columns can't hold

```sql
CREATE TABLE IF NOT EXISTS graph_links (
  id TEXT PRIMARY KEY NOT NULL, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  a_ref TEXT NOT NULL, rel TEXT NOT NULL, b_ref TEXT NOT NULL,
  made_by TEXT NOT NULL,        -- person | builder | approved | rule | migrated
  confidence REAL,              -- 0..1, for builder links
  provenance_id TEXT,           -- the words or photo it came from
  status TEXT NOT NULL DEFAULT 'suggested', source TEXT NOT NULL DEFAULT 'ai',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS gl_a ON graph_links (person_id, a_ref) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS gl_b ON graph_links (person_id, b_ref) WHERE deleted_at IS NULL;
```

**A closed list of links.** Anything else is dropped.

| Link | Example | Who may make it |
|---|---|---|
| for (reason) | metformin, for, type 2 diabetes | the person; the builder (suggested) when the bottle or visit says so |
| mentions | visit summary, mentions, cholesterol | builder |
| same as | "Dr. Patel" (text), same as, care_contacts:Anita Patel | builder (suggested), the person |
| follow up for | care order, follow up for, condition | builder (suggested) |
| monitors | A1c test, monitors, diabetes | **approved content only** |
| can affect test | biotin, can affect test, TSH | **approved content only** |
| interacts with | warfarin, interacts with, ibuprofen | **approved content only** (from the existing interactions data) |
| about (approved page) | lab result A1c, about, `lab:a1c` | rule (by test key or code) |

Health-meaning links (monitors, can affect test, interacts with) are never made by the AI. The builder may only point a person's rows at approved pages and at each other with "for", "mentions", "same as" and "follow up for".

## 5. The approved layer

These are read-only points with their own refs. They ship in the app or arrive with the weekly files.

| Ref | Source today | Count |
|---|---|---|
| `lab:<id>` | `src/data/lab-tests.ts` plus the lab catalog's plain-word pages | 143 tests |
| `drug:<rxcui>` | drug data (Cost Plus, NADAC, shortages, FDA labels by lookup) | by lookup |
| `topic:<id>` | care content and condition explanations | ~100 |
| `price:<seller>:<item>` | `public-data/prices.json` (weekly) | 32+ |
| `place:<npi or id>` | clinics, pharmacies, testing sites (Phase 4 library) | grows |

**Sources: the app, and a GitHub repository.** Approved content comes from two places:
1. what ships inside the app (the lab catalog, care content);
2. **a GitHub repository**, `public-data/` in `fenago/superhealth`, the same place the weekly price file lives.

The phone downloads the repository's files over HTTPS (`raw.githubusercontent.com`), with no account, and keeps the last good copy.

Using a repository gives us:
- every change as a commit, with its history and its date;
- a pull request for anything a clinician must review (approved links, plain-word pages);
- a scheduled GitHub Action that can grow the library each week, as the price file does now;
- a public record of exactly what the app tells people.

A file is accepted only if it passes the same kind of checks as `price-file.ts`: version, https links only, known kinds, sane numbers. Each downloaded point records the commit or date it came from, so answers can say "from Super Health's library, updated Dec 14".

Planned files in `public-data/`:

| File | What |
|---|---|
| `prices.json` | prices (exists) |
| `library.json` | clinics, coupons, testing sites, telehealth (Phase 4) |
| `approved-links.json` | monitors, can affect test, interacts with (clinician-reviewed) |
| `topics/*.json` | plain-word pages |

 (`lab:a1c` monitors `topic:diabetes`, `drug:biotin` can affect test `lab:tsh`) live in one new file, `src/data/approved-links.ts`. A clinician reviews every line before it ships. A person's rows reach the approved layer through the rule-made "about" link. For example, a lab result with `test_key = 'a1c'` is about `lab:a1c`, and a medicine with an rxcui is about `drug:<rxcui>`.

## 6. Vectors: the full EmbeddingGemma 2

**Model**
- `EMBEDDING_GEMMA_2_740M` from react-native-litert-lm 0.9.0: text, images and audio in one vector space.
- Files: 485 MB general, 490 MB in the build labeled "coreai", and chip-tuned Android builds of about 545–900 MB.
- **Fallback:** `EMBEDDING_GEMMA_2_TEXT_270M` (165 MB), only on phones that can't hold the full model (measured in the Phase 1 spike).
- A vector made by one model is never compared with a vector from the other. Each vector row records its model.

**Task prompts.** The library's `EmbeddingTask.document(...)` is used for points and passages, and `EmbeddingTask.searchQuery(...)` for questions. This replaces the hand-written `title: | text:` strings in v1.

**What gets a vector**

| Part | Input |
|---|---|
| row | the point's label plus its key fields, for example "Medicine: metformin 500 mg twice a day, for diabetes, from Dr. Patel" |
| passage | 500–800 character pieces of long text: visit transcripts, letters, extracted document text, chat summaries |
| image | the stored photo of a pill bottle, lab report, bill or card (`documents.file_path`, when `keep_file = 1`) |
| audio | a kept voice note or visit recording |
| approved | every `lab:` and `topic:` page, embedded on the phone the first time (cheap: a few hundred) |

**Storage.** A new table:

```sql
CREATE TABLE IF NOT EXISTS graph_vectors (
  person_id TEXT,               -- NULL for approved points (shared by everyone on the phone)
  ref TEXT NOT NULL,            -- 'medications:7f3a', 'documents:9c1e#p3', 'lab:a1c'
  part TEXT NOT NULL,           -- row | passage | image | audio | approved
  text TEXT,                    -- the passage text (passages only), so the walk can quote it
  model TEXT NOT NULL, dim INTEGER NOT NULL,
  text_hash TEXT NOT NULL,      -- re-embed when the row's text changes
  vec BLOB NOT NULL,            -- Float32, normalized
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (ref, part, model)
);
CREATE INDEX IF NOT EXISTS gv_person ON graph_vectors (person_id, model);
```

**Size and speed.** The model can return vectors of 768, 512, 256 or 128 numbers.
- The Phase 1 spike picks the size with the test set; it starts at 256.
- A heavy user has about 3,000 vectors: 3,000 × 256 × 4 bytes = about 3 MB.
- Searching all of them in plain TypeScript is about 0.8 million multiplications, which takes well under 20 ms.
- expo-sqlite has a `withSQLiteVecExtension` option. We adopt it only if the spike shows it works together with SQLCipher and the person has more than about 20,000 vectors.

**When indexing runs**
- On every save, the changed row is queued and embedded in the background, and the model is freed 60 s later (as v1 does).
- A full rebuild runs on Wi-Fi when the model or vector size changes.
- Old vectors stay in use until the new ones are ready.

**Memory rule.** Gemma 4 E4B and the 740M embedder are separate engines.
- On phones with 6 GB of memory or less, the walk embeds the question, frees the embedder, then loads Gemma to answer.
- On larger phones both may stay loaded.
- The spike measures both on a 4 GB Android phone, an iPhone 12 class phone and the iPhone 17 Pro.

## 7. The builder: inputs become points and links

v1 already has extractors that write rows:
- `snap-parse.ts` and `snap-store.ts` (Magic Snap);
- `extract.ts`;
- `lab-parse-*.ts` (lab reports);
- the pill bottle and insurance card readers;
- `tell.ts` ("Tell me about you");
- the visit notetaker;
- chat memory suggestions.

They stay. The builder is one shared last step after each of them:

1. **Resolve names to rows.**
   1. Exact key first: rxcui, NPI, test_key or LOINC, normalized name.
   2. Then by meaning: the EmbeddingGemma similarity between the new label and existing points of the same kind. At or above the merge line (starting at 0.88, tuned on the test set), it is the same thing. Between 0.75 and that line, the app asks: "Is this the same as Dr. Anita Patel?"
2. **Fill in the FK columns** it can (prescriber_id, pharmacy_id, lab_id…) and add `graph_links` rows for "for", "mentions", "same as" and "follow up for". All of these are suggested, with confidence and provenance.
3. **Add "about" links** to approved pages by code (test key, rxcui), not by AI.
4. **Queue vectors** for the new rows, passages and the photo itself.

For inputs that have no extractor (a pasted letter, a voice note, a chat), Gemma 4 is asked for points and links in **our exact schema**: JSON with the point kinds of section 3 and the link list of section 4b. The doc notes that a Gemma fine-tune on this exact output is the most valuable one (Phase 5); Phase 1 first measures the plain model.

## 8. The walk: how a question is answered

Budget: Gemma 4 runs with `maxContextTokens: 8192` and `maxOutputTokens: 1024` (`src/lib/ai.ts`). After the system prompt, the profile summary and history, **the evidence gets about 2,000 tokens**: roughly 20 short facts and 3 quoted passages.

1. **Start points.**
   - Names in the question are matched to point labels and aliases (the "same as" links). This is fast and exact.
   - The question is embedded and the person's vectors are ranked, along with the approved vectors (top 8, above a floor tuned on the test set).
   - The screen the person is on adds its own points: the medicine page adds that medicine; the Labs hub adds recent lab results.
2. **Walk out 1 to 2 steps** through `FK_LINKS` and confirmed `graph_links`. Suggested links count at half weight and are marked "not confirmed". Each fact is scored by link weight × how recent it is × the start point's score, with at most 25 facts.
3. **Facts from code.** For the points reached, the walk adds computed facts:
   - next fill date (`prescriptions.next_fill_on`, or `days_supply` from the last fill);
   - next lab due (lab day and screenings);
   - the lowest known price, and savings against what they pay now;
   - the result against **the range printed on their own report**;
   - the trend of a series (last value, change over 90 days).
4. **Evidence.** For each fact, its source: the provenance quote, the document and its date ("from your pill bottle photo, Mar 2"). For passages, the best-matching 500–800 characters.
5. **Pack the facts** as a numbered list:

   ```
   [1] Metformin 500 mg twice a day. Prescribed by Dr. Anita Patel. Source: pill bottle photo, Mar 2.
   [2] A1c 7.4% on Jan 3 (their report's range 4.8–5.6). Source: Labcorp report.
   [3] Next A1c due about Apr 3 (every 3 months, from the visit on Jan 5).
   ```

   The model must cite `[n]`, and the app turns each citation into a tappable "from your…" chip.
6. **Not covered.** If no start point clears the floor and no name matched, the app doesn't guess. It says it doesn't know that from their records, and offers the right place: a doctor (video visit or clinic), the pharmacist, or the lab test page.
7. **Safety comes first.** The 911 and 988 red-flag check runs on the raw question before the walk (`detectRedFlags`, unchanged).

**Cloud paths.** When the person uses their own Google or Anthropic key, the walk:
- leaves out sensitive rows;
- obeys the existing consent switches (`cloudAllows('list')` and `cloudAllows('notes')`);
- sends only the packed facts, never the database or the vectors.

The walk replaces `graphContext()` in all three places that call it today:
- `ai-ask.ts`;
- `sensor-tools.ts` (`search_health_history`);
- the Deep memory screen.

## 9. Moving v1 data in

Run once per person, at the first start of the version 2 build:
- Each v1 **chunk** becomes a `documents` row (`subkind = 'note'`, the text in `extracted_text`) and its passages.
- Each v1 **node** is matched to an existing row (section 7, step 1). If nothing matches, it becomes a suggested `loose_facts` row.
- Each v1 **edge** whose verb is on the closed list becomes a suggested `graph_links` row (`made_by = 'migrated'`). Other edges become "mentions" links.
- The old blob is deleted only after the copy is written and counted, the same way v1 moved AsyncStorage into SQLite.

## 10. Delete and forget

- `graph_links` and `graph_vectors` join `HEALTH_TABLES`, so "delete this person" and "delete all my data" (`repo/forget.ts`) remove them.
- Soft-deleting a row hides its links and vectors at once (the walk filters on `deleted_at`). The weekly purge removes them.
- Deleting a document also deletes its image, audio and passage vectors.

## 11. Speed targets (measured on an iPhone 12 class phone)

| Step | Target |
|---|---|
| Embedding a question (embedder already loaded) | under 150 ms |
| Loading the embedder from cold | under 2 s |
| Start points, walk and packing (no model) | under 200 ms |
| Indexing one saved row in the background | under 300 ms, never on the main thread |
| Full re-index of 3,000 parts | under 10 minutes, on Wi-Fi, and it can resume |

## 12. How we measure "smarter"

The test set (`scripts/graph-testset/`) is a made-up person with records in every table, plus questions with known answers. Each question lists the refs the answer needs. Kinds:
- one-step;
- multi-step;
- with the screen the person is on;
- not covered;
- sensitive (must not leave the phone);
- family (must not cross people).

| Measure | Target, end of Phase 2 |
|---|---|
| Finding the right points: needed refs in the packed facts | 90% or more |
| Multi-step questions with every needed ref | 80% or more |
| Not-covered questions answered "not from your records" | 100% |
| Sensitive or other-person facts packed for a cloud call | 0 |
| Answer has the right key fact, judged on the phone with E4B | 80% or more |

The retrieval measures run in `bun` on a laptop with a stand-in embedder, on every change. The answer measures run on a phone with the real models, once a phase.

## 13. Phase 1 build list

| File | What |
|---|---|
| `src/lib/repo/schema.ts` | `graph_links` and `graph_vectors` in `NEW_TABLES_DDL`, indexes in `INDEX_DDL`, added to `HEALTH_TABLES` |
| `src/lib/graph/points.ts` | `POINT_SOURCES`: kind, label, date and text per table |
| `src/lib/graph/links.ts` | `FK_LINKS`, the closed link list, reading and writing `graph_links` |
| `src/lib/graph/vectors.ts` | the embedder lifecycle (740M, then the 270M fallback), the index queue, search |
| `src/lib/graph/builder.ts` | resolve, link, about-links, queue vectors |
| `src/lib/graph/walk.ts` | start points, walk, code facts, evidence, packing, not covered |
| `src/lib/graph/migrate.ts` | moving the v1 blob in |
| `src/data/approved-links.ts` | the built-in approved links; `public-data/approved-links.json` in the GitHub repository adds to them weekly |
| `src/lib/graph.ts` | becomes a thin shim over `graph/*` until the screens move |
| Profile | the vitamins and supplements question: first questions, "Tell me about you", a section on You; uses the `medications.kind = 'supplement'` that already exists |

## 14. Settled in the Phase 1 spike (measure, then write here)

1. The memory of the 740M embedder next to E4B on 4 GB, 6 GB and 8 GB phones, and on which phones to fall back to 270M.
2. The vector size (768, 512, 256 or 128) by the test set's retrieval score against storage.
3. The merge line and the ask line for "same as", and the floor for "not covered".
4. Whether sqlite-vec works with SQLCipher in expo-sqlite (only needed above about 20,000 vectors).
5. Whether image vectors of photos help answers on the test set enough to be worth their indexing time.

### What we measured (Phase 1, 2026-12-13)

Laptop run of the same EmbeddingGemma 2 weights (ONNX, 4-bit) on the made-up test set: 227 points (Rosa and Leo), 50 questions with an answer in the records. Vectors alone, top 8, before any walking:

| Vector size | Needed points found | Questions with a right start point |
|---|---|---|
| 768 | 71% | 46 of 50 |
| 512 | 70% | 46 of 50 |
| **256 (chosen)** | **70%** | **46 of 50** |
| 128 | 65% | 43 of 50 |

- **Item 2 settled: 256.** It keeps almost all of 768's recall at a third of the storage (1 KB a point).
- Speed on the laptop: the model loads in 5.7 s, 3 texts embed in 49 ms, all 227 points in 6.1 s.
- Vectors alone find 70% of what is needed. The walk (Phase 2) adds the rest by following links from the start points; §12's 90% target is for the walk, not for vectors alone.
- Items 1, 3 (on the phone), 4 and 5 need a development build on a real phone. They are measured when the owner tests, before Phase 5.

### What we measured (Phase 2, the walk, 2026-12-13)

`bun scripts/graph-walk-selftest.ts` (add `--held-out` for the 12 questions written after tuning; set `GRAPH_EMBED_MODULES` to add EmbeddingGemma 2):

| | Tuned set (55) | Held out (12) | Target |
|---|---|---|---|
| Needed points packed | 100% | 100% | 90% |
| Multi-step complete | 14/14 | 3/3 | 80% |
| "Not in your records" said | 4/4 | 2/2 | 100% |
| Needed point in the first 8 facts | 95% | 83% | — |
| Sensitive for cloud, other person, never-refs | 0 | 0 | 0 |

- **Item 3 settled, and it changed the design.** EmbeddingGemma 2 gives every question a best match of 0.70–0.85, whether the answer is in the records or not (the not-covered questions scored 0.71–0.73). So vectors never decide "covered". Coverage comes from names, kinds of thing ("my medicines"), months, the screen, and library topics that lead to the person's own records ("my kidneys" → eGFR → their result). Vectors add start points near the best match only (within 0.05), at a score names and kinds outrank.
- **Half-covered questions.** "What did the surgeon say about my knee surgery?" has knee pain in the records but no surgery. The walk lists the question's health words that nothing of theirs mentions ("surgeon, surgery"), and the AI says that part plainly.
- **Approved knowledge** is background (at most 3, after the person's facts), not a fact slot.
- Every save re-indexes within seconds (repo/base.ts `onDataChanged`), when EmbeddingGemma 2 is on the phone.

### What we measured: the knowledge base (2026-12-15)

`bun scripts/kb-selftest.ts` (set `GRAPH_EMBED_MODULES` to add EmbeddingGemma meaning-numbers;
`KB_VERBOSE=1` lists every miss). The made-up person: 302 documents (a 3,039-line VA export, Labcorp and
Quest reports, a corrected report, bottles, bills, EOBs, Spanish and voice notes), 1,433 passages, 104
things, 625 links with proof; built in about 170 ms on a Mac. 259 questions.

| | Words, things, links | + meaning (EmbeddingGemma) | Goal |
|---|---|---|---|
| Questions passed (half or more of the wanted rows in the first 8) | 224 (86.5%) | 232 (89.6%) | 85% |
| Recall: wanted rows and passages in the first 8 | 70.2% | 73.7% | 85% |
| MRR (1 / rank of the first wanted one) | 0.63 | 0.67 | 0.7 |
| Rows that must not come back (another person's; stopped, asked "now") | 0 | 0 | 0 |
| Private passages that would go to a cloud AI | 0 | 0 | 0 |
| "Not in your records" said when true (14) | 14 | 14 | all |
| Search time per question (Mac) | median 2 ms | median 36 ms | under 100 ms |

By kind of question (with meaning): document 53/57, lookup 26/29, temporal 47/47, synonym 22/24,
misspelling 13/14, Spanish 11/13, private 8/8, not-covered 14/14, other person 16/16, multi-step
15/23, trend 7/14.

- **What made the difference.** Rows *about* a thing (its prices, refills, visits, bills, orders) are
  kept with it, so "how much do I pay for Lantus" reaches the price rows. Months ("May 2023",
  "December"), "since I started atorvastatin" (the day it started) and "when I started Januvia" (the
  rows nearest that day) are times. Each row knows the day it ended (a stopped medicine, a former
  pharmacy), so "now" drops it and plain questions put it after what is true. A long export dates each
  passage by its own entry. Drug classes ("statin", "ARB", "long-acting insulin") name their members.
- **Still weak: multi-step and trends.** "Which doctor started my insulin, and why?" needs the medicine,
  the doctor and the visit in the first 8; search often finds two of three. Trends need both ends of a
  series. The floors in the script sit just under today's numbers (pass 85%, recall 68%, MRR 0.6), so
  anything that makes search worse fails; raise them as search gets better.
- **On the phone** (iPhone 17 Pro Max simulator, SQLCipher): FTS5 works inside the encrypted database;
  "Lisinopril" searched in 7 ms, and tapping a document hit opens it scrolled to the passage,
  highlighted. A failure is kept in `kbStatus` (and logged in development) instead of being silent.

#### At scale (2026-12-15)

`bun scripts/kb-scale/measure.ts [1x 10x 30x export paste] [--dim=256|768]` on made-up data
(`scripts/kb-scale/generate.ts`: the test person's rows 10 and 30 times over, moved back in time with values
nudged; one 1,000-page export with a form feed between pages; one 5 MB pasted log). Mac (M-series, bun),
one run each while other work was running, so ±20%. Build + save in ms; search over the 245 questions.

| | 1x | 10x | 30x | 1,000-page export | 5 MB paste |
|---|---|---|---|---|---|
| Documents, passages | 292, 1,399 | 2,920, 13,981 | 8,760, 41,941 | 293, 6,212 | 293, 9,889 |
| First build + save | 71 + 46 | 457 + 439 | 1,915 + 1,772 | 283 + 345 | 346 + 322 |
| Before this change (rebuilt on every change) | 113 + 51 | 875 + 376 | 3,527 + 1,122 | 679 + 241 | 1,198 + 294 |
| Add 10 documents (app open) | 22 + 11 | 253 + 46 | 1,388 + 115 | 55 + 29 | 40 + 27 |
| Add 10 documents (after a restart) | 28 + 10 | 325 + 41 | 1,606 + 115 | 139 + 26 | 153 + 23 |
| Search, words: median / p95 | 2.1 / 4.1 | 7.6 / 15.9 | 19.4 / 41.5 | 6.9 / 16.5 | 3.4 / 23.9 |
| Search + meaning (256 numbers): median / p95 | 2.2 / 4.1 | 9.7 / 16.5 | 28.2 / 51.8 (768: 43.5 / 62.9) | 8.7 / 19.3 | 5.2 / 31.3 |
| Database (with 256-number vectors) | 4.2 MB (6.3) | 29 MB (49) | 82 MB (140; 768: 250) | 24 MB (32) | 30 MB (44) |
| Memory held by a build / kept after (about) | 11 / 2 MB | 56 / 23 MB | 162 / 41 MB | 27 / 10 MB | 40 / 16 MB |
| Longest the JS thread is held | 19 ms | 122 ms | 999 ms | 80 ms | 118 ms |

- **What changed.** Saving writes only rows that differ (many rows per statement, 2,000 per transaction:
  on the phone each statement is a trip across the bridge, so a full save went from ~1 call per row to
  ~1 per 80). Passages remember a key of their text (`h`), of the things named in them (`mh`) and their
  full-text row (`fts`), so one passage's search row is replaced without scanning the index. The build is
  linear (no list searched per row) and reuses the names found in unchanged passages. Search: the
  vectors are read once into one block of memory and kept until they change (not every vector on every
  question), the "newest passages naming it" query picks 200 from an index before reading any text, and
  the record queries start from the thing's records instead of every source of the person. Search
  results are the same as before, hit for hit, on all 259 questions at 1x and 10x.
- **What is still slow: `graph/links.ts` `buildEdges`.** At 30x it takes ~1.1 s of every build (it is the
  999 ms the JS thread is held, and most of "add 10 documents" at 30x): `resolveContact` filters every
  contact and re-splits their names for every row, the medicine × condition × topic rule re-splits words
  each time, and each "same as" link is checked against every link with `out.some`. Precomputing the
  name words and using a Set makes it about 0.2 s (owner: graph; not changed here).
- **On a phone.** Hermes has no JIT and expo-sqlite crosses a bridge per call, so expect each Mac number
  to be about 3 to 10 times slower: at 30x, adding 10 documents ~5–15 s (mostly `buildEdges`; ~1–2 s
  once it is fixed), a first build 10–40 s (in the background, with progress), search 60–400 ms. Not yet
  measured on a phone; a Release build on a device with a 10x person is the next step.
- **Memory.** Meaning-numbers kept in memory are passages × 256 × 4 bytes (41 MB at 30x); the names found
  are kept only up to 15,000 passages (~10 MB). Both are dropped when the app goes to the background.

### Phase 4: the resource library (2026-12-13)

- `src/lib/library.ts` builds the library only from data already checked by hand in the app: makers' self-pay prices (Ozempic, Wegovy, Zepbound), each lab test's cheapest cash offer, video-visit prices, the HRSA health-center finder, the CDC testing finder. 15 items; never invented.
- Files in the GitHub repository: `public-data/library.json` (rebuilt by the weekly job after the price check) and `public-data/approved-links.json` (changed only by a reviewed pull request; `public-data-check.yml` runs `scripts/library-selftest.ts` on it). Phones download both weekly on Wi-Fi and keep the last good copy; a bad file is ignored.
- In the graph: items are approved points (`price:` and `place:`), linked by what they are about (the A1c offer → the A1c test), the brand medicines they price, and who they are for (no insurance → health centers and video-visit prices). The walk adds up to 3 library items after the person's facts; health centers come first on a tie.
- Not yet in the library (no checked data to build from): hospital financial-assistance programs, free clinics by area, drug-maker patient-assistance programs beyond the three brands.

### Phase 6: devices, records and family (2026-12-13)

- **Devices.** Readings from a watch, cuff, scale or meter (Apple Health, Health Connect; `health-import.ts`) are one series point per reading kind, `series:vital.<name>@<person>` (`points.ts vitalRows`), like logged entries, so a month of daily readings doesn't crowd out the person's records. The walk reads them as a trend ("186 lb on Oct 1, now 182.4 lb on Dec 12") and names the source ("their watch, cuff, scale or meter"). A reading the person typed stays its own point. New kind words: sugar, weight, heart rate, oxygen, watch/cuff/scale (English, Spanish, Haitian Creole).
- **Hospital records.** `graph/fhir.ts` (pure) reads FHIR R4: a Bundle from a patient portal's "download my record", a list of resources, or Apple Health Records' `{fhirResource}` records. Lab results (through the same `cleanRow` as a photographed report), vitals, medicines (by reference too), conditions, allergies, shots and procedures. Entered-in-error, refuted and not-done records are skipped; nothing missing is guessed. HIV, STD, pregnancy and drug-screen codes or names are marked sensitive. `records-import.ts` saves them as suggestions in the person shown, with `source_detail = 'health_records'` and `source_ref = 'fhir:<Type>/<id>'` (never twice); the walk says "their hospital record". The file picker is on the Connect Apple Health / Health Connect screen.
- **Not done: reading Apple Health Records and Health Connect's medical records on the phone.** Apple's needs the `@react-native-healthkit/health-records` package, the Clinical Health Records entitlement and App Review; Health Connect's medical records aren't in `react-native-health-connect` 5.2. Both give the FHIR `fhir.ts` already reads, so it's one native step, a new build and the owner's OK.
- **Family.** Each person's graph is walked only by itself (other person: 0 on both question sets). With the app lock on, switching to another family member asks for Face ID or a fingerprint first (`lock.tsx unlockPerson`).
- **Already there:** the visit recorder asks for the doctor's OK before recording (Florida needs everyone's consent).
- Test set: 3 new questions (q56–q58: a scale's weight trend, a child's oxygen readings from Health Connect, a shot from a hospital record); all pass. `scripts/graph-records-selftest.ts`: 24 checks on a made-up record.

### Phase 7: the health map (2026-12-13)

- The Deep memory screen (`app/(home,you,map,more,ask)/tools/graph.tsx`) is now the health map. `graph/map.ts` (pure) lays out one person's graph: them in the middle, then six groups (health, medicines, tests, readings, care team, money), up to 7 dots a group ("+3 more"), lines for links. A prescription folds into its medicine; only each test's newest result is drawn.
- Badges come from the records only: **late** (an order, bill or refill date passed), **due soon** (within 14 days), **ask your doctor** (a result outside the range on their own report), **costs too much** (a known price $5 or more a fill below what they say they pay now). "What needs you" lists them in words above the map.
- Tap a dot: everything linked to it (never another person's; private results hidden), "Ask about this" (opens Ask with the question), "Open the record", and remove the AI's suggested links. Dots are drawn with plain views (no new library); each is a button with its full name and badge for screen readers, and the map is also listed in words.
- Private results stay off the map until the person turns them on (Face ID or fingerprint first when the lock is on), for one person at a time.
- It fills in as they go: a new person sees "Your map starts here" with Answer a few questions and Snap a pill bottle, and the map redraws a few seconds after every save (`onDataChanged`).
- Checked on web with the test set's family (temporary route, removed): layout, labels and the tap highlight. `scripts/graph-map-selftest.ts`: 30 checks. Not yet checked on a phone.
