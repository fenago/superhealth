# Graph benchmark

Does the health graph (pocket-graph) give better answers than plain search, and which parts of it earn their
place? 126 questions over three made-up households, graded on real answers from the on-phone model (Gemma 4 E2B).
Keep this as the baseline: run it after any change to search, the graph or the facts the app works out.

## The people

All made up (scripts/kb-testset). Today is fixed at Dec 17, 2026.

- **Rosa** (52, type 2 diabetes, a veteran with VA and community care) and her son **Leo** (asthma). 64 questions.
  Changed insurance, lab, pharmacy and doctor over five years; an A1c story with a bump in 2025.
- **Walter** (78, heart failure, atrial fibrillation, kidney disease, gout) and his wife **Joan**. 40 questions.
  A water pill raised in a visit note that the saved list never caught up with; a blood thinner switched.
- **Nina** (31, pregnant, reads Spanish). 22 questions.

## The questions

`scripts/graph-bench/questions.ts`. Categories: lookup, latest, value at a past time, current or past, trend,
complete list, count, compare, two links away, time window, nothing on file (must say so), family, only in a
note, why, Spanish. Eight are **held out**: everyday rewordings ("my bedtime shot") that no rule was written for.

Each question has `ok` (what a right answer must say), `bad` (what it must not), and `find` (what the prompt must
hold). Expected values come from the records, never from an answer.

## How to run

```bash
bun scripts/graph-bench/run.ts --find                      # seconds, no model: did the needed facts reach it?
python scripts/chat-real-answers.py <gemma-4-E2B-it.litertlm> <cache>   # then, in another terminal:
bun scripts/graph-bench/run.ts --modes full,plain-words --label mine   # real answers, about 10 minutes a mode
bun scripts/graph-bench/blind.ts make mine full plain-words <folder>   # A/B pairs for a blind grader; move key.json away
bun scripts/graph-bench/links.ts --show   # checks 1-2: the graph against the hand-made truth map
bun scripts/graph-bench/person.ts         # check 5: know the person
bun scripts/graph-change-selftest.ts      # check 6: stay right as records change
bun scripts/graph-bench/run.ts --regrade docs/benchmarks/graph-bench/results/mine-full.json
bun scripts/graph-bench/run.ts --set conv --find          # 30 conversations: the last turn leans on the earlier ones
bun scripts/graph-bench/run.ts --set health --find        # 30 health questions answered from the records
# Free text only: wipe every record except the documents, read them as the app does, then test that graph.
BENCH_NOTES_ONLY=1 bun scripts/graph-bench/read-docs.ts /tmp/read.json [--ai] [--old]
BENCH_NOTES_ONLY=1 BENCH_READ_FILE=/tmp/read.json bun scripts/graph-bench/links.ts
BENCH_NOTES_ONLY=1 BENCH_READ_FILE=/tmp/read.json bun scripts/graph-bench/run.ts --text-answerable --modes full
bun scripts/clinical-rules-selftest.ts    # the note, bottle and report rules, on made-up notes
```

Modes (`src/lib/bench-switches.ts` turns parts off; the app never changes them):

| Mode | What the model gets |
|---|---|
| full | Everything the app does |
| no-cards | Without fact cards for the things the question names |
| no-record-facts | Without the facts worked out from records (latest, stopped, due) |
| no-helpers | Without the facts for kinds of question (next booking, owed, goals, trends) |
| no-graph-search | Search without the graph's thing and link lists (words and meaning only) |
| plain-words | Plain word search over the same passages, no graph |
| plain-meaning | Plain meaning search (EmbeddingGemma) over the same passages, no graph |

## What "working perfectly" means

The graph is the model of the person at the center of the app, so it is held to six checks, each with its own
test. A miss in any of them is a defect to fix, not a number to accept.

| # | Check | What it means here | Test | Now |
|---|---|---|---|---|
| 1 | True links only | Every link the graph makes is in the records (no "for" a condition the medicine is not for, no doctor at the wrong clinic) | `scripts/graph-bench/links.ts`: the graph against a truth map written by hand, blind, from the raw records (`truth.ts`) | **204 of 204** sure links true (was 96%); 5 suggested links counted apart, 3 of them true |
| 2 | Connect across records | Every link the records hold is in the graph, with the right dates, and every thing has the right current/former state | the same test: recall, dates, states | **211 of 212** true links found (was 84%); dates agree on 122 of 128; **78 of 78** things found, all with the right state |
| 3 | Find everything a question needs | What a right answer needs reaches the model | `run.ts --find` (126 questions) | **126 of 126** |
| 4 | Beat plain search | The graph's answers are better than plain search's, judged by someone who does not know which is which | `run.ts` real answers, then `blind.ts` (A/B pairs in random order, the key kept apart, graded by a separate reader) | Graded blind, the app vs plain meaning search on the same 126 questions: **117 right, 9 partly, 0 wrong** vs 81 / 19 / 26; the app's answer judged better 84 times, plain search's 15 (first round, before the fixes it found: 107 / 13 / 6) |
| 5 | Know the person | Each person's answers have their own medicines, doctors and readings and no one else's; private items counted, never named | `scripts/graph-bench/person.ts` | **24 of 24** (Rosa, Walter, Nina: medicines, doctors, last blood pressure; and four record changes) |
| 6 | Stay right as records change | Add, stop, delete and restore a record: the graph and the answers follow | `scripts/graph-change-selftest.ts` and `person.ts` part B | **92 of 92** (fixed changes, then 8 rounds of random ones, each update equal to a clean build), and `person.ts` part B 4 of 4 |

Links the graph is not sure of (a doctor whose specialty fits a condition, with no prescription to show it) are
saved as **suggested**: shown as "not sure" for the person to confirm, and counted apart, not as claims.

What is still open, and why:

- **One link not found:** the VA doctor treats Rosa's high blood pressure. It is only in the free text of the VA
  records file ("HTN: …" in his notes), not in any saved row. Reading treatments out of note text is next.
- **Six dates that differ by meaning, not by mistake:**
  - Three "prescribed by Dr. Ruiz" links: the graph ends them when another doctor took over or he retired; the hand map keeps
    them as long as the medicine row names him.
  - Three links of one yearly stool test (FIT), last done 18 months ago: nothing ended it, so the graph keeps it
    open; the hand map ends it at the last test.
- **Before the fixes:** 84% of true links found, 96% of links true; 25 dates off; the old lab and an ended plan still current.

## Results

Real answers from Gemma 4 E2B (the on-phone model), Dec 17, 2026, `results/v2-*.json`. Every answer is saved, so
any of them can be regraded or read.

| Mode | Right answers | Held-out rewordings | Prompt size (chars) |
|---|---|---|---|
| **full** (what the app does) | **125 of 126** | **8 of 8** | 4,904 |
| no-graph-search | 121 | 7 | 4,585 |
| no-cards | 118 | 8 | 4,539 |
| no-record-facts | 116 | 8 | 3,456 |
| no-helpers | 114 | 6 | 4,244 |
| plain-meaning | 88 | 4 | 2,356 |
| plain-words | 82 | 5 | 1,880 |

The one full-mode miss (rosa-51) gives the right content but not the visit's date, which the pattern asks for.
Each part of the graph earns its place: taking any one out costs 4 to 11 answers, and plain search over the same
passages gets 82 or 88 of 126. The first baseline (Dec 16, `baseline-*.json`) was 108 of 126 for full.

A fault found in the benchmark itself: once the meaning model was loaded, plain-words searched by meaning too, so
the baseline's two plain columns are both meaning search (91 each). Fixed in `run.ts`; plain-words above is run on
its own.

Graded blind (check 4): each pair (the app's answer and plain meaning search's) in random order, citation marks and
the app's "Next:" line removed, graded against the raw records by a separate reader who never saw the key, the
questions file or these results. `blind.ts score` then joins the grades to the key.

| Round | The app: right / partly / wrong | Plain meaning search | Judged better (app / plain / same) |
|---|---|---|---|
| 1 (Dec 17, before the fixes below) | 107 / 13 / 6 | 87 / 12 / 27 | 72 / 25 / 29 |
| 2 (after them, a new reader) | **117 / 9 / 0** | 81 / 19 / 26 | **84 / 15 / 27** |

Round 1 found 6 wrong answers the patterns had passed; each was a real defect (below). The fixes were made on these
questions, so round 2 is not a held-out score: the held-out rewordings in the table above are (8 of 8).

Time: about 10 minutes a mode on a Mac, the first time. The model server keeps every answer, so a rerun asks the
model again only where a prompt changed.

## Free text into the graph (2026-12-17)

Most people will talk, paste or take a photo rather than fill in forms. So this test throws away every record
and keeps only the 315 documents (visit notes, voice notes, pill bottles, lab reports, bills, cards). It reads
them the way the app does (paste and talk go through `extractChecked`; Magic Snap reads bottles; the lab importer
reads reports), builds the graph from what was read, and measures that graph. Everything below is rules only, with
no AI, so it is the floor a phone with no model still gets.

| What was read from the documents | Links found (of 212) | Precision | Links the notes state (of 126) | Things (of 78) | Right current or past |
|---|---|---|---|---|---|
| Nothing (documents only, the search still reads them) | 0 | — | 0 | 20 | 4 |
| The app before this work | 1 | — | 1 | 20 | 10 |
| + clinical note rules (`reader/clinical.ts`) and the save plan (`found-plan.ts`) | 58 | 88% | 58 | 55 | 51 |
| + bottle prescriber and pharmacy, report lab and doctor as contacts | 99 | 93% | 68 | 60 | 55 |

By link: ordered by 34 of 42 (100% precise), tested at 30 of 54 (91%), prescribed by 14 of 28 (93%), works at
10 of 11 (91%), filled at 8 of 27 (100%). Still near zero: "for" and "treats" (notes rarely say why in the same
sentence), "covered by" (insurance cards are not read into coverage yet), allergies 1 of 3.

Real answers, notes only, 108 questions whose answer is in the documents (`--text-answerable`), on-device Gemma:

| Graph built from | Right answers |
|---|---|
| Documents only (plain word search) | 63 |
| Documents only (plain meaning search) | 71 |
| Documents only (the app's search with graph) | 79 |
| What the reader found in them (this work) | 89 |

Against documents only with the graph: better on 11 questions, worse on 1 (rosa-47, which gives the right date in its
second line). Each fix was checked on the questions it lost: "who ordered my last A1c" needed the Quest reader to
read the ordering physician, and "who's my sugar doctor" needed an empty specialty filled from a later note.

New question sets, what reaches the model (`--find`), full records:

| Set | full | plain meaning | plain words |
|---|---|---|---|
| conv: 30 multi-turn conversations | 28 | 26 | 21 |
| health: 30 health questions | 23 | 21 | 22 |

## What the failures taught

Each fix is general, not tuned to one question; the search test (`kb-selftest`, 259 questions) and the graph
answers test (63) held at every step.

- **Fact cards** (`src/lib/health-graph/cards.ts`, engine `pocket-graph/query/card.ts`): for each thing a question
  names, its state (CURRENT, FORMER), its dated links, and the others of its kind. Answers "which pharmacy before
  MedPost", "who was my doctor before", "what did my endocrinologist start".
- **Orders in words**: an order matched by the thing's name or the question's words, as OPEN (due date), OVERDUE,
  DENIED or DONE. Answers "when is my A1c due", "was my glucose monitor approved".
- **One thing, not two**: a test named in a note and the same test in the lab rows are now one thing (derive).
- **Names read right**: "potassium chloride" is not "chloride"; "sacubitril-valsartan" is two medicines.
- **Question words**: "What's" is not a person; "my OB's phone" searches OB; "phone number" is a detail of a
  person found, not a missing word; "OB" is an obstetrician; "bedtime shot" is insulin, not a vaccine.
- **Newer notes win**: a visit note written after a medicine was saved that changes its dose is said first.
- **Answer first**: the worked-out next booking and trend go above the records; below them the model took a later
  booking named in a record.
- **Repeats held back**: one template repeated (portal emails, report pages) takes at most two places, so the
  note that says why is not crowded out.
- **One link away**: a specialty word on a medicines question finds the doctor and the medicines linked to them.
- **Replaced links end** (engine `supersedes`): tests moved from one lab to another, but the old lab's links never
  ended and the old lab stayed current. Now a link last seen before a newer one of the same kind began has ended,
  and a place everything moved away from is in the past.
- **Corrected results**: a damaged sample first reported potassium 6.1, redone as 4.4. The 6.1 was "the highest"
  in the trend and "yes, it was high" in answers. A corrected result now says what it replaced, the replaced one
  says it does not count, and trends leave it out.
- **The newest result's own doctor and lab**, said first: "who ordered my last A1c" named an older result's doctor.
- **A doctor's practice from their letterhead**, when their saved contact names none (the same header on two or
  more of their own notes, and on no one else's).
- **Pasted logs are readings too**: a home blood pressure log pasted as a document became dated readings, so
  "my last blood pressure" is the newest one anywhere, with copies of the same reading kept out.
- **A doctor treats a symptom too** (a cough), and a medicine for a symptom of a condition ("nausea of pregnancy")
  is only a likely link to the condition: suggested, for the person to confirm.
- **One reason, not the list**: "what do I take for my thyroid" answers with the medicine and its dose; told the
  app shows the whole list below, the model left the dose out.
- **Safety**: "does stroke run in my family" no longer answers "call 911"; anything describing a stroke still does
  (`scripts/red-flags-history-selftest.ts`).

What the blind grading found that the patterns passed (each fixed, then the answers run again):

- **A dose asked by what it does** ("my water pill"): the newer note was only checked when the question named the
  medicine. Now the medicine the graph found first is the one asked about, and the newer dose is the first sentence.
- **A medicine list in an old note** ("CURRENT MEDICATIONS: Glucophage 500", 2022) was read as now. Such passages are
  marked "what they took THEN", and every medicine taken now is listed by name.
- **"Is it better?" with two results**: trends needed three. Two count now, with "outside the range before, inside
  it now"; and "better" or "level" are no longer reported as words "not found".
- **"How many were out of range?"** counted in code, from every result, not only those shown.
- **"LATEST"** goes only on a test's newest saved result, not the newest one the prompt happened to show.
- **"Is anything overdue?"** worked out in code from the open orders, first.
- **An empty list is an answer**: no allergies saved says so; the model had said it could not see the records.
- **A visit carries its note's own words** (the assessment, "20 weeks pregnant"), so the model reads the note
  instead of working the weeks out from the start month.

Research behind the choices: [research.md](research.md). Engine lessons, for any app on pocket-graph:
[pocket-graph docs/answering.md](https://github.com/fenago/pocket-graph/blob/main/docs/answering.md).
