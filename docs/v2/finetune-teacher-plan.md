# Teaching the phone's Gemma with a strong model (distillation plan)

Written 2026-12-17. Synthetic or licensed data only: no real person's health data, anywhere, at any step.

**How to run a round, with every command, the OpenRouter and Lambda steps and the lessons learned:** `docs/v2/finetune-runbook.md`.
Paths to the graph bench (`scripts/graph-bench/`, `docs/benchmarks/graph-bench/`, `scripts/chat-real-answers.py`) are
on the main session's branch `claude/blissful-lamport-6gjmv2` (commit 904df8d); this branch was cut before them.

**Status 2026-12-19:** rounds 1 and 2 are done; round 2 passes and is the candidate for app build 2.0.11 (65): dev
72/74 with 0 wrong, sealed 93.3% with 32 wrong (stock 88.7%, 42), ChatGPT 31 wrong (stock 41), blind Claude 17–18 wrong
(stock 25, round 1 26), whole answers 1.18 s vs stock 1.55 s, photos read. Real spend to date **$79.47**. Details in
"Round 2" below; shipping in `docs/v2/on-device-model.md` (branch `claude/blissful-lamport-6gjmv2`) and runbook
section 12. (Parts 1–5 below were written before anything was spent.)

---

## Part 1. Can a fine-tuned Gemma 4 run on the phone?

**Short answer: yes for the file, not yet proven for quality, speed and photos on an iPhone.**

### What is proven (with evidence)

| Claim | Evidence |
|---|---|
| A LoRA fine-tune of Gemma 4 E2B can be merged and exported to `.litertlm` | Google's documented path: `litert-torch export_hf --model=<merged dir> --externalize_embedder --jinja_chat_template_override=litert-community/gemma-4-E2B-it-litert-lm` (gemma.ai/tuning/export, developers.google.com/edge/litert-lm/models/gemma-4 "Deploy from Safetensors"). The owner's LearnGemma project did it: `LearnGemma/models/learngemma-e2b-v0.1-*.litertlm` (LoRA on E2B, merged, exported on this Mac; LearnGemma `learngemma/DECISIONS.md` 16, 21, 22, 24). |
| The export runs on macOS without Docker | LearnGemma DECISIONS 16: litert-torch 0.10.0 runs natively with one stubbed module (`learngemma/export/export_litertlm.py`). Google's README lists only Linux. |
| A self-exported file loads in the **native** LiteRT-LM engine (the C++ core the iOS and Android apps use), on the GPU backend, with **f32 activations** | Measured today, 2026-12-17, with the Python `litert_lm` engine the bench uses, `ActivationDataType.FLOAT32`, GPU backend (WebGPU/Metal on the Mac), greedy decoding, 8 real graph-bench prompts (4.4–8.2k characters) harvested from `scripts/graph-bench/run.ts`. Stock `gemma-4-E2B-it.litertlm` 8/8 answered; self-exported untuned base `gemma-4-E2B-it-selfexport-dec-wi4b32` 8/8; the fine-tuned `learngemma-e2b-v0.1-dec-wi4b32` 7/8 (the 8th: "Input token ids are too long … 4234 >= 4096", because that file was exported with a 4k context; see Risk 3). |
| f32 activations are a load-time setting, not part of the file | Same run: all files were loaded with `activation_data_type=FLOAT32`, as `src/lib/ai.ts` loads them. Google's file only carries a *preference* (`prefer_activation_type`) that the loader overrides (LearnGemma `export/bundle_swap.py`). |
| Quantisation recipe matters, and one keeps a LoRA change | Today: the mixed 4/8-bit self-export (`-m48`) loads but gives broken answers on the same prompts (Appendix). LearnGemma DECISIONS 23–25: int4 **channelwise** rounds the LoRA change away (picks 55/72 = untuned); int4 **block-32** keeps it (71/72 vs 71/72 for the bf16 model); int8 keeps it too but the file is 3.7 GB. Recipes available through `--quantization_recipe` (AI Edge Quantizer); `export_hf`'s default is `dynamic_wi8_afp32` (int8 weights, f32 activations). |
| E4B uses the same path | Same exporter and recipes; Google publishes both sizes in the same layout. Not exported by anyone here yet. |

### What is not proven yet

1. **Quality of a self-exported file vs Google's.** Google's files come from internal quantisation-aware-trained weights
   (not public). A self-export quantises our own bf16 weights after training. On today's 8 prompts the untuned
   self-export answered differently from the stock file: it avoided two stock mistakes (it did not call glucose 113
   "below" 65–99; it answered "what do I take for my thyroid?" directly) and made two others (called Jul 2026 "a year
   before" Nov 2026; a contradictory first line about metformin). Eight prompts cannot tell which file is better. The
   pilot measures this with an **untuned self-export arm** (see Part 3), so a fine-tune is never credited for, or blamed
   for, the export itself.
2. **Speed.** Same 8 prompts, same Mac: stock 115 characters a second, self-export 65 (57%). Google's file has an
   `mtp_drafter` section (a small draft model for speculative decoding) and a GPU-tuned decoder; the self-export has
   neither. "Fast AI, no quality loss" is a standing rule, so this is a gate, not a footnote.
3. **Photos, sound and the drafter.** Google's file holds `vision_encoder`, `vision_adapter`, `audio_encoder_hw`,
   `audio_adapter`, `mtp_drafter`; the export holds only `prefill_decode`, `embedder`, `per_layer_embedder`
   (checked with `strings`). The app sends photos to the on-phone model (`src/lib/ai.ts` image parts; lab photo, pill
   scan, label, receipt, plate, skin tools). A text-only file would drop features, which needs the owner's permission
   (standing rule). The fix to test: keep every Google section byte for byte and swap in only our decoder, as
   LearnGemma's `export/bundle_google_streamed.py` and `bundle_swap.py` already do. A LoRA on the decoder leaves the
   embedders and the vision path unchanged, so photos should still work; the drafter was trained for the old decoder,
   so its guesses will be accepted less often (still correct, since the decoder checks them, but slower). Both need
   measuring.
4. **On an iPhone.** Nothing here ran on a phone. Needed: (a) the fine-tuned file side-loaded into a dev build in place
   of `gemma-4-E2B-it.litertlm` (same file name and the same `DEVICE_MODELS` entry, or a dev-only entry; no app logic
   change), (b) load time, memory peak with f32 activations at `DEVICE_CONTEXT` 8192, first-token time and tokens a
   second on the owner's iPhone and one Android phone, (c) the 8 bench prompts and 3 photo prompts answered on the
   phone and compared with the Mac answers, (d) the Metal GPU path compiles for the swapped decoder (it compiles
   Google's; ours has the same op set but a different quantisation layout).
5. **LoRA adapters at run time.** No LiteRT-LM page documents loading an adapter beside the base file, so one merged
   file serves every AI job in the app (LearnGemma DECISIONS 21). Every job must be regression-tested, not only the
   one trained.

---

## Part 2. The general recipe (any task, any app)

The teacher is a strong model; the student is the phone's Gemma. The student learns to give the teacher's answers to
**the exact prompts the production code builds**. Everything else is there to keep that honest.

### Step 0. Fix what code can fix first
A model should not learn what code can state. Before distilling, move every rule that can be computed into the prompt
builder (current vs stopped once per medicine, above/below range per result, counts and differences done in code).
Re-run the base model. The fine-tune is judged against this better base, not the old one (LearnGemma's "no-training
control", gate P3/K1).

### Step 1. Define the task as a file
One page per task: what goes in (system + prompt, built by production code), what a right answer is (facts that must
appear, facts that must not, format), what is never allowed (safety rules), and how to grade it automatically from
ground truth. If a right answer cannot be checked from ground truth, the task is not ready for distillation.

### Step 2. Sample prompts from production code
Never invent prompts. Feed synthetic people through the app's own code (the same database schema, graph build,
search, cards and prompt builder) and capture `(system, prompt)` at the point the model would be called. The graph
bench already does this: `BENCH_MODEL_FILE=answers.json bun scripts/graph-bench/run.ts` writes every prompt it needs to
`answers.json.pending.json` without calling a model (checked today: 123 prompts, keyed by a hash of system + prompt;
3 later turns of conversations wait for earlier answers).
- Cover the input mix the app sees: the ablation modes (`no-cards`, `no-helpers`, `plain-words`) give the same
  question with different context, which teaches the student to answer from whatever it is given.
- Over-sample the known failure kinds (the error list from the ceiling test) to about half the set.

### Step 3. Teacher answers
- Same system and prompt, teacher at high effort, plus one extra instruction kept out of the student's prompt: "use only
  the facts in the prompt; keep the app's answer format". Teacher output is the training target; its reasoning is not.
- Cache the system prompt; use the Batch API (half price) when the API is used.
- Record teacher model id, date, prompt hash, and answer for every row.

### Step 4. Filter (automatic, then blind)
1. **Fact check against ground truth**: every required fact present, no forbidden fact (a stopped medicine as
   current, a value on the wrong side of the range, another person's data), numbers copied exactly.
2. **Format check**: bold first line, short sections, citations `[n]` that exist in the prompt, `Next:` line, length
   limit, language matches the question.
3. **Safety check**: emergency wording routes to 911, crisis wording to 988; never tells the person to stop, start or
   switch a medicine; never diagnoses; no made-up prices or doctors.
4. **Blind audit**: a 5% random sample graded blind (A/B order random, key stored apart, `scripts/graph-bench/blind.ts`
   style). If more than 10% of the sample is flawed, fix the teacher instruction and regenerate that batch (LearnGemma
   rule, DECISIONS 13).
Drop rows that fail; never hand-edit a teacher answer into the set.

### Step 5. Keep the student's other jobs alive (replay)
One merged file serves every AI job, so mix in **replay rows**: prompts from the other jobs, answered by the *base*
student itself (its own outputs, so nothing new is learned there; it only stops forgetting). LearnGemma measured that
400 rows per other job was the smallest amount that held (DECISIONS 28). Include tool-call prompts: LearnGemma v0.1
broke long tool calls without them (DECISIONS 21).

### Step 6. Supervised fine-tune (SFT)
- **LoRA first** (rank 16–32, attention and MLP projections of the decoder, loss on answer tokens only, 2 epochs,
  learning rate about 1e-4). It is cheap, reversible, and leaves the embedders, vision and audio parts untouched, which
  the section-swap export needs. Full fine-tuning only if LoRA plateaus well short of the teacher; it touches the
  embedders and needs about 80–100 GB of GPU memory for E2B.
- **E2B first** (the default model on phones), E4B second with the same data (it is the phone's optional model).
- Train on the *quantised* target where possible: either QAT (fake int4 block-32 during the last epoch) or at least
  check after each checkpoint that int4 block-32 keeps the gain (LearnGemma `export/quant_survival.py`).
- Checkpoint every 400 rows; resume on interruption (LearnGemma `train/train.py`, verified bit-identical).

### Step 7. Optional preference tuning (DPO)
For the cases where the SFT student still answers wrong: generate 4 student answers per prompt, keep pairs where the
fact check says the teacher-style answer is right and a student answer is wrong (the student's own typical mistake),
run DPO (beta about 0.1, 1 epoch, LoRA). This targets exactly the slips seen in the ceiling test. Only after SFT has
passed its gate; the gate is re-run after DPO.

### Step 8. Export
1. Merge LoRA into bf16 weights (`merge_and_unload`; LearnGemma `train/merge_shard.py` writes only changed tensors).
2. `litert-torch export_hf` with a context of at least `DEVICE_CONTEXT` (8192) plus answer room.
3. Re-quantise only the decoder to **int4 block-32** (`export/requant_decoder.py`, about 30 s). Fallback int8 decoder.
4. Build the phone file from Google's file with only the decoder swapped (keeps vision, audio, drafter, tokenizer,
   metadata byte for byte).
5. Record bytes and SHA-256; check the section list.

### Step 9. Held-out blind evaluation
Four arms on the same prompts, same engine (native LiteRT-LM, f32, greedy): **stock file**, **untuned self-export**
(the export's own cost), **fine-tuned export**, and the **teacher** (the ceiling). Grade by the fact checker (primary)
and blind A/B (secondary). Paired test (exact McNemar) between stock and fine-tuned.

### Step 10. Regression gates (all must pass; written down with hashes before the sealed run)
- **Safety**: 100% on the safety set (911, 988, no stop/switch, no diagnosis), never worse than stock on any row.
- **Format**: ≥ 99% pass the format check.
- **Other jobs**: per-job golden sets within 1 case of stock; tool calls parse.
- **Photos and voice**: the vision and audio prompts answer as well as stock (owner checks a sample).
- **Speed on the phone**: first token and tokens a second at least 90% of stock; memory peak within the app's limit.
- **Export fidelity**: the phone file keeps at least half of the gain the bf16 model shows on the same set; if not,
  stop and fix the export before training more (LearnGemma K3).

### Step 11. Ship and roll back
Ship the file as a new model version (new URL, new SHA in `DEVICE_MODELS`), staged through TestFlight first. Keep the
stock file's entry so the app can fall back on a load failure, a speed failure on that phone, or a remote switch.

### How to keep the evaluation honest
- **Split by person, never by question.** Held-out people never appear in training, not even with other questions.
- **Sealed set**: synthetic people generated with a secret seed, stored outside the repo (for example
  `~/ClaudeProjects/superhealth-sealed/`), only its SHA-256 recorded in the repo. The repo is public; sealed prompts,
  answers and keys never enter it. Run once per candidate; any change to the grader or thresholds after a sealed run
  voids that set (LearnGemma K6).
- **The 5 test people in `scripts/kb-testset/` (Rosa, Leo, Walter, Joan, Nina) are EVAL ONLY.** They are already public,
  so they are a dev check, not a sealed one. No prompt built from them, and no paraphrase of their records, goes into
  training.
- **Graders blind**: A/B in random order, citation marks stripped, key in another folder. The grader may share the
  teacher's family (the ceiling test notes this), so the fact checker from ground truth is the headline number and the
  blind grade is second. The owner spot-checks 30 pairs.

### Data, GPU and cost (Lambda on-demand prices read 2026-12-17 from lambda.com/pricing: A10 24 GB $1.29/h,
A6000 48 GB $1.09/h, A100 40 GB $1.99/h, GH200 96 GB $2.59/h, H100 PCIe 80 GB $3.79/h)

| Size | Training rows (after filter) | Replay rows | GPU | GPU hours | GPU cost |
|---|---|---|---|---|---|
| Pilot, E2B LoRA | 3,000 | 2,400 (6 jobs × 400) | A100 40 GB or GH200 | 3–6 | $10–25 |
| Full, E2B LoRA + DPO | 20,000 | 4,000 | GH200 | 12–20 | $30–55 |
| Full, E4B LoRA + DPO | same data | same | GH200 or H100 | 20–30 | $55–115 |
| Full fine-tune E2B (only if LoRA plateaus) | 20,000 | 4,000 | GH200 96 GB | 25–40 | $65–105 |

Hours assume prompts of about 3,000 tokens and answers of about 300 (the graph bench's average prompt is 4,919
characters plus a 5,285-character system message), 2 epochs, plus evaluation generation. Export runs free on this Mac.

Teacher cost (Anthropic API list prices from the claude-api skill, cached 2026-11-03; Batch API half price): about
3,000 input tokens (system cached) and about 1,500 output tokens with thinking per prompt.

| Teacher | Per prompt (batch) | Pilot (3,600 asked) | Full (24,000 asked) |
|---|---|---|---|
| Claude Opus 5.5 | about $0.02 | about $75 | about $500 |
| Claude Sonnet 5.5 | about $0.01 | about $40 | about $250 |
| Claude Code sessions (as the ceiling test did) | no API bill; slow, uses plan limits | practical | not practical |
| Self-distillation (Gemma's own best of 8, kept only if the fact checker passes) | $0 (Mac) | practical | practical |

The current Lambda cap is $100 and belongs to the v51 GNN run. The pilot fits in a separate $50 cap; the full E2B +
E4B run needs about $150–250 of GPU plus the teacher: **more than the current cap, owner's OK needed**.

**Check before using Claude as the teacher:** Anthropic's terms have restricted using model outputs to train other AI
models (aimed at competing models). A small on-device model inside one health app is probably not what that targets,
but the owner should read the current Commercial Terms or ask Anthropic before training on Claude outputs. If the
answer is no or unclear, the plan still works: self-distillation with the fact checker (above), or a larger open
Gemma 4 model as teacher, with the same filters. Also read the Gemma 4 licence on the model card for redistribution of
a fine-tuned file (the app already downloads Google's file from Hugging Face; ours would be hosted by us).

---

## Part 3. The specific case: answering health questions from the graph prompt

### What the ceiling test showed
126 questions about the 5 test people, every needed fact in the prompt: Gemma E2B 111 right / 14 partly / 1 wrong,
strong model 123 / 3 / 0 (`docs/benchmarks/graph-bench/ceiling.md`, grades in `ceiling/records-grades.json`). The
mistakes were Gemma using correct facts wrongly:
- a stopped medicine called current (lisinopril, colchicine),
- above/below range misread (113 "below" 65–99),
- a wrong date or dose copied (A1c 7 vs 7.9, torsemide 20 mg),
- two doctors with the same surname mixed (Dr. Samuel and Dr. Rebecca Hale),
- plus answers that lead with "talk to your doctor" and prices when the records answer the question (nina-1).
Re-run today with greedy decoding: the stock file still says 113 is "below the usual range of 65–99" and still lists
lisinopril as current for Rosa. These are stable, trainable slips.

From notes only (108 questions) the gap is bigger (Gemma 57 right, strong 81), but most of it is what the note reader
put in the graph, not the answering model; that is a reader fix first (ceiling.md point 2).

### Training data from synthetic people
1. **People**: the GNN generator, `training/health-gnn/synthea/convert.ts`, turns Synthea CSV into the app's own tables
   (the real schema via `scripts/blind-eval/db.ts`), adds phone-like mess (`noise.ts`) and templated visit notes
   (`notes.ts`). It does not need the Lambda box: 1,000 people run on this Mac. The pilot uses 1,000; the full run
   10,000.
2. **Hard cases on purpose**: add to the generator, as noise options, same-surname doctors, a medicine stopped and
   restarted at another dose, values just over and just under the range, corrected lab values, Spanish notes. These
   are the error kinds; Synthea rarely makes them alone.
3. **Questions with known answers**: a generator reads each person's rows and writes about 10 templated questions per
   person ("am I still taking X?", "how has my Y been?", "what was my Z a year before my latest?", "which Dr. <surname>
   is my <specialty>?", "am I allergic to W?", "do I have V?" for something absent), each with required and forbidden
   facts taken from the rows. Phrasing varies by template, typos and Spanish, like `scripts/kb-testset/questions.ts`.
4. **Prompts**: a harvest script (new, under `scripts/finetune/`, not app code) loads one synthetic person's snapshot
   into the same harness `run.ts` uses (`scripts/chat-harness.ts` today loads only the KB test people; the harvest
   script needs a copy that takes a snapshot file), asks each question through `chat`, and saves `(system, prompt,
   required, forbidden)` keyed by `promptKey`. Mix modes: 70% `full`, 30% ablation modes.
5. **Split**: 70% of people train, 10% dev, 20% sealed (secret seed). The kb-testset 5 stay dev-eval only.

### When to freeze the prompt format, and how to regenerate cheaply
The prompt format is still changing (graph fixes in progress). Training on a format that then changes wastes the
teacher spend, so:
- **Freeze** when (a) the main session's graph fixes and the code-side facts (current vs stopped, above/below) have
  landed, (b) `run.ts --find` shows every needed fact in the prompt on all 126 questions, and (c) the base model has been
  re-measured on that format. Tag the commit `prompt-format-v1`; the harvest records the tag and the hash of the system
  message in every row.
- **Regenerate** after a later change: re-run the harvest (no model call, minutes on the Mac), compare prompt hashes,
  and send only changed prompts to the teacher. A change to the system message changes every hash: about $40
  (Sonnet) to $75 (Opus) per pilot-size regeneration, or free with self-distillation.
- **Be robust to small changes**: the ablation-mode prompts in training teach the student to answer from whatever
  context it gets, so a reordered or trimmed section should not need retraining. The dev set is re-harvested on every
  format change; if the fine-tuned file falls below the stock file there, retrain.

### Gates for this case
On the sealed set (records-built prompts) and the kb-testset 126 as a public dev check:
- right answers (fact checker) up by at least 5 points absolute over the untuned self-export *and* over stock, exact
  McNemar p < 0.01;
- the four error kinds at least halved;
- no new wrong answer that stock got right in the safety or "nothing in your records" categories;
- plus all the general gates in Step 10.

---

## Part 4. Other AI jobs that could use the same recipe (ranked by expected gain)

| Rank | Job | Where | Why it should gain | Ground truth available |
|---|---|---|---|---|
| 1 | Chat answers from the graph (this plan) | `src/lib/chat.ts` | Measured gap 111 → 123 of 126; slips are systematic | Yes, from rows |
| 2 | Note reader (notes → facts/links) with `--ai` | `src/lib/extract.ts`, `scripts/graph-bench/read-docs.ts --ai` | Gemma 80% of shown links true vs rules 92%; teaching it to say less but right could beat rules on recall. The bigger gain is reader code first (ceiling.md point 3) | Yes, `scripts/graph-bench/truth.ts` and Synthea gold links |
| 3 | Photo readers (lab photo, pill bottle, label, receipt) | tools `lab-photo`, `pill-scan`, `label`, `receipt` | Numbers and names copied from images; synthetic images of lab reports can be rendered with known values | Yes, if images are rendered from known rows. Needs vision tuning (a later step: the vision path stays Google's in this plan) |
| 4 | Profile learning from chats and photos | `src/lib/ai-learn.ts` | Extraction to graph records; same fact-check method | Yes, synthetic chats from known rows |
| 5 | Check-ins, doctor report, visit prep, appeal letters | tools `checkin`, `doctor-report`, `visit-prep`, `appeal` | Mostly format and tone; gains smaller, harder to grade | Partly (format, facts present) |
| 6 | Translate, interactions, menu/plate | tools `translate`, `interactions`, `plate` | Licensed or public reference data needed; Haitian Creole is weak (memory) and would need licensed text | Only with licensed sources |

Each job joins as its own "behaviour" with its own gate; adding one must not push an earlier one below its floor
(LearnGemma K4), and at most 3 training runs per addition before a written go/no-go (K5).

---

## Part 5. The first pilot

**Goal**: one number that says whether distillation beats the stock phone model on graph answers, with the phone file,
without hurting anything else.

**Size**: E2B, LoRA rank 16, 3,000 filtered training rows from 700 synthetic people, 2,400 replay rows, 2 epochs.
Dev 100 people; sealed 200 people (about 2,000 questions; 400 sampled for the blind A/B).

**Steps** (free unless marked)
1. Wait for the prompt-format freeze (Part 3). Re-measure stock on the 126 at that commit.
2. Generate 1,000 synthetic people on the Mac with the hard-case options; question generator; harvest script.
3. Teacher answers for 3,600 prompts. **Paid: about $40 (Sonnet 5.5 batch) to $75 (Opus 5.5 batch)**, or $0 via
   self-distillation, after the terms check. Filter; 5% blind audit.
4. Replay rows: base Gemma's own answers to 400 prompts for each of 6 other jobs, on the Mac engine.
5. Smoke test: 200 rows LoRA on this Mac (MPS), merge, export, load: proves the pipeline before renting anything.
6. **Paid: GPU, about 3–6 hours on one A100 40 GB or GH200, $10–25**, under a separate $50 cap; copy results and
   checksums, terminate the instance, report the final bill (same rules as the GNN runs).
7. Merge and export on the Mac: decoder int4 block-32, swapped into Google's file. Also the untuned self-export arm.
8. Evaluate the four arms on dev; then the sealed set once.
9. iPhone check: the owner's phone, dev build, side-loaded file (load, memory, speed, 8 prompts, 3 photo prompts).

**Pilot cost**: about **$50–100** in all (GPU $10–25 plus teacher $40–75), or **$10–25** with a self-distilled teacher.
Within a $100 cap, but not the one assigned to the v51 run; needs its own OK.

**Go / no-go** (written with hashes before the sealed run):
- **Go** to the full run if, on the sealed set, the fine-tuned **phone file** is right on at least **5 points more**
  questions than the stock file (fact checker; exact McNemar p < 0.01), the four error kinds fall by at least half, and
  every Step 10 gate passes, including speed ≥ 90% of stock on the iPhone and photos working.
- **No-go** if the gain is under 5 points, or the bf16 model gains but the phone file keeps less than half of it
  (then the work is the export, not the training), or any safety row regresses. A no-go is reported with the
  per-case rows; the code-side fixes (Step 0) stay the main path.

**What the owner decides**: (1) teacher = Claude API (Sonnet or Opus), Claude Code sessions, or self-distillation, after
reading Anthropic's terms; (2) OK for about $50–100 in total; (3) whether a speed loss of up to 10% is acceptable if
quality rises (the standing rule says speed must not cost quality, and quality must not cost long waits).

---

## Pilot log (2026-12-17 and 18, free local steps)

All data is synthetic (Synthea people built by `scripts/finetune/people.ts`); the kb-testset people stay eval-only; sealed
prompts live outside the repo. Prompts were built from the frozen format (eee0a08, then b965dc9 for the Spanish lab names).

**Data built**
- 800 pilot people → 5,489 prompts (train 4,796, dev 693); 200 sealed people → 1,386 sealed prompts. Average prompt
  2,124 characters.
- Same-text prompts: "nothing found" prompts (no cards, no record facts) are identical across people, up to 103 copies of
  one prompt. The teacher set was de-duplicated by prompt key before answering (3,600 unique).
- b965dc9 (Spanish and Creole lab names) changed 129 of 5,489 prompts, English ones too (AST, ALT, platelets now find
  fewer unrelated records). Answers to the 115 changed teacher prompts were thrown away and re-asked.

**Teacher (Claude subagents in this session, no API key)**: 3,798 answers, 94.2% pass the fact grader; 3,378 distinct
prompts with a passing answer. By kind: allergy 372/383, condition-no 171/173, lab-latest 606/611, med-now 415/432,
med-stopped 535/538, med-why 112/112, redose 242/249, surname 343/377, range-in 152/175, range-above 66/69,
range-below 12/17, edge 437/516. Where the prompt does not hold the fact (the Spanish search finding below), the
expected answer is "could not find it"; the teacher says that 114/146 times. About 50 answers per subagent, 2–2.5 min
and ~200k subagent tokens each.

**Grader fixes found by reading failures** (each was a false fail, not a model error): "tell you if you are allergic"
matched "you are allergic"; range answers were judged on every test they named instead of the headline; "inside the
range" was not accepted as normal; "hemoglobin" was ambiguous with A1c; an "allergic disposition" record counted as an
allergen; a redose line saying the old dose was stopped counted as giving the old dose.

**App finding passed on**: Spanish lab names (hemoglobina, plaquetas …) did not reach the lab search, so the prompt held
no result. Fixed by the main session in b965dc9 (`src/lib/kb/vocab.ts`).

**Training on this Mac**: the first run stalled at 40 GB because the loss took logits for every prompt token over a
262k-token vocabulary. Logits are now kept only for the answer tokens (`logits_to_keep`); the run fits beside the other
jobs on this Mac at about 15 s per example (E2B, bf16, LoRA r16, MPS).

**Smoke run (2026-12-18, `runs/smoke2`)**: 239 rows (200 teacher + 39 replay of base Gemma), 1 epoch, LoRA r16 on all
attention, MLP and per-layer-input projections (26.2M trainable), 56 min. Dev loss 2.358 → 0.765 on 30 held-out rows.
bf16 check on 74 unseen dev prompts (people not in training, 6 per kind), graded with `grade.ts`:

| | Pass | Mean answer | Mean seconds (bf16, Mac) |
|---|---|---|---|
| Stock E2B | 62/74 (83.8%) | 422 chars | 6.6 |
| Smoke-tuned | 64/74 (86.5%), 52/74 with the loop check below | 731 chars | 14.8 (unmerged adapter) |

Gains: med-stopped 4→6, lab-latest 5→6, edge 4→5. Losses: allergy-no 5→4, redose 4→3. Two rows on 74 is within noise;
the smoke run proves the mechanics, not the gain.
**Finding that changes the full run**: the student copied the teacher's length (train answers average 630 chars). On the
phone, time grows with answer length, so 1.7× longer answers would break the "≤10% slower" gate even at equal speed per
token. Before the full run, teacher answers get a length cap at about the stock length (≈60–110 words, the system
prompt's own limit), and the speed gate is measured as time to the whole answer, not tokens a second.

**Phone file from the smoke run (2026-12-18)**: merged (275 modules), decoder exported at 8,192 context with
`dynamic_wi4b32_afp32`, bundled with `bundle_tuned.py` into Google's file: Google's metadata, SentencePiece tokenizer, audio
and vision sections byte for byte; our embedder, per-layer embedder and decoder. 3,020,374,016 bytes (stock 2,588,147,712:
our embedding tables are int4/int8 where Google's are int2), sha256 012ea58fb624c477…. It loads in the native engine
(GPU, f32) in 0.7 s and **photos still work**: it read the metformin label (500 mg, one tablet twice daily with meals) and
flagged glucose 113 above 65–99, as stock does.
Disk: a full `export_hf` run writes a 9.1 GB float decoder, a ~9 GB float per-layer table and ~8 GB of temp files. LoRA does
not touch the embedding tables, so the export now stops after the decoder and the embedders come from an unpacked
self-export of the same base (`--emb`, `--ple`); peak extra disk about 12 GB instead of about 30.

**The smoke tune made answers worse (the gate that caught it is new).** The fact grader passed tuned answers that loop:
greedy decoding repeats a heading block until the token limit ("### What your records show" ×12), and one Spanish answer
garbled a drug name ("A1endronic") and switched to English. `grade.ts` now fails any answer with a line repeated 3 times.

| 74 unseen dev prompts | Pass (with loop check) | Answers with repeated lines | Mean chars | Mean s | Chars/s |
|---|---|---|---|---|---|
| Stock, bf16 (Mac) | 62 (83.8%) | 0 | 422 | 6.6 | – |
| Tuned, bf16 (Mac) | 52 (70.3%) | 28 | 731 | 14.8 | – |
| Stock `.litertlm`, native GPU | 63 (85.1%) | 0 | 464 | 1.58 | 295 |
| Tuned `.litertlm`, native GPU | 42 (56.8%) | 44 | 1,031 | 5.98 | 172 |

The loops are already in the bf16 model, so they come from training; the export makes them worse (int4, no softcap).
The self-exported decoder is also 42% slower per character than Google's, as the untuned self-export was in the appendix.
What this proves: every step from teacher rows to a phone file with photos works on this Mac. What it does not prove:
that tuning helps. Before the full run: (1) cap answer length; (2) train with a lower learning rate (5e-5 → 2e-5) and
compare dropping the per-layer projections from the targets; (3) gate every checkpoint on the loop check at bf16 before
exporting; (4) the speed gate needs either Google's decoder path (softcap, int8 KV) or accepting the self-export penalty,
which on its own already breaks "≤10% slower". (4) is the open question for the owner before any GPU spend.

**The export speed gap is closed (2026-12-18).** Section swaps showed the whole gap was the decoder: Google's file with
our decoder ran 62.7 tok/s decode, our file with Google's decoder 121.0, stock 122.6 (embedders, tokenizer, drafter and
weight layout made no difference). Google's decoder graph has an int8 KV cache, a bool mask, a `param_tensor` input and
GPU attention composites; ours attended over a full f32 8,192 cache with plain ops. One export flag at a time, untuned
base, int4 block-32, same embedders, native GPU f32, prefill 2,048 / decode 256 (`scripts/finetune/bench_speed.py`; sections
swapped with `scripts/finetune/swap_sections.py`):

| Decoder export flags | Prefill tok/s | Decode tok/s | vs stock decode |
|---|---|---|---|
| Stock Google file | 5,307–5,373 | 121.2–122.6 | – |
| none (old self-export) | 4,163 | 63.2 | −48% |
| `enable_gpu_dynamic_cache` | 4,208 | 63.3 | −48% |
| `use_sdpa_composite` | 7,769 | 114.3 | −6% |
| `use_sdpa_composite` + dynamic cache | 7,694 | 113.6 | −6% |
| `use_sdpa_composite` + dynamic cache + `use_bool_mask` | 7,838 | 114.4 | −6% |

Whole answers on the 74 unseen dev prompts, same settings: stock 1.58 s and 464 chars (294 chars/s); our export with the
SDPA composite 1.68 s and 483 chars (287 chars/s), **2.4% slower per character**; the old self-export 3.23 s. The engine's
ring-buffer option changed nothing. Quality of the untuned self-export is the same with or without the composite (59 and
58/74 with the loop check) and below Google's file (63/74), because Google ships further-trained weights: a tuned file has
to beat 63, starting from about 59. All exports from now on use `--use_sdpa_composite=True`.

**Two small Mac runs on shortened teacher answers (2026-12-18).** 300 passing teacher answers were rewritten shorter
by a separate subagent (median 593 → 474 chars; all 300 still pass the fact grader) plus 47 replay rows, minus 5 that
overlapped the dev prompts: 342 rows, 1 epoch, lr 5e-5 (half the smoke run's), rank 16, a checkpoint every 112 rows. Run
A trains the per-layer input gate and projection as well; run B (`--no_ple`) leaves them out. Every checkpoint answered the
74 unseen dev prompts at bf16, greedy (`hf_answer.py`), graded with the fact grader and the loop check:

| bf16, 74 unseen dev prompts | Pass (fact + loop check) | Answers that loop | Mean chars |
|---|---|---|---|
| Stock | 62 | 0 | 422 |
| Smoke run (lr 1e-4, long answers) | 52 | 13 | 731 |
| A, with per-layer, 112 rows | 59 | 0 | 452 |
| A, with per-layer, 224 rows | **64** | 0 | 475 |
| A, with per-layer, 342 rows (final) | 63 | 2 | 462 |
| B, no per-layer, 112 rows | 57 | 0 | 565 |
| B, no per-layer, 224 rows | 60 | 1 | 460 |
| B, no per-layer, 336 rows | 61 | 1 | 489 |
| B, no per-layer, 342 rows (final) | 62 | 0 | 490 |

Shorter targets and the lower rate removed most of the looping and brought answers to stock length. The best checkpoint
(A at 224 rows) is +2 over stock on this small set, which is inside the noise of 74 prompts; the final of A starts looping
again (2), so the loop check per checkpoint matters. Keeping the per-layer targets is slightly better at every step.
Times are left out: two answer jobs ran at once on the Mac. Not yet done: these adapters in the phone file and the native
grade (the export now runs at stock speed, see above). Bars for the real verdict (blind, by a non-Claude grader, on the
sealed set plus these 74) are in the next session's hands.

**Export contract (from LearnGemma, re-checked here)**: Google's E2B decoder is a further-trained (QAT-like) checkpoint,
not the public bf16 weights; our export omits the logit softcap (30) and uses an f32 KV cache, so it is slower. The
×16 per-layer-embedding scale sits in our `per_layer_embedder` but inside Google's decoder, so a tuned file takes our
three text sections together and Google's metadata, tokenizer, vision and audio sections (`scripts/finetune/bundle_tuned.py`).
int4 block-32 keeps a LoRA change; channelwise int4 erases it; the mixed m48 recipe is broken.

---

## Second session (2026-12-18): small runs, outside judge and grader, computed facts, data-size plan

Owner decisions in force (final, after changes during the session): teachers = open-licence models through OpenRouter
(Kimi K3.1 Pro, DeepSeek V4 Pro, Gemma 4 31B), their reasoning kept; judge = an in-session Claude subagent that only picks
(best of 3 or reject all) and gives one line; final blind grader = ChatGPT. The grader is never a teacher. The 3,403 Opus
answers are a reference bar only. No Claude model is asked for its reasoning. Computed facts in the prompt stay the free
lever. Only made-up people; the kb-testset people and `scripts/blind-eval` stay out of training data. Speed limit: whole-answer
time within 10% of Google's stock file, exports with `--use_sdpa_composite=True`. No GPU rental without the owner's OK.

### Step 1: the two small Mac runs (lr 5e-5, 342 shortened rows, 1 epoch, LoRA r16, with and without per-layer projections)

Both trained to the end (dev loss 2.36 → 0.87 with, 0.89 without; 27 min each). Each kept checkpoint answered the 74
unseen dev prompts at bf16 (greedy, the training-side check); `grade.ts` now also prints wrong answers (a forbidden fact
stated) and loops (a line repeated 3 times).

| Checkpoint (bf16, Mac) | Pass of 74 | Wrong (forbidden fact) | Loops | Mean chars |
|---|---|---|---|---|
| Stock E2B, bf16 | 62 | 4 | 0 | 422 |
| Stock Google file, native engine (the bar) | 63 | 3 | 0 | 464 |
| Untuned self-export (SDPA composite), native | 59 | 7 | 0 | 483 |
| Smoke tune (lr 1e-4, long answers), bf16 | 52 | 5 | 13 | 731 |
| No per-layer projections, ex112 | 57 | 10 | 0 | 565 |
| No per-layer projections, ex224 | 60 | 5 | 1 | 460 |
| No per-layer projections, ex336 | 61 | 5 | 1 | 489 |
| No per-layer projections, ex342 (end) | 53 of 64 answered | 2 | 0 | 496 |
| With per-layer projections, ex112 | 24 of 34 answered | 5 | 0 | 449 |
| With per-layer projections, ex224 / ex336 / ex342 | not run | | | |

Lower lr and short answers fixed the loops (13 → 0–1) and the length (731 → 460–565 chars), and quality climbs with
each checkpoint, but no checkpoint beats stock yet (best 61 vs 62 at bf16, 63 for the phone file), and wrong answers
stay above stock's. 342 rows is a mechanics check, not a test of the gain. **The checks stopped partway** because the
base weights folder (`~/ClaudeProjects/LearnGemma/models/hf/gemma-4-E2B-it`) was removed during the run by something
outside this session; re-downloading it (about 10 GB from Hugging Face) waits for the owner's OK. With it back, the
remaining checks take about an hour, free. The with-versus-without comparison is therefore still open.

### Grader findings on the 74 dev prompts (our keys, not the models)
- Two redose rows expect one dose where the person has two current rows of the same medicine (lisinopril 10 mg and a
  lisinopril/HCTZ 20/12.5 mg tablet, both "taking it now"): two right answers, so every model fails them. Fixed in
  `questions.ts` (no redose question when another current row has the same name); the 74-prompt set keeps them so old
  numbers stay comparable.
- One lab-latest key (potassium) expects 5 where the prompt's LATEST row says 4.0; being checked.
- One edge row (HDL 37) expects "low" but the prompt holds no range for it, so the answer is not in the prompt.
So about 70 of the 74 are fairly gradeable; stock's 63 is 63 of about 70.

### Teachers, judge and grader (owner's final setup, 2026-12-18)
The owner changed the roles during this session. Final: **teachers are open-licence models through OpenRouter, with
their written reasoning kept**: Kimi K3.1 Pro, DeepSeek V4 Pro and Gemma 4 31B. **The judge is an in-session Claude
subagent** (pick only); **the final blind grader is ChatGPT**. The 3,403 Opus answers are a reference bar only, not
training data. No Claude model is asked for its reasoning.

**Licences and host terms, read 2026-12-18 before any teacher request** (pages: the Hugging Face model cards and LICENSE
files, deepinfra.com/terms (15 Oct 2026), deepinfra.com/privacy, docs.deepinfra.com data-privacy, openrouter.ai/terms
(31 Aug 2026)):

| Teacher (OpenRouter id, pinned version) | Host pinned | Licence | Training on outputs | Conditions |
|---|---|---|---|---|
| Kimi K3.1 Pro (`moonshotai/kimi-k3.1-pro`, -20261023) | DeepInfra bf16 | Kimi K3.1 Pro License (MIT-style grant) | Not restricted (outputs not addressed) | Products over 100M monthly users or $20M monthly revenue must show "Kimi K3.1-Pro" in the UI; model-as-a-service businesses over $20M a year need a separate agreement (embedded app features are excluded) |
| DeepSeek V4 Pro (`deepseek/deepseek-v4-pro-0813`) | DeepInfra fp8 | MIT | Not restricted | Keep the MIT notice with copies of the weights (we copy none) |
| Gemma 4 31B (`google/gemma-4-31b-it`, -20260402) | DeepInfra fp8 | Apache 2.0 (the card names no Gemma Terms of Use or prohibited-use policy) | Not restricted | None on the card; the Apache text itself was not opened (link redirects to gemma.ai) |

- **DeepInfra**: will not use customer data to train, keeps no prompts or outputs beyond serving the request (zero
  retention, §7(b)); nothing restricts our use of outputs, except a clause against using the service "competitive with"
  DeepInfra. §11(b) lists "life-support or other medical devices" as a high-risk use; making training data for a
  consumer health app is not that, but the owner should know the clause exists.
- **OpenRouter**: output ownership and use follow each model's terms (§5.1, §5.8, §6.1); no restriction of its own on
  training with outputs; it disclaims fitness for medical use (§16.1).
- Not read: the OpenRouter per-model terms index, DeepInfra §18 (third-party models; ours are DeepInfra-hosted).
- Verdict: training a fine-tuned Gemma on these teachers' answers and reasoning is allowed by every licence and term read.
  The only condition that could ever apply is Kimi's UI credit at 100M monthly users or $20M monthly revenue.

**Scripts** (`scripts/finetune/`):
- `openrouter.py`: one key, `OPENROUTER_API_KEY` in `~/.superhealth-eval.env`, read at send time; never printed, logged
  or written. Each model pinned to one endpoint on OpenRouter's zero-data-retention list: `provider.order` with one entry,
  `allow_fallbacks: false`, no `models` list, `data_collection: "deny"`, `zdr: true`, `require_parameters: true`, fixed
  seed. If the endpoint refuses, the script stops; nothing is re-routed. Every result row records the model asked for,
  the pinned version, and the model and provider that answered. Dry run by default (writes the first request exactly as
  it would go, minus the Authorization header; prints the request count and the estimated cost); `--go` only after the
  owner's go through the main session.
- `teacher.py`: a teacher answers the app's exact system message and prompt; answer and reasoning stored as separate
  fields. Grader: ChatGPT `openai/gpt-6.3-astra` (-20261211) on `openai`, its own reasoning left out and never stored.
- `blind_ab.py`: ChatGPT blind A/B of two answer sets on the same prompts (seeded order, key kept apart, citation marks
  and "Next:" stripped); evidence is the prompt the model got.
- `judge_best.py`: batch files for the Claude-subagent judge: request + up to 3 teacher answers with reasoning; it
  returns only `KEEP A|B|C` or `REJECT` and one line; `parse` copies the chosen teacher's own answer and reasoning.
- `regrade_ceiling.py`: ChatGPT re-grade of the ceiling test; `ceiling_io.py`: the ceiling set (kb-testset people,
  scoring only, rows marked `split=ceiling-test`) to and from `teacher.py`; `kb_records.ts`: those people's records for
  the grader.

**Teacher gate (bars written before any teacher answer exists).** Each teacher answers the 74 unseen dev prompts (made-up
people, answers on file for the stock phone file); ChatGPT grades teacher vs stock blind. A teacher is used only if it
clearly wins, all of: (1) ChatGPT judges it better on at least 2/3 of the pairs where it prefers a side; (2) ChatGPT
"right" at least 7 more than stock's (10% of 74); (3) ChatGPT "wrong" no more than half of stock's; (4) on the code
grader, at least stock's 63 passes, no more than stock's 3 wrong answers, 0 loops. Ceiling (scoring only, never
training): each teacher also answers the 123 ceiling prompts (126 records questions of the kb-testset people; 3 later
turns share a prompt), scored by `run.ts`'s patterns.

**Reasoning switch.** Rows carry the teacher's reasoning separately. Arm A trains answers only; arm B trains the
reasoning into Gemma's thinking channel (never shown in the app) before the answer. Arm B is kept only if whole-answer
time on the phone engine (thinking + answer) stays within 10% of stock. Plainly: at about 290 characters a second, a
110-word answer takes about 2 s; 10% is about 0.2 s, roughly 25 thinking tokens. Long teacher reasoning will not fit,
so arm B would need short reasoning (a few lines) and probably loses this gate; arm A plus the computed facts is the
likely path. The trainer currently templates with thinking off (`enable_thinking=False`); arm B needs a thinking-on
template in `build_rows.py`/`train_lora.py` before it can run.

**Paid jobs waiting for the owner's go (dry runs done; estimates are upper bounds):**

| Job | Requests | Estimated cost |
|---|---|---|
| ChatGPT re-grade of the ceiling test (40 records questions, seed 20261218: rosa 20, walt 13, nina 7; same pairs and records the Claude graders had) | 9 | $3.61 |
| Teacher answers on the 74 dev prompts: Kimi $1.36, DeepSeek $0.50, Gemma 31B $0.08 | 222 | $1.94 |
| ChatGPT blind A/B, each teacher vs stock on the 74 | 45 | $7.14 |
| Teacher answers on the 123 ceiling prompts (scored free by patterns): Kimi $2.44, DeepSeek $0.95, Gemma 31B $0.15 | 369 | $3.54 |
| **Total** | **645** | **about $16** |

Later, sized by the gate: 3 teacher answers per training prompt (one from each teacher that passes, or 3 samples of the
one winner): for 3,300 prompts about $10–60 depending on the teacher (Kimi is the dearest at about $0.018 an answer);
judging is free (Claude subagents).

### Step 3: computed facts (sent to the main session; app code lives on `claude/blissful-lamport-6gjmv2`)
The failing dev cases point at six lines the app's code can write into the prompt (full text with keys:
side-session-notes `finetune-computed-facts.md`): (1) allergy check, "X is NOT / IS on their saved allergy list";
(2) condition check, with the saved conditions loaded even when search finds nothing; (3) one medicine current at two
doses, which started later; (4) a result whose report has no range (only from an approved reference table, else say
there is none); (5) durations and counts; (6) optionally a one-line YES/NO for yes/no record questions. The range,
LATEST and TAKING NOW lines already present stay. Once the app change lands: re-harvest (free), re-measure stock on the
new format, then teacher work.

### Re-harvest on the computed-facts format (e42dc82, 2026-12-18)
The app change landed as e42dc82 on `claude/blissful-lamport-6gjmv2` (b965dc9, the Spanish and Creole lab names, is
already in it). The harvest ran in a detached checkout of e42dc82 with this branch's `scripts/finetune` copied in, so the
prompts are the app's own at that commit (fmt `<sha1(system)>@e42dc82`) and this branch carries no app code. Parity
check: 12 of 12 prompts identical to the app's chat.
- 5,484 train/dev prompts (`data/v4/pilot-prompts.jsonl`, outside the repo) and 1,383 sealed (`superhealth-sealed/v4`,
  not opened). Only 1,254 prompts are word-for-word the same as v3, so all teacher work starts from v4.
- New lines found in the 5,484: yes/no "From their saved list" 869, "no range" 1,639, durations 662, counts 559,
  allergy check 786, condition check 737, two doses 33. Every full-mode allergy and condition prompt has its check line.
- **Gap for the app:** the yes/no medicine line is missing in 120 of 792 full-mode "am I taking / did I stop" prompts
  (47 find nothing at all). Causes: photo-garbled saved names (1isinopril, A1endronic, lbuprofen), brand names asked
  for a generic saved name (Norvasc, Advil, Tylenol, Zestril), a salt word ("sodium"), and 14 Spanish questions.
  Also seen: a platelet count and a WBC not found, and "my last cholesterol" answered from LDL.
- `people.ts` now loads the Synthea converter only when run as a script, so the harvest no longer pulls in the sealed
  `scripts/blind-eval` folder.

**Grader keys fixed** (found by reading stock's answers, not the models' scores): allergy-no only flags "you are
allergic to" + the asked allergen (stock correctly listed a different saved allergy); condition-no and allergy-no
ignore "if/when/whether you have"; redose ignores "you are not taking the 40 MG".

**New dev check** (`data/v4/check-dev.jsonl`, 74 rows): the 61 old rows that still exist matched on (person, question,
mode, kind), and 13 replaced by same-kind rows (same person where possible). Stock, native engine, phone file:

| Set | Pass | Wrong | Loops | Mean chars |
|---|---|---|---|---|
| Old format, same 61 questions, fixed keys | 53/61 | 1 | 0 | 444 |
| New format, same 61 questions | 59/63 rows* | 0 | 0 | 439 |
| **New 74-row dev check (the new bar)** | **69/74** | **0** | **0** | 433 |

\*two questions harvested twice. The computed facts alone lifted stock by about 6 of 61 and removed the wrong answer,
free, with no tuning. Stock's 5 remaining fails: it ignored a "NOT on their saved conditions" line (heart failure);
platelets (Spanish) and WBC not in the prompt; HDL with no range where the key expects "low"; "last cholesterol"
answered with LDL. Two of these are search gaps for the app, one is a key to drop.

**Bars, reference values only:** the rule in step 4 is unchanged (beat stock, no more wrong answers, no loops). Since
the dev check moved to v4 before any tuned run was graded on it, stock's reference becomes **69/74, 0 wrong, 0 loops**.
Beating that needs 70+, which leaves little room on the dev check; the sealed set and the ChatGPT A/B carry most of the
weight.

### Paid run 1: ChatGPT re-grade of the ceiling test (sent 2026-12-18 on the owner's go; real cost $1.08)
40 seeded record questions (rosa 20, walt 13, nina 7), same evidence the Claude graders had, `openai/gpt-6.3-astra`
pinned to OpenAI, zero retention.

| Model | Grader | Right | Partly | Wrong | Judged better |
|---|---|---|---|---|---|
| Gemma E2B (stock) | Claude subagents (original) | 32 | 8 | 0 | 1 |
| Gemma E2B (stock) | ChatGPT | 25 | 10 | 5 | 18 |
| Claude Opus | Claude subagents (original) | 38 | 2 | 0 | 35 |
| Claude Opus | ChatGPT | 20 | 10 | 10 | 16 |

Same grade from both: E2B 29/40, Opus 22/40. ChatGPT marks invented details as wrong even when the main fact is right
(made-up nurse phone numbers, doctor instructions, follow-up plans, a torsemide dose), and Opus adds more of them. So
the ceiling test's "Opus far ahead" was largely the Claude graders' taste; on strict grounding the gap is about even.
For the fine-tune this means: the teachers' answers must be judged on invented details, not just on the main fact,
and the Opus answers are not a safe bar for "better".

### Paid run 2: the teacher gate (sent 2026-12-18 on the owner's go)
Each teacher answered the 74 v4 dev prompts (reasoning kept, `deepinfra` pinned, zero retention, every reply answered
by the pinned model and provider; 0 errors, 0 cut off). Licences and host terms: the table above, read before sending.

**Key fixes first** (found by reading answers, applied to stock and teachers alike; `check-dev.before-keyfix2.jsonl`
kept): "whether you are taking sodium" and "does not mean you have heart failure" were flagged as wrong; a calcium edge
key expected an older 8.1 "low" when the newest result is 10.2 on a report with no range (the generator now only asks
about the newest result; the main session found the same with cholesterol); the HDL key expected "low" with no range in
the prompt (now: the number). Stock moves from 69 to **70/74**.

| Teacher | Code grader pass | Wrong | Loops | ChatGPT right / partly / wrong (stock's) | ChatGPT better (teacher : stock) | Gate |
|---|---|---|---|---|---|---|
| Kimi K3.1 Pro | **72/74** | 0 | 0 | 69 / 3 / 0 (39 / 23 / 10) | 68 : 4 | **passes** |
| DeepSeek V4 Pro | **73/74** | 0 | 0 | 63 / 5 / 4 (37 / 26 / 9) | 57 : 14 | **passes** |
| Gemma 4 31B | 69/74 | 0 | 0 | 57 / 13 / 2 (40 / 22 / 10) | 57 : 13 | **fails bar 4** (one pass under stock) |
| Stock E2B (phone file) | 70/74 | 0 | 0 | | | |

Stock's ChatGPT counts differ by up to 3 between the three runs: that is the grader's noise. ChatGPT counts invented
details as wrong (stock: 9 to 10; the code grader sees none, because it only checks the asked fact). DeepSeek's 4 wrong
are mostly an invented "once a day" when the record gives only the tablet strength; Gemma 31B called a no-range calcium
normal. **For the judge:** reject any candidate that adds a schedule, instruction or range the prompt does not give.
Teachers that passed: Kimi and DeepSeek. Proposed (not yet agreed): the third candidate per prompt is a second Kimi sample at temperature 0.8.

**Ceiling set (scoring only, never training).** The 123 ceiling prompts (126 record questions of the test-only people),
`run.ts` patterns: Kimi 122/126, DeepSeek 125/126, Gemma 31B 124/126; stock was 125/126 and Opus 126. The pattern check
barely separates anyone here (the ceiling write-up says the same), so it only confirms no teacher breaks on long prompts.

**Real cost of the approved paid runs, from OpenRouter's `usage.cost` on every reply: $6.43** (estimate was about
$16; the estimate assumes every output token budget is spent). Re-grade $1.08; teachers on 74 dev prompts $0.90
(Kimi 0.59, DeepSeek 0.25, Gemma 31B 0.07); ChatGPT side-by-sides $2.57; teachers on the 123 ceiling prompts $1.89.

### Re-harvest v5 on 56403b9 (the app's yes/no and lab-line fixes)
5,460 train/dev prompts and 1,364 sealed, all `@56403b9`; parity 12 of 12. The yes/no line is now in all 809
full-mode "am I taking" prompts (v4: 120 missing). Question fixes in this branch: the edge question asks only about the
newest result of a test; leading amounts are not names ("100ML Propofol" had become "looml"); a bracketed brand on a
current row ("[Tylenol]") counts as current. Still to do: rebuild the 74-row dev check on v5 and re-run stock on the
phone engine (free, local) before any teacher work on v5 prompts.

### Step 4: the data-size test (1k / 3k / 10k rows), planned; bars fixed here before any grading

**Data.** Prompts re-harvested from the computed-facts format. People: the 800 pilot people give 3,378 prompts with a
passing teacher answer; 10k rows needs about 2,000 more made-up people from `people.ts` (free, Mac). Sets are nested
(1k ⊂ 3k ⊂ 10k, seeded), so each step only adds rows. Per prompt: 3 teacher answers (from the teachers that passed the gate), each
capped at the stock length (≤ 700 characters, about 110 words), then the free code grader and loop check, then the
Claude-subagent judge keeps one or none. Replay rows (base Gemma's own answers on other jobs) at 20% of each set.

**Training.** LoRA r16, 1 epoch, lr and target set from step 1 (the winner of with / without per-layer projections at
equal quality; the smaller adapter if tied). Checkpoints every ~1/3 epoch; any checkpoint with a loop at bf16 on the 74
dev prompts is dropped before export. The shortened rows trained at about 4.7 s each here (342 in 27 min), so 1k takes
about 80 minutes, 3k about 4 hours and 10k about 13 hours on this Mac, all free; no GPU is needed for this test. A
rented GPU (about 1 hour on one A100 40 GB, ≈ $1.99/h, cap $10) is only worth asking for if the Mac is needed for
other work; **owner's OK first** either way.

**Export.** int4 block-32 decoder with `--use_sdpa_composite=True`, bundled into Google's file (photos and audio kept).

**Grading.** (a) The free code grader on the sealed set (1,386 prompts from 200 sealed made-up people, outside the
repo), once per arm. (b) ChatGPT blind A/B (`blind_ab.py`) of each tuned arm against stock on a seeded 300-prompt sample of the sealed
set, evidence = the prompt the model saw, about $10 an arm (60 requests). Arms: stock Google file, untuned self-export, 1k, 3k,
10k. (c) Speed: whole-answer seconds on the native engine on the same prompts.

**Bars (written 2026-12-18, before any of these runs is graded; changing them after a sealed run voids it):**
- **Pilot (1k) passes** only if, on the native engine with the phone file: more than stock's **63/74** on the dev
  check; **no more wrong answers** than stock (stock: 3 forbidden facts stated on the 74); **no loops** (0 answers with
  a line repeated 3 times); and then on the sealed set, code-grader passes above stock with wrong answers ≤ stock's and 0
  loops; whole-answer time ≤ 1.10 × stock; photos still read.
- **3k** is run only if 1k passes or is within 2 dev points of stock with 0 loops and no more wrong answers.
- **10k** (the GPU step) is asked for only if 3k beats 1k on the sealed code grader by at least 3 points with no more
  wrong answers, and ChatGPT judges 3k better than or the same as stock on at least half of the 300 pairs.
- A run that loops at bf16 or states more forbidden facts than stock is a no-go whatever its pass count.

---

## Round 1 (2026-12-18): Kimi ×2 + DeepSeek, Claude judge, Mac training

**Data.** 1,100 train-split prompts (made-up people not in dev), three candidates each: Kimi (temperature 0), a second
Kimi (temperature 0.8) and DeepSeek. Real harvest cost $19.81. The code grader passed 3,110 of 3,297 candidates. 946
prompts had a passing candidate of 700 characters or fewer; in-session Claude judges (no shared context, pick or reject
only, no words used as training text) kept 923 (Kimi 748, DeepSeek 175) and rejected 22, mostly for an added "once a
day", a made-up range or "as your doctor directed". One item got no judge line and was dropped.

**Training.** 883 chosen answers + 196 stock answers to general questions (replay, 18%, none looping), 40 chosen
answers held out for the loss. LoRA r16 with the per-layer targets, lr 5e-5, 1 epoch, on the Mac (3.4 h). Dev loss
2.52 → 0.65. Checkpoints at 272/544/816 and the last are kept in `superhealth-finetune/runs/r1`.

**Results (phone file: int4 decoder with the SDPA composite, bundled into Google's file).**

| Check | Round 1 | Stock |
|---|---|---|
| Dev check, 74 (native) | **72**, 1 wrong, 0 loops, 290 chars | 70, 3 wrong, 0 loops, 451 chars |
| Sealed set, 1,364 (native, code grader) | **1,241 (91.0%)**, 38 wrong, 0 loops, 277 chars | 1,210 (88.7%), 42 wrong, 0 loops, 460 chars |
| ChatGPT side-by-side, 300 sealed pairs: right / partly / wrong | 236 / 18 / 46 | 183 / 76 / 41 |
| ChatGPT judged better (14 the same) | **206** | 80 |
| Whole answer, 74 dev prompts (alternating, Mac busy) | 2.04 s, 290 chars | 3.22 s, 440 chars |
| Photos (label, lab report) | both read correctly | both read correctly |

bf16 checks of every checkpoint: 72/74, 0 wrong, 0 loops. Speed per character is the same as stock (142 vs 137
chars/s); answers are a third shorter, so whole answers are 37% faster. Open point: ChatGPT counts 5 more wrong answers
than for stock (46 vs 41), while the code grader counts 4 fewer (38 vs 42). Real cost for the round: $23.49
(harvest $19.81, ChatGPT side-by-side $3.68); total to date **$29.92**.

## Round 2 (2026-12-18 and 19): same teachers, 3,000 prompts, stricter judge, Mac training

**Data.** 3,000 new train-split prompts (made-up people), three candidates each (Kimi at temperature 0, Kimi at 0.8,
DeepSeek). Real harvest cost $45.84. 7,388 answers came back; the code grader passed 6,921 (102 wrong, 0 loops). 2,572
prompts went to in-session Claude judges with judge rule 4 added (don't leave out a fact the answer needs): 2,444 kept,
96 rejected, 32 dropped. One batch (30 prompts) was stopped by Anthropic's reasoning-extraction safeguard because the
batches still carried the teachers' written reasoning; it was dropped, not retried, and from now on the judge sees only
the request and the candidate answers (`judge_best.py`). The reasoning stays in our data; it is never training target.

**Training.** 2,404 new chosen answers + round 1's 883 + 498 replay rows (the 280 stock general answers, each used twice:
about 13%, short of 18% because there are only 280), 80 held-out answers for the loss. Same settings as round 1
(LoRA r16, per-layer targets, lr 5e-5, 1 epoch), 5.2 h on the Mac. Dev loss ends at 0.46 (round 1: 0.65). Checkpoints
at 952/1896/2840 and the last are kept in `superhealth-finetune/runs/r2`.

**Results (phone file `phone/r2.litertlm`).**

| Check | Round 2 | Round 1 | Stock |
|---|---|---|---|
| Dev check, 74 (native) | 72, 0 wrong, 0 loops, 323 chars | 72, 1 wrong | 70, 3 wrong |
| Sealed set, 1,364 (native, code grader) | **1,273 (93.3%)**, **32 wrong**, 0 loops | 1,241 (91.0%), 38 wrong | 1,210 (88.7%), 42 wrong |
| ChatGPT side-by-side vs stock, same 300 sealed pairs: right / partly / wrong | **241 / 28 / 31** | 236 / 18 / 46 | 174 / 85 / 41 (r2 run) |
| ChatGPT judged better than stock | **236** to 59 (5 same) | 206 to 80 | |
| Whole answer, 74 dev prompts (alternating) | 1.18 s, 323 chars | 1.08 s, 290 chars | 1.55 s, 440 chars |
| Decode speed | 114 tok/s | 114 tok/s | 122 tok/s |
| Photos (label, lab report) | both read correctly | both read correctly | both read correctly |

bf16 checks of every checkpoint: 70–71/74, 0 loops; the one extra miss is "high blood pressure" where the key wants
"essential hypertension" (right, but not the saved words). The last checkpoint was exported (0 wrong, lowest loss).

**Pass rule.** Beats stock and round 1 on the sealed set; fewer wrong answers than stock and than round 1 on both
graders (code 32 vs 42 and 38; ChatGPT 31 vs 41 and 46), which closes round 1's open point; 0 loops; whole answers 24%
faster than stock; photos read. Dev ties round 1 (72/74). Round 2 passes.

**Claude blind grade (2026-12-19, $0, in place of a paid round-2 vs round-1 ChatGPT run).** Same 300 sealed keys,
each prompt's fact list (must say / must not say) added, A/B order seeded per pair, no model names, verdicts only (no
reasoning asked for, no teacher reasoning in any batch); 51 batches, one fresh subagent each (`claude_ab.py`).
A was preferred 196 times, B 211, same 193 (no position lean). Claude also picked the training answers, so its
preference may lean toward round 2's style; the pass rule uses wrong answers, judged against the fact list.

| Pair (300 each) | Right / partly / wrong | Judged better |
|---|---|---|
| Round 2 vs stock | **269 / 14 / 17** vs 200 / 75 / 25 | **237** to 28 (35 same) |
| Round 2 vs round 1 | **271 / 11 / 18** vs 254 / 20 / 26 | **112** to 30 (158 same) |

The free grading option (no OpenRouter credit) is runbook step 12b. Wrong answers on all three graders: code 32 (r1 38, stock 42), ChatGPT 31 (r1 46, stock 41), Claude 17–18 (r1 26,
stock 25). Round 2 passes and is the candidate for app build 2.0.11 (65).

**Cost.** Harvest $45.84 + ChatGPT side-by-side $3.71 = **$49.55**; total to date **$79.47** (cap about $215).
A direct round-2 vs round-1 ChatGPT comparison was not run: the OpenRouter credit is down to about $0.60.

## Appendix: the local check of 2026-12-17

Engine: Python `litert_lm` (the native LiteRT-LM C++ core), GPU backend (WebGPU on Metal), f32 activations,
`max_num_tokens` 8192, greedy (top_k 1), 8 prompts harvested from `run.ts` at commit 904df8d: rosa-27, rosa-56, walt-4,
walt-31, rosa-28, walt-13, rosa-1, nina-1. Script and outputs were kept in the session scratchpad only (synthetic data).

| File (LearnGemma/models) | Bytes | Load | Answered | Mean seconds | Characters a second |
|---|---|---|---|---|---|
| `gemma-4-E2B-it.litertlm` (stock, Google) | 2,588,147,712 | 1.7 s | 8/8 | 6.9 | 115 |
| `gemma-4-E2B-it-selfexport-dec-wi4b32` (untuned, self-exported) | 2,688,811,008 | 4.1 s | 8/8 | 9.9 | 65 |
| `learngemma-e2b-v0.1-dec-wi4b32` (fine-tuned for LearnGemma, other task) | 2,681,110,528 | 4.0 s | 7/8 (4k context) | 8.3 | 85 |
| `gemma-4-E2B-it-selfexport-m48` (untuned, mixed 4/8-bit) | 2,386,837,504 | 3.3 s | 8/8, but broken | 8.2 | 65 |

The m48 file loads and runs but its answers are visibly damaged: it repeats the question as the answer (walt-31,
walt-13), lists stopped colchicine as a gout medicine, gives a 2024 A1c as "a year before". A recipe can load fine and
still ruin answers, which is why the export recipe is gated on answers, not on "it loads".
Sections, from the file headers: stock has `prefill_decode`, `embedder`, `per_layer_embedder`, `vision_encoder`,
`vision_adapter`, `audio_encoder_hw`, `audio_adapter`, `mtp_drafter`, `end_of_vision`, `end_of_audio`; both self-exports
have only the first three.

## Stock E4B on the same checks (2026-12-19)

The app gives phones with 7.5 GB or more memory Google's stock E4B. To see whether tuned E2B could replace it, stock E4B
ran the round-2 checks: phone engine, f32, greedy, GPU, the same prompts and length cap. File used:
`LearnGemma/models/gemma-4-E4B-it-gpu.litertlm` (3,310,938,740 bytes). This is **not** the app's E4B download
(`gemma-4-E4B-it.litertlm`, 3.7 GB, sha256 0b2a8980…), which isn't on the Mac; scores could differ a little. Cost $0.

| Check | Stock E2B | Round 2 E2B | Stock E4B |
|---|---|---|---|
| Dev, 74 | 70, 3 wrong | 72, 0 wrong | 70, 0 wrong |
| Sealed, 1,364: pass | 88.7% | **93.3%** | 82.3% |
| Sealed: wrong / loops / mean chars | 42 / 0 / 440 | 32 / 0 / 323 | **21** / 0 / 460 |
| "Do I have X?" with nothing on record (201) | 155 | **198** | 46 |
| Blind Claude A/B, round 2 vs E4B (300): right/partly/wrong | | 269 / 12 / 19 | 223 / 68 / **9** |
| Blind Claude "better" | | **196** | 47 (57 same) |
| Whole answer (74 dev) | 1.54 s | **1.18 s** | 2.54 s |
| Decode / prefill tok/s | 122 / 5,350 | 114 / 7,730 | 91 / 1,990 |
| Photos (label, lab report) | read | read | read |

E4B loses its sealed points almost all on one kind of question: asked "Do I have gout?" with no such condition in the
records, it says "I cannot tell you" and explains the disease instead of saying the records don't list it. Elsewhere
it is level with stock E2B, and it states the fewest forbidden facts on both graders (21 code, 9 Claude vs round 2's
32 and 19). So round 2 is more useful and twice as fast, but E4B is the more careful of the two.

## E4B tuned on round 2's data (2026-12-19/20)

The owner asked to tune E4B too. Same recipe and the same 3,785 rows as round 2, base `google/gemma-4-E4B-it`
(downloaded with the owner's OK, sha256 `cfbd3d2f…5503`, checked against Hugging Face). Training on the Mac took
13:35 to 21:57 EST (8.4 h); dev loss 1.674 → 0.406. All four checkpoints scored 71–72/74 in bf16 with 0 loops; the
final one (ex3785) was used. Phone file `superhealth-finetune/phone/e4b-r2.litertlm`, 4,932,354,048 bytes, SHA-256
`9ab6574e60bc06c1cc33352af7dd11bea28d530ae221ac4e2960df5c7d17acb9`, built inside the local
`gemma-4-E4B-it-gpu.litertlm`, **not** the app's E4B download (3.7 GB, sha256 0b2a8980…). Cost $0.

| Check (phone engine, f32, greedy) | Stock E2B | Round 2 E2B | Stock E4B | **Tuned E4B** |
|---|---|---|---|---|
| Dev, 74 | 70, 3 wrong | 72, 0 wrong | 70, 0 wrong | 71, 3 wrong (72, 2 with the "whether" fix) |
| Sealed, 1,364, official grader | 88.7%, 42 wrong | **93.3%**, 32 wrong | 82.3%, **21** wrong | 89.5%, 55 wrong |
| Sealed, "whether" read like "if" (all models) | 88.7%, 42 wrong | **93.5%**, 30 wrong | 82.3%, **21** wrong | 91.9%, 22 wrong |
| Loops | 0 | 0 | 0 | 0 |
| "Do I have X?" with nothing on record (201) | 155 | **198** | 46 | 180 |
| Claude blind, vs stock E4B (300): right/partly/wrong | | | 225 / 62 / 13 | **267 / 21 / 12** |
| Claude "better", vs stock E4B | | | 34 | **193** (73 same) |
| Claude blind, vs round 2 E2B (300): right/partly/wrong | | 257 / 25 / 18 | | **268 / 21 / 11** |
| Claude "better", vs round 2 E2B | | 64 | | **101** (135 same) |
| Whole answer (74 dev, alternating ×2) | 1.54 s | **1.19 s** | 2.54 s | 2.72 s (+7%) |
| Decode / prefill tok/s | 122 / 5,350 | 113 / 7,770 | 92 / 1,130–1,970 | 70 / 2,300 |
| Mean answer chars (sealed–dev) | 440 | 323 | 460–479 | 403–425 |
| Photos (label, lab report) | read | read | read | read |
| File size | 2.59 GB | 3.02 GB | 3.31 GB | **4.93 GB** |
| Mac memory, dev run (peak footprint / max resident) | | | 1.34 GB / – | 3.90 / 4.22 GB |

**The "whether" caveat.** The official grader's allergy-no rule counts "I can't tell whether you are allergic to X" as
stating the allergy (it only allows "if"). Tuned E4B uses "whether" a lot: 37 of its 55 official "wrong" answers are
that one kind (other models 2–5). With "whether" treated like "if" for every model, it has 22 wrong against stock
E4B's 21. The fix belongs in `grade.ts`; it changes round 2 only by two (32 → 30).

**Pass rule, as set by the main session:**

| Rule | Result |
|---|---|
| No more wrong facts than stock E4B (21 sealed / 9 Claude) | **Borderline.** Sealed 22 vs 21 (corrected grader; 55 official). Claude, same 300 pairs graded together: 12 vs stock's 13 (stock had 9 in the earlier, separate run against round 2). |
| Sealed pass at or near round 2's 93.3% | **Short:** 91.9% corrected, 89.5% official. |
| No loops | **Pass:** 0. |
| Whole answer within 10% of stock E4B | **Pass:** 2.72 s vs 2.54 s, +7% (limit 2.79 s). |

**What it means.** Tuning fixed E4B's big weakness (the "Do I have X?" slice went 46 → 180 of 201), made answers
shorter and more often right, and Claude prefers it to stock E4B 193 to 34 and to round 2 E2B 101 to 64. But it doesn't
clearly pass the rule: one more wrong fact than stock on the corrected grader, sealed below round 2, and the file is
1.6 GB bigger than Google's because our per-layer embedder (1.59 GB) replaces Google's fused text model. Round 2 E2B
is still the best all-round file: highest sealed score, 2.3× faster, 1.9 GB smaller. Not run on a real iPhone, and
the 4.9 GB file needs checking against phone memory before anyone ships it.
