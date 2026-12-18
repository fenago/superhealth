# Start here: Learning Voyage runs on PocketGraph

**The decision: Learning Voyage uses PocketGraph as its graph engine.** Do not patch or extend the app's own graph
builder (`src/lib/graph/`). Replace it with PocketGraph. Your team builds this. The code already exists, runs in
Super Health, and uses the same stack you have (Expo, expo-sqlite, `react-native-litert-lm`).

## The stack

| Job | Technology | Where the working code is (in `~/ClaudeProjects/SuperHealth`) |
|---|---|---|
| Graph engine: nodes, links, proof, dates, decisions, history | **PocketGraph** | `src/lib/pocket-graph/` (generic TypeScript, no app code in it) |
| Storage | **SQLite** on the phone (expo-sqlite) | `pocket-graph/store/`, `src/lib/pocket-graph-adapters/expo-sqlite.ts` |
| Word search | **SQLite FTS5** (BM25) | table `pg_fts`, filled by PocketGraph; misspellings: `src/lib/kb/trigram.ts` |
| Meaning search | **EmbeddingGemma 2**, 256 numbers per passage, on the phone | `src/lib/graph/device-embedder.ts`, `pocket-graph/store/embed.ts`, table `pg_vectors` |
| Reading sources, writing answers | **Gemma 4** on the phone, JSON held to a schema | your `src/lib/ai` already does this |
| Finding what to answer from | **Graph RAG** (below) | `src/lib/kb/search.ts` |
| Predictions about the learner | **Graph neural network (GNN)** | `pocket-graph/learn/`; training in `playbook.md` |

EmbeddingGemma and the GNN do different jobs. EmbeddingGemma turns text into numbers so similar meanings are found.
The GNN reads the graph's shape and the learner's history to predict things such as "ready for this concept".

## How it works

**Adding a source**
1. Save the source's whole text in the app's own tables. Those tables stay the truth; the graph is built from them.
2. Gemma 4 reads **every** chunk, not just the first ones. It returns concepts and links, each with an exact quote.
3. Code checks that each quote is really in the text (`pocket-graph/ground/`). No quote, no link.
4. EmbeddingGemma compares new concepts with old ones, to join duplicates and link new ideas to ideas learned earlier.
5. App code refuses any "needs first" link that would make a loop. PocketGraph does not check for loops.
6. `syncGraph` rebuilds the graph and saves only what changed. `embedPassages` then makes the missing vectors.

**Answering a question (graph RAG)**
1. Search three ways: names and words (FTS5), meaning (EmbeddingGemma), and links (what it needs first, related
   ideas, the learner's misconceptions).
2. Combine the ranked lists with reciprocal rank fusion.
3. Pack the best passages and their proof into Gemma's window.
4. Gemma 4 answers from those passages only, with citations.

## What you get, and what you write

**PocketGraph gives you:** tables, saving, passages, name finding, word index, vector storage, the schema checker,
proof, the person's corrections, undo, graph queries, groups, and the GNN runtime.

**You write:**
1. **The plug-in** (`GraphPlugin` in `pocket-graph/core/plugin.ts`): which of your rows are which nodes and links.
   Copy the shape of `src/lib/health-graph/`.
2. **The schema**: start from `LEARNING_SPEC` (`pocket-graph/starter/examples.ts`), then add the fields in
   `learning-voyage.md`. Require proof on every link the AI makes, and keep AI links "suggested" until confirmed.
3. **The embedder adapter**: wrap your `src/lib/embed.ts` in the `Embedder` type (`pocket-graph/core/embed.ts`).
   Never compare vectors from the 740M and 270M models.
4. **The search**: the full graph RAG search is *not* inside PocketGraph. `src/lib/kb/search.ts` is the reference, but
   it has health words in it. Write the learning version, reusing ideas from your `src/lib/graph/walk.ts`.

## What replaces what

| Learning Voyage today | With PocketGraph |
|---|---|
| `nodes`, `edges`, `aliases` | `pg_nodes`, `pg_edges`, `pg_names`, plus `pg_proof` |
| `nodes_fts`, `node_vectors` | `pg_fts` and `pg_passages`, `pg_vectors` |
| `graph/sync.ts`, `attach.ts` | the plug-in and `syncGraph` |
| `graph/build.ts` | a new builder that reads whole sources and keeps quotes |
| `graph/walk.ts` | the graph RAG search, over PocketGraph's queries |
| `graph/chart.ts`, `layout.ts` (screens) | keep them, reading from PocketGraph |

## Build order

1. Copy in `pocket-graph/` and the expo-sqlite adapter. Don't edit the core; keep app code in the plug-in.
   *Done when:* it typechecks and an empty graph opens on a phone.
2. Write the schema and plug-in over your existing tables, next to the old graph.
   *Done when:* every course, concept, source, attempt and misconception appears in `pg_nodes`.
3. Connect EmbeddingGemma. *Done when:* every passage has a vector and a reworded question finds the right one.
4. Build the new source reader. *Done when:* a long PDF is read to its last page and every AI link shows its quote.
5. Build the graph RAG search. *Done when:* it beats the old walk on your `eval/` questions, with citations.
6. Move the screens over, then remove the old graph code and tables. *Done when:* nothing reads `nodes` or `edges`.
7. Build the learner model (`learning-voyage.md`): mastery, misconceptions, goals, forgetting.
8. Train the GNN (`playbook.md`). It comes last because it learns from this graph, but **design for it from step 2**:
   keep dates, right and wrong attempts, hints used and confidence. History that isn't saved can't be trained on.

Your rules don't change: `personalize.ts` is the one way into personalization, never give the answer to the learner's
own problem, no gamification, 13 and up, and private learner data stays on the phone.

## Then read

1. `learning-voyage.md`: the concept graph, learner model and every field to capture.
2. `schema-starter-learning.md`: the starter schema.
3. `playbook.md`: data, GNN training and tuning.
4. In Super Health: `docs/architecture/graph-db-v3.md` (PocketGraph's design) and `docs/architecture/graph-core.md`
   (EmbeddingGemma and search).
