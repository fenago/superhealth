# First-time user and the learning loop (December 21, 2026)

Two questions from the owner: is it obvious to someone who has never used the app what to do and how to get value,
and is the graph (GraphRAG plus the graph neural network) in a loop that gets smarter the more it is used?

## 1. First-time user test

Release build 2.0.12 code, fresh install each time, iPhone 17 Pro Max simulator. Screenshots: `screenshots/first-time/`.

| Person | Result | First real value |
|---|---|---|
| Uninsured worker, lisinopril costs too much | Success, 14 taps | 77 s: "about $5 to $13 for 30"; 97 s: $9 at Walmart |
| Parent, child has a fever tonight, skipped setup | Success, 9 taps | 79 s: "Open now: video visits", with cost bars |
| Older adult with lab results, large text | Partial | Buying tests is easy; nothing explained her A1C of 7.2 |

What went wrong:
- **The app never says in one line what it is for**, and the first screen has no way out for "someone is sick right now".
- **Where to go keeps the old scroll position**, so each new question opens hidden and only the answers show (p2-parent-07 to 09). A safety problem under stress.
- **With the AI not downloaded, a typed question mostly fails.** "My blood pressure pill costs $60" found nothing although lisinopril and high blood pressure are saved. "My A1C came back 7.2" showed internal "Came for:" lines (p3-older-09). The bar above the box says "Knows your whole health record" while the AI is off. Suggested questions do work without the AI.
- **Hubs lead with the wrong card.** Doctor opens on a flu-shot card "based on the records on this phone" for someone with none; "Where to go now" is below the fold; a $120 Circle Medical line sits under the "$30 to $90" headline. Labs has no "I have results, explain them" button; adding results is four swipes down and says it needs the AI.
- **The plan puts the person's own reason last** (the medicine she typed is step 3 of 3), and picking a strength hides the price she just saw.
- **Large text:** language buttons pushed off screen, insurance answers cut off, ZIP clipped to 4 digits, "Skip for now" under the status bar, the welcome message covering SOS.
- Smaller: "prediabetes" shown for someone who picked diabetes; the Walmart list is dated 2025-03-24; "Gemma 4 E2B / E4B" is jargon; "Or ask a question" starts with "Or"; no Medicare choice under insurance.

## 2. The learning loop

Short answer: partly. Several loops run on the phone and change what people see, but the graph model's weights are frozen,
and the chat's retrieval does not learn which records helped.

Working today (built, called, and feeding back):
- Yes or No on the graph's "Check these" suggestions fits a small personal layer on the phone after 8 answers (link, same, odd).
- New records rebuild the graph's node vectors (new data, not new learning).
- Yes or No on Home picks and model notes mutes a kind of suggestion or shows it sooner.
- Lab forecasts score themselves when the real result arrives; three misses widen or switch them off.
- A model version that does 20 points worse over 12 answers is rolled back.
- Chat: learned words widen the search ("plaquetas" to "platelets"), repeated gaps add an "add it" offer, repeated wrong numbers make the prompt stricter.
- Next steps: shown, opened, Done, Not now and Not for me move each kind of step up or down over 90 days.
- "I noticed": facts from chat, photos and check-ins become records once confirmed; "Not right" is never asked again.

Open or missing:
1. The graph neural network is trained only on synthetic people at dev time; nothing from use goes back into it.
2. The 14 prediction heads get no personal layer; their Yes or No answers only mute or loosen them.
3. Chat retrieval does not use the graph model's ranking (`rerankSearch` runs only on the Search screen, with no vector).
4. Which records an answer cited is computed but never used to rank later searches.
5. The graph model's hints reach the chat only if the small model calls a tool, which it rarely does.
6. Saved but never read: the rank and features in `step_log`.
7. Built but never called: `doctorRows` (links in the records that look unusual, for the graph doctor screen) and `forgetLearned` (no "forget what it learned" control).
8. Not captured at all: helpful or wrong on an AI answer, corrections in chat as labels, which answer led to an action, inbox "Not right" for the graph model, skipped check-in questions.
9. The question router has fixed weights.

## Done December 21

First day:
- Setup screen 1 says what the app is for and has "Someone is sick right now →" (straight to Where to go; setup resumes later). Medicare and Medicaid choices. Top bar out of the scroll; ZIP box widens with text size; language buttons right under the question. The plan leads with the person's own reason. The "Super Health is now yours" message sits above the tab bar.
- Where to go: each question and the result scroll to the real top (under the see-through header) and VoiceOver reads the question; signs listed before "Yes, call 911"; "Go to the ER instead if" above the price bars.
- Doctor hub leads with Where to go now; a suggestion with no reason says "Many adults need this. Check if it fits you."; Circle Medical reads as one choice. Labs hub leads with "I have results, explain them"; says plainly what reads without the AI; "high blood sugar" instead of "prediabetes" when that's all the person said. Medicine prices keep the fair range above the strength picker, scroll clear of the buttons, and date the Walmart list.
- Without the AI: medicine cost questions match "blood pressure pill" to the saved medicine and price it; lab numbers are read against the app's ranges (or the report's) with a range bar and up/down from last time, never a diagnosis, 911 for dangerous values; sick-now questions get Where to go with 911/988. "Came for:" rows never answer a health question. The bar above the box says what works while the AI is off. Model sizes are "Standard (3 GB)" and "Larger (3.7 GB)". "Ask a question".

Learning loop:
- Helpful / Not right under every AI answer, with an optional "What was wrong?"; corrections typed in chat are saved against the answer; both stored in the graph (`sh_answer`, `sh_answer_tap`).
- Chat retrieval re-ranks with the graph model and boosts records cited in helpful or acted-on answers, lowers ones in wrong answers, fading over 90 days.
- "What should I do next?" questions get the graph model's hints first.
- An answer whose button led to a step marked Done counts as a win for that kind of question.
- A kind of question with many Not right gets a stay-with-the-facts rule (shown with Undo on Model scores).
- The 14 prediction heads get personal layers from Yes / No; inbox "Not right" and skipped check-in questions teach the model; check-in questions use the model's next-question scores.
- Next steps reweight from the saved features; the router learns a small per-person nudge from what the person opened and from Not right.
- Graph doctor shows "Links that look unusual" (Keep / Remove teach the model); visit prep shows "Worth asking your doctor about" from the gated model notes.
- "Forget what the app learned" on Model scores (records are never touched).

## 3. Which graph models to build or retrain, and how to make them smaller (advice only, not done)

Today's model (`assets/models/health-gnn-50.pgw`): 192,056 numbers, 415 KB, two layers of relation-aware message
passing, trained once on 1,000,000 synthetic people. On messy real-looking records it made mistakes the synthetic
scores didn't predict (it called type 2 diabetes a side effect of metformin), so `learn-rules.ts` fences it in, and
several heads are switched off (docs/architecture/gnn-build-50.md, 7a-3).

### Retrain the one we have (v51)
1. **Train on messy records, not only tidy ones.** Add the kinds of mess phones really hold: photo text with
   reading errors, half-typed medicine names, Spanish and Kreyòl names, the same doctor written three ways,
   duplicate results from two imports. Generate these synthetically; never use the kb-testset or sealed people,
   which stay for testing.
2. **Fix the heads that are off for a reason we can fix:**
   - "for" and "visit for" links (precision never reached 0.9): add the passage features they need: which sentence
     both names sit in and the words between them.
   - Visit cost (worse than a plain guess): train on the app's own price data (the weekly price file, Cost Plus,
     lab prices) instead of Synthea's claim amounts.
   - LDL, eGFR and creatinine forecasts (too wide): more history per person and a rule that keeps a forecast
     close to the person's own last values.
3. **Teach it the shapes of the new feedback.** The phone now records Helpful and Not right on answers, yes and no
   on every suggestion type, and which step was done after which answer. Train the base model so its personal
   layers start from a good place for these, using synthetic people whose "answers" follow known rules.
4. **Gate it the same way:** `scripts/shipped-model-selftest.ts` on the kb-testset people before anything else;
   every head must beat its baseline or stay off.

### New models worth building
1. **A router that knows the person.** Today's question router has fixed weights. A small model that reads the
   question plus a few facts from the person's graph (has medicines, has recent labs, has a child) would pick the
   right skill more often: "is this too high?" means a lab for one person and blood pressure for another.
2. **Search re-rank with question vectors.** The re-rank head was trained without question vectors in some runs.
   Train it with EmbeddingGemma question vectors in English, Spanish and Kreyòl, so chat retrieval (which now calls
   it) orders records by meaning, not only by shared words.
3. **When to ask.** A small timing head for check-ins and next steps: which day and time a person actually answers,
   learned on the phone from their own history.

### Making it smaller
1. **8-bit numbers** with one scale per row: about 415 KB down to about 210 KB. Check that every head's scores
   match the current file within a set tolerance before shipping.
2. **Drop the heads that are switched off** from the shipped file (ER cost, hospital cost, telehealth cost, the off
   forecasts): smaller and faster, and they can come back in a later file.
3. **Teacher and student:** train a smaller model (hidden size 32 instead of 48) to copy the current model's
   scores on the same million synthetic people, then keep it only if it passes the same gates. Expect about half
   the size and time; the gates decide whether quality held.
4. **One shared projection** for both embedder sizes instead of one per embedder.
5. **Hand the graph's hints to Gemma directly.** The next Gemma tuning round can learn to read the graph model's
   hints block, so the small language model uses what the graph knows without a tool call.

### Learning from many phones (not recommended now)
Federated learning (phones send model updates, never records) is the only way the base model learns from real use
across people. It needs a server, an opt-in, and protection against rebuilding records from updates. That goes
against "AI never on a server" unless the owner decides otherwise, so it's listed here only as an option.

### Cost
The last two runs used a rented A10 for about $14 each. A v51 run would be similar; any rental needs the owner's OK.
