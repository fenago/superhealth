# Build-50 graph model: trainer

Trains the small graph model of `docs/architecture/gnn-build-50.md` §4 on the converter's shards
(`training/health-gnn/synthea/convert.ts`), evaluates it against rules only (§7), and exports the phone's
`.pgw` weights file (§4g). Plain PyTorch (scatter with `index_add_`), so the TypeScript runtime can mirror every op.
Synthetic people only. No network calls. All outputs go outside the repo (the scripts refuse a repo path).

| File | What |
|---|---|
| `data.py` | streaming shard reader (zstd JSON lines, one person at a time, + the extras label file), person-level split (seed 50: 80/10/10), §4c node features, link and same-thing candidates with their pair facts (look-alike hard negatives, typo augmentation), synthetic re-rank searches, the prediction-head views, DataLoader |
| `tasks.py` | the 14 prediction heads: vocabularies, the time-split view, labels from the extras file, `HEADS` in the phone's header contract |
| `heads.py` | per-head losses (BCE, Gaussian NLL, censored regression, soft-target softmax), value-of-information targets for `next_question`, re-rank listwise loss |
| `eval_heads.py` | per-head metrics vs a plain rule, Platt calibration and precision-0.8 thresholds per head and item, re-rank MRR |
| `model.py` | 2-layer relation-aware GraphSAGE with 4 shared bases, layer norm, residuals; link / same / oddity / re-rank heads + 14 prediction-head MLPs; asserts ≤ 250k parameters (125,000 at d=48, 0.25 MB float16; `--code-hash` adds 66k) |
| `test_heads.py` | pytest: header contract, size budget, hash, labels and the time split on real shards (`SHARDS=dir`), one training step through every head |
| `run_full.sh` | the full run on the A10 (checks every batch has the frozen converter first) |
| `train.py` | CLI; JSON log line every `--log-every` steps and per epoch with people/sec; checkpoint per epoch; `--resume`; bf16/fp16 on CUDA |
| `eval.py` | thresholds on validation people (precision ≥ 0.9 per link rel with the proof gate, ≥ 0.95 same-thing, ≥ 0.8 oddity), then test (+ `--heldout`) metrics, rules-only vs model, `report.json` + `report.md` with a "does NOT beat rules" list |
| `export.py` | `.pgw` + `.pgw.sha256` + `.ref.json` (2 synthetic people: graph, features, outputs from the float16 weights) |
| `metrics.py` | AP, ROC AUC, threshold at a precision, ECE (numpy) |
| `smoke.sh` | 1 CPU epoch on the 1,000-person pilot, then eval and export |

## Smoke run on this Mac (CPU)

```bash
cd ~/ClaudeProjects/synthea-work
uv venv -p 3.12 venv && VIRTUAL_ENV=$PWD/venv uv pip install -r ~/ClaudeProjects/SuperHealth/training/health-gnn/train/requirements.txt
~/ClaudeProjects/SuperHealth/training/health-gnn/train/smoke.sh      # ~15 s; report in runs/smoke-cpu-1ep/report.md
```

The same by hand (from `training/health-gnn/train/`; `PY=~/ClaudeProjects/synthea-work/venv/bin/python`,
`S=~/ClaudeProjects/synthea-work/shards/pilot-1000-seed1`, `O=~/ClaudeProjects/synthea-work/runs/smoke`):

```bash
$PY train.py  --shards $S --out $O --epochs 1 --batch 64 --device cpu --max-people 1000
$PY eval.py   --ckpt $O/best.pt --shards $S --out $O
$PY export.py --ckpt $O/best.pt --shards $S --out $O --report $O/report.json
```

More epochs: add `--epochs 30 --batch 32 --workers 8` (about 1 minute on the pilot). `--resume` continues after the
last finished epoch in `--out`. A quick look at what one shard yields: `$PY data.py $S --n 200`.

## Full run on Lambda (1x A10, Lambda Stack 24.04)

Follow `src/lib/pocket-graph/docs/training-on-lambda.md` for the account, SSH key, launch, `tmux` and **terminate**.
Then on the instance:

```bash
# 1. Python: keep Lambda Stack's CUDA torch, add the three small packages
python3 -m venv --system-site-packages ~/venv && source ~/venv/bin/activate
pip install numpy==2.5.5 zstandard==0.26.0 rapidfuzz==3.14.7
python -c "import torch; print(torch.__version__, torch.cuda.is_available())"   # needs torch >= 2.4 and True
#    (if torch is older: pip install -r ~/app/training/health-gnn/train/requirements.txt)

# 2. Shards: convert on the box (training-on-lambda.md step 8) into ~/work/shards/<run>/, or rsync them up.
#    Keep ~10,000 people per shard: workers split by file when there are at least as many files as workers.
#    Held-out state (Colorado, §7a) converted into its own folder, e.g. ~/work/shards/CO-heldout/.

# 3. Train (data-bound: give the loader most CPUs)
cd ~/app/training/health-gnn/train
SH=$(ls -d ~/work/shards/*/ | grep -v heldout | sed 's/^/--shards /' | tr '\n' ' ')
python train.py $SH --out ~/work/runs/r1 --epochs 10 --batch 256 --device auto --workers 26 --log-every 50 \
  2>&1 | tee ~/work/runs/r1.console
#    learning curve (§2c): add --max-people 100000 / 300000 into other --out folders

# 4. Evaluate, export
python eval.py   --ckpt ~/work/runs/r1/best.pt $SH --heldout ~/work/shards/CO-heldout --out ~/work/runs/r1 --workers 26
python export.py --ckpt ~/work/runs/r1/best.pt $SH --out ~/work/runs/r1 --report ~/work/runs/r1/report.json
```

Copy back `~/work/runs/r1/` (`report.md`, `report.json`, `log.jsonl`, `health-gnn-50.pgw*`, `*.ref.json`, `best.pt`)
with `rsync`, then terminate the instance.

## Full run on all ~1M people (all heads) — ready, not started

Data: 80 batches × 12,500 people (`~/work/million/shards/b001..b080`) + Colorado held-out (`heldout`, 20,000), all
made by the frozen converter (`converter_version` in each `manifest.json`; `synthea/check_shards.py` verifies). One
line, in a tmux session on the box, after `logs/rerun.log` says VERIFIED:

```bash
bash ~/work/app/training/health-gnn/train/run_full.sh ~/work/million ~/work/runs/full 10
```

It trains 10 epochs (all heads; ~810k training people), evaluates test + held-out, calibrates and sets thresholds,
and exports `health-gnn-50.pgw` + `.ref.json` (check parity on the Mac with `scripts/pg-learn/parity.ts`).

GPU smoke (2026-12-16, A10, 6 niced workers while generation used ~25 of 30 cores; b054 + b055 + b001, 9,000
people, 1 epoch): 180-250 people/s, train 80 s, eval 111 s, export 4 s; all 14 heads + re-rank trained, evaluated
and exported. The prediction-head views cost ~1.5x the graph-only build per person (two time-cut graphs for adults).

Estimate for the full run on the idle box (26 workers): ~1,800-2,600 people/s → **5-8 min per epoch**, 10 epochs +
validation ≈ 1.2-1.6 h, eval + export ≈ 20 min: **about 1.5-2 h, $2-2.60 at $1.29/h**. The first `epoch` log line
gives the real number. Pytest on the box: `PYTEST_DISABLE_PLUGIN_AUTOLOAD=1` (Lambda Stack's system plugins break it).

### Time estimate with the v2 inputs (replaces any earlier one)

A rehearsal of this script's steps (12k people, 26 workers, while the regeneration used the CPUs) trained at 350 people/s
including start-up. For ~0.9M training people that is 15 to 42 min an epoch (the low end assumes about 1,000 people/s on
a free machine, not measured), so 2.5 to 7 h for 10 epochs, plus evaluation. Read `people_per_s` in the first 10 minutes.

### v2 inputs (2026-12-16)

Negative evidence (none facts on the person node, `rejected_same` / `rejected_link` answer edges) is always on.
Standard codes (`--code-hash`) and time on links (`--edge-time`) are flags; `run_full.sh` passes the ones the A/B
smoke turned on. The exact phone contract is in `docs/architecture/gnn-build-50.md` "v2 inputs" and in the exported
`header.v2_inputs`. `app_codes.json` is the app's own name-to-code lookup; rebuild it with `synthea/app_codes.ts` and
retrain when `src/data/codes.ts` changes. Every checkpoint and `.pgw` carries a stamp (`header.model`): trained_at, the shards'
converter_version, a sha256 of this folder's code, and the git HEAD when there is one.

### Measured throughput and the A10 estimate (graph heads only, before the prediction heads)

Measured on the owner's Mac (16 cores) with the pilot shard: building one person's inputs costs ~4 ms in Python
(250-270 people/s per worker; 1,900 people/s with 8 workers reading 8 files); the model's forward + backward runs
~2,000 people/s on CPU and ~5,500 people/s on Apple MPS (batch 64). So training is **data-bound**: the GPU waits on the
CPU workers. On the A10 box (30 vCPUs, slower cores than the Mac's), expect roughly **2,500-5,000 people/s** with 26
workers. One million people = 800k training people per epoch ≈ **3-6 min per epoch**; 10 epochs plus validation,
test and held-out evaluation ≈ **1-1.5 hours, about $2 at $1.29/h** (training only; generating and converting the
population is the larger cost, see training-on-lambda.md). The first `epoch` log line gives the real number:
multiply `epoch_s` by the epochs you want.

## The .pgw file

`'PGW1'` | uint32 LE header length | JSON header (space-padded to 8 bytes) | float16 LE payload. The header has the
tensor table (name, shape, element offset), the vocabularies (kinds, rels, families, link and same-thing kinds),
the feature order, the forward recipe, per-relation thresholds, `heads_trained` and `payload_sha256`; the whole
file's sha256 is in `<name>.pgw.sha256`. `<name>.ref.json` lets the TypeScript runtime check parity (max abs diff
< 1e-3): it carries each reference person's compact graph (for `features.ts`), the feature rows and edges this
trainer built, and the node vectors and probabilities the float16 weights produce.

## Gaps between the spec and what the converter emits today (the trainer follows the converter)

1. **No `features.jsonl`** (§5 says the converter writes feature rows with `features.ts`, and Python never computes
   them). `features.ts` doesn't exist yet, so `data.py` computes the §4c features; the `.ref.json` rows are the
   parity target for `features.ts` when it is written.
2. **No name vectors** in the shards (64 of the 104 input numbers, §4c). Training runs with zeros. `--name-vectors`
   takes an npz cache (`names`, `vecs` [N,256], `model_id`); `python data.py SHARDS --dump-names names.txt` lists the
   names to embed once with EmbeddingGemma 2. Without vectors there is also no KG pre-training (§4f joins Hetionet
   by name vectors).
3. **Gold links exist only for `for` and `visit for`.** The other §7b rels (`test for`, `referral for`, `started at`,
   `stopped at`, `ordered`, `referred to`, `switched to`) have no labels, so the link head knows two rels.
4. **Most §2e noise isn't built** (noise.ts says so): no look-alike names, sellers, corrupted edges, sensitive or
   screening tests, switches, language. So there are no oddity labels: eval rewires one stated why-link per person
   itself. Never-same pairs are only family history vs condition (different kinds, never a same-thing candidate).
5. **`visit for` can't pass the proof gate**: none of the hidden `visit for` gold links has a passage naming both
   ends (reasons-in-notes are written only for medicines), so §7b rule 4 blocks every `visit for` suggestion.
6. Some gold `visit for` targets are `fact` records (careplans): the schema allows only condition/symptom, so they
   are left out.
7. **Re-rank** has no questions or fusion-search candidates in the shards: the head exists (counted in the budget),
   is untrained, and the header says `rerank: false`.
8. **Held-out state**: the pilot is one state. `eval.py --heldout DIR` takes a separately converted Colorado run.
   The TypeScript test sets of §7a (graph-testset, blind-eval, safety cases) are run by L7, not here.
9. `same_address` is always 0 (no address field in the DerivedGraph).
10. Thresholds are set on validation people (§4f); §7a says on held-out Colorado people. Pass the held-out run as
    `--shards` of a separate eval if you want §7a's reading.
11. Oddity is "leave the why-links out" (one extra pass with every `for`/`visit for` removed), not a pass per edge.
12. Plain PyTorch, not PyTorch Geometric (§4f); no `.tflite` twin (the fallback in §4g; add `litert-torch` later).
