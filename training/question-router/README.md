# Question router (idea #19)

A small on-phone classifier that makes a fast first guess at which skill (`src/lib/skills.ts`) a question needs.
Runtime: `src/lib/router/` (pure TypeScript, no native code). Test: `bun scripts/question-router-selftest.ts`.

**Why fastText-style and not EmbeddingGemma.** Hashed words, word pairs and 3-4 letter pieces → a mean of 32 numbers → one
layer to 101 labels. 1.19 MB of weights (int8 + one scale per row), loads in ~4 ms, answers in ~30 µs on a Mac
(an older phone is about 10x slower, still under 1 ms). Letter pieces make it tolerant of typos and mixed English,
Spanish and Haitian Creole. EmbeddingGemma is already in the app but needs a large download, takes tens of ms per
question on an older phone, and its skill match was only trusted at ≥ 0.74; it stays as the meaning signal in pickSkills.

**Safety.** `routeQuestion` runs the hard-coded 911/988 rules (`red-flags.ts`) first and returns `emergency` with no
skill when they fire. The model also has a `red_flag` class: when it is the top guess or ≥ 0.2, the router abstains.
The router can never send an emergency to an ordinary tool; it only ever adds a hint to `pickSkills`.

**Data.** Synthetic only: `seeds.py` (hand-written phrasings per skill in EN/ES/HT, slot words, `MORE` round 2),
expanded by `generate.py` with question frames, typos, dropped words and casing (~32k rows), plus each skill's own
title and "when" line. Held-out sets are separate and never trained on: `heldout.py` (A, 118 questions, used once to
add round-2 seeds) and `heldout_b.py` (B, 75 questions, written after round 2: the honest number).

**Measured (held-out, non-emergency; current routing = pickSkills word rules, no EmbeddingGemma):**

| set | current top-1 | current top-3 | router top-1 | hybrid top-1 | hybrid top-3 | router confident (p≥0.5): share / right |
|---|---|---|---|---|---|---|
| A (108) | 47% | 67% | 89% | 89% | 95% | 56% / 98% |
| B (69) | 48% | 64% | 74% | 74% | 80% | 36% / 92% |

Red-flag questions: the router abstains on all of them; the 911/988 rules now catch all 16 held-out ones (3 rule gaps
found and fixed in `red-flags.ts`: "dolor muy fuerte en el pecho", "collapsed / isn't responding", "ending it all",
"se tomó todas mis pastillas").

**Rebuild.**
```
python3 generate.py skills.txt data/            # skills.txt: id|kind|title|when per unparked skill
python3 train.py data/ out/ --buckets 32768 --dim 32 --epochs 12   # GPU optional; ~40 s on an A10
python3 export_ts.py out/ ../../src/lib/router/model-data.ts
```
Then copy `out/metrics.json` rows into `scripts/question-router-testset.json` (the selftest checks TS = Python on
every held-out question). A skill added after training has no label yet: it is still found by the current path.
