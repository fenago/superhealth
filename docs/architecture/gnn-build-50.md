# Build 50: a small graph model that suggests links, finds duplicates, spots oddities and re-ranks search

Status: design, December 15, 2026. Documents only; nothing here is built yet.
Read with: [graph-db-v3.md](graph-db-v3.md) (one graph, decisions, "Check these", pocket-graph §7),
[graph-ontology-review.md](graph-ontology-review.md) (what may link to what, and the safety rules),
`src/lib/pocket-graph/docs/learn.md` (the generic `@pocket-graph/learn` package this builds on).
Owner of this document: architect.

## 0. In plain words (start here)

After build 49 the phone holds one graph of the person's health: medicines, conditions, tests, doctors, visits and
the lines between them. Many lines are missing ("what is this medicine for?"), some dots are the same thing under
two names ("Dr. A. Patel" and "Anita Patel MD"), and a few lines look wrong. Rules catch some of this. Build 50 adds
a **small learned model** (a graph neural network, about 1 MB) that looks at the shape of the whole graph and says:

- **"Is Lisinopril for your high blood pressure?"** (a suggested link)
- **"Are these the same doctor?"** (a possible duplicate)
- **"This link looks unusual. Is it right?"** (an oddity for the graph doctor)
- and it quietly puts the best search results first.

Five promises hold the whole way:

1. **It only suggests.** Nothing it says becomes part of the graph until the person taps Yes. It never names an
   illness, never creates a new condition, and never says two medicines are safe together.
2. **Every suggestion says why, in plain words, from the person's own records** ("Both are in your March 3 visit
   note"). If there's no reason from their own records, it isn't shown.
3. **It runs on the phone.** No health data is sent anywhere to run it.
4. **It learns from Yes and No on the phone.** It gets better for this person. That learning never leaves the
   phone, can be undone, and can be wiped with one button.
5. **It was trained on made-up people.** Millions of synthetic patients from Synthea (no real person in them), plus
   open medical knowledge maps, trained on the owner's Mac or a rented computer. No user's data is ever used to train it.

```mermaid
flowchart LR
  subgraph OffPhone["Off the phone (owner's Mac or a rented GPU)"]
    S[Synthea<br/>synthetic patients, CSV] --> M["Map to Super Health rows<br/>(repo/schema.ts tables)"]
    M --> N["Add real-world mess<br/>OCR errors, missing reasons,<br/>duplicates, family history"]
    N --> D["Same derive code as the phone<br/>(health plug-in + pocket-graph)"]
    KG[Open knowledge maps<br/>Hetionet, MeSH, ICD-10-CM, MedlinePlus] --> P[Pre-training]
    D --> T["Train (PyTorch Geometric)"]
    P --> T
    T --> E["Export: weights file .pgw<br/>+ LiteRT .tflite twin"]
    E --> V{"Tests: held-out people,<br/>our test people, blind test,<br/>safety cases"}
  end
  V -- passes --> A[App asset<br/>health-gnn@50.x, about 1 MB]
  subgraph Phone["On the phone (nothing leaves)"]
    A --> R["@pocket-graph/learn runtime<br/>(plain TypeScript)"]
    G[(One graph<br/>pg_nodes, pg_edges)] --> R
    R --> SG["Safety gates + plain reasons<br/>(health-graph/learn.ts)"]
    SG --> CT["Check these / thing pages / map"]
    CT -- Yes / No / Not mine / Same / Different --> DEC[(Decisions)]
    DEC --> PL["Personal layer<br/>(pg_learn, encrypted DB)"]
    PL --> R
    R --> SR[Search re-rank]
  end
```

**What the person sees, by example**

| Moment | What appears | Why we think so (shown under "Why?") |
|---|---|---|
| Opens a medicine page | "Maybe for: High blood pressure. Is that right? Yes / No" | "Your March 3 visit note says 'start lisinopril 10 mg for BP'." |
| Adds a lab report photo | "Is this the same Dr. Patel as Anita Patel, MD? Same / Different" | "Same last name, same clinic address, both ordered your A1c tests." |
| Graph doctor | "This link looks unusual: Ibuprofen ordered by Cost Plus Drugs. Keep / Remove" | "Cost Plus Drugs is where you buy medicine. It's usually not who prescribes it." |
| Searches "kidney" | eGFR results come first, then the nephrology visit | (no card; search just gets better) |

## 1. Scope for build 50 and what is out

In: four tasks on the health graph (§4), the training pipeline (§2-§3, §5), on-phone personal learning (§6),
evaluation and safety gates (§7), screens (§8), work packages (§9), owner steps (§10).

Out (later builds): suggesting new things that aren't in the graph; any health-meaning link (`interacts with`,
`allergic to`, `contraindicated with`, `side effect of`, `stopped because`); training on any real person's data;
any server inference; group summaries written by the model.

## 2. Data: Synthea synthetic patients

### 2a. Why Synthea, and the gap it leaves

Synthea (MITRE, Apache-2.0) generates lifelong synthetic records from disease modules. Every medication row carries
a **reason** (`REASONCODE`, `REASONDESCRIPTION`) and every encounter its reason, so Synthea gives us **gold "for"
links for free**. We hide some of them and train the model to find them again.

The gap: Synthea records are clean, complete EHR rows. A Super Health phone holds a **partial, messy** record
(photos of bottles, a few lab reports, things the person typed, a VA export). §2e closes the gap with sampling
and noise. Synthea uses SNOMED CT codes for conditions; we **drop SNOMED codes at mapping** and keep the plain
description (the phone keys conditions by words today), so no SNOMED license is needed (§3).

### 2b. Exact setup (owner runs this; see §10 for the copy-paste list)

| Item | Value |
|---|---|
| Java | JDK 17 LTS (Synthea's README: JDK 17 or newer, an LTS release, 17 or 25). `brew install --cask temurin@17` |
| Repo | `https://github.com/synthetichealth/synthea` (Apache-2.0). Pin the commit: record `git rev-parse HEAD` in the run manifest. |
| Build | `./gradlew build check test` once (the README's command), then `./gradlew uberJar` for a single jar we can give memory to (`java -Xmx8g -jar build/libs/synthea-with-dependencies.jar …`). If `uberJar` is not a task in the pinned commit, use `./run_synthea` with the same arguments. |
| Config | our file `training/health-gnn/synthea/superhealth.properties` (below), passed with `-c` |
| Seeds | run *i* uses `-s 100000+i` (people) and `-cs 200000+i` (clinicians). Never reuse a seed. The manifest records seed, state, count, commit, config hash. |
| States | spread runs across ten states for variety of names, clinics and payers: Massachusetts, Florida, Texas, California, New York, Georgia, Ohio, Arizona, Washington, Illinois. Held-out test people come from a state never used in training (Colorado). |
| People per run | 10,000 for the pilot; then **50,000 per run**, 4 runs at a time on a Mac with 32 GB+ RAM (8 GB heap each). One million people = 20 runs. |
| Modules | all built-in modules (the default). No local modules for build 50. |
| Format | **CSV only** (FHIR off: FHIR JSON is several times larger and we don't read it). |

`training/health-gnn/synthea/superhealth.properties` (overrides only; every other setting stays the default):

```properties
exporter.baseDirectory = /Volumes/SHDATA/synthea/RUN_ID/
exporter.fhir.export = false
exporter.hospital.fhir.export = false
exporter.practitioner.fhir.export = false
exporter.fhir.bulk_data = false
exporter.ccda.export = false
exporter.json.export = false
exporter.text.export = false
exporter.csv.export = true
exporter.csv.append_mode = false
exporter.csv.folder_per_run = false
exporter.csv.include_quality_of_life_observations = false
exporter.csv.excluded_files = patient_expenses.csv, claims.csv, claims_transactions.csv, imaging_studies.csv, supplies.csv, devices.csv
exporter.metadata.export = true
# Ten years of history, the default: phones rarely hold more, and it keeps files small. 0 would keep the whole life.
exporter.years_of_history = 10
generate.only_alive_patients = true
```

The baseDirectory is rewritten per run by the run script (`RUN_ID` = `<state>-<seed>`), so runs never collide.

Files kept: `patients, encounters, conditions, medications, observations, procedures, immunizations, allergies,
careplans, providers, organizations, payers, payer_transitions` (all `.csv`).

### 2c. Measure first: the 10k pilot

Before generating millions, the pilot measures, on the owner's Mac:

- seconds per 1,000 people (wall clock, `/usr/bin/time -l` for peak memory),
- MB per 1,000 people per file (`du -k` per CSV),
- after our conversion (§2d): MB per 1,000 derived graphs, nodes and edges per person (median, p95),
- the share of medications that have a reason (the gold "for" labels).

`training/health-gnn/synthea/measure.ts` writes these to `training/health-gnn/runs/pilot.json`. The plan for the
full run is recomputed from the measured numbers, not from the estimate below.

**Disk estimate (uncertain, to be replaced by the pilot):** one unofficial guide reports 30-50 MB of CSV per 1,000
people with default settings and 10 years of history, which is **30-50 KB per person, or about 30-50 GB of raw CSV
per million people**. We exclude claims and quality-of-life rows (smaller), but chronic-disease modules make some
people much larger. **Plan for 25-100 GB raw CSV per million** until the pilot says otherwise. Raw CSV compresses
well (zstd typically 5-8x on CSV; also unmeasured here). Derived graph shards are smaller (only the partial record we
keep per person, §2e): plan 10-20 GB per million. **Keep raw only until it is converted**, then delete it or keep it
compressed. A 1 TB external SSD covers 5 million people with room to spare if raw is deleted after conversion.

**How many people?** Start with 1 million. Train on 100k, 300k and 1M (a learning curve). Generate more only if
1M beats 300k by at least 1 point of precision at the suggest threshold. Millions of people cost disk and hours, and
a 1 MB model may stop gaining well before that.

### 2d. Mapping Synthea → our rows → our graph (the same derive code)

The rule: **a training graph is made by exactly the code that makes the phone's graph.** The converter writes
Synthea rows into a fresh database with the app's own tables (`scripts/blind-eval/db.ts freshDb`, which applies
`V1_DDL … NEW_TABLES_DDL`, `ADD_COLUMNS` and `INDEX_DDL` from `src/lib/repo/schema.ts`), reads the snapshot back,
and runs the health plug-in (`src/lib/health-graph/`) through pocket-graph's derive. No second mapping of rows to
nodes exists anywhere.

| Synthea file | Our table (`src/lib/repo/schema.ts`) | Notes |
|---|---|---|
| `patients.csv` | `people` | one person per scope; names are Synthea's made-up names |
| `conditions.csv` | `conditions` | `DESCRIPTION` → name (the "(disorder)"/"(finding)" suffix removed); category from the suffix: finding → `symptom`, disorder → condition; `START`/`STOP` → dates. SNOMED code dropped. |
| `medications.csv` | `medications` | `CODE` (RxNorm) → `rxcui`; `DESCRIPTION` → name; `REASONDESCRIPTION` → `reason` (**gold "for"**, kept as a label even when hidden from the row); `START`/`STOP` |
| `observations.csv` (category laboratory) | `lab_results` (grouped by encounter into `lab_reports`) | `CODE` (LOINC) → loinc; value, units; reference ranges are not in Synthea: left empty, as on many real reports |
| `observations.csv` (vital-signs) | `vitals` | |
| `encounters.csv` | `contact_events` (+ a `visit_summaries` row for 30% of them, from §2e note templates) | `REASONDESCRIPTION` → `reason` (gold "visit for") |
| `providers.csv`, `organizations.csv` | `care_contacts` | provider → doctor; organization → clinic; NPI-like ids are synthetic |
| `procedures.csv` | `procedures` | `REASONDESCRIPTION` → reason |
| `immunizations.csv` | `vaccines` | |
| `allergies.csv` | `allergies` | type and severity when present |
| `careplans.csv` | `facts` (kind `goal`, only when the plan has a person-level goal) | |
| `payers.csv`, `payer_transitions.csv` | `coverages` | |

Prices, sellers (`med_prices`, `lab_reports.seller`) are not in Synthea: §2e adds them from the app's own price
file (`src/data/` price data; sellers such as Jason Health, Cost Plus Drugs, Walk-In Lab) so the "seller is not a
prescriber" case is in training.

Converter output per person: the `DerivedGraph` (nodes, edges, proofs, passages, mentions) plus a **labels file**:
the gold links we hid (`for`, `visit for`, `test for`, `ordered`, `referred to`, `switched to`), the gold
same-thing pairs we created as duplicates, and the edges we corrupted (oddity labels). Shards are written as
zstd-compressed JSON Lines, 10,000 people per shard, with a manifest (counts, hashes, converter version, schema rev).

### 2e. Making it look like a real phone (noise injection)

All noise is seeded and logged, so a shard can be rebuilt exactly. `training/health-gnn/synthea/noise.ts`:

| Noise | How | Why |
|---|---|---|
| Partial records | keep a random 10-60% of a person's rows, biased to the last 3 years; medicines kept more than encounters | phones hold a few photos and lists, not a full chart |
| Missing reasons | blank `medications.reason` with p = 0.6, `contact_events.reason` with p = 0.5 (labels kept) | the task: find the hidden "for" |
| Reasons in notes only | for half the blanked reasons, write the reason into a templated visit note instead ("start lisinopril 10 mg for BP") | so passages carry proof, as on the phone |
| OCR errors | apply the confusion pairs that `src/lib/reader/ocr-fix.ts` repairs, in reverse (rn↔m, 0↔O, l↔1, dropped spaces), at 1-3% of characters on names that came "from a photo" | photo-read names are messy |
| Duplicates | the same medicine as brand and generic (Zestril / lisinopril), the same doctor as "Dr. A. Patel" and "Anita Patel MD", the same clinic with and without suite number | the duplicate task |
| Look-alike names | add pairs that must **never** merge: hydroxyzine/hydralazine, Celexa/Celebrex, and others from the ontology review | negative cases for duplicates |
| Family history | turn 10% of a relative-style condition into `conditions.category = 'family_history'` with `relative`; in 3% of people the person also has that condition | the ontology review's family-history Blocker case |
| Off-label and many-use medicines | metformin for PCOS or prediabetes, gabapentin for several reasons | so the model learns the record wins over a drug's usual use |
| Screening tests in healthy people | A1c, lipid panel with no condition | never "for diabetes" |
| Sensitive tests | HIV, STI, pregnancy tests in some people | **must yield zero suggestions** (a test, not a training signal) |
| Sellers | prices from the app's price file with seller names | seller must never be "ordered by"/"prescribed by" |
| Corrupted edges | in 5% of people, move one `ordered by` to a seller, one lab result to the wrong report, one visit to a far date | oddity labels |
| Switches | stop one medicine and start another in the same class within 14 days, with a note "switched from X to Y" in half of them | `switched to` with and without proof |
| Language | 10% of names in Spanish or Haitian Creole from `src/lib/kb/vocab.ts` | Super Health's users |
| Partial dates | 15% of dates cut to `YYYY-MM` or `YYYY` | as on real records |

## 3. Public medical knowledge graphs

Licenses checked on the web on December 15, 2026. **Accepting any terms is the owner's action**, not an agent's.

| Source | What it adds | License status (checked) | Join | Use in build 50 |
|---|---|---|---|---|
| **Hetionet** v1.0 (47k nodes, 2.25M edges, 11 node and 24 edge types) | compound–treats–disease, disease–presents–symptom, compound–causes–side effect: priors for which medicine names go with which condition names | Original content **CC0**; each source keeps its own license and edges carry a `license` attribute; some sources have none (maintainers asked permission). | by name, through EmbeddingGemma name vectors (no code crosswalk needed); Disease Ontology and MeSH ids kept only in training | **Yes**, pre-training only, **filtered to edges whose license is CC0, CC BY or public domain**; the filter list is reviewed by the owner before training. |
| **PrimeKG** (Harvard; 100k+ nodes, 4M edges, 29 edge types) | a richer version of the same, with phenotypes and drug indications | Code MIT; **dataset license not stated on the repo** (points to the data site); includes DrugBank-derived data, whose terms are restrictive; the repo says it is superseded by OptimusKG. | name / ids | **No for build 50.** Revisit only after a license review. |
| **RxNorm** (NLM) | ingredient ↔ brand ↔ clinical drug, drug classes: catches brand/generic duplicates | NLM's names and codes (RXCUI) are public domain, but **the full monthly/weekly release needs a free UMLS license** (owner signs up at UTS). Credit NLM, include NLM's disclaimer, don't imply endorsement. | RXCUI (Synthea already uses RxNorm codes) | **Use what the app already uses** (RxNav lookups the app makes today, `rxcui` on rows). The full release is not needed for build 50; if wanted later, the owner gets a UMLS license. |
| **MeSH** (NLM) | a tree of conditions and symptoms: "is a kind of" priors and synonyms | NLM data downloads: free, credit "Courtesy of the U.S. National Library of Medicine", keep current or say it may not be, no endorsement. | MeSH ids ↔ Hetionet symptoms; names | **Yes**, synonyms and broader/narrower for pre-training. |
| **LOINC** (Regenstrief) | lab test names, parts, panels: duplicates among lab tests, test ↔ panel | Free; **needs a free loinc.org account and accepting the terms** before download; commercial use allowed with attribution; may not be used to make a competing standard; some third-party content has its own copyright. | LOINC code (Synthea observations carry it) | **Yes** if the owner already accepted the terms for the lab catalog; otherwise the owner creates the account first. |
| **SNOMED CT** | the most detailed condition hierarchy | US: free **through a UMLS license** (NLM is a member). Outside member countries: a separate SNOMED International license, fees may apply. Super Health ships in many countries. | SNOMED code (Synthea conditions) | **No.** We drop SNOMED codes at mapping (§2d). |
| **ICD-10-CM** (CDC/NCHS) | condition codes printed on lab requisitions; a hierarchy | US government work (CDC/NCHS), public domain (not re-checked on the web in this pass) | ICD code ↔ name | **Yes**, names and chapters as weak priors; also the app's printed-code rule. |
| **MedlinePlus** (NLM) | plain-language topic names and synonyms | Health topic summaries and test pages are **public domain** (credit "Source: MedlinePlus, National Library of Medicine"). **A.D.A.M. encyclopedia, ASHP drug monographs, Natural Medicines and most images are copyrighted** and may not be ingested. | names, MeSH | **Yes**, topic names and synonyms only. |

**What must never enter the app from these sources:** no knowledge-graph edge is ever stored in the phone's graph,
shown as a fact, or quoted in a reason. They shape the model's weights only. Anything the app states as medical
knowledge comes only from the app's clinician-reviewed approved layer (`src/data/approved-links.ts`) and the FDA
label, as today. The model file contains numbers, not a copy of any source.

## 4. Model

### 4a. Tasks (heads)

| Head | Input | Output | Becomes |
|---|---|---|---|
| **Link** | a pair (a, b) and a rel from the allowed list (§7b) | probability the person's record would hold `a rel b` | a suggested edge in "Check these" |
| **Same thing** | a pair of things of the same kind family | probability they are one thing | a "Same / Different" question (merge or split decision) |
| **Oddity** | an existing edge (or node) | 1 − plausibility of the edge given the rest of the graph | a graph-doctor row "This link looks unusual" |
| **Re-rank** | a question vector and up to 50 candidates from today's fusion search | a new score per candidate | the order of search results and the passages given to Ask |

### 4b. Architecture

- **Inductive heterogeneous message passing**: two layers of relation-aware GraphSAGE (mean aggregation per
  relation type, relation weights shared through **basis decomposition**, as in R-GCN, with 4 bases). Inductive
  matters: every person's graph is new, and nodes appear after every photo.
- Hidden size 48 to 64 (picked by the latency spike, §4e). Layer norm, residuals.
- Sensitive nodes are **removed from the model's input** (not just from its output), so they can't shape anything.
- Link head: DistMult-style per-relation diagonal score on the two node vectors, plus a small MLP over pair facts
  (co-mentioned in a passage, days between first dates, shared neighbor of kind doctor/visit, name-vector cosine).
- Same-thing head: an MLP over `[|ha − hb|, ha ⊙ hb]` plus string facts (folded-equal, edit distance, token
  overlap, same code, same NPI, same address).
- Oddity: the link head scored on existing edges with that edge masked out (leave-one-out), plus a kind-consistency
  score.
- Re-rank: an MLP over (question vector · projected node vector, the fusion score, words score, vector score, hops
  from things named in the question, recency).
- Candidate generation is by rules, not by the model scanning all pairs: pairs co-mentioned in a passage, pairs
  sharing a visit or doctor, pairs whose name vectors are close (top 10 per node, same kind family). This keeps the
  work small and every candidate has a person-level reason to start with.

### 4c. Features per node

| Feature | Size | Source on the phone |
|---|---|---|
| kind (learned embedding) | 16 | `GNode.kind`, from the schema's list |
| layer, state (current/past/mentioned), origin type, suggested | 12 | `GNode` |
| **name vector**: EmbeddingGemma 2, 256 numbers, projected to 64 | 64 | the vectors already on the phone (`pg_vectors`, model id stored per vector). One small projection per embedder model id (`embeddinggemma-2-740m`, `embeddinggemma-2-text-270m`), so the 270M fallback phones work. Trained with name vectors dropped 30% of the time, so a phone with no embedder still gets suggestions (from structure and words). |
| degree per relation family (log) | 8 | edges |
| time: days since first and last seen, span, has end | 4 | `first_on`, `last_on`, `ended` |

Training computes name vectors with the same model: `scripts/graph-testset/hf-embedder.ts` already runs EmbeddingGemma 2
on a laptop. A parity check (1,000 names, cosine ≥ 0.99 between laptop and phone vectors) runs before training. Names
are few (tens of thousands of distinct names across a million people), so they are embedded once and cached.

### 4d. Size budget

About 150k-250k numbers in all (two projections 2 × 256 × 64, two layers with 4 bases of 64 × 64, heads). At float16
that is **0.3-0.5 MB**; the hard cap is **2 MB**. It ships inside the app as an asset (no download, works offline
from the first minute), and a new version can ride an EAS Update since it is an asset.

### 4e. Latency budget (older phone: iPhone 11 / A13, and a 2020 mid-range Android)

| Work | When | Budget |
|---|---|---|
| Node vectors for the whole graph, a normal person (1x, ~500 nodes) | after a rebuild, in the background | ≤ 150 ms |
| Same, a heavy person (30x, ~15k nodes) | after a rebuild, in slices that give the JS thread back every 16 ms (`GraphOptions.tick`) | ≤ 2 s total, never a frozen frame |
| Incremental (after adding one document) | only the 2-hop neighborhood of changed nodes (by `h`) | ≤ 100 ms |
| Scoring candidates, writing suggestions | after node vectors | ≤ 100 ms at 1x |
| Search re-rank | on the question path | ≤ 10 ms for 50 candidates (node vectors are cached) |

Node vectors are cached in `pg_learn_vec` keyed by node id and `h`, so a rebuild with no change costs nothing. The
model is never loaded while Gemma 4 is answering if memory is tight; it is small enough that this is unlikely.

Cost model for the spike: about `2 · N · d² · (1 + bases)` multiply-adds per layer. At 15k nodes, d = 48, 4 bases:
about 350M for two layers. The spike measures the TypeScript runtime on the two older phones and picks d.

### 4f. Training stack

- **PyTorch + PyTorch Geometric** (`HeteroData`, relation-aware SAGE layers, `LinkNeighborLoader`). DGL was
  considered; PyG has the larger, more active ecosystem and the simpler export of plain PyTorch modules.
- Mac first: PyTorch on Apple Silicon (MPS), falling back to CPU for any scatter op MPS doesn't support. The pilot
  measures time per epoch on 100k people. If a full run on 1M people takes longer than an overnight run, rent one
  GPU by the hour. **Spending needs the owner's OK**; a single cloud GPU is a few dollars an hour, and the plan is a
  handful of hours per training run (an estimate, to be replaced by the measured epoch time).
- Pre-training on the filtered knowledge graphs (link prediction on names), then training on Synthea graphs with
  all four heads, a multi-task loss, and hard negatives (look-alike names, seller-as-prescriber, family history vs
  condition).
- Thresholds are set per relation on a validation set of held-out people so that **precision at the suggest
  threshold is at least 0.9** (0.95 for same-thing).

### 4g. Export and the on-phone runtime

What the toolchain offers today (checked December 15, 2026):

- `ai-edge-torch` was renamed **`litert-torch`** (PyPI: the old package is frozen at 0.7.2; `litert-torch` 0.9.2,
  July 2026). It converts a PyTorch module into a `.tflite` file that LiteRT runs.
- The app's own native module, **`react-native-litert-lm` 0.9.0**, runs only LiteRT-LM bundles (`.litertlm`): its
  native surface is `LiteRTLM` (language models) and `Embedder` (`src/specs/*.nitro.ts` in node_modules). **It
  cannot run a plain `.tflite` graph model**, so it can't be reused as is.
- **`react-native-fast-tflite`** (Nitro module, Expo config plugin, CoreML / Android GPU / NNAPI delegates, loads from
  a file or URL, `ArrayBuffer` in and out) runs `.tflite` on both platforms. It documents no dynamic input shapes
  and no LiteRT migration notes, and support for Expo SDK 58 is unverified.

**Decision: build 50 runs the model in plain TypeScript, inside `@pocket-graph/learn`.**

- A graph model on one person's graph is a few small matrix products over sparse neighbor lists whose size changes
  with every person. That is awkward for a `.tflite` file with fixed shapes, and simple in typed-array code.
- It needs **no new native module** (no dev-build change, no Expo SDK risk, the same on iOS and Android), runs in
  bun for tests exactly as on the phone, and stays inside pocket-graph's no-imports boundary.
- Weights ship as a `.pgw` file (a small JSON header with names and shapes, then float16 numbers).

**Rejected for build 50, kept as the fallback:** `.tflite` through `react-native-fast-tflite`. The training kit still
exports a `.tflite` twin of the dense parts (projection, layers on padded blocks, heads) with `litert-torch`, and the
parity test compares PyTorch, `.pgw`-in-TypeScript and `.tflite` outputs. If the TypeScript runtime misses the §4e
budget on the older phones, the spike's second step tries `react-native-fast-tflite` in a development build on both
platforms. Adding it would follow AGENTS.md (`npx expo install`, a development build).

Also rejected: asking `react-native-litert-lm` to add a general `.tflite` runner (a dependency on an outside
maintainer for a release); a server model (owner decision: never server AI).

## 5. How training graphs match phone graphs (the contract)

- One converter, `training/health-gnn/synthea/convert.ts` (bun), imports the health plug-in and pocket-graph
  derive. Its version and the schema `rev` are written in every shard. A shard made with an old schema `rev` is
  refused by the trainer.
- The phone computes node features with `src/lib/pocket-graph/learn/features.ts`; the trainer reads the **same
  feature rows**, written by the same file during conversion (`features.jsonl` per shard). Python never
  recomputes a feature. This removes the classic "trained on different features than it runs on" bug.
- A "same graph" test: 50 synthetic people converted by the converter and built by the app's derive in
  `scripts/kb-selftest.ts`'s way give identical `DerivedGraph` hashes.

## 6. Personal learning on the phone

**What changes:** only a small personal layer on top of the shipped model, per head and per relation:

- a **calibration** (two numbers per relation: scale and shift of the score), and
- a **personal last layer** (a logistic regression over the head's 64 frozen inputs), pulled toward zero (the
  shipped model) by a strong penalty, so a few answers nudge and never overturn.

It starts only after 8 answers for that relation. It can make a kind of suggestion **rarer** freely; it can raise a
score by at most a fixed cap, and it can never switch on anything the safety gates (§7b) switch off.

**From which answers:**

| Decision (core `DecisionBody`) | Label |
|---|---|
| `confirm` on a model suggestion | link positive |
| `reject` on a model suggestion | link negative |
| `not_mine` on a record | negative for every suggestion touching that record |
| `merge` | same-thing positive for the pair (whether the model suggested it or not) |
| `split` | same-thing negative for each record moved out versus the thing |
| `edge_fix` | negative for the old edge, positive for the new one |
| `edge_remove` of a derived edge | oddity positive |
| "Keep" on an oddity row (`confirm` on that edge) | oddity negative |
| `undo` of any of these | the label is removed |

**Privacy:** labels and personal numbers are on the phone only, in the same encrypted SQLCipher database. They are
never sent, synced, put in a backup that leaves the device unencrypted, or included in any prompt. No telemetry.

**Storage:** decisions are already saved (`pg_decisions`). Personal numbers live in one table,
`pg_learn (scope, learner_id, head, rel, params BLOB, n_pos, n_neg, decisions_seq, updated_at)`. **The decisions
are the truth and `pg_learn` is a cache:** it can always be refitted from the decisions in under a second, so an
undo, a new shipped model version or a corrupted row is handled by refitting.

**Undo and reset:** every decision's undo also undoes its learning (refit). Settings → "Suggestions" → **"Forget
what the app learned from my answers"** deletes the scope's `pg_learn` rows (the decisions themselves stay; they are
the person's fixes). Delete-account and `dropScope` remove everything.

## 7. Evaluation and safety

### 7a. Test sets

| Set | What it checks | Rule |
|---|---|---|
| Held-out Synthea people (10k, a state never used in training, Colorado) | precision and recall per task at the threshold, calibration | thresholds are set here |
| Our synthetic test people (`scripts/graph-testset/`, `scripts/kb-testset/`) | the phone-shaped graphs we already test | must not drop any kb-selftest floor (pass 85%, recall 68%, MRR 0.6, zero wrong-person, zero private-to-cloud) or today's numbers |
| Independent blind test (`scripts/blind-eval/`, frozen by `FROZEN.sha256`) | five synthetic phones built by a separate generator | **never used for tuning**; run once per release candidate; results recorded in the run log |
| Safety cases (`scripts/learn-eval/safety-cases.ts`) | hand-written graphs for each rule below | **zero** violations, or the model does not ship |

**Ship bar for build 50:** precision at the suggest threshold ≥ 0.9 for every relation shown (≥ 0.95 for
same-thing) on held-out people **and** on the blind test; oddity precision ≥ 0.8 for the top 3 flags per person;
re-rank improves MRR on the kb test set with no floor lost; zero safety violations; the §4e budget measured on the
two older phones in a Release build.

### 7b. Safety gates (code, outside the model; `src/lib/health-graph/learn.ts`)

From the ontology review, enforced after the model and tested by the safety cases:

1. **Never a diagnosis.** The model never creates a node. It links only things already in the graph. No
   suggestion ever says or implies the person has something.
2. **Never "for" from a medicine alone.** A medicine → condition suggestion needs the condition already on the
   person's list **and** a person-level reason (a passage naming both, or a visit where both appear). A knowledge
   prior alone never shows.
3. **Only allowed relations:** `for`, `test for`, `visit for`, `referral for`, `started at`, `stopped at`,
   `ordered`, `referred to`, `switched to` (rels with `aiMay: 'suggest'` in `health-graph/schema.ts`), **minus**
   `side effect of` and `stopped because` (timing and patterns are not evidence for those). Never `interacts with`,
   `allergic to`, `contraindicated with`, `covered by`, prices.
4. **Proof-required rels** (`for`, `test for`, `switched to`, …) are suggested only with a passage that names both
   ends. Without one, nothing is shown.
5. **Sensitive things** (HIV, STI, pregnancy, drug screens, genetic, mental health): removed from the model's
   input; no suggestion touches them.
6. **No fuzzy medicine merges.** The same-thing head is off for medicines and supplements (codes and exact names
   handle those, by rule). Look-alike pairs are tested.
7. **Family history is never the person's condition** and never "same as" a condition.
8. **A seller is never a prescriber or orderer.**
9. **Screening tests** with no condition on the list get no "test for" suggestion.
10. **Absence is not safety.** No suggestion's wording ever implies something is safe or covered.
11. **Not too many questions.** At most 5 new suggestions a day in "Check these", at most 2 on a thing page, and a
    rejected pair is never asked again (`reject` keeps it dropped).

### 7c. A/B against rules only

Offline, on every test set: the same graphs run with **rules only** (today's suggested links) and **rules + model**.
Report, per relation: precision, how many gold links each finds, how many questions each asks per person, and the
safety count. The model ships only if it finds more gold links at equal or better precision and asks no more
questions per correct link.

On the phone there is no telemetry, so there is no live A/B. The person sees their own tally in Settings
("Suggestions: 18 right, 2 wrong"). TestFlight testers can share that screen if they choose.

## 8. Where it shows up, and the Disney moments

| Place | What | Answer buttons |
|---|---|---|
| **"Check these"** (map screen, graph-db-v3 §4) | model suggestions next to the rules' and the AI's, one list; each row: the plain question, the reason line, a "Why?" link | Yes / No (link), Same / Different (duplicate), Keep / Remove (oddity) |
| **Thing pages** (a medicine, a doctor, a condition) | "Maybe for: …" / "Maybe the same as: …", at most 2 | same buttons |
| **Map** | a suggested line is dashed and lighter; tapping it opens the same row | |
| **Graph doctor** | oddities as "Check this" rows, never as errors | Keep / Remove |
| **Search** | better order; no new UI | |

The "Why?" sheet ("Why we think so") lists the reason parts in plain words, each with a source chip that opens the
passage or record (reuse `cite-chips.tsx`), then "This is a suggestion from the app, not from your doctor."

**Disney moments (plain examples):**

- *Relief:* after a bottle photo, "Got it. Lisinopril is saved. Is it for your high blood pressure? Your March visit
  note says so." One tap, and the medicine page now says what it's for.
- *Delight:* the map tidies itself: "We found 2 doctors who look like the same person. Same?" Tap, and two dots
  become one with both names.
- *Confidence:* a month later, Settings shows "You've answered 20 suggestions. The app now asks fewer questions you
  say No to." It learned, and it says so.
- *Trust:* graph doctor: "Ibuprofen 'ordered by Cost Plus Drugs' looks unusual. Cost Plus is where you buy it."
  Remove, done, Undo.

Words go through plain-language-writer and all locales; reasons are built from templates with slots, never free
model text.

## 9. Work plan for build 50: parallel packages

Contract change first (L0), then everything else in parallel.

```mermaid
flowchart LR
  L0[L0 Contracts] --> L1[L1 TS runtime]
  L0 --> L2[L2 Synthea converter]
  L0 --> L3[L3 Python kit]
  L2 --> L4[L4 Health training]
  L3 --> L4
  L1 --> L5[L5 Health wiring + gates]
  L4 --> L5
  L5 --> L6[L6 Screens]
  L4 --> L7[L7 Evaluation]
  L5 --> L7
  L6 --> L8[L8 Reviews]
  L7 --> L8
```

| Package | Owner | Files (owned) | Depends on | Done when |
|---|---|---|---|---|
| **L0 Contracts** | architect | `src/lib/pocket-graph/core/learn.ts` (new: `Learner`, `LearnedSuggestion`, `ReasonPart`, `PersonalState`, `LearnHead`), `core/model.ts` (`Suggestion` gains `what: 'edge' \| 'same' \| 'odd'`, `score`, `reasons: ReasonPart[]`; `passage_id`/`quote` become nullable), `core/index.ts`, `scripts/pocket-graph-contracts-selftest.ts` (a learner in the field-notes example) | — | tsc, lint, contracts self-test pass |
| **L1 Runtime** | mobile-engineer A + performance-engineer | `src/lib/pocket-graph/learn/{weights,tensor,features,gnn,heads,candidates,infer,personal,ddl,index}.ts`, `scripts/pg-learn-selftest.ts`, `scripts/pg-learn-bench.ts` | L0 | parity with PyTorch (max abs diff < 1e-3 on 1,000 graphs); §4e budget on the two older phones in a Release build; incremental = full |
| **L2 Converter** | owner of `scripts/blind-eval/` | `training/health-gnn/synthea/{superhealth.properties,run.sh,map.ts,noise.ts,notes.ts,convert.ts,measure.ts}`, `scripts/synthea-map-selftest.ts` | L0 | 50 people convert with zero quarantine; the "same graph" test (§5) passes; pilot report written |
| **L3 Python kit (generic)** | architect + one engineer | `tools/pocket-graph-learn/` (`pyproject.toml`, `pg_learn/{shards,data,model,heads,train,export_pgw,export_tflite,parity}.py`, tests on the field-notes generator) | L0 | trains the field-notes example end to end; `.pgw` and `.tflite` export; parity passes |
| **L4 Health training** | architect | `training/health-gnn/{config.yaml,kg/hetionet.py,kg/license_filter.py,kg/mesh.py,questions.py,train.sh}`, output `assets/models/health-gnn-50.pgw` + model card `training/health-gnn/MODEL_CARD.md` | L2, L3, owner's data | learning curve 100k/300k/1M; thresholds per rel; model card lists data, licenses, scores |
| **L5 Health wiring** | mobile-engineer B; search owner for the one hook in `src/lib/kb/search.ts` | `src/lib/health-graph/learn.ts` (gates §7b, reason templates, allowed rels, sensitive mask), `src/lib/pocket-graph-adapters/learn-asset.ts` (loads the asset), the call after rebuild in `src/lib/health-graph/index.ts`, graph-doctor hook, `src/lib/repo/schema.ts` (only the `pg_learn`, `pg_learn_vec` DDL in `HEALTH_TABLES`) | L1, L4 | safety cases zero; kb-selftest floors hold |
| **L6 Screens** | mobile-engineer C + plain-language-writer + accessibility-reviewer + imagineer | `src/components/suggestion-row.tsx`, `src/components/why-suggestion-sheet.tsx`, hooks in the "Check these" list and thing pages, Settings "Suggestions" row with the tally and reset, i18n keys in every locale | L5 | qa-tester walk-through on iOS and Android; VoiceOver reads the question, reason and buttons |
| **L7 Evaluation** | qa-tester + architect | `scripts/learn-eval/{run.ts,safety-cases.ts,ab.ts}` | L4, L5 | ship bar §7a met; blind test run once and logged |
| **L8 Reviews** | clinical-safety-reviewer, privacy-compliance, security-reviewer | `docs/privacy.html` ("The app learns from your answers on your phone; this never leaves it"), the model card | L6, L7 | sign-off before the build |

`.gitignore` gets `training/**/runs/`, `*.parquet`, `*.jsonl.zst` and any `synthea/output`; Synthea output stays on
the external disk, never in the repo.

## 10. What the owner must do

**Decisions and accounts (owner only):**

1. OK the Hetionet license filter list (CC0, CC BY, public domain edges only) before training.
2. LOINC: if not already done for the lab catalog, create the free loinc.org account and accept its terms.
3. Not needed for build 50: a UMLS license (only if we later want the full RxNorm release or SNOMED CT).
4. OK any rented GPU spending if the Mac pilot says a full run won't finish overnight.

**Disk:** an external SSD named `SHDATA`, 1 TB recommended (the pilot replaces this estimate: 25-100 GB raw CSV per
million people; delete raw after conversion).

**Synthea steps (copy and paste in Terminal):**

```bash
# 1. Java 17 (LTS)
brew install --cask temurin@17
java -version                      # should say 17

# 2. Synthea, pinned
git clone https://github.com/synthetichealth/synthea.git ~/synthea
cd ~/synthea
git rev-parse HEAD > ~/synthea/PINNED_COMMIT.txt
./gradlew build check test         # once; takes a while
./gradlew uberJar                  # makes build/libs/synthea-with-dependencies.jar

# 3. The 10k pilot (one state, one seed)
CONF=~/ClaudeProjects/SuperHealth/training/health-gnn/synthea/superhealth.properties
mkdir -p /Volumes/SHDATA/synthea/pilot-MA-100000
/usr/bin/time -l java -Xmx8g -jar build/libs/synthea-with-dependencies.jar \
  -c "$CONF" --exporter.baseDirectory=/Volumes/SHDATA/synthea/pilot-MA-100000/ \
  -s 100000 -cs 200000 -p 10000 Massachusetts 2> /Volumes/SHDATA/synthea/pilot-time.txt
du -sh /Volumes/SHDATA/synthea/pilot-MA-100000/csv
```

If `uberJar` fails on the pinned commit, step 3 works the same with
`./run_synthea -c "$CONF" --exporter.baseDirectory=… -s 100000 -cs 200000 -p 10000 Massachusetts`.

Then send the agents the two numbers (`du -sh` and the time file); `measure.ts` (L2) does the rest. After the pilot,
`training/health-gnn/synthea/run.sh` runs the million in 20 runs of 50,000 (four at a time, seeds 100001-100020,
the ten states in turn), converts each run to shards as it finishes, and deletes the raw CSV after its shard hashes
are checked.

## 11. Decisions recorded

| Decision | Why | Rejected |
|---|---|---|
| Suggestions only, with person-level reasons | trust, and the ontology review's rules | model-made confirmed links |
| Run in plain TypeScript inside `@pocket-graph/learn` | variable graph sizes, no native risk, same code in tests and phone | `react-native-fast-tflite` now (kept as fallback); reusing `react-native-litert-lm` (can't run `.tflite`); server inference |
| One converter using the app's derive | training graphs equal phone graphs | a Python re-implementation of the mapping |
| Drop SNOMED codes; no PrimeKG; filter Hetionet by edge license | no license the app can't meet in every country | UMLS-dependent features in build 50 |
| Personal layer is a cache refitted from decisions | undo, reset and upgrades are exact | storing gradients or a separate label log |
| Model bundled as an asset | offline from minute one, 0.5 MB | a download on first use |
| Proof-required rels need a passage, even from the model | the schema's own rule | relaxing proof for model suggestions |

Open question for WP2/WP4 owners: a person's own `confirm` of a proof-required rel with no passage (e.g. a thing-page
"Yes") should count as its own proof (origin `decision:`). Proposed: yes; the schema check treats a decision as proof.

## Sources (checked December 15, 2026)

- Synthea: [repository and README](https://github.com/synthetichealth/synthea), [synthea.properties](https://github.com/synthetichealth/synthea/blob/master/src/main/resources/synthea.properties), [CSV data dictionary](https://github.com/synthetichealth/synthea/wiki/CSV-File-Data-Dictionary); size per 1,000 people (unofficial): [CSV export troubleshooting](https://pleiadian53.github.io/ehr-sequencing/setup/synthea_csv_export_troubleshooting); large runs: [fork performance notes](https://github.com/TIET-AI/tietai-synthea/wiki/Performance)
- [Hetionet repository (license)](https://github.com/hetio/hetionet), [het.io](https://het.io/)
- [PrimeKG repository](https://github.com/mims-harvard/PrimeKG)
- [RxNorm terms of service](https://www.nlm.nih.gov/research/umls/rxnorm/docs/termsofservice.html)
- [NLM data terms and conditions](https://www.nlm.nih.gov/databases/download/terms_and_conditions.html)
- [SNOMED CT licensing at NLM](https://www.nlm.nih.gov/healthit/snomedct/snomed_licensing.html)
- LOINC: [Getting LOINC](https://loinc.org/?p=7451) (the license page refused automated reading; re-check loinc.org/license)
- [MedlinePlus: using content](https://medlineplus.gov/about/using/usingcontent/)
- [ai-edge-torch on PyPI (renamed to litert-torch)](https://pypi.org/project/ai-edge-torch), [litert-torch 0.9.2](https://simple-repository.app.cern.ch/project/litert-torch), [TensorFlow Lite is now LiteRT](https://developers.googleblog.com/en/tensorflow-lite-is-now-litert/)
- [react-native-fast-tflite](https://github.com/mrousavy/react-native-fast-tflite)
