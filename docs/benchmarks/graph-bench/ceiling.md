# Ceiling test (2026-12-17)

Question: is the limit what the graph hands the model, or the phone model itself?
Method: the exact same system message and prompt (matched by a hash of both) went to Gemma 4 E2B on this Mac
and to a strong model (Claude Opus 5.5, answering the prompts in batches of 34–74, each answer checked to belong to
its prompt). The answers were then graded two ways: the questions file's patterns (`run.ts`), and blind (`blind.ts`:
A/B in a fixed random order, citation marks stripped, the key kept in another folder; graders saw only the pairs
and the made-up people's raw records, `scripts/kb-testset/generate.ts` and `people2.ts`).

How to run: `BENCH_MODEL_FILE=answers.json` on `run.ts` or `read-docs.ts --ai` writes the prompts that still need an
answer to `answers.json.pending.json`; put the other model's replies in `answers.json` (key → reply) and run again.

## Answers, graded blind

| Graph built from | Model | Right | Partly | Wrong | Judged better | Pattern check |
|---|---|---|---|---|---|---|
| Records (126 questions) | Gemma (phone) | 111 | 14 | 1 | 4 | 125 |
| Records (126 questions) | Strong | 123 | 3 | 0 | 114 | 125 |
| Notes only (108 questions) | Gemma (phone) | 57 | 28 | 23 | 10 | 88 |
| Notes only (108 questions) | Strong | 81 | 12 | 15 | 90 | 97 |

Same answer quality judged on 8 pairs in each set. The graders are the same family as the strong model, so "judged
better" may lean its way; right/partly/wrong were checked against the records.

## The note reader (293 pieces, notes only, scored against `truth.ts`)

| Reader | True links found (of 212) | Links shown that are true | Things in the graph (of 78) |
|---|---|---|---|
| Rules, no AI (shipped) | 110 (52%) | 92% | 60 |
| Gemma | 112 (53%) | 80% | 62 |
| Strong model | 118 (56%) | 75% | 62 |

## What it says

1. **From records, the graph is not the limit.** Every needed fact reached the prompt on all 126 questions. The gap
   (111 vs 123 right) is Gemma using correct facts wrongly: a stopped medicine called current (lisinopril,
   colchicine), 113 read as below 65–99, a wrong date or dose copied, one Dr. Hale's note given to the other. The
   pattern check (125 of 126) hid all of these.
2. **From notes, the graph is the bigger limit.** Even the strong model is right on only 81 of 108. Its misses are
   facts the reading never put in the graph or put in wrong: vaccines (HPV, Shingrix), INR results, family history,
   a booked appointment, a lab value later corrected, eye-exam and stool-test history, bills marked paid, a stopped
   nausea medicine, the doctor's phone number, "diabetes since 2021". Gemma loses another 24 on top (57 right).
3. **A bigger model does not fix the reader.** It finds 6 more true links and adds more wrong ones. What limits the
   graph from notes is what the notes state and how what is read becomes things and links, not the model.

So the order of work: (a) the notes → graph step (vaccines, results series, family history, appointments,
corrections, paid bills); (b) work more out in code before the model sees it, the kind of mistake Gemma makes with
correct facts: current vs stopped stated once per medicine, above/below range stated per result, counts done in
code.
