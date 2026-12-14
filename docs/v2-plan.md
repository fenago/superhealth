# Super Health version 2: the plan, in phases

December 13, 2026. Version 1 ends at build 32 (main 8287a38). The source is the owner's doc "Getting more out of Gemma 4: Learning Voyage and the Health Super List", the Super Health parts only, including its newer sections "Graph at the center" and "GraphRAG".

**The big idea of version 2:** a knowledge graph of the person's health, searched with EmbeddingGemma 2, is the center of the app.
- Every input writes to the graph.
- Every answer starts by walking it.
- Every action writes back to it.

Every phase serves the three promises: talk to a doctor, affordable medicine, affordable lab tests. The version 1 rules stay:
- AI runs on the phone (Gemma 4), or on the person's own Google key, or their own Anthropic key. Never on a Super Health server.
- Show, don't diagnose.
- Both iPhone and Android.
- Searches send only names, codes or a ZIP. Never health details.

We build one phase at a time, in this order: 0, 1, 2, 3, 4, 6, 7. Phases 5 (fine-tuning) and 8 (MCP server) come last, after the owner has tested the rest. Each phase ends with checks, a simulator walk-through and a TestFlight build.

---

## Where we start: what version 1 already has

| Piece | Version 1 today | The gap |
|---|---|---|
| SQLite database | About 30 tables, one row per thing: people, conditions, allergies, medications, prescriptions, care contacts (doctors, pharmacies, labs), visits, visit summaries, lab results and reports, vitals, vaccines, procedures, coverages, bills, care orders, documents, facts, chat summaries. It also has provenance and field history. Many rows already point at each other: a medication points to its prescriber and pharmacy, a lab result to its lab, a bill to who sent it. | These links exist, but nothing walks them to answer questions. |
| "Deep memory" graph (`src/lib/graph.ts`) | Points, links and up to 400 text passages per person, saved as one JSON blob. Words are matched by name. EmbeddingGemma 2 (text, 270M) is used only if "smarter search" is turned on, and vectors are cut to 128 numbers. | Separate from the database, so it doesn't know the real medicine, doctor and lab rows. Off by default. Capped at 400 passages. |
| Gemma 4 on the phone | E2B or E4B through LiteRT-LM | E4B isn't the default yet |
| Tools the AI calls itself | 24 read-only tools (`src/lib/sensor-tools.ts`): weather, steps, health data, medicines, prices, coverage, recalls, explaining a lab test, finding a doctor… | They read; they don't write back to a graph |
| Opening features from chat | The AI can open any of the 79 features and suggest facts to save (`src/lib/agent.ts`) | No skill reads the graph before acting |
| Approved content | Lab catalog (143 tests with plain-word explanations), care content, drug data (Cost Plus, NADAC, shortages), the weekly price file | Not linked to the person's records |

---

## Phase 0: Architecture and documentation (graph at the center)

**Goal:** the design everyone builds from, written down before any code. Phase 0 also finishes version 1.

### Deliverable 1: `docs/architecture/graph-core.md`, the graph RAG design

1. **One source of truth: the SQLite database.** The graph isn't a second copy. It's a view of the tables plus a few new ones. The JSON graph blob is retired and its passages are migrated in.
2. **Points (nodes).** Every row in a person's tables is a point with a stable reference (`medications:abc`). The kinds of points:
   - person;
   - condition, symptom, allergy;
   - medicine, which can be a prescription, an over-the-counter medicine or a **vitamin or supplement**;
   - prescription;
   - doctor, pharmacy, lab, clinic and telehealth service;
   - visit and visit summary;
   - lab result and lab report;
   - vital, vaccine, procedure;
   - coverage, bill, care order;
   - document;
   - fact, goal, worry;
   - chat summary.
3. **Links (edges).** Two sources:
   - **Links the database already has**, read straight from the tables and never copied: prescribed by, filled at, tested at, for this medicine, billed by, came from this document, referred to…
   - **A new `graph_links` table** for links the database can't express: the medicine treats a condition; the lab test monitors a condition or a medicine; the supplement can affect a lab test; same as. Each row stores who made it (the person, the AI or approved content), how confident it is, and its status: suggested, confirmed or rejected. This is the same pattern as the rest of the database.
4. **The approved layer.** These are read-only points shipped with the app or downloaded each week:
   - the lab catalog and its plain-word pages;
   - condition and medicine explanations (care content, FDA labels);
   - prices, and later the resource library.
   
   The person's points link to it, for example "A1c result → the A1c test page". They never change it. Answers about meaning come only from this layer.
5. **Vectors.** The full EmbeddingGemma 2 (740M: text, images and audio in one space) runs on the phone:
   - The file is `litert-community/embeddinggemma-2-740m-litert-lm`: 485 MB general, 490 MB in the build labeled "coreai" (probably Apple's), and chip-tuned Android builds of about 545–900 MB.
   - It replaces the 165 MB text-only model we ship now.
   - Photos (pill bottles, lab reports, bills, cards) and audio (voice notes, visits) are indexed by meaning next to text. react-native-litert-lm 0.9.0 already accepts image and audio inputs for embeddings.
   - Phones that can't hold it alongside Gemma 4 fall back to the text-only model. Phase 0 measures memory on real phones.
   - We don't use `embeddinggemma-2-medical-lora`: Google labels it an educational demo, not for care.
   - The vectors go in a `graph_vectors` table, one row per point and passage, with the model name and a hash of the text, so a model upgrade re-indexes on its own.
   - We pick the vector size (768, 512, 256 or 128 numbers) by measuring, not guessing.
   - Search is on by default once the model is downloaded.
6. **The builder.** Gemma 4 turns any input into points and links in this schema: a photo, a pasted letter, a chat, a visit, a voice note. Everything it adds starts as **suggested**, with provenance (which photo, which words), and the person confirms with a tap. EmbeddingGemma merges duplicates: "Dr. Patel" is "Anita Patel, MD", and "metformin ER 500" is "metformin".
7. **The walk (graph RAG).**
   1. Find the start points by name and by meaning.
   2. Follow links 1 to 2 steps.
   3. Collect the evidence (documents, passages, approved pages).
   4. Pack it into the phone model's small context.
   5. Answer, pointing to where each fact came from ("from your Jan 5 lab report").
   6. If nothing matches well enough, say "we don't cover that" and offer the right place to go.
8. **Privacy.** Everything stays on the phone in the encrypted database. The own-key paths follow the person's consent switches. Sensitive results (HIV, STD, pregnancy, drug screens) are never sent to a cloud AI and never shown in notifications.
9. **The test set.** 50 or more questions with known answers, many needing several steps:
   - "Who prescribed my metformin and when is my next A1c due?"
   - "Can my supplements affect my thyroid test?"
   - "What did the doctor say about my cholesterol last visit, and what does the test cost?"
   
   Every phase is scored on it, before and after.

### Deliverable 2: the skills, made (done in Phase 0)

Every feature is now a skill in `src/lib/skills.ts`: 69 skills (23 action, 18 answer, 9 camera, 13 measurement, 6 live sessions) and 15 screens that stay as they are. Each skill says what it reads from the graph, what it writes back, whether the person confirms first, and whether it drafts a message (never sends). The Ask boxes, the mic and chat already pick the 1 to 3 skills a question needs. The full table is [docs/architecture/skills-map.md](architecture/skills-map.md), generated from the code. **From now on, new features ship as skills.**

### Deliverable 2b: the graph architecture and the test set

[docs/architecture/graph-core.md](architecture/graph-core.md) and [scripts/graph-testset/](../scripts/graph-testset/).

### Deliverable 3: finish version 1

- Tester feedback on build 32, starting with the pulse check on real phones.
- A lawyer review of the FTC Health Breach Notification Rule.
- Clinician sign-off and the privacy label.
- The missing translations: about 2,750 lines in each of the 8 extra languages and about 1,400 in Spanish and Haitian Creole. Then a native-speaker review.

### An honest note

The graph makes answers grounded and lets the app answer questions that need several steps, which plain search can't. How smart it gets depends on two things we'll measure: how accurately the builder turns inputs into points and links, and how much fits in the phone model's context. The test set keeps us honest.

---

## Phase 1: Build the graph core

- **The new tables:** `graph_links`, `graph_vectors`, and the "point" view over the existing tables.
- **Indexing on the phone:** every row, passage, photo and recording is indexed with the full EmbeddingGemma 2. The index is updated on every save, and rebuilt in the background on Wi-Fi.
- **Migration:** each person's old JSON graph moves into documents, passages and links.
- **The builder:** connected to every input: Snap, pill bottles, lab reports, bills, insurance cards, "Tell me about you", the visit notetaker, chat.
- **Approved-layer links:** lab results link to lab catalog pages, medicines to their drug data, conditions to their explanations.
- **Vitamins and supplements in the profile:**
  - A new question in the first questions and in "Tell me about you": "Do you take any vitamins or supplements?" The answers are quick picks (multivitamin, vitamin D, B12, iron, calcium, fish oil, magnesium, biotin, herbal, other) or "None".
  - Medicines get a kind: prescription, over-the-counter or supplement. A "Vitamins and supplements" section appears on You.
  - Supplements become points linked to tests and medicines. One example: biotin can throw off some lab results (thyroid and heart tests), and the FDA has warned about it. The app tells the person to mention it to the lab, without diagnosing anything.
- **Done when:** the test set shows the graph finds the right points, and the old "Deep memory" screen shows the new graph.

## Phase 2: The super brain on the graph

- **One brain for every way of asking:** the hub "Ask" boxes, the mic on every page, hands-free voice and chat.
- **Each question goes through the walk,** with a short profile summary and the screen the person is on.
- **Answers show where facts came from,** with a visual when it helps.
- **Math in code, not in the model:** prices, savings, ranges and dates.
- **Learning:** each exchange suggests new points and links, and nothing is saved without a tap.
- **Done when:** the multi-step questions in the test set are answered correctly on E4B, on the phone, with no network.

## Phase 3: Skills (features become actions that read and write the graph)

- **Each skill is** a short description, the code that does it, the graph points it reads, and what it writes back. For example, a refill updates the pharmacy link, and a price found becomes a dated price point.
- **EmbeddingGemma picks the 1 to 3 skills a question needs,** so they fit the phone model's context.
- **Order of work:** action skills first, then camera skills, then measurement skills (see the analysis below).
- **The person confirms** anything that saves, books or drafts. A message is drafted for the person to send, never sent by the app.
- **Interactive cards inside answers:** price comparison, a lab value with the report's own range, a cost chart.

## Phase 4: Live public data (a growing library, still downloaded files)

- **The weekly price file grows into a resource library:**
  - drug maker and coupon programs;
  - free and low-cost clinics;
  - free testing sites;
  - telehealth options and prices;
  - more lab tests.
- **A back-office pipeline the owner runs** (Claude Code or Google's ADK, never touching anyone's data):
  1. Research.
  2. Rewrite in plain words.
  3. Check against the rules: no medical advice, a checked date, a real link.
  4. Publish.
- **Source: a GitHub repository** (`public-data/` in `fenago/superhealth`). The library, the prices and the approved links are files there. A weekly Action updates them, a clinician reviews health links by pull request, and the phone downloads them over HTTPS and keeps the last good copy.
- **On the phone,** library items become approved-layer points: a clinic, a coupon, a price with its date. So the brain remembers them and links them to the person's medicines and tests.

## Phase 5: Exact camera reading and a builder that's exact (fine-tune only where needed)

1. **Score the plain model first.** Test Gemma 4 E4B on about 40 held-out photos of each kind:
   - pill bottles;
   - pharmacy receipts and drug boxes;
   - lab reports;
   - insurance cards;
   - medical bills.
   
   Also score how well the builder turns them into points and links.
2. **Fine-tune only what fails,** on a rented cloud GPU, with Google's recipe (a LoRA add-on, exported to LiteRT-LM and shipped as an optional download). The doc calls the most valuable one Gemma trained to output points and links in our exact schema.
3. **Other candidates:**
   - a plain-language rewriter;
   - a safe-answer guardrail that refuses to diagnose or dose and points to a clinic or telehealth.
4. **Training data** is synthetic or from people who agreed. Never a person's photos without consent, and never sensitive results.

## Phase 6: Devices, records and family

- **Measuring devices:**
  - Bluetooth blood pressure cuffs and glucose meters;
  - glucose sensors read with an NFC tap;
  - smartwatch heart rate, sleep and oxygen, through Apple Health and Health Connect.
  
  Each reading becomes a dated point.
- **Health Records:** hospital lab results and medicines, imported through Apple Health Records and Health Connect's medical records, straight into the graph.
- **Daily trends in plain words.** Outside the report's own range, the app says "talk to your doctor".
- **Visit recorder.** It requires the doctor's OK first, because Florida requires everyone's consent to record. It files next steps under the right condition and medicine.
- **Family profiles behind Face ID or a fingerprint.** Each person's graph is searched only by itself.

## Phase 7: The health map (the "wow" moment)

- **The person's graph drawn as one map:** conditions, medicines, supplements, tests, doctors and pharmacies, with what's due, overdue or costing too much.
- **First run:** the map fills in as the person answers a few questions or snaps a pill bottle. It's the first win within 60 seconds.
- **Tap a point** to see everything linked to it and ask about it. The weekly review points at places on the map.

## Phase 8: Super Health MCP server

1. **Build it.** A Super Health MCP server on Cloudflare Workers (Streamable HTTP, `/mcp`). It serves only public data, as tools and resources:
   - lab, video-visit and medicine prices;
   - the resource library (clinics, coupons, testing sites);
   - approved explanations;
   - NPI doctor and pharmacy search.
   
   It holds no health data, runs no AI, and has no accounts. Requests carry only a medicine name, a test or a ZIP.
2. **Use it from the app.** A small MCP client in the app (or the AI Edge Gallery's open-source one; we decide in Phase 0) lets Gemma call it for live lookups the weekly files can't cover. Examples: today's price at one pharmacy, a clinic's hours, travel time with Google Maps.
   - The person approves each call, once or always.
   - Results are saved as dated points.
   - Only the 1 to 3 tools a screen needs are turned on.
3. **Use it outside the app.** The same server works in Claude, the AI Edge Gallery and other MCP apps, and in our own back-office pipeline.

---

## Skills analysis: what we have and what becomes a skill

79 features in `src/lib/features.ts`, plus 24 read-only tools in `src/lib/sensor-tools.ts`.

| Kind of skill | What it does with the graph | Features (count) |
|---|---|---|
| **Answer skills.** Read the graph and answer, often with a visual. | Read only | interactions, explain, lookups, labresults, prevention, hometests, card, coverage, triage, weekly, insights, brief, wins, history, week, alerts, triggers (17) |
| **Action skills.** Do something and write the result back; the person confirms. | Read and write | reminders, refills, cheaper, labtests, labday, telehealth, nearby, visitprep, report, emergency, call, bill, appeal, aid, memory, interview, family, took, meter, pharmacy (20) |
| **Camera skills.** A photo goes in; points and links come out, through the builder. | Write (suggested) | snap, scan, label, pillscan, cabinet, receipt, labphoto, plate, menu (9; plate and menu are parked with food) |
| **Measurement skills.** The skill opens and starts the check; the result is saved as a dated point. | Write | pulse, vitalskit, walktest, steady, hearing, vision, night, mood, fast, fall, technique, steps, checkin (13) |
| **Live sessions.** They stay screens, and their transcript or photos feed the builder. | Write through the builder | visit, translate, skin, journal, handsfree, voice (6) |
| **Not skills.** Settings and displays. | None | lock, simple, motion, widgets, aisettings, persona, chat, ask, graph (becomes the health map), headsup, sensors, progress, wrapped, health (14) |

The 24 tools already in `sensor-tools.ts` become the read half of the answer skills. Some of their lookups (prices, find a doctor, find care nearby) are the first candidates for the MCP server in Phase 8.

**Build order for skills:**
1. The 20 action skills, because they move the three promises: cheaper, refills, labtests and labday, telehealth, nearby and visitprep first.
2. The 9 camera skills, because they feed the graph.
3. The 13 measurement skills.

---

## Not in version 2

- AI on a Super Health server.
- Hosted GemmaOrch or ADK agents that answer people's questions.
- Judging skin, hair or nail photos.
- Food and sugar estimates (parked unless the owner wants them).
