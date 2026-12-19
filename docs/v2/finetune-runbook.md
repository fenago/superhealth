# Runbook: teaching the phone's Gemma (distillation and fine-tune), start to finish

Written 2026-12-18 after round 1. This is the "how to do it again" guide. The "why" and every measurement live in
`docs/v2/finetune-teacher-plan.md`; this file gives the steps, the commands, the money and GPU rules, and the lessons
learned. Anyone (a person or a Claude session) should be able to run a round from this page alone.

**Where we are:** round 1 beat Google's stock file on every check (dev 72 vs 70/74, sealed 91.0% vs 88.7%, 0 loops,
whole answers 37% faster, photos still read, ChatGPT prefers it 206 to 80). Round 2 is running. Total spend $29.92 at
the end of round 1.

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
| Training runs | `runs/r1/` (adapter checkpoints, merged model, export, logs) |
| Phone files | `phone/r1.litertlm` (3,020,832,768 bytes) |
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
6. **Embedder sections, once.** Unpack the self-exported embedders into
   `runs/smoke2/selfexport-unpacked/` (already done; `bundle_bench.sh` uses them). Embedders don't change in a LoRA run.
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

### Step 13. Decide, write down, report
Pass only if: dev and sealed beat stock and the last round; wrong answers no more than stock or the last round on
**both** graders; 0 loops; whole answer ≤ 1.10 × stock; photos read. Then add a "Round N" section to the plan doc,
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
19. **Never send the teachers' reasoning to a Claude judge.** It can trip Anthropic's reasoning-extraction safeguard
    and the batch is lost. The judge only needs the request and the answers.
20. **Keep the bundle's inputs under `superhealth-finetune`.** The unpacked embedders vanished between rounds; any
    earlier phone file holds them and can be unpacked again.
21. **Swap fills the disk.** A 5-hour MPS run with other apps open used 46 GB of swap; close apps before training.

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
| Training, judge, export, checks | $0 (Mac and in-session) |
