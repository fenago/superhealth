# Reader test set

Made-up inputs with known right answers, used by `scripts/reader-bench-selftest.ts` to **measure** how
well each reader (graph-core.md 0b) turns an input into records. Synthetic only: the patient is
"Rosa Test"; every ID, value, doctor and address is invented. Never add a real report or label.

| File | Reader(s) | Cases |
|---|---|---|
| `lab-reports.ts` | `lab-parse*.ts` (Labcorp report and table, Quest, Sonora Quest, Mayo, MyChart); also `lab-import.ts` with a local AI | 17 reports: flags H/L/A, word results, `<0.5` / `>2000`, a corrected report, page breaks mid-table, unit variants (x10E3/uL, Thousand/uL, × 10(9)/L, % of total Hgb), HbA1c / Hemoglobin A1c names |
| `fhir.ts` | `graph/fhir.ts` (what `records-import.ts` saves) | Bundle with labs, vitals, medicine, condition, allergy, vaccine, procedure; a corrected result; Apple Health Records |
| `health.ts` | `health-import.ts` | Apple Health / Health Connect samples: rounding, newest per day, half a blood pressure |
| `said.ts` | `extract.ts` with no AI (`said-rules.ts`), and with a local AI | "my A1c was 7.2 in March", "I take metformin 500 mg twice a day", pasted portal rows, Spanish, voice with no full stop |
| `lab-photos.ts` | `reader/labs.ts` `readLabRules` (a known layout, else row by row), and the AI + cross-check with a local AI | Harder: a scanned Labcorp page with number slips (`l3l`, `1.O2`), a clinic layout no reader knows, columns read one after another, a discharge note with several results per line, a two-column page |
| `bottles.ts` | `snap-parse.ts` `parseLabelText`, and the AI bottle reader with a local AI | Pill-bottle label text as OCR copies it, incl. a Spanish label, a glare-garbled scan, and a label with the top cut off |
| `score.ts` | | Matching and the three numbers |

**The numbers.** A record matches a wanted one by kind and name (case, spaces and punctuation
ignored, or a listed alias). *Precision* = matched / records the reader produced. *Recall* = matched /
records wanted. *Value* = matched records whose every stated field is exact (value, unit, flag, date,
and range where the case gives one; `''` means "must be empty").

**Adding a case.** Write the input the way the real layout prints it, then write what a careful person
would copy out, from the input, not from the reader's output. Run `bun scripts/reader-bench-selftest.ts`.
If the reader gets it wrong, fix the reader, or leave the miss listed and lower that reader's floor in
`FLOORS` on purpose, with a comment saying why. Raise a floor when a reader gets better.

## AI readers on a Mac (Gemma 4, local only)

The AI half runs only against a model on this computer. Nothing is downloaded or installed by the bench,
and any address that is not `localhost` is refused (no cloud AI). Without a model it prints
`AI readers: skipped (no local Gemma …)` and passes.

```bash
READER_BENCH_MODEL=<model name> READER_BENCH_URL=http://127.0.0.1:<port>/v1 bun scripts/reader-bench-selftest.ts
```

It needs any server with the OpenAI chat API (`GET /v1/models`, `POST /v1/chat/completions`). Three
ways, best match to the phone first:

1. **LiteRT-LM CLI, the phone's exact model file.** The app runs `gemma-4-E2B-it.litertlm` /
   `gemma-4-E4B-it.litertlm` from `litert-community/*-litert-lm` through LiteRT-LM (`src/lib/ai.ts`);
   the CLI runs the same file on macOS and serves it on an OpenAI-compatible port (default 9379).
   Python 3.10+.
   ```bash
   uv tool install litert-lm            # or: pip install litert-lm
   litert-lm import --from-huggingface-repo=litert-community/gemma-4-E4B-it-litert-lm gemma-4-E4B-it.litertlm gemma4-e4b
   litert-lm serve --host 127.0.0.1     # binds 0.0.0.0 unless told otherwise
   READER_BENCH_MODEL=gemma4-e4b READER_BENCH_URL=http://127.0.0.1:9379/v1 bun scripts/reader-bench-selftest.ts
   ```
   About 3.7 GB for E4B (2.6 GB for E2B). Docs: ai.google.dev/edge/litert-lm/cli.
2. **Ollama** (easiest; different quantization from the phone, so numbers are close, not identical).
   `ollama pull gemma4:e4b` (about 6.6 GB; `gemma4:e2b` and `-mlx` builds exist), then
   `READER_BENCH_MODEL=gemma4:e4b bun scripts/reader-bench-selftest.ts` (the default URL is Ollama's
   `http://127.0.0.1:11434/v1`).
3. **LM Studio, llama.cpp `llama-server`, or `mlx_lm.server`** with a Gemma 4 E2B/E4B GGUF or MLX
   build: same API, set `READER_BENCH_URL` to its port.

transformers.js (ONNX, the way `scripts/graph-testset/hf-embedder.ts` runs EmbeddingGemma) could also
run Gemma 4 in-process, but it has no chat server, so it would need its own adapter here.

**What the AI half measures, and how it differs from the phone.**
- Lab reports: `EXTRACT_PROMPT` + the report text, exactly as `tools/lab-photo.tsx` sends a text file,
  then `mergeReports`. The phone also sends the app's long assistant `SYSTEM` prompt (`ai.ts`, which
  needs the phone to load); the bench uses a short "copy lab results into JSON" system line.
- Pill bottles: the label's **text** with the JSON shape of the prompt in `tools/cabinet.tsx` (copied
  here; keep them in step), then `normalizeBottles`. The phone sends the photo; scoring photos needs
  made-up label pictures, which this set does not have yet.
- Said and pasted text: the app's own `extractFacts`, with the local model as its AI.
- Temperature 0, so runs repeat.
- **Three ways per reader** (graph-core.md 0b, "Readers that check each other"): the rules alone, the AI
  alone, and the two cross-checked (`src/lib/reader/crosscheck.ts`). A second table shows time per case
  (rules / AI / check), how many AI items the grounding check dropped (and whether each really was wrong),
  the review flags (did the flag point at a real rules error?) and the AI-only suggestions (right or wrong),
  then every one of those, line by line. `AI_FLOORS` hold the measured numbers; they apply only with a model.
- The pure parts (grounding, merge, OCR number fixes) are tested without a model by
  `scripts/reader-check-selftest.ts`.
