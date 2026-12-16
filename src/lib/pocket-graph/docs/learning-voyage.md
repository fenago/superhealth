# pocket-graph for Learning Voyage (LearnGemma / LearnGraph)

The second app on the framework. Same core (points, links, time on links, vectors, the graph doctor, 3D views,
the GNN trainer); a learning plug-in replaces the health one. Owner's two requirements (2026-12-15):

1. **Load any content** (a chapter, syllabus, video, PDF, slides) and pull out its **concepts and how they map to
   each other**, as it reads — the **concept graph**.
2. Keep a **learner graph**: everything about the learner. The product is the **intersection** of the two.

## Two graphs, one store

| | Concept graph | Learner graph |
|---|---|---|
| Points | concept, skill, term, example, question, passage (the source text) | learner, attempt, answer, mistake, goal, session, note |
| Links | `needs_first` (prerequisite), `part_of`, `example_of`, `contrasts_with`, `explained_by` (→ passage), `tested_by` (→ question) | `tried`, `got_right` / `got_wrong` (with hint level, unaided or helped), `confused_with`, `wants`, `studied` |
| Owner | built from content; shared by every learner of that course | private to one learner, on their device |
| Time | version of the content | every link stamped (when learned, when last seen) |

Both live in one SQLite store with a `graph` column, so a query can cross them. The learner graph links **into**
concept points (`got_wrong → concept`), so the intersection is a walk, not a join of two systems.

## Content → concept graph (as it reads)

1. **Split** into passages (LearnGraph already does this: numbered passages, BM25). Video: transcript with
   timestamps → passages; frames only where the slide text matters.
2. **Extract per passage** with on-device Gemma 4 and a fixed tool-call schema: concepts named in the passage,
   definitions, examples, and "this assumes you know X" cues. Constrained decoding (LearnGemma measured it is
   required for valid tool calls).
3. **Merge** with the graph so far: same-thing merging (name + embedding), so "derivative" in chapter 2 and
   "rate of change" in chapter 1 become one point with both passages as proof.
4. **Link**: `needs_first` from order of first use + explicit cues; `explained_by` to the passage; every link
   carries its proof passage. Streamed: the map grows on screen while the chapter is read.
5. **Graph doctor**: cycles in `needs_first`, orphan concepts, concepts with no question → "write a question".

## Learner graph

Every answer, hint used, mistake and session is a record (same rule as Super Health: all learner data goes into
the graph). Mastery follows LearnGraph's tested rule: closes only on an app-checked, unaided right answer (or two
written ones in separate sessions, 24 h apart).

## The intersection (what the learner sees)

- **Known**: mastered concepts → skip, or schedule review on the forgetting curve.
- **Ready next**: every `needs_first` is mastered → the next lesson, ranked.
- **Missing piece**: a wrong answer walks `needs_first` back to the earliest concept not mastered → teach that,
  not the thing they got wrong.
- **Course fit**: "this syllabus assumes 7 concepts you haven't shown yet" before week 1.
- **Their own material**: every claim in an answer cites its passage.

## GNN (same trainer as health)

Predict mastery, the best next concept, which hint level will help, and forgetting time; rank only — rules
(mastery rule, prerequisites) decide what is allowed. Synthetic learners for training, like Synthea for health.

## What stays generic

Core stays free of learning words; the plug-in owns kinds, link names, extraction prompts and rules. Anything
both apps need (streaming extraction, merging, proof passages, intersection walks) goes into core.
