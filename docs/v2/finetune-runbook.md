# Runbook: teaching the phone's Gemma (distillation and fine-tune), start to finish

Written 2026-12-18 after round 1, updated 2026-12-19 after round 2. This is the "how to do it again" guide. The "why" and every measurement live in
`docs/v2/finetune-teacher-plan.md`; this file gives the steps, the commands, the money and GPU rules, and the lessons
learned. Anyone (a person or a Claude session) should be able to run a round from this page alone.

**Where we are (2026-12-19): round 2 is done and passes.** It is the candidate for app build 2.0.11 (65).

| Check | Round 2 | Round 1 | Stock |
|---|---|---|---|
| Dev, 74 (phone engine) | 72, 0 wrong, 0 loops | 72, 1 wrong | 70, 3 wrong |
| Sealed set, 1,364 (code grader) | **93.3%, 32 wrong**, 0 loops | 91.0%, 38 wrong | 88.7%, 42 wrong |
| ChatGPT, 300 sealed pairs vs stock: wrong | **31** | 46 | 41 |
| Claude blind A/B, 300 pairs: wrong (vs stock / vs round 1) | **17 / 18** | 26 | 25 |
| Whole answer, 74 dev prompts | 1.18 s | 1.08 s | 1.55 s |
| Decode speed | 114 tok/s | 114 tok/s | 122 tok/s |
| Photos (label, lab report) | read | read | read |

Phone file `phone/r2.litertlm`, 3,020,832,768 bytes, SHA-256
`0662265f5d88006442ee318f1790c957ff0e6e5b158d4219b2a337ff1df06fdc`. Not yet run on a real iPhone.
**Total spend to date: $79.47** (round 1 $23.49, round 2 $49.55, earlier tests $6.43). Next round needs OpenRouter credit.
Base model: section 11. Shipping it in the app: section 12.

**E4B (2026-12-20):** tuned on the same data, `phone/e4b-r2.litertlm` (4.93 GB). Much better than stock E4B but not a
clear pass (22 wrong vs stock's 21 on the corrected grader, sealed 91.9%, +7% time). Round 2 E2B stays the candidate.
Steps: section 13.

---

## 1. The idea in one paragraph

The phone runs Gemma 4 E2B (small, private, on-device). Large open models ("teachers": Kimi and DeepSeek, reached through
OpenRouter) answer the same health questions the app asks, about made-up people. A code grader throws out answers that
state a wrong fact; an in-session Claude judge picks the best remaining answer, or rejects them all. We train a small
LoRA patch on those answers on the Mac, merge it, export it the way Google's file is built, put it inside Google's file
(so photos and voice still work), and test it against stock on questions it has never seen. A round counts only if it
beats stock and the round before it, with no more wrong answers and no loops.

```
prompts (made-up people) ─► teachers via OpenRouter ─► code grader ─► Claude judge ─► training rows
      ─► LoRA on the Mac ─► bf16 checks ─► merge ─► export (int4, SDPA) ─► bundle into Google's file
      ─► phone-engine checks: dev 74, sealed 1,364, speed, photos, ChatGPT side-by-side ─► report, next round
```

## 2. Rules (owner's decisions; do not change them without the owner)

| Area | Rule |
|---|---|
| People | Only made-up people. The kb-testset people (rosa, leo, walt, joan, nina) are test-only. `scripts/blind-eval` is sealed: never open it to build data. |
| Sealed set | `~/ClaudeProjects/superhealth-sealed/v5` is for scores only. Never read its prompts or answers, never put them in the repo or in training. |
| Teachers | Open-licence models through OpenRouter, reasoning kept. Kimi and DeepSeek passed the teacher gate; Gemma 4 31B failed it (one pass under stock). The third candidate is a second Kimi sample at temperature 0.8. |
| Judge | In-session Claude subagents, no shared context. They return only `KEEP A/B/C` or `REJECT` plus one line. They never write or edit an answer; their words are never training text; never ask any Claude model for its thinking. |
| Grader | ChatGPT through OpenRouter, blind A/B. The grader is never a teacher. The Opus ceiling answers are a reference, never data. |
| Money | Dry run first, write count and estimate to `spend.log`, then send with a run cap. Rounds 2–3 approved up to about **$215 total**; stop and ask before going past it. |
| Compute | Train on the Mac. A rented GPU needs the owner's OK through the main session: provider, machine, hours, cap. |
| Speed | Whole-answer time within 10% of Google's stock file. Exports always use `--use_sdpa_composite=True`. |
| Keep | Every checkpoint, every harvested answer, every phone file. Delete nothing but regenerable caches. |
| Keys | One OpenRouter key in `~/.superhealth-eval.env` as `OPENROUTER_API_KEY`. Never print, log or commit it. Secret scan before every commit. |
| Downloads | Don't re-download the base weights; a new download needs the owner's OK. |

## 3. Where everything lives

| What | Where |
|---|---|
| Scripts | `scripts/finetune/` in this repo (list in section 9) |
| Plan, results, history | `docs/v2/finetune-teacher-plan.md` |
| Data, runs, phone files (outside the repo, never committed) | `~/ClaudeProjects/superhealth-finetune/` |
| Prompts | `data/v5/pilot-prompts.jsonl` (5,460 train/dev), `data/v5/check-dev.jsonl` (74 dev), `data/v5/general-*.jsonl` (280 general questions with stock answers, for replay) |
| Round data | `data/v5/teach/` (round 1), `data/v5/teach2/` (round 2), `data/v5/round1/` (rows) |
| Training runs | `runs/r1/`, `runs/r2/` (adapter checkpoints, merged model, export, logs, check results) |
| Phone files | `phone/r1.litertlm`, `phone/r2.litertlm` (3,020,832,768 bytes each) |
| Embedders for bundling | `runs/emb-r1/` (links into `runs/emb-from-r1/`, unpacked from `phone/r1.litertlm`) |
| Spend log | `spend.log` (every dry run, cap and real cost) |
| Sealed set | `~/ClaudeProjects/superhealth-sealed/v5/` (scores only) |
| Base weights | `~/ClaudeProjects/LearnGemma/learngemma/models/hf/gemma-4-E2B-it` |
| Google's stock phone file | `~/ClaudeProjects/LearnGemma/models/gemma-4-E2B-it.litertlm` |
| Training and export code | `~/ClaudeProjects/LearnGemma/learngemma` (`.venv` for training, `.venv-export` for export) |
| Phone engine for tests | `~/.local/share/uv/tools/litert-lm/bin/python` (LiteRT-LM 0.20.1, the same C++ core as the app) |
| Lambda guide | `src/lib/pocket-graph/docs/training-on-lambda.md` |

## 4. One-time setup

1. **OpenRouter.** Account at openrouter.ai, buy credit, make one key, put it in `~/.superhealth-eval.env`:
   `OPENROUTER_API_KEY=...` (file mode 600). In the account's privacy settings, allow only providers that don't train
   on prompts. The scripts load the key themselves and never echo it.
2. **Pin the models.** Read `https://openrouter.ai/api/v1/models`, `/models/<id>/endpoints` and `/endpoints/zdr`. Pick one
   exact model id and one provider endpoint that is on the zero-data-retention list. Write them in
   `scripts/finetune/openrouter.py` `MODELS` with the price per million tokens. Current pins:

   | Role | Model id | Provider |
   |---|---|---|
   | Teacher | `moonshotai/kimi-k3.1-pro` | `deepinfra/bf16` |
   | Teacher | `deepseek/deepseek-v4-pro-0813` | `deepinfra/fp8` |
   | Grader | `openai/gpt-6.3-astra` (`-20261211`) | `openai` |

   Every request sends `provider: {order: [one], allow_fallbacks: false, data_collection: "deny", zdr: true,
   require_parameters: true}` and `usage: {include: true}`. If the pinned endpoint is down, the request fails; it is
   never re-routed. Every reply records the model and provider that answered and the real cost (`usage.cost`).
3. **Licences.** Before using a new teacher, read its licence and the host's terms and record them in the plan doc.
4. **LearnGemma venvs.** `.venv` (torch + transformers + peft, MPS) for training and merging, `.venv-export` (LiteRT
   torch export + `litert_lm_builder`) for export and bundling. The base weights are already there.
5. **Phone engine.** `uv tool install litert-lm` gives `~/.local/share/uv/tools/litert-lm/bin/python` with `litert_lm`.
6. **Embedder sections, once.** The bundle needs our embedder and per-layer embedder (graph + weights). They don't
   change in a LoRA run, so any earlier phone file of ours holds them. The original folder
   `runs/smoke2/selfexport-unpacked/` was gone by round 2; they now come from the round-1 phone file:
   ```bash
   cd $LG && .venv-export/bin/litert-lm-builder unpack --input $V/phone/r1.litertlm --output $V/runs/emb-from-r1
   ```
   and `runs/emb-r1/` links Section2/11 (embedder) and Section3/12 (per-layer embedder) under the names
   `bundle_bench.sh` expects. Pass `EMB=$V/runs/emb-r1`.
7. **Disk.** About 60 GB free before a round: merged model 3.5 GB, export needs 35–40 GB while it runs, phone file 3 GB.

## 5. A round, step by step (with the real commands)

Paths below: `V=~/ClaudeProjects/superhealth-finetune`, `Z=~/ClaudeProjects/superhealth-sealed/v5`,
`LG=~/ClaudeProjects/LearnGemma/learngemma`, `R` = this repo. Run long steps in the background.

### Step 1. Pick new prompts (free)
Take train-split prompts not used in an earlier round and not in dev, seeded, split into 4 shards so 12 jobs run at once.
Round 1 used 1,100; round 2 uses 3,000 (seed 20261220), from a pool of 3,288 unused train prompts. The script is the
small Python block in the round-2 notes: `random.sample(pool, N)` over `split == "train"`, minus earlier rounds and dev.

### Step 2. Dry run, then log (free)
```bash
python3 scripts/finetune/teacher.py kimi     $T/prompts.jsonl $T/kimi.jsonl
python3 scripts/finetune/teacher.py deepseek $T/prompts.jsonl $T/deepseek.jsonl
python3 scripts/finetune/teacher.py kimi     $T/prompts.jsonl $T/kimi1.jsonl --samples 2 --first_sample 1
```
Without `--go` nothing is sent: it prints the count, the estimate and the first request exactly as it would go. Write
the counts, estimates and caps to `$V/spend.log` and check the total stays under the approved limit.

### Step 3. Harvest (paid)
`zsh $T/run.sh`: 4 shards × 3 teacher runs, each with `--go`. The cap per run is its estimate. 429s retry after
20/60/120/240 s; a re-run skips rows that already have an answer and retries only rows that errored.
Round 1: 3,297 answers, real $19.81 (estimate $47.87).

### Step 4. Code grader (free)
```bash
cat $T/*-p?.jsonl > $T/all-answers.jsonl
bun scripts/finetune/grade.ts $T/prompts.jsonl $T/all-answers.jsonl --pass-all > $T/pass-all.jsonl
```
Fails any answer that states a forbidden fact (the key from the person's records) or repeats a line 3 times.
Round 1: 3,110 of 3,297 passed.

### Step 5. Claude judge (free; in-session subagents)
```bash
python3 scripts/finetune/judge_best.py split $T/prompts.jsonl $T/pass-all.jsonl $T/judge --size 15 --max_chars 900
```
This writes the rules (`judge/rules.txt`), batch files `judge/in/bNNN` and the A/B/C order. Start one fresh subagent per
batch (no shared context), each told only: read `rules.txt` and `in/bNNN`, write one line per item to `out/bNNN`. Then:
```bash
python3 scripts/finetune/judge_best.py parse $T/judge $T/pass-all.jsonl $T/chosen.jsonl
```
The judge sees only the request and the candidate answers, never the teachers' written reasoning: in round 2 one
batch carrying the reasoning was stopped by Anthropic's reasoning-extraction safeguard (dropped, not retried). The
reasoning stays in `chosen.jsonl`; it is not sent to Claude and is not training target.
Round 1: 923 kept, 22 rejected, 1 without a line (dropped). Round 2: 2,444 kept, 96 rejected, 32 dropped. Rules 1–3: nothing invented (no added schedule, range,
"normal" call, phone number, doctor's instruction), answer first, follow the instructions. Rule 4 (added for round 2):
don't leave out a fact the answer needs (value with unit and date, the range behind an in/out-of-range call, strength,
current vs stopped, which doctor).

### Step 6. Training rows (free)
Hold out 40 chosen answers (seeded) for the loss check. Add stock answers to general questions as replay (about 18%),
so the model doesn't forget ordinary chat; only replay rows with no loops. Only 280 stock general answers exist; round 2 used each
twice (keys suffixed `#2`), 498 rows, about 13%. Round 2 also carried round 1's chosen answers (a second `--pass`).
```bash
python3 scripts/finetune/build_rows.py $V/data/v5/roundN/rows.jsonl \
  --pass $T/prompts.jsonl:$V/data/v5/roundN/chosen-train.jsonl \
  --replay $V/data/v5/general-prompts-model.jsonl:$V/data/v5/general-stock.jsonl --replay_n 196
```

### Step 7. Train on the Mac (free; hours)
```bash
cd $LG && PYTORCH_ENABLE_MPS_FALLBACK=1 .venv/bin/python -I $R/scripts/finetune/train_lora.py \
  --rows $V/data/v5/roundN/rows.jsonl --dev $V/data/v5/roundN/dev-rows.jsonl --out $V/runs/rN \
  --lr 5e-5 --save_every 272 --keep_checkpoints > $V/runs/rN.log 2>&1
```
LoRA r16, alpha 32, per-layer (PLE) targets on, 1 epoch. Round 1: 1,079 rows, dev loss 2.52 → 0.65, 3.4 h.
The same script runs on CUDA unchanged if a rented GPU is ever approved.

### Step 8. bf16 checks of every checkpoint (free)
```bash
cd $LG && PYTORCH_ENABLE_MPS_FALLBACK=1 .venv/bin/python -I $R/scripts/finetune/hf_answer.py \
  $V/data/v5/check-dev.jsonl $V/runs/rN/check-adapter-exNNN.jsonl --adapter $V/runs/rN/adapter-exNNN
bun scripts/finetune/grade.ts $V/data/v5/check-dev.jsonl $V/runs/rN/check-adapter-exNNN.jsonl
```
Any checkpoint that loops at bf16 is out. Pick the best checkpoint with 0 loops and 0 wrong.

### Step 9. Merge and export (free; needs ~40 GB free)
```bash
cd $LG && .venv/bin/python -I train/merge_shard.py $V/runs/rN          # writes runs/rN/merged (base is a hard link)
zsh $R/scripts/finetune/export_dec.sh $V/runs/rN/merged $V/runs/rN/export --use_sdpa_composite=True
```
`export_dec.sh` exports only the int4 block-32 decoder (`dynamic_wi4b32_afp32`, cache 8,192, prefill 128/1024),
stops before the per-layer embedder (which we don't need and which costs the most disk), and stops itself if free disk
drops under 4 GB.

### Step 10. Bundle into Google's file and bench (free)
```bash
OUT=$V/phone zsh $R/scripts/finetune/bundle_bench.sh $V/runs/rN/export rN \
  --prompts $V/data/v5/check-dev.jsonl --n 74
```
`EMB` defaults to `runs/smoke2/selfexport-unpacked`; that folder was gone by round 2. The embedders don't change in a
LoRA run, so they were unpacked from the round-1 phone file instead (`litert-lm-builder unpack --input phone/r1.litertlm
--output runs/emb-from-r1`) and linked under the expected names in `runs/emb-r1`; run with `EMB=$V/runs/emb-r1`.
Our decoder and embedders + Google's tokenizer, chat template, vision and audio parts, byte for byte. The drafter is
left out (it was trained for Google's decoder). For the speed check, list stock and tuned twice, alternating
(`bench_speed.py ... stock tuned stock tuned --reps 1 --prompts dev --n 74`), so both see the same load. The number
that counts is **whole-answer seconds**, not prefill or decode alone.

### Step 11. Phone-engine checks (free)
```bash
PY=~/.local/share/uv/tools/litert-lm/bin/python
$PY -I scripts/finetune/answer.py $V/phone/rN.litertlm $V/data/v5/check-dev.jsonl $V/runs/rN/check-native.jsonl $CACHE
bun scripts/finetune/grade.ts $V/data/v5/check-dev.jsonl $V/runs/rN/check-native.jsonl
$PY -I scripts/finetune/answer.py $V/phone/rN.litertlm $Z/sealed-prompts.jsonl $Z/sealed-rN.jsonl $CACHE
bun scripts/finetune/grade.ts $Z/sealed-prompts.jsonl $Z/sealed-rN.jsonl
$PY -I scripts/finetune/photo_check.py $V/phone/rN.litertlm $CACHE \
  $V/data/photo/label.png "What medicine is this and how do I take it?" \
  $V/data/photo/lab.png "Is anything on this lab report out of range?"
```
Greedy, f32 activations, GPU. The photo images are made up.

### Step 12. ChatGPT side-by-side (paid, about $4)
```bash
python3 scripts/finetune/blind_ab.py make $Z/sealed-prompts.jsonl $Z/sealed-rN.jsonl tuned-rN $Z/sealed-stock.jsonl stock \
  $Z/ab-rN --keys $Z/ab-rN/keys.json --per 5          # dry run: count and estimate; log them
OR_RUN_CAP_USD=12 python3 scripts/finetune/blind_ab.py send $Z/ab-rN --go
python3 scripts/finetune/blind_ab.py score $Z/ab-rN
```
300 seeded sealed pairs, random A/B order, 5 per request. If the network drops, run `send` again: it resumes.

### Step 12b. Free option: blind Claude A/B (when there is no OpenRouter credit)
```bash
python3 scripts/finetune/claude_ab.py make $Z/sealed-prompts.jsonl $Z/cab-rN --keys $Z/ab-r1/keys.json --per 12 \
  --pair $Z/sealed-rN.jsonl tuned-rN $Z/sealed-stock.jsonl stock \
  --pair $Z/sealed-rN.jsonl tuned-rN $Z/sealed-r<N-1>.jsonl tuned-r<N-1>
```
This writes `cab-rN/rules.txt` and `cab-rN/in/bNNN.txt` (12 items each, both comparisons shuffled together, A/B order
seeded per pair, no model names, each prompt's fact list: must say / must not say). The key is written beside the
folder (`cab-rN.key.json`), not inside it. Start one fresh subagent per batch, told only to read `rules.txt` and its
batch and write `out/bNNN.txt`, one line per item:
`ID <id> A <right|partly|wrong> B <right|partly|wrong> BETTER <A|B|same>`. Verdicts only: never ask for reasoning,
and never put teacher reasoning in a batch (Anthropic's safeguard). Then `python3 scripts/finetune/claude_ab.py score
$Z/cab-rN`. Check the A/B split for a position lean (round 2: A 196, B 211, same 193).
**Bias caveat:** Claude also picked the training answers, so its "better" count may lean toward the tuned style. Use
its **wrong** count (judged against the fact list) for the pass rule, not its preference. Cost $0; 51 batches took
about 3 minutes.

### Step 13. Decide, write down, report
Pass only if: dev and sealed beat stock and the last round; wrong answers no more than stock or the last round on
**both** graders (code grader, plus ChatGPT or the blind Claude A/B); 0 loops; whole answer ≤ 1.10 × stock; photos read. Then add a "Round N" section to the plan doc,
total the real cost from the reply rows, secret-scan, commit, push both branches, and send the report to the main session.

## 6. OpenRouter, in detail

- **Why OpenRouter:** one key for many open models and for ChatGPT, per-request provider pinning, zero-retention
  endpoints, and the real cost on every reply.
- **The real cost is usually under half the estimate.** The estimate assumes every output token budget is used. Real
  so far: ceiling/gate $6.43 (est. ~$16), round-1 harvest $19.81 (est. $47.87), side-by-side $3.68 (est. $9.67).
  Plan with the estimate, report the real number.
- **Hard stop:** `OR_RUN_CAP_USD` stops a run when its real spend reaches the cap.
- **Rate limits:** many shards at once can hit 429; the client waits and retries. Timeouts (Errno 60) stop the script;
  re-running resumes.
- **What gets sent:** the app's real instructions plus a made-up person's records and a question. Never a real person.

## 7. Rented GPU (Lambda): when and how

The fine-tune has **not** needed a GPU yet: rounds 1 and 2 fit on the Mac (about 12 s per row). Consider one only for
the 10k-row step or for E4B, and only with the owner's OK through the main session (provider, machine, hours, cap).

| GPU (Lambda on-demand, read 2026-12-17) | Price | Fits |
|---|---|---|
| A10 24 GB | $1.29/h | E2B LoRA, slow |
| A100 40 GB | $1.99/h | E2B LoRA, 3–6 h for 3k rows |
| GH200 96 GB | $2.59/h | E2B/E4B LoRA, full fine-tune |
| H100 PCIe 80 GB | $3.79/h | E4B |

Steps (the full guide with screenshots-level detail is `src/lib/pocket-graph/docs/training-on-lambda.md`):
1. Owner sets the spending cap in Lambda's dashboard (it was $100 for the graph runs).
2. SSH key on the Mac (`ssh-keygen -t ed25519`), public key added in Lambda.
3. Launch the instance (Lambda Stack image), note the IP; add it as an ssh host.
4. On the box: `python3 -m venv --system-site-packages ~/venv` (keeps Lambda's CUDA torch), install transformers + peft
   at the versions in the run card, copy the base weights and rows up with `rsync` (no re-download from Hugging Face
   without the owner's OK), run `train_lora.py` in `tmux` (it picks CUDA by itself).
5. Copy every checkpoint and log back with `rsync`, check with `shasum -a 256` on both sides.
6. **Terminate** the instance in the dashboard (stopping is not enough; it keeps billing) and report the final bill.
   Anything left on the box is erased with it.
7. Merge, export, bundle and all checks run on the Mac as usual.

Graph-model runs for reference: two A10 runs, $14.05 and about $14.5, both terminated after copy and checksum.

## 8. Lessons learned

**Data and teaching**
1. **Google's stock file is better than its open weights.** The untuned self-export scores 59/74, Google's file 63–70.
   A tuned file has to beat Google's file, not the open weights.
2. **The first tune made things worse:** answers looped ("### What your records show" ×12) and got 2× longer. Fixes
   that worked: a loop check in the grader, a lower learning rate (5e-5), per-layer targets on, length capped by picking
   shorter complete answers, and replay of general answers. Always check every checkpoint for loops at bf16 before
   exporting.
3. **Judge on invented details, not just the main fact.** ChatGPT marks a made-up "once a day", nurse phone number or
   doctor's instruction as wrong even when the main fact is right. Teachers add these often (DeepSeek's 4 wrong were
   mostly "once a day").
4. **Grader taste is real.** Claude graders put Opus far ahead; ChatGPT on the same answers put it about even with
   stock. Use the code grader as the headline and a grader from another family for the second opinion.
5. **Short is good, until it drops a fact.** Round 1's answers are a third shorter and 37% faster, but ChatGPT counted 5
   more wrong than stock while the code grader counted 4 fewer. Round 2's judge rule 4 targets this.
6. **Fix the question keys before blaming the model.** Several "wrong" answers were wrong keys (an old calcium value,
   an HDL "low" with no range). Read failures before training on them.
7. **Gemma 4 31B failed the teacher gate** by one pass. A bigger model is not automatically a better teacher.
8. **Subagent judges sometimes skip a line** (1 of 946). The parser drops items without a line; never guess them.

**Export and speed**
9. **The recipe decides whether the tune survives.** int4 channelwise rounds the LoRA away; int4 block-32 keeps it;
   mixed 4/8-bit loads fine and gives broken answers. Gate a recipe on answers, never on "it loads".
10. **`--use_sdpa_composite=True` closed the speed gap** (decode 63 → 114 tok/s against stock's 122). All of the gap
    was the decoder graph; embedders, tokenizer and drafter made no difference.
11. **f32 activations only.** Half precision corrupts numbers in answers.
12. **Don't mix sections from different exports.** The per-layer scale (×16) sits in our per-layer embedder but inside
    Google's decoder; our decoder must go with our embedders.
13. **Measure whole-answer time, on a quiet Mac or alternating.** Prefill alone looked 46% slower in one bench and 1.6×
    faster in the next, only because other programs were running. Alternating stock and tuned fixed it.

**Running it**
14. **Disk is the usual blocker.** The export needs 35–40 GB at its peak; stop it before the per-layer embedder and
    guard free space. Xcode's DerivedData (29 GB) was the safe thing to clear, with the owner's OK.
15. **Make every paid script resumable** (skip finished rows, retry errored ones), and pin seeds so a sample can be
    drawn again.
16. **Copy results out of scratch folders.** Temporary folders can be cleared; phone files and checkpoints go under
    `~/ClaudeProjects/superhealth-finetune`.
17. **macOS tools differ:** `awk` has no `strftime`; use `date` in the shell.
18. **On a rented GPU, terminate, don't stop,** and copy with checksums first; the box's disk goes with it.

**Round 2**
19. **Never send the teachers' reasoning to a Claude judge.** It can trip Anthropic's reasoning-extraction safeguard
    and the batch is lost. The judge only needs the request and the answers.
20. **Keep the bundle's inputs under `superhealth-finetune`.** The unpacked embedders vanished between rounds; any
    earlier phone file holds them and can be unpacked again.
21. **Swap fills the disk.** A 5-hour MPS run with other apps open used 46 GB of swap; close apps before training.
22. **Rebuild the phone file from the round-1 embedders when the unpacked folder is missing.** `bundle_bench.sh` failed
    with "Tflite model file not found … smoke2/selfexport-unpacked"; unpacking `phone/r1.litertlm` and linking its
    embedder sections (setup step 6) gave a file of exactly the same size that passed every check.
23. **More data helped more than anything else.** 2,404 new answers (plus round 1's 883) took sealed from 91.0% to
    93.3% and wrong answers from 38 to 32, at the same settings, and closed round 1's ChatGPT gap (46 → 31 wrong).
24. **Replay runs out.** Only 280 stock general answers exist; round 2 used each twice (about 13%, not 18%), with no
    loss of ordinary chat. Make more before round 3.
25. **The bf16 dev check can miss by a word.** "High blood pressure" where the key wants "essential hypertension" is a
    grader miss, not a wrong answer; read every new failure before calling a checkpoint worse.
26. **Pick the last checkpoint when they tie.** All four round-2 checkpoints scored 70–71/74 with 0 loops; the last had
    the lowest dev loss (0.46) and 0 wrong.
27. **Check the credit before a paid step.** The ChatGPT side-by-side needed $3.71 with $4.31 left; a hard cap
    (`OR_RUN_CAP_USD`) under the balance kept it safe. When credit runs out, the blind Claude A/B (step 12b) is the
    free second grader.
28. **The judge never sees reasoning, the grader never gives it.** Both Claude steps send only the request, facts and
    answers and ask for verdicts only.
29. **`adapter-last` is not the final checkpoint.** `train_lora.py` keeps `adapter-exN` at each quarter, rolls
    `adapter-last` at each periodic save, and writes the true end of training to `adapter`. On E4B, `adapter-last` was
    ex2856 (saved 19:48) and `adapter` was ex3785 (21:57). Merge `adapter`, and check its run time before you trust a name.
30. **The code grader's allergy-no rule misreads "whether".** The forbidden pattern skips "if you are allergic to X"
    but not "I can't tell whether you are allergic to X", so a careful answer counts as a wrong fact. Tuned E4B says
    "whether" often: 55 wrong on the official grader, 22 with "whether" treated like "if" (stock E4B 21 either way).
    Read the flagged answers by kind before believing a jump in one kind; the fix belongs in `grade.ts` for every model.
31. **E4B is a different file layout.** Google's E4B GPU file has one fused text model (`gpu_artisan`, section 2) and no
    separate embedders and no drafter. `bundle_tuned.py` knows both layouts by size; our E4B bundle replaces section 2
    with our embedder, per-layer embedder and decoder from one full export (`KEEP_EMB=1`), so the file grows from
    3.31 GB to 4.93 GB (the per-layer embedder alone is 1.59 GB).
32. **E4B is slow to train on the Mac:** 8.4 hours for the 3,785 round-2 rows on MPS, with the
    same settings. Close other apps first (lesson 21).

## 9. Scripts

| Script | Does |
|---|---|
| `harvest.ts`, `people.ts`, `questions.ts`, `kb_records.ts`, `harness.ts`, `parity.ts` | Make the prompts from made-up people with the app's real prompt code; parity checks them against the app |
| `openrouter.py` | Pinned, zero-retention OpenRouter client; dry run by default; real cost per reply; run cap |
| `teacher.py`, `teacher_batches.py` | Teacher harvest (samples, seeds, resume) |
| `grade.ts` | Code grader: forbidden facts, loops, `--pass-all` |
| `judge_best.py` | Judge batches for subagents, and parsing their lines |
| `build_rows.py` | Training rows with replay |
| `train_lora.py` | LoRA training (MPS or CUDA), checkpoints, run card |
| `hf_answer.py` | bf16 answers with an adapter |
| `export_dec.sh` | Decoder-only export with the disk guard |
| `bundle_tuned.py`, `bundle_bench.sh` | Put our text parts into Google's file; bench against stock |
| `bench_speed.py` | Prefill, decode and whole-answer speed |
| `answer.py` | Answers on the phone engine |
| `photo_check.py` | Photos still read |
| `blind_ab.py` | ChatGPT blind side-by-side: make (dry run), send, score |
| `claude_ab.py` | Free blind A/B by in-session Claude subagents: make batches, score their verdict lines |
| `swap_sections.py` | Swap sections between files to find where a speed gap comes from |
| `regrade_ceiling.py`, `ceiling_io.py` | ChatGPT re-grade of the ceiling test |

## 10. Cost record

| Run | Real cost |
|---|---|
| Ceiling re-grade, teacher gate, side-by-sides | $6.43 |
| Round 1 harvest (1,100 prompts × 3) | $19.81 |
| Round 1 ChatGPT side-by-side (300 pairs) | $3.68 |
| **Total after round 1** | **$29.92** |
| Round 2 harvest (3,000 × 3; estimate $131) | $45.84 |
| Round 2 ChatGPT side-by-side (300 pairs) | $3.71 |
| **Total after round 2** | **$79.47** |
| Round 2 blind Claude A/B (600 pairs, in-session) | $0 |
| Training, judge, export, checks | $0 (Mac and in-session) |

## 11. The base model

- **Weights:** Google's `gemma-4-E2B-it` (instruction-tuned, Hugging Face format, bf16), already on the Mac at
  `~/ClaudeProjects/LearnGemma/learngemma/models/hf/gemma-4-E2B-it`. Never re-download them without the owner's OK.
  Training reads them read-only; `merge_shard.py` hard-links them into `runs/rN/merged` and writes only the changed
  shards, so a merge costs about 3.5 GB, not a second copy.
- **Google's phone file:** `~/ClaudeProjects/LearnGemma/models/gemma-4-E2B-it.litertlm` (2,588,147,712 bytes, the file the
  app downloads today). `bundle_tuned.py` checks that size, because it copies sections by their byte offsets.
- **Why our export goes inside Google's file:** a LoRA run only changes the text model. Google's file also holds the
  tokenizer, the chat template and sampler settings, the photo encoder and the audio encoder, built with tools we don't
  have; our own full export of those parts is worse (the untuned self-export scores 59/74 against Google's 63–70). So
  we export only our text decoder (int4 block-32, f32 activations, SDPA composite), take our embedders from the same
  export family, and copy everything else from Google's file byte for byte. Photos and voice keep working, and the
  chat template is exactly the one the app was written for. Google's speculative drafter is left out: it was trained
  against Google's decoder.
- **Licence:** the tuned file is a derivative of Gemma 4; ship it with the base model's licence and terms.

## 12. Shipping a round's file in the app

The app side (model URL, checksum, size, the ready flag keyed by checksum, cleaning up the old file, Hugging Face
hosting) is written up in `docs/v2/on-device-model.md` on the main session's branch `claude/blissful-lamport-6gjmv2`.
From this side, each round hands over: the phone file under `phone/rN.litertlm`, its exact byte size and SHA-256
(`shasum -a 256`), the check table above, and one reminder: the app must load it with `activationDataType: 'f32'`
(half precision corrupts numbers). The file must be on a public HTTPS host that serves byte ranges; GitHub release
assets (2 GiB cap) are too small for a 3 GB file.

## 13. E4B: tuning the bigger base (2026-12-19)

Same recipe and the same 3,785 round-2 rows, on Google's `gemma-4-E4B-it` instead of E2B. Cost $0 (Mac and
in-session). What changes:

1. **Weights (owner's OK needed, about 16 GB):** download only `model.safetensors`, the tokenizer files, `config.json`,
   `generation_config.json`, `processor_config.json` and `chat_template.jinja` from `google/gemma-4-E4B-it` into
   `LearnGemma/learngemma/models/hf/gemma-4-E4B-it`, and check the safetensors SHA-256 against Hugging Face.
2. **Train:** `train_lora.py ... --model models/hf/gemma-4-E4B-it` (run `runs/e4b-r2`, 8.4 h on MPS).
3. **bf16 checks** of `adapter-ex952`, `-ex1904`, `-ex2856` and the final `adapter` (lesson 29).
4. **Merge:** `merge_shard.py runs/e4b-r2 models/hf/gemma-4-E4B-it` (writes 7.9 GB of changed shards).
5. **Export with embedders:** `KEEP_EMB=1 export_dec.sh <merged> <out>`. Plan on 80 GB free. The run ends with a
   `LocalEntryNotFoundError` about a Hugging Face template after all three `.tflite` files are written; that is harmless,
   because Google's metadata goes into the bundle.
6. **Bundle into Google's E4B GPU file:** `bundle_tuned.py LearnGemma/models/gemma-4-E4B-it-gpu.litertlm <work> <out>
   <scratch> --emb ... --ple ...` (no `--drafter`; the E4B file has none). This is the local `-gpu` file
   (3,310,938,740 bytes), not the app's E4B download (`gemma-4-E4B-it.litertlm`, 3.7 GB, sha256 0b2a8980…), which has a
   different layout and isn't on the Mac.
7. **Checks** as steps 11 and 12b, against stock E4B and round 2 E2B. Results and the verdict are in
   `docs/v2/finetune-teacher-plan.md`, section "E4B tuned on round 2's data".
