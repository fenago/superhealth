# How the best graph systems answer questions, and what fits pocket-graph

Research for the graph benchmark (December 2026). Sources were read directly: the Neo4j GraphRAG user guide, the
Zep/Graphiti paper, the HippoRAG 2 paper, Microsoft GraphRAG local search, and the LongMemEval, EHRSQL and
EHRNoteQA papers. Our setting: one person's records on a phone, SQLite, a 2B model (Gemma 4 E2B), no server.

## The short version

- **Working facts out in code is right.** Neo4j's ToolsRetriever and Text2Cypher, and Zep's fact blocks, all run a
  structured query and hand the model finished facts. A 2B model should never work out "latest" or "stopped"
  from raw passages.
- **The weak part is choosing which facts to build.** Hand-written word patterns pick the question type, so a
  question worded in an unplanned way gets no worked-out facts. Fix the choosing and the fallback; keep the facts.
- **For one person's records, the graph's value is typed, dated, linked records, not graph algorithms.** The wins
  in GraphRAG local search, Zep and HippoRAG 2 come from (1) linking the question to the right things, (2) pulling
  the facts on those things, (3) time validity on those facts. PageRank and community summaries add little at
  this size.
- **Small models read date ranges poorly.** Zep says weaker models "may need further development" with its time
  ranges. Say the state in words ("CURRENT", "STOPPED on Feb 12, 2024"); never make the model compare dates.
- **Test with reworded questions** the patterns were not written for, and score "did the needed fact reach the
  model" separately from "was the answer right".

## Question categories a records benchmark should cover

From LongMemEval (extraction, multi-session, temporal, knowledge update, abstention), EHRSQL (time, unanswerable)
and EHRNoteQA (reading across notes). The benchmark in `scripts/graph-bench/questions.ts` uses these:
lookup, latest, value at a past time, current vs past, trend, complete list, count, compare, two-link (multi-hop),
time window, nothing on file (must say so), family and other people, only in notes, why, and another language;
plus a held-out reworded group.

## Ranked: what to build

1. **Meaning-based question router instead of word patterns.** 10–30 example phrasings per kind of question,
   embedded once with EmbeddingGemma; at question time, the nearest kind above a threshold, or the top two when
   close. Keep the patterns as one vote. Source: semantic-router (github.com/aurelio-labs/semantic-router).
2. **Always-on fact cards for the things a question names.** Link the question to things (names, other names,
   word match, vectors). For each: its kind and state ("CURRENT since …", "STOPPED on …, because …"), its links
   with dates (prescriber, pharmacy, lab, doctor), its latest values. Cap 3–4 cards, ~300 characters each. This is
   the fallback for any question the router does not know. Sources: Neo4j VectorCypherRetriever (a query runs
   from each matched node and returns properties), Microsoft GraphRAG local search (things as entry points, then
   their links and text).
3. **Time in words, and time phrases turned into date windows.** "a year ago", "in March 2025", "before I
   switched", "this year" → a date range used as a filter. Sources: Zep/Graphiti bi-temporal edges
   (arxiv.org/abs/2501.13956); LongMemEval time-aware query expansion (arxiv.org/abs/2410.10813).
4. **A fixed set of query tools with checked arguments** (no free-form SQL from the model): facts(thing),
   latest(measure), value_at(measure, date), history(measure, window), list(kind, state), count(kind, window),
   compare(measure, a, b), upcoming(kind, window), none_check(kind, term). Small models write SQL unreliably
   (arxiv.org/pdf/2410.12916); only fill arguments. Source: Neo4j ToolsRetriever and Text2Cypher.
5. **Complete lists and "nothing on file" lines.** For list and "ever/any" questions, the whole typed list, then
   "No other allergies on record." When nothing matches, "NOT IN THEIR RECORDS: blood type". Sources: EHRSQL
   unanswerable questions (arxiv.org/abs/2301.07695); LongMemEval abstention.
6. **Answer-first order with a budget per part.** Worked-out facts first (the answer line first), then fact cards,
   passages last; fixed shares; compact `key: value` lines. Source: Lost in the Middle (arxiv.org/abs/2307.03172).
7. **Check the answer against the graph.** Pull numbers, dates, names and phone numbers out of the answer and
   confirm each is in the facts given; on a mismatch, answer again once with "use only these values", or fall
   back to the worked-out fact. Source: Chain-of-Verification (arxiv.org/abs/2309.11495), done in code.
8. **Seeded spreading from the linked things, for passages only** (HippoRAG-lite). Modest gain for one person's
   records; last. Source: HippoRAG 2 (arxiv.org/abs/2502.14802): matching the question to links beat matching to
   names (recall 87.1 vs 59.6).

## Not worth building here

Community summaries (GraphRAG/LightRAG high-level keys): for big document collections. Model-written Cypher or
SQL. A trained structure router (StructRAG): our data is already in tables.

## Who builds what

The pocket-graph work is split between two sessions: the health app (this repo: health people, health-graph,
fact cards, time phrases) and Learning Voyage (learning people, path, order, closure and ranking recipes in
pocket-graph/query/recipes.ts). Pushes to github.com/fenago/pocket-graph happen one at a time, announced first.
