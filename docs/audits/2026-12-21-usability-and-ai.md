# Usability and AI audit, December 21, 2026

**How this was done.** I walked the current code (Release build) on an iPhone 18 Pro Max simulator as a new, uninsured person
with high blood pressure: all of setup, Home, My Care, Ask, More, the medicine page and the Tools list. I read the code behind
what I saw, and ran six real questions for a made-up person through the app's own phone-memory limits.

**Not tested:** a real iPhone, VoiceOver, large text, Spanish or Kreyòl, Android, the doctor and labs pages, a live phone-AI answer.

## The short version

1. Super Health doesn't have too many features. It shows too many **at the same time**. Nothing needs to be removed.
2. The biggest AI problem isn't the model. On phones with less working space, the tool list crowds out the person's own records.
3. Order of value for the AI: **code first, then giving each question only the right tools, then a better question router, then tuning Gemma.** MCP comes last.

## A. Fix before the next build

**Done on December 21, 2026, after approval; not in a build yet.** What changed, and what is still open:

- **A1.** Each question sends at most 5 tools. Code runs the clearly needed checks first and puts the results right before the
  question. In an 8K space the made-up person's facts now all fit: A1C 12 of 12, penicillin 10 of 10, ibuprofen 11 of 11, kidneys 12 of 12,
  next appointment 23 of 23. "What medicines do I take?" is answered by code. Test: `scripts/ai-tools-selftest.ts`.
  Later the same day: the tuned small model called flu and shingles shots "due" when the records showed them done, and said
  kidneys were "working better" when the number went down. Both are now worked out in code. Shots and screenings are
  checked against saved vaccines and procedures: flu by season, shingles by doses, others by how long they last. They come
  back as "may be due" and "already done", with a first sentence to start from. A result now says which way it moved and,
  for tests with a clear direction (eGFR, HDL up is better; A1c, LDL, creatinine down is better), whether that is better
  or worse. On the Mac the tuned model then answered both correctly. The standard larger model and a real iPhone were not tested.
- **A2.** The ZIP box says "5 digits". Next is see-through until there is an answer, and tapping it says what is missing.
- **A3.** The two floating buttons stay off setup. On other pages they tuck away while scrolling down and come back when scrolling up or at
  the end, where there is room for them. At rest they can still sit on something until the page moves. Report a problem is in setup's top row. The tab
  bar was left in setup, because hiding it is a layout change nobody has approved.
- **A4.** An unknown medicine name with a likely match is asked about before saving, in setup, the interview, the first-run card and My Care.
  The person can keep what they typed. Medicines found in photos or by the AI are not checked this way. Test: `scripts/med-names-selftest.ts`.

The findings below are as they were before the fixes.

### A1. On many phones, the AI loses most of the person's records (High, all three promises)

Every question sends Gemma all 30 tool descriptions (about 14,000 characters). On a phone with the 8K working space, the
instructions and tools use nearly all the room, so the records are cut to fit.

Numbered facts from the record that reach the AI, same questions, app's own code:

| Question | Found | 8K phone before the 2 new tools | 8K phone now | 8K with only 5 tools | 16K phone |
|---|---|---|---|---|---|
| Is my A1C high? | 12 | 2 | 1 | 12 | 12 |
| What medicines do I take? | 14 | 3 | 1 | 14 | 14 |
| Am I allergic to penicillin? | 10 | 3 | **0** | 10 | 10 |
| Can I take ibuprofen? | 11 | 4 | **0** | 11 | 11 |
| What should I ask about my kidneys? | 29 | 3 | 0 | 29 | 29 |
| When is my next appointment? | 23 | 3 | 0 | 23 | 23 |

- **Who has 8K:** 6 GB phones, and 8 GB phones running the larger model (their default on a new install). 12 GB phones have 16K and are fine.
- **Which builds:** "before" is what build 65 does. "Now" is current code: the two answer tools added on Dec 20 made it worse. They are not in any shipped build.
- Tool sizes are measured from the source (within a few hundred characters). "5 tools" is an estimate of 2,400 characters.
- Some questions are answered by code before the AI, and the AI can still look things up with a tool, so this does not mean every answer is wrong.
- **Fix:** give each question only the 3 to 5 tools it needs, fetch their results in code first, and never trim the best-matching facts. Add a test that fails if the top facts are cut on an 8K phone.
- Where: `src/lib/ai.ts` (`TOOLS_CHARS`, `fitParts`), `src/lib/ai-fit.ts`, `src/lib/sensor-tools.ts` (`LITERT_TOOLS`).

### A2. Setup has a silent dead end (High, Foundation)

"Next" looks bright and ready even when it is switched off. On the ZIP question the gray example "33101" looks like a filled-in
answer, so a person taps Next and nothing happens, with no message. Fix: fade the button when it can't be used, say what is
needed, and use an example that can't be mistaken for an answer. Where: `src/app/(home)/start.tsx`, `src/components/glass.tsx`.

### A3. Floating buttons cover real ones (High, all)

The feedback button covers part of "Let's go", "Skip this question", "Not now" and "Put away". The chat button covers "Find a
lower price" and its own on/off switch in More. Fix: hide both, and the tab bar, during setup; elsewhere show one floating
button and leave room for it. Feedback stays, in More, the chat's top row and when the person takes a screenshot.

### A4. Misspelled medicines are saved as real ones (High, Medicine)

"metfo" was accepted without a question. The app then offered "the lowest price for Metfo" in four places and found no price.
(The simulator may have dropped the last letters; the missing check is real.) Fix: suggest names while typing and ask
"Did you mean metformin?" before saving. The medicine name list is already in the app.

## B. Make it easier without removing anything

### B1. Home: one next step, then the three promises

After setup, the first screen of Home shows none of the three promises. It has about 20 things to tap. Below that are four
separate to-do lists ("Your next step", "Time for a quick check", "Your first three steps", "Heads up"). Weight is asked for
twice, and Apple Health is offered again seconds after "Not now".

Proposed Home, top to bottom:
1. Greeting and SOS.
2. One ask box with mic and camera.
3. See a doctor · Lower prices · Get lab tests.
4. **One** "Your next step" card that takes in all four lists, with "See all".
5. Pinned tools, then everything else behind "Everything it can do".

Rule: ask for something once. "Not now" quiets it everywhere for two weeks.

### B2. The same top bar everywhere

Home has six labeled buttons and no SOS. My Care and Ask have five icons with no words. More has seven circles.
Use the same four everywhere, with words: **Add · Ask · Search · SOS**. Snap and Body basics move inside Add; Tools stays on
Home and in Search.

### B3. One way in for each job

Home alone has five ways to start a chat: Talk, the ask bar, its mic, the floating button and the Ask tab. Keep the ask bar
with mic, and the Ask tab. Show the floating button only on other pages.

### B4. Let the tools come to the person

There are 109 skills, 33 of them measurements. No one browses that many. Keep them all, and lead with three ways of reaching them: ask in
plain words, a quiet link on the thing it helps (already the app's rule), or the next-step card. The Tools list stays for
people who like lists. Group the measurements as one "Phone checks" page with "for your heart, breathing, movement, eyes, mind".

### B5. My Care: records first

My Care opens with a person picker, Body basics, search, Emergency card, a question and three setup requests before any record.
Lead with a plain summary: medicines, conditions, latest results, doctors. Setup requests go to the single next-step list on Home.

### B6. Shorter setup, faster win

Setup says "6 quick questions" but has eight steps, and the last is a long grid of tools to pin. Move Apple Health and pinning to after the first
win. Show the plan first: today a pop-up and a "what it learns from" card push it down the page.

### Done December 21 (B1 to B6)
- **Home:** top bar Add · Search · SOS (with words); greeting; one ask box with mic; the three promises; one "Your next step" card. The other to-dos (profile, quick checks, check-in, first steps, Apple Health, heads-up, setup) fold under "More you can do", which starts open when there is no next step. Map highlight, the week, For you and Try this fold under "More ideas for you". Pinned tools and "More ways to help" stay.
- **Ask once:** "Not now" on the profile, check-in, Apple Health or quick checks quiets that ask everywhere for two weeks (src/lib/quiet.ts).
- **One way in:** the floating chat button stays off Home and Ask. Headers show Add · Search · SOS, plus Ask when the floating button is off. Screens without a header show Add · Ask · Search · SOS with words. Snap and Body basics are inside Add.
- **My Care:** urgent cues, the person picker, then "Your record" (medicines, conditions, lab results, care team), then the rest.
- **Phone checks:** one page grouping the 33 measurements by heart, breathing, movement, eyes, mind and other; one row in Tools; search still finds each.
- **Setup:** 6 questions and the plan. Apple Health and pinning moved to after the first win (Home's setup checklist); the plan shows first.

### B7. The first AI answer shouldn't wait for 3 to 4 GB

Ask already answers some questions without the model, which is a real strength. Lead with that: say "I can answer
from your records and prices now", and download the model quietly on Wi-Fi.

## C. Code, skills, router, tuning or MCP?

One question decides it: **what happens if this is wrong?**

| Use | When | In Super Health |
|---|---|---|
| **Code** | There is one right answer, or a mistake could hurt someone | 911/988, in or out of range, "is it in my records", taking now or stopped, dates, doses, prices and fees, drug interactions, screening rules |
| **Tool** (code the AI can call) | The answer is a lookup, but the question comes in loose words | prices, recalls, shortages, coverage, find care, lab meaning |
| **Skill** (instructions plus screens) | A job with steps, a screen and a confirm tap | visit prep, bill check, appeal letter, lab day, refills |
| **Router** (tiny trained model) | Choosing which skill or tool, instantly, on every phone | already in the app at 1.2 MB |
| **Tuning Gemma** | How it talks and behaves: short, plain, warm, honest about not knowing, uses the tool result as given | E2B round 2 |
| **MCP** | Someone else's app needs your data or tools | public prices, FDA and lab data only |

**Do not tune for:** prices, drug facts, guidelines or anyone's records. Those change, or must be exact. Tuning teaches behavior, not facts.

### C1. Code: do more here first
It works on every phone, adds nothing to download and can be tested exactly. Of round 2's 32 sealed wrong facts, 18 were kinds that code can
settle. Best next step: run the check **before** the AI and hand it the answer, instead of hoping it calls the tool.

### C2. Router: the best value in training
On unseen questions its first guess is right 74% of the time, and the right skill is in the top three 80% of the time. When it is confident
(36% of questions) it is right 92% of the time. The unseen test is small (69 questions). A better router improves the
tools chosen, the skills offered and the memory problem in A1. It is tiny, so it can ship inside a normal update. More made-up
questions, especially in Spanish and Kreyòl, are what it needs.

### C3. Gemma: tune once more, but only after A1
- **The tuned model isn't what many new users get.** Phones reporting 7.5 GB of memory or more start with Google's larger stock model (E4B).

| Phone test (1,364 sealed questions) | Tuned E2B | Stock E4B | Tuned E4B |
|---|---|---|---|
| Passed | **93.3%** | 82.3% | 89.5% (91.9%*) |
| Wrong facts stated | 32 | **21** | 55 (22*) |
| "Do I have X?" with nothing on record (201) | **198** | 46 | 180 |
| Time for a whole answer, on the Mac | **1.19 s** | 2.54 s | 2.72 s |
| Download | **3.0 GB** | 3.7 GB | 4.9 GB |

\* With a grader rule fixed that misread "I can't tell whether".

- These scores were measured on the Mac with the full records and no tool list, so they don't show the trimming in A1. Phones with 8K space will do worse until A1 is fixed.
- **Recommendation:** make tuned E2B the default on new installs. It is faster, smaller, passes more, and gives 8 GB phones the 16K space. The cost:
  it stated 32 wrong facts to stock E4B's 21, so ship it together with C1. Keep E4B as a choice.
- **Done December 21:** new installs start with tuned E2B on every phone. Stock E4B stays a choice in AI settings; anyone who already has E4B on the phone keeps it.
- **Round 3**, if wanted: teach it to use the answers code hands it, and to say when something isn't in the records. Test it with the
  same trimming a phone does.

### C4. MCP: leave it as it is
The public data server is useful for other AI apps and for other people. The app itself shouldn't depend on it: it already has
offline copies. Don't put personal records behind it.

## D. Order of work

| # | Work | Why |
|---|---|---|
| 1 | A1: right tools per question, checks run first in code | Biggest gain in answer quality; blocks the next build |
| 2 | A2, A3, A4: setup dead end, covered buttons, medicine names | Every new person meets these |
| 3 | B1, B2, B3: Home, one top bar, one way to ask | Biggest gain in ease |
| 4 | Tuned E2B as the default for new installs | A one-line rule; needs a real-iPhone check |
| 5 | B5, B6, B7: My Care, shorter setup, answers before the download | |
| 6 | Router: more training questions | Improves every phone |
| 7 | Gemma round 3 | Only if real-phone answers still miss after 1, 4 and 6 |

Nothing on this list removes a feature. B2 to B6 move things, so the owner should approve the new places first.
