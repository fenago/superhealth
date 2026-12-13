# Super Health version 2: the plan, in phases

December 13, 2026. Version 1 ends at build 32 (main 8287a38). Source: the owner's doc "Getting more out of Gemma 4: Learning Voyage and the Health Super List", Super Health parts only.

Every phase serves the three promises: talk to a doctor, affordable medicine, affordable lab tests. The rules carry over from version 1 unchanged:
- AI runs on the phone (Gemma 4), or on the person's own Google key, or their own Anthropic key. Never on a Super Health server.
- Show, don't diagnose.
- Both iPhone and Android.
- Searches send only names, codes or a ZIP. Never health details.

## What version 1 already has (version 2 builds on it)

| From the doc | Version 1 |
|---|---|
| Gemma 4 E2B/E4B on the phone | Yes (`src/lib/ai.ts`, LiteRT-LM) |
| EmbeddingGemma 2 search on the phone | Yes, text only (`src/lib/graph.ts`, "smarter search") |
| Health profile as one map | Knowledge graph of conditions, meds, labs, doctors and visits, plus passages (graph RAG) |
| Chat that acts | The AI opens app features and suggests facts to save (`src/lib/agent.ts`) |
| Pill bottle and lab report scans | Snap and lab-report reading |
| Cheapest refill, lab prices | Cost Plus, NADAC and the weekly price file |
| Find care nearby | Care near me, pharmacy search (NPI) |
| Sensors | Pulse and breathing check, steps and vitals from Apple Health or Health Connect |
| Talk on every page | Mic in every header, hands-free voice |

## Where the doc and our rules differ

- **GemmaOrch and the ADK in the doc run Gemma 31B on a server**, and that is not allowed for people's questions. We keep the idea ("answer only from approved content") and run it on the phone instead, with EmbeddingGemma and a match threshold.
- **The ADK is still fine for back-office jobs** that never see a person's data, run by the owner. One example: the weekly price job.
- **MCP from the phone** is only for public lookups (prices, clinics, coupons). The person approves each call, and only a name or a ZIP is sent. Anything that can be one list for everyone stays a downloaded file, because then no question leaves the phone.
- **Skin, hair and nail photos stay out**, because judging them amounts to diagnosis.
- **The food and sugar coach is the Health Super List's idea**, not one of our three promises. It's parked unless the owner wants it.

## Phase 0: Finish version 1 properly

- Read tester feedback on build 32, starting with the pulse check on real phones.
- Get the reviews done before more people use the app:
  - a lawyer, on the FTC Health Breach Notification Rule;
  - a clinician sign-off (`docs/clinician-signoff.md`);
  - a privacy label check.
- Fill the missing translations: about 2,750 lines in each of the 8 extra languages, and about 1,400 in Spanish and Haitian Creole. Then get a native-speaker review.
- Make E4B the default where the phone has the memory. Google calls it the most reliable at tool calls. Measure how much context each screen actually uses.

## Phase 1: One super brain (no training needed)

One chat, reachable from every page, that answers about the person, the app and what to do next. It follows five steps:

1. **Find.** Search everything on the phone at once: the profile, the graph, saved documents, past chat summaries, the app's own help (`features.ts`), our approved health content, and the price file.
2. **Locate.** Place the question on the person's map: which condition, medicine or test it's about, and which family member.
3. **Pack.** Give Gemma only what fits: the best few passages, a short profile summary for that area, and the screen the person is on.
4. **Answer or act.** Answer at a 6th-grade level with a visual, or call a skill.
5. **Learn.** Suggest facts to save. Nothing is saved without a tap.

Two more pieces:
- **Approved content only.** If nothing matches well enough, the app says "we don't cover that" and offers the right place to go (a doctor, 911 or 988). It never guesses.
- **Math in code, not in the model.** Prices, savings and ranges are worked out by the app.

## Phase 2: Skills (the app's features as actions)

- **Turn features into skills.** Each feature becomes a small skill: a short description plus the code that does it. EmbeddingGemma picks the 1 to 3 skills a question needs, so they fit the phone model's small context.
- **First skills:**
  - compare a medicine's price;
  - find the cheapest lab for a test;
  - book a video visit (Circle Medical first);
  - set a refill or appointment reminder;
  - prepare for a visit;
  - add a doctor or pharmacy;
  - share my card (by QR code);
  - draft a message for the person to send. The app never sends it.
- **Interactive cards inside answers:** a price comparison, a lab value with the report's own range, a cost chart.
- **Calendar and reminders** for refills and appointments. Sensitive results never appear in notifications.

## Phase 3: Live public data

- **Grow the weekly price file into a resource library:**
  - manufacturer and coupon programs;
  - free and low-cost clinics;
  - free testing sites;
  - telehealth options and prices.
- **A back-office pipeline, run by the owner:**
  1. Research each item.
  2. Rewrite it in plain words.
  3. Check it against the rules: no medical advice, a checked date, a real link.
  4. Publish it.
- **Optional MCP for live lookups**, such as Google Maps for travel time to a clinic. Location is rounded and the person approves each call.
- **Decide first:** write our own small MCP client, or reuse the AI Edge Gallery's open-source one.

## Phase 4: Exact camera reading (fine-tune only where needed)

1. **Score the plain model first.** Test Gemma 4 E4B on about 40 held-out photos of each kind:
   - pill bottles;
   - pharmacy receipts and drug boxes;
   - lab reports;
   - insurance cards;
   - medical bills.
2. **Fine-tune only what it gets wrong.** Train a small LoRA add-on, using a rented cloud GPU (the Mac Studio isn't the right machine for this recipe). Export it to LiteRT-LM and ship it as an optional download.
3. **Other candidates:**
   - a plain-language rewriter;
   - a safe-answer guardrail that refuses to diagnose or dose and points to a clinic or telehealth.
4. **Training data** must be synthetic or from people who agreed. Never a person's photos without consent, and never sensitive results.

## Phase 5: Devices, records and family

- **Measuring devices:**
  - Bluetooth blood pressure cuffs and glucose meters;
  - glucose sensors read with an NFC tap;
  - smartwatch heart rate, sleep and oxygen, through Apple Health and Health Connect.
- **Health Records:** import lab results and medicines from hospitals, through Apple Health Records and Health Connect's medical records.
- **Daily trends in plain words.** When a value is outside the report's own range, the app says "talk to your doctor".
- **Visit recorder.** It requires the doctor's OK first, because Florida requires everyone's consent to record. It turns the visit into next steps, filed under the right condition and medicine.
- **Family profiles behind Face ID or a fingerprint.** Each profile is searched only by itself.

## Phase 6: The health map (the "wow" moment)

- **Show the person's health as one map**, built from the graph: conditions, medicines, tests and doctors, with what's due, what's overdue and what's saving money.
- **First run:** the map fills in as the person answers a few questions or snaps a pill bottle. It's the first win within 60 seconds.
- **The weekly review** and the super brain both point at places on this map.

## Not in version 2

- AI on a Super Health server.
- Hosted GemmaOrch or ADK agents that answer people's questions.
- Judging skin, hair or nail photos.
- Food and sugar estimates (parked).
