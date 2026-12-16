# Synthetic lab-report photos (idea #18)

Measures the app's no-AI lab reader on photos and PDFs of lab reports. Synthetic only: made-up people, look-alike
layouts (Quest-style, Labcorp-style, a direct-to-consumer seller in Quest format), no real logos or trademarks,
"SYNTHETIC - NOT A REAL PERSON" at the top and bottom of every page. Results come from Synthea lab observations.

1. `make_reports.py lab_obs.csv reports.jsonl` — reports (rows, ranges and flags as each layout prints them).
2. `render.py reports.jsonl out/` — clean pages (PNG) and every 10th report as a multi-page PDF, plus `pages.jsonl` truth.
3. `camera.py out/pages.jsonl out/photos` — camera faults per report: scan, mild, moderate (6° tilt, crumple, shadow,
   blur, JPEG 60-85), hard (10°, heavy crumple, low light, JPEG 45-75).
4. `swiftc -O ocr.swift -o ocr && ./ocr list.txt > ocr.jsonl` — Apple Vision with the app's settings (LabOcrModule twin).
5. `pack.py out/ ../../scripts/lab-photo-testset/cases.json.gz` — the bench fixture (boxes + truth, 1.4 MB).

Bench: `bun scripts/lab-photo-bench-selftest.ts [--misses level:scan]` (ocrText → readLabRules, scored per layout
and camera level, with floors). Generation ran on the Mac (the Lambda CPUs were busy with Synthea).
