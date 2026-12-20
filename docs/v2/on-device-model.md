# The phone's AI model: what it is, how the app uses it, how to ship a new one

Written 2026-12-19, when round 2 of the fine-tune became the app's model (build 2.0.11 (65)). This page is the app side.
How a tuned model is *made* (teachers, judge, training, export, grading) is in the runbook on the fine-tune branch:
`docs/v2/finetune-runbook.md` and `docs/v2/finetune-teacher-plan.md` on `claude/gemma-finetune-2-7cde44`.

## 1. The base model

| | |
|---|---|
| Model | Google **Gemma 4 E2B**, instruction-tuned (`google/gemma-4-E2B-it`) |
| Why this one | Small enough to run on most iPhones and Android phones, private (nothing leaves the phone), reads photos |
| Bigger option | Gemma 4 E4B (3.7 GB), offered on phones with enough memory; stock file, not fine-tuned |
| Phone format | LiteRT-LM (`.litertlm`), run by `react-native-litert-lm` (same C++ core as the `litert-lm` Python tool used in tests) |
| Base weights on the Mac | `~/ClaudeProjects/LearnGemma/learngemma/models/hf/gemma-4-E2B-it` (don't re-download without the owner's OK) |
| Google's stock phone file | `~/ClaudeProjects/LearnGemma/models/gemma-4-E2B-it.litertlm` (2.6 GB), also at `huggingface.co/litert-community/gemma-4-E2B-it-litert-lm` |
| Licence | Gemma Terms of Use (https://ai.google.dev/gemma/terms). A tuned file is a modification of Gemma and carries those terms, including the Prohibited Use Policy. |

Rule (owner): AI never runs on a server. The phone model is first; the person's own Google key is optional;
their own Anthropic key is a last resort.

## 2. How we improve it: a LoRA patch, not a new model

We never train a model from scratch. Each round:

1. Large open models (Kimi, DeepSeek through OpenRouter) answer the app's real questions about **made-up people**.
2. A code grader drops answers that state a wrong fact; Claude subagents pick the best remaining answer (picks only, never writing text or giving reasoning).
3. A small **LoRA** patch is trained on the Mac on top of the base weights, then merged into them.
4. The merged model is exported the way Google builds its file and put **inside Google's file**, so photos and voice keep working.
5. The new file is tested on the phone engine against stock and the previous round. It ships only if it has **no more wrong answers** than both, and no loops.

The teacher and the judge are never the same model. Claude is never asked for its reasoning as training data.

## 3. Results so far (phone file, same engine as the app)

| Check | Stock | Round 1 | **Round 2 (shipping)** |
|---|---|---|---|
| Dev questions (74) passed | 70 | 72 | **72** |
| Dev: wrong facts stated | 3 | 1 | **0** |
| Sealed set (1,364, never trained on) passed | 88.7% | 91.0% | **93.3%** |
| Sealed: wrong facts stated (code grader) | 42 | 38 | **32** |
| ChatGPT blind grade, wrong of 300 | 41 | 46 | **31** |
| Claude blind grade, wrong of 300 | 25 | 26 | **17–18** |
| Loops | 0 | 0 | **0** |
| Whole answer time | 1.55 s | 1.08 s | **1.18 s** (24% faster than stock) |
| Generation speed (tokens/s) | 122 | 114 | **115** (6% slower per token; within the 10% allowed) |
| Average answer length | 460 chars | 277 | **308** |
| Medicine label photo | read | read | **read** |

Claude also picked the training answers, so its "which is better" picks may lean toward round 2's style; the pass rule
counts **wrong facts against each question's fact list**, not preference.

Cost (OpenRouter, logged in `~/ClaudeProjects/superhealth-finetune/spend.log`): round 1 $29.92, round 2 $49.55,
**$79.47 total** of the ~$215 the owner approved. Training runs on the Mac (no GPU rental).

## 4. The round 2 file

| | |
|---|---|
| File on the Mac | `~/ClaudeProjects/superhealth-finetune/phone/r2.litertlm` |
| Size | 3,020,832,768 bytes (`sizeGB: 3.0`) |
| SHA-256 | `0662265f5d88006442ee318f1790c957ff0e6e5b158d4219b2a337ff1df06fdc` |
| Precision | Full precision (f32 activations), the same recipe as every check |
| Public home | `https://huggingface.co/socrates73/superhealth-gemma-4-e2b` (public model repo under the owner's account; the app downloads with no sign-in). GitHub release files are capped at 2 GB, so GitHub won't work. |
| Download URL (in `ai.ts`) | `https://huggingface.co/socrates73/superhealth-gemma-4-e2b/resolve/main/superhealth-gemma-4-e2b-r2.litertlm` |
| Upload checked | 2026-12-19: Hugging Face reports the same size and SHA-256; a fresh download with no sign-in matched byte for byte. |
| In the app from | 2.0.11 (65). E4B stays Google's stock file. |

## 5. How the app uses the model (`src/lib/ai.ts`)

- **`DEVICE_MODELS`**: one entry per size (`e2b`, `e4b`) with `url`, `sha256` and `sizeGB`. Shipping a new file means changing these three fields for `e2b`.
- **Download**: `react-native-litert-lm` downloads from `url` and checks the file against `sha256`. Before a download the app checks memory, free space (size + 1 GB) and the connection: Wi-Fi starts it, cellular asks first, offline waits for Wi-Fi.
- **Full precision, always**: every load attempt passes `activationDataType: 'f32'`, including the lighter fallbacks (half the working space, then CPU). Half precision corrupts numbers (glucose 113 read as 13, 1000 mg as 10000).
- **"Already downloaded" flag**: `hsl-ai-ready` (E2B) and `hsl-ai-ready-e4b` hold the **checksum** of the file that loaded, not just "1". A new file has a new checksum, so the app treats it as not downloaded and runs the Wi-Fi and space checks before the bigger download (no surprise 3 GB on cellular).
- **Old file cleanup**: `OLD_URLS` lists earlier files per size. Once the new file loads, the old one is deleted so the phone doesn't keep both.
- **Settings at answer time**: temperature 0.4, the working window from `ai-context.ts` (`phoneWindowFor`), the system prompt `SYSTEM`, and the app's tools.

## 6. Shipping a new tuned file (checklist)

1. The round passes: no more wrong facts than stock and the previous round on the code grader and a blind A/B grader, no loops, whole-answer time within 10% of stock, photos read.
2. Upload the `.litertlm` file to the public Hugging Face repo, with the model card (base model, licence, results). The upload key lives in `~/.superhealth-hf.env` (`HF_TOKEN`, a write key); never print or commit it. With `huggingface_hub` installed:
   `HfApi(token=...).upload_file(path_or_fileobj=<file>, path_in_repo="superhealth-gemma-4-e2b-rN.litertlm", repo_id="socrates73/superhealth-gemma-4-e2b")`.
   Upload private first if you like (`create_repo(..., private=True)`), then `update_repo_settings(repo, private=False)`.
   Hugging Face can't create an organization with a key; that is done on the website while signed in.
3. Download it back and compare the SHA-256 with the Mac's file.
4. In `src/lib/ai.ts`, set the `e2b` entry's `url`, `sha256` and `sizeGB`; add the previous `url` to `OLD_URLS.e2b`.
5. Run `npx tsc --noEmit`, `bun scripts/backup-selftest.ts`, `bun scripts/graph-coverage-selftest.ts`, and the chat checks.
6. Run `bun scripts/next-version.ts`, then build locally and submit to TestFlight.
7. On a real iPhone: the download asks on cellular, the model loads, a few chat questions with numbers, one medicine-label photo, one lab-report photo. Only then send it to other testers.

## 7. Going back to stock

Put the stock `url`, `sha256` (`181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c`) and `sizeGB: 2.6`
back in the `e2b` entry and remove the stock address from `OLD_URLS.e2b`. Phones download the stock file again on their next start.

## 8. Answer tools (added after round 2)

Round 2's 32 wrong facts on the sealed set were mostly of two kinds the model can't reliably work out in its head:
- 10 range calls: is a result above, below or inside the report's range.
- 8 "is it listed" answers: allergies, stopped medicines, a relative's condition.

Two phone tools now answer these in code (`src/lib/record-tools.ts`, wired in `src/lib/sensor-tools.ts`, test
`scripts/record-tools-selftest.ts`):

| Tool | Answers |
|---|---|
| `check_result_range` | newest saved result for a test, and ABOVE / BELOW / INSIDE the range printed on the report (same `labStatus` code the graph uses), plus the previous value |
| `find_in_records` | allergy, condition, medicine or lab: yes with details (taking now or stopped and when, past, suspected, a relative's), or a plain "not in your records" |

Private rows (HIV, mental health and so on) are hidden from a cloud AI unless the person allowed it, and the
answer says so. Round 3 should train the model to call these two tools instead of answering from the prompt.

Public data (prices, FDA shortages and recalls, RxNorm, lab prices, MedlinePlus) is also served by a free
Cloudflare Worker, `mcp-server/` (live at `https://superhealth-data.socrates73.workers.dev/mcp`). It never
receives anything about a person.
