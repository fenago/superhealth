# Journey audit: Super Health (journey-lead, phase 2)

Evidence: the QA walk (`audit/walkthrough.md`, screens 01–68) plus the code. I did not drive the simulator. Where something could only be read from code, it says **(code)**. Where nothing could be tested (any AI answer, camera, true first run), it says **(not tested)**. Clinical and privacy findings already in `audit/clinical.md` and `audit/privacy.md` are not repeated here; I point to them where a journey runs into them.

Tap counts start at Home after onboarding. A real new user can't get to Home at all today (first-run freeze, screens 01–02), so **every journey below has a step 0 that fails: 0% of fresh installs reach any win.**

---

## 0. Entry points people actually use

| Entry point | Where it goes | Reaches a promise? | Notes |
|---|---|---|---|
| Home doors (3) | `/need/doctor`, `/need/medicine`, `/need/labs` (`src/app/(home)/index.tsx`) | Yes | The only good front door. Clear on one screen (03). |
| Home "Or ask anything" + mic, and the search icon | `/tools/chat` | **No**: 2.6 GB download card (27, 28) | The second-most-visible input on Home is a dead end. |
| Chat tab | same gate | No | Dead end (27). |
| "Everything else" grid | `/tools` (63 tiles) | Weakly | AI novelties and settings above or mixed with the promises (29–32). |
| Siri / Shortcuts / Action Button (`src/lib/shortcuts.tsx`) | chat, translate, walk-test, pill-scan, emergency, pulse, checkin, snap **(code)** | **No** | None of the three promises has a shortcut. No "Where should I go?", no "cheaper medicine", no "find a lab". 3 of 8 go to AI-gated screens. |
| Widgets (`src/widgets/widgets.ios.tsx`) | `superhealth://` (Home) or `/tools/emergency` **(code)** | No | No widget opens a door or hub. |
| Notifications (`pharmacy.ts`, `visit-prep.ts`) | `/tools/pharmacy`, `/tools/visit-prep`, `/tools/visit` **(code)** | Partly | Visit prep serves Doctor. No refill-price or "your lab is due" notifications. |
| Deep links (`+native-intent.tsx`) | sign-in only; everything else passes through | n/a | Works for any route, but nothing outside the app links into the hubs. |
| Hidden hubs `sick`, `care`, `bills`, `understand`, `storm` (`src/lib/needs.ts`) | **Unreachable as hubs** **(code)** | n/a | `NeedCard` and `ForYou` in `src/components/feature-ui.tsx` / `for-you.tsx` are never rendered. These 5 hubs exist only as section headings in the tools grid. "I feel sick now" duplicates the Doctor hub. |

---

## 1. Doctor: "I need to talk to a doctor"

Worry: "My throat hurts and I have a fever. I can't afford a doctor."
Win: "Go to a video visit, about $30–$90, here's one to open now."

### 1a. Maria (uninsured, 38, cost first)

| Step | Screen (file) | Action | Taps | Feeling | Problem |
|---|---|---|---|---|---|
| 0 | First run (`src/components/first-run.tsx`) | Open the app | – | Confused, then gone | **Dead end.** Invisible modal swallows every tap (01, 02). |
| 1 | Home (`(home)/index.tsx`) | Tap "See a doctor" | 1 | Neutral | none |
| 2 | Doctor hub (`(home)/need/[id].tsx`, `lib/needs.ts`) | Tap Start | 2 | Reassured (911/988 up top) | Hub ignores her profile: no "no insurance, so a community health center is your regular doctor" note (57). |
| 3 | Triage (`(home)/tools/triage.tsx`) | Read 12 red flags, tap No | 3 | Anxious (long list) | No selected state, no auto-scroll (06). |
| 4 | Triage | Pick "Cold, cough, sore throat or flu", scroll | 4 + scroll | Relieved | **Win (partial):** "Best choice: Telehealth $30–$90" (07). Text cards only, no price bars. |
| 5 | Triage result | Wants to start the video visit | – | Stuck | **Dead end on the best choice.** The telehealth card has no button. "Find care near me" lists 7 kinds of building and no telehealth. She must leave and search the App Store herself. |
| 6 | Care near me (`tools/nearby.tsx`) → Apple Maps | Urgent care | 6 | Neutral | **Leak:** leaves the app, no prices or hours (10, 11). |

Result: **knows where to go and the price in 4 taps + a scroll; can't act on it from the app.** Reading load: ~230 words before the result.

### 1b. Rosa (Spanish first)

Same path as Maria, but every screen (door, hub intro, 911 text, red flags, results, prices) stays in English after switching to Español (60–62). Only the tab bar changes. `src/lib/i18n.tsx` has 16 UI strings; Home, hubs and triage never call `t()` **(code)**. The one Spanish-friendly tool for this journey, "Talk with my doctor" (translate), is AI-gated and buried 6th in "Also helps".
Result: **She can reach the result but must read ~230 English words while sick. Likely give-up point: the red-flag list.**

### 1c. 2 a.m. panic (scared, one hand)

| Step | Screen | Taps | Problem |
|---|---|---|---|
| 1 | Home: moving video, "Good evening" | 0 | The big input "Or ask anything" + mic is the natural tap for a panicking person, and it opens a 2.6 GB download (28). **Dead end.** |
| 2 | Doctor door → hub | 1 | Good: Call 911 and 988 are the first buttons. |
| 3 | Triage | 2–4 | Intro text above the red flags; at big text the red flags fall below the fold (66). |
| 4 | Result | 4 | Not time-aware: "Also okay: Pharmacy clinic" and "Community health center" are closed at 2 a.m. The one option open now (telehealth) has no button. |

Result: **911 path is fast (2 taps). The non-emergency path ends with "go to telehealth" and nowhere to tap.** Chat would be the 2 a.m. default and is blocked.

**One change that would help Doctor most:** put an action on every triage result: "Start a video visit now" (a short vetted list of low-cost telehealth services with cash prices, open 24/7), "Find urgent care open now", "Community health center near me". Then show the three prices as bars.

---

## 2. Medicine: "I can't afford my medicine"

Worry: "My metformin and lisinopril cost too much." / "My inhaler is $60 and I have $20."
Win: "I found it for $4 at Walmart" (a real price, for my strength, near me).

### 2a. Maria

| Step | Screen (file) | Action | Taps | Feeling | Problem |
|---|---|---|---|---|---|
| 1 | Home | "Pay for my medicines" | 1 | Hopeful | none |
| 2 | Medicine hub (`need/[id].tsx`) | Start | 2 | Neutral | "Also helps" has 13 items; 3 bill/coverage tools above medicine tools (14). **Fork overload.** |
| 3 | Cheaper (`tools/cheaper.tsx`) | Type "atorvastatin 20 mg", Find | 4 | Confused | **"Not found in the FDA database"** on the format the placeholder suggests (16). |
| 4 | Cheaper | Retype "atorvastatin" | 6 | Misled | **"No generic found"** for a generic drug (17). |
| 5 | GoodRx (in-app browser) | GoodRx prices | 7 | Partly relieved | **Leak:** first real price is on GoodRx, at 40 mg not 20 mg, with a paid upsell (19). Cost Plus button opens the generic catalog, not the drug (18). |

Result: **no in-app win. 5–7 taps, a false statement, then someone else's website.** No price, pharmacy name or saving is ever shown or remembered by Super Health, so "Wins and money saved" never fills.

### 2b. Rosa

Everything above in English. The hub intro says "say the name", but the Cheaper box has no mic. GoodRx and Cost Plus are English sites. The only Spanish-aware piece, "Ask AI what to ask my doctor about" (passes `langLine(lang)`), only appears when the AI is downloaded **(code)**.
Result: **likely gives up at step 3** (an English error she can't fix).

### 2c. With a profile (Carmen, diabetic, from the walk)

Start is prefilled from the health form with "Metformin 500 mg tw" (truncated) and lisinopril missing; the lookup says "Not found" (51, 52). `cheaper.tsx` reads only `loadForm().meds`, not the medicines she re-added in Health memory **(code)**, so fixing them in memory doesn't fix the search. The profile made this journey worse, not better.

### 2d. 2 a.m. panic: "I ran out of my inhaler / insulin"

No path in the Medicine hub for "I ran out tonight". Triage has "Medicine refill or I ran out" → telehealth / CHC / pharmacist, but she wouldn't look under the Doctor door. "Never run out" (refills) is about future reminders. **Detour + dead end.**

**One change that would help Medicine most:** make Cheaper accept normal input (strip strength and form, match the ingredient), then show an in-app price card per medicine (cash price at 2–3 nearby pharmacies or Cost Plus, for her strength, as price bars) with "Save this" that logs the saving. Prefill from one medicine list that the whole app shares.

---

## 3. Labs: "I need blood work"

Worry: "My doctor wants an A1C and kidney test. I have no insurance."
Win: "A1C is $29 at the Labcorp 1 mile away; here's how to order it", and later "Your A1C sits here on the range."

### 3a. Maria

| Step | Screen (file) | Action | Taps | Feeling | Problem |
|---|---|---|---|---|---|
| 1 | Home | "Get lab tests" | 1 | Hopeful | none |
| 2 | Labs hub (21) | Read 70-word intro, Start | 2 | Neutral | Promise says "low-cost blood tests", but no test or price appears anywhere on the hub. |
| 3 | Care near me (22) | Find "Lab test centers" (6th of 7) | 3 | Confused | **Detour:** Start opens the generic care list, not labs. |
| 4 | Apple Maps (23) | Sees Quest/Labcorp near her | 3 | Neutral | **Leak:** all "Closed till Mon"; no prices, no "what to order". |
| alt | Quest link (24) | "Quest: order your own test" | 2 | Put off | Marketing homepage + cookie wall, not the A1C page. |

Result: **a place in 3 taps, outside the app, no price, no test list.** "Which tests do I need?" exists in Personal picks (`tools/insights.tsx`, 55: "B12 because of metformin") but it sits last in "Also helps" and has no prices.

### 3b. Rosa

All English, including Quest and Labcorp sites. "Read my lab results" would explain in Spanish (AI) but is gated (25). **Likely give-up: step 2.**

### 3c. Results ("what does my number mean?")

Labs hub → "Read my lab results" → "Download (2.6 GB)" (25) → model picker with "your own Google AI key" (26). **Dead end in 2 taps for everyone without the download.** No non-AI way to type "A1C 6.8" and see a range gauge, even though the ranges already exist in the app's data (`src/data/form.json`, used by My list) **(code)**. Safety gaps on results are in `clinical.md` (Labs).

### 3d. 2 a.m. panic

Labs is rarely a 2 a.m. need, except "my portal result just came in and it's flagged high". That path is the AI-gated reader. **Dead end.**

**One change that would help Labs most:** make Start a Labs-only screen: "Tests people like you usually need" (from the profile: A1C, kidney panel for diabetes) with a typical cash price for each and a deep link to order that test at Quest or Labcorp, plus a no-AI "Type your result" that draws a range gauge.

---

## Journey summary

| Promise | Maria | Rosa | 2 a.m. | Taps to win | Win in app? |
|---|---|---|---|---|---|
| Doctor | Knows where + price | Same, in English | 911 fast; non-emergency has no button | 4 + scroll | Half (no action) |
| Medicine | No win; false "no generic" | Gives up at English error | No "ran out" path | 5–7, external | **No** |
| Labs | Place, no price | Gives up at hub | Reader gated | 3, external | **No** (places only) |
| Ask anything / chat | Gated | Gated | Gated | – | **No** |

---

## 4. The profile journey

### Where people tell the app about themselves today (observed)

| # | Place | File | Asks | Used by |
|---|---|---|---|---|
| 1 | Onboarding step 5 "Let's get to know you" | `src/components/first-run.tsx` | launches #2 | – |
| 2 | Get-to-know-you interview (17 q, ~4 min, 244 s) | `tools/interview.tsx` | name, age, sex, groups, insurance, doctor, household, income, state, worries, conditions, meds, allergies, family, habits, goals, own words | writes to #3 and #4 and household |
| 3 | Health memory "What I know about Carmen" | `tools/memory.tsx`, `lib/memory.ts` | free facts by category | AI, greeting, insights |
| 4 | Health form / My health "Build my list" | `app/build.tsx`, `lib/profile.ts` | age, sex, checkboxes, allergy, meds, labs | Cheaper, insights, report, interactions |
| 5 | Household | `lib/household.ts` | state, size, income | coverage, aid |
| 6 | People / "+ Add family" (3 places) | `lib/people.ts` | who you care for | switches all of the above |
| 7 | AI personality | `tools/persona.tsx` | tone | chat |
| 8 | Language | More | language | UI (barely) |

So: **5 visible places, 3 "+ Add family" buttons, 2 medicine lists that don't sync** (memory facts vs. health form), and a language setting the interview never asks about.

What went wrong on the walk: meds truncated to "Metformin 500 mg tw", lisinopril lost, allergy "Penicilli" (46, 51). The bad value spread to Cheaper, "Did I take it?" (58) and the form. No "lab tests" goal (43), no language or ZIP question, 13 taps on the age stepper (40).

What changed after: greeting name and "AI helper 2/6" on Home (49), Medicine prefill (broken), Personal picks (good, 54–55). **The three hubs did not change at all** (50, 56, 57). No price changed.

### How it could be one place: "About me"

- **One screen, one store.** "About me" (with a person switcher at top: Me, Mom, Kids) shows cards: Basics (age, language, ZIP), Coverage and budget, Conditions, Medicines, Allergies, Labs, Who I care for. Every card is tappable to edit in place. Memory facts, the health form and household become views of one record, so a medicine added anywhere appears everywhere.
- **Ask in the journey, not up front.** Replace the 17-question interview with 4 first-run questions (language, ZIP, insurance yes/no, "who is this for") and ask the rest where it pays off:
  - Doctor: "How old is the person who's sick?" inside triage (also needed for child routing).
  - Medicine: "Which medicines do you take?" on Cheaper, with "Save to my list" after a price is found.
  - Labs: "Any of these conditions?" on the Labs start, which then lists tests.
- **Show why each question matters** in one line ("So we can show tests for your age").
- **Medicines as a list of rows** (name, strength, how often), not one free-text sentence, so nothing is truncated or merged.

### How it should grow over time

| Source | Today | Should be |
|---|---|---|
| Pill bottle photo (`pill-scan.tsx`, `snap.tsx`) | Adds a med fact silently with source "scan" (AI-gated, not tested) | "I see metformin 500 mg. Add it to Carmen's medicines?" → then "Want cheaper prices for it?" (hands off to Medicine) |
| Lab photo (`lab-photo.tsx`) | Writes labs into the form | "Added A1C 6.8 (Oct). See where it sits" → range gauge; Labs hub then shows "next A1C due in April" |
| Bill photo (`snap.tsx`) | Adds a money fact | "Bill from Jackson Memorial, $1,200. Check it for mistakes?" (bills) |
| Chat (`tools/chat.tsx`) | Already has a per-message "Save / Not now" remember card (good pattern) but gated | Plus a weekly summary card: "This week I learned: worried about her A1C; can't afford her inhaler. Keep these?" |
| Check-ins, readings, wins | Add "life"/"other" facts | Roll up into "Your month": readings chart, money saved |
| Visible use | Only greeting name | Hubs open with a "For you" strip (the unused `ForYou` component already exists): Doctor "No insurance: your low-cost clinic is X"; Medicine each saved med with its best price; Labs the tests due with prices |
| Control | Delete only, no in-place edit | Edit, delete, and "where did this come from?" on every fact, in About me |

---

## 5. Tool inventory (all 63 entries in `src/lib/features.ts`)

"Hub" = listed as Start or "Also helps" in that promise's hub in `src/lib/needs.ts`. "AI" = needs the 2.6 GB download or a Google key to do its main job.

| Tool (id) | Promise it serves | Findable from that hub? | AI-gated | Recommendation |
|---|---|---|---|---|
| Scan a medicine box (scan) | Medicine | Yes | No | Merge into one "Add a medicine" (scan / photo / type) inside Cheaper |
| Count my steps (steps) | Extra | n/a | No | Hide (Extras area) |
| Reminders (reminders) | Medicine | Yes | No | Merge with refills into "Take and refill" |
| Find care near me (nearby) | Doctor, Labs | Yes (Doctor also; Labs Start) | No | Keep; split: Labs Start goes straight to labs; add "open now" and telehealth |
| Connect Apple Health (health) | Foundation | n/a | No | Move to About me / settings |
| Talk instead of type (voice) | Foundation | n/a | No | Move: make it a mic on every input, not a tool |
| Lock with Face ID (lock) | Foundation | n/a | No | Move to settings only |
| Your personal picks (insights) | Labs, Doctor | Yes (Labs, last) | No | Merge into Labs Start ("tests for you") and hub "For you" strips; add prices |
| Family profiles (family) | Foundation | n/a | No | Merge into About me person switcher |
| Your daily brief (brief) | Extra | n/a | Yes | Keep on Home only; not a tool tile |
| Your health memory (memory) | Foundation | n/a | No | Merge into About me |
| Get-to-know-you questions (interview) | Foundation | n/a | No | Merge into About me; shrink to 4 questions |
| AI personality (persona) | Foundation | n/a | No | Move to settings |
| Chat with the AI helper (chat) | All | Home input | Yes | Keep; fix the gate (see F3) |
| Ask the AI helper (ask) | All | No | Yes | Merge into chat (duplicate) |
| Read a pill bottle (label) | Medicine | Yes | Yes | Merge into pill-scan |
| Check my meal (plate) | Extra | n/a | Yes | Hide |
| Restaurant menu helper (menu) | Extra | n/a | Yes | Hide |
| Did I take it? (took) | Medicine | Yes | Partly | Merge into "Take and refill" |
| Pharmacy arrival tip (pharmacy) | Medicine | Yes | No | Keep, but as a setting on a saved price ("remind me at the pharmacy") |
| Overnight cough and snore check (night) | Extra | n/a | No | Hide |
| Hearing screen (hearing) | Extra | n/a | No | Hide |
| Vision check (vision) | Extra | n/a | No | Hide |
| Voice mood journal (mood) | Extra | n/a | Yes | Merge into check-in |
| History (history) | Foundation | n/a | No | Move to About me |
| Read my lab results (labphoto) | Labs | Yes | Yes | Keep; add no-AI "type my result" path; move up as Labs step 2 |
| Set up the AI helper (aisettings) | Foundation | n/a | – | Move to settings; not a tool |
| See what coverage you can get (coverage) | Doctor (and Medicine, Labs) | Yes (all 3) | No | Keep; surface once per hub as "Could you get free coverage?" based on profile |
| Ask the hospital to lower your bill (aid) | Extra (bills) | Medicine hub | No | Move out of Medicine into a "Bills" section |
| Check a medical bill (bill) | Extra (bills) | Medicine hub | Yes | Move to Bills |
| Appeal an insurance "no" (appeal) | Extra (bills) | No | Yes | Move to Bills |
| Understand your insurance card (card) | Doctor | Yes | Partly | Keep in Doctor "Also helps" |
| What to say on the phone (call) | Doctor | Yes | No | Keep; link from each triage result |
| Where to go now (triage) | Doctor | Yes (Start) | No | Keep; it is the Doctor win. Add actions, age, time-of-day |
| Visit notetaker (visit) | Doctor | Yes | Yes | Merge with visitprep into "My visit" (before / during / after) |
| One-page summary for your doctor (report) | Doctor | Yes | No | Keep |
| Heat, storm and air alerts (alerts) | Extra | n/a | No | Keep in a seasonal Safety section |
| Can I take these together? (interactions) | Medicine | Yes | Partly | Keep (see clinical.md for the false "all clear") |
| Pay less for your medicine (cheaper) | Medicine | Yes (Start) | No | Keep; it is the Medicine win. Fix lookup, show prices |
| Never run out of medicine (refills) | Medicine | Yes | No | Merge with reminders and took into "Take and refill" |
| Explain a letter or form (explain) | Labs (papers) | Yes | Yes | Merge into labphoto / snap as "Explain any paper" |
| Save a BP or sugar reading (meter) | Extra (body) | n/a | Partly | Move to My health |
| Magic Snap (snap) | All | No | Yes | Keep as the one camera entry; make it route to the right promise |
| An AI that checks the room (sensors) | Extra | n/a | Yes | Hide (it's a chat prompt, not a tool) |
| Wins and money saved (wins) | Medicine | No | No | Keep; feed from saved prices; show on Home |
| Your week in health (week) | Extra | n/a | No | Merge with wrapped and progress |
| 6-minute walk test (walktest) | Extra | n/a | No | Hide |
| Skin and healing journal (journal) | Doctor (minor) | No | Yes | Hide |
| Talk with my doctor (translate) | Doctor | Yes (6th) | Yes | Keep; move up for Spanish/Creole users |
| Deep memory (graph) | Foundation | n/a | Yes | Hide as a tool; run behind About me |
| Heads up (headsup) | Extra | n/a | No | Hide as a tool (it's a Home behavior) |
| My progress (progress) | Extra | n/a | No | Merge with week/wrapped |
| Health Wrapped (wrapped) | Extra | n/a | No | Merge with week/progress |
| Pill bottle scanner (pillscan) | Medicine | Yes | Yes | Keep as the medicine camera; merge label and scan into it |
| Pulse check (pulse) | Extra | n/a | No | Hide |
| Emergency card (emergency) | Foundation | n/a | No | Keep; Doctor hub link |
| Fall check-in (fall) | Extra | n/a | No | Hide (see clinical.md) |
| Visit prep (visitprep) | Doctor | Yes | No | Merge into "My visit" |
| Evening check-in (checkin) | Extra | n/a | No | Keep on Home only |
| Simple mode (simple) | Foundation | n/a | No | Move to settings |
| Moving backgrounds (motion) | Foundation | n/a | No | Move to settings |
| Widgets and Siri (widgets) | Foundation | n/a | No | Move to settings; add promise shortcuts |
| Ask the FDA and NIH (lookups) | Medicine | Yes | Yes | Merge into chat (it's a chat prompt) |

Tally: **Doctor 11, Medicine 14, Labs 4 (one shared with Doctor), Foundation 17, Extra 20.** 27 of 63 need the AI to do their main job. Recommended: keep ~22 visible (grouped under the three promises plus a small Bills/Safety/Extras), merge ~18 into 6 combined tools, move ~12 to settings/About me, hide ~11 into an "Extras" drawer. Labs has the fewest tools and the weakest win: it needs new work, not more tiles.

---

## 6. Findings (ranked by how many people they block)

- Promise: Foundation (blocks all three)
  User type: every new user
  Where: first run, `src/components/first-run.tsx` (screens 01, 02)
  Problem: Fresh install freezes; the onboarding modal is invisible and eats every tap. Already in walkthrough; listed here because it's step 0 of every journey.
  Why it matters: 0% of new users reach any door. They delete the app.
  Fix: Present onboarding as a route (`/welcome`) instead of a full-screen `Modal`, or delay the modal until the video background mounts. Re-test on a clean install.
  Severity: Blocker
  Effort: S

- Promise: Doctor, Medicine, Labs
  User type: everyone without the 2.6 GB download (most people, all low-storage or prepaid-data phones), 2 a.m. panic most of all
  Where: Home "Or ask anything" + mic + search icon, Chat tab, Labs "Read my lab results", pill scan, "Did I take it?" (`(home)/index.tsx`, `tools/chat.tsx`, `tools/lab-photo.tsx`) (25–28, 58)
  Problem: The biggest input on Home, a whole tab and the Labs results step all end at a download card with a model-size picker. 27 of 63 tools are gated the same way.
  Why it matters: The most natural thing a scared or rushed person does (tap the mic and talk) leads nowhere. The Labs promise's second half ("understand results") is unreachable.
  Fix: Until the model is on the phone, make "Ask anything" route by keywords to the three promises ("sore throat" → triage, a drug name → Cheaper, "A1C" → Labs) and offer "Download in the background on Wi-Fi" as a side note, not a wall. Give lab results a no-AI "type the number" range view.
  Severity: Blocker
  Effort: M

- Promise: Medicine
  User type: Maria, James, Rosa, anyone with a profile
  Where: Pay less for your medicine, `tools/cheaper.tsx` (16–20, 51–52)
  Problem: There is no in-app win. The lookup fails on normal input, gives a false "no generic", and the only price is on GoodRx at the wrong strength. The profile prefill makes it worse (truncated "Metformin 500 mg tw"; it reads the form, not the memory list).
  Why it matters: Medicine cost is the top worry for uninsured users. They leave for GoodRx and never come back; "money saved" never counts.
  Fix: Match on the ingredient (strip strength/form), deep-link GoodRx and Cost Plus with drug and strength, show a price card per medicine (bars by pharmacy), "Save this price" logs a win. Prefill from one shared medicine list.
  Severity: Blocker
  Effort: M (L for in-app prices)

- Promise: Doctor, Medicine, Labs, Foundation
  User type: Rosa, Jean (and every Spanish- or Creole-first user in Miami)
  Where: Home, all hubs, triage, Cheaper, Labs (`src/lib/i18n.tsx` has 16 strings; `index.tsx`, `need/[id].tsx`, `triage.tsx`, `cheaper.tsx` never translate) (59–63)
  Problem: Choosing Español changes the tab bar and little else. Doors, 911 text, red flags, prices and errors are all English. The interview never asks language, and "I prefer Spanish" in free text did nothing.
  Why it matters: The app's core audience can't read the three journeys; safety text isn't in their language.
  Fix: Translate the three doors, three hubs, triage (all of it), Cheaper, Labs start and errors first (about 150 strings), with the plain-language writer. Ask language on screen 1 and store it in the profile.
  Severity: High
  Effort: M

- Promise: Doctor
  User type: Maria, 2 a.m. panic
  Where: Triage result, `tools/triage.tsx` (07, 08)
  Problem: "Best choice: Telehealth" has no button, and "Find care near me" has no telehealth option. Results are not time-aware (pharmacy clinic and CHC offered at 2 a.m.) and are text only.
  Why it matters: The one journey that works stops one step short of the win; at night the "also okay" options are closed.
  Fix: Add an action per result card (telehealth list with cash prices, urgent care open now, CHC finder, call script). Hide "closed now" options at night. Show the three prices as a bar chart with a spoken label.
  Severity: High
  Effort: S–M

- Promise: Labs
  User type: Maria, James (for his mother), Rosa
  Where: Labs hub and Start, `lib/needs.ts` (labs), `tools/nearby.tsx` (21–24)
  Problem: Labs Start opens the generic care list (labs 6th); no test or price anywhere; Quest/Labcorp links go to homepages; "which tests do I need" lives in Personal picks, last in "Also helps"; the interview has no "lab tests" goal.
  Why it matters: The promise says "low-cost blood tests" and delivers a map pin outside the app.
  Fix: A Labs start screen: tests for you (from profile and `insights.ts`) with typical cash price and a deep link to order that test; "Find a lab" goes straight to labs. Add "Get my lab tests" to interview goals.
  Severity: High
  Effort: M

- Promise: Foundation (powers all three)
  User type: everyone who fills in a profile, James most (he manages two people)
  Where: interview, Health memory, health form, household, people (`tools/interview.tsx`, `tools/memory.tsx`, `app/build.tsx`, `lib/profile.ts`, `lib/memory.ts`, `lib/household.ts`, `lib/people.ts`) (33–53)
  Problem: Five places, three "+ Add family" buttons, two medicine lists that don't sync, 17 questions / ~4 minutes, truncated and lost entries, no language or ZIP question. After all that, none of the three hubs changes.
  Why it matters: The profile is the user's top lever for personalization, and today it costs four minutes and visibly pays back only a greeting.
  Fix: One "About me" screen over one record (see section 4); 4 questions at first run, the rest asked inside the journeys; meds as rows. Render the existing (unused) `ForYou` component at the top of each hub.
  Severity: High
  Effort: L

- Promise: Doctor, Medicine, Labs
  User type: every profiled user
  Where: hubs `need/[id].tsx` (50, 56, 57); `src/components/for-you.tsx` (unused)
  Problem: Hubs never read the profile. No "no insurance: CHC" in Doctor, no saved meds with prices in Medicine, no A1C for a diabetic in Labs. A ready `ForYou` component is never rendered.
  Why it matters: People don't feel the app getting smarter for them, so they stop adding to it.
  Fix: Add a "For you" strip to each hub (max 3 items, each with a price or a next step).
  Severity: Medium
  Effort: S–M

- Promise: Doctor, Medicine, Labs
  User type: all
  Where: Siri/Shortcuts `src/lib/shortcuts.tsx`, widgets `src/widgets/widgets.ios.tsx`
  Problem: No shortcut or widget opens the three promises; they open chat (gated), snap (gated), pulse, walk test, emergency.
  Why it matters: Repeat users can't jump straight to "Where should I go?" or "my medicine prices".
  Fix: Add shortcuts and a widget for triage, Cheaper (with saved meds) and Labs; drop novelty ones from the default set.
  Severity: Medium
  Effort: S

- Promise: Extra (crowds out all three)
  User type: all, Dee most
  Where: tools grid `(home)/tools/index.tsx`, `lib/features.ts`; Medicine hub "Also helps" (13 items); orphaned hubs in `lib/needs.ts` (29–32, 14)
  Problem: 63 identical tiles, AI/sensor novelties above the promises, settings mixed in; Medicine hub lists bill tools before medicine tools; 5 hubs (`sick`, `care`, `bills`, `understand`, `storm`) exist but can't be opened; "understand" holds 29 tools.
  Why it matters: The app feels scattered; people pick the wrong tool or none.
  Fix: Apply the inventory table: ~22 visible tools under the three promises plus small Bills/Safety/Extras; cap "Also helps" at 5 per hub; delete `sick` (duplicate of Doctor) and move bill tools to a Bills section.
  Severity: Medium
  Effort: M

- Promise: Medicine
  User type: 2 a.m. panic, James
  Where: Medicine hub `lib/needs.ts`
  Problem: No "I ran out today" path; the right answer is in triage under the Doctor door.
  Why it matters: Running out of an inhaler or insulin at night is a real emergency-adjacent moment.
  Fix: Add "I ran out" to the Medicine hub top: pharmacist emergency supply (state rules, reviewed by clinical), 24-hour pharmacies near me, telehealth refill, and 911 signs.
  Severity: Medium
  Effort: S

- Promise: Doctor, Medicine, Labs
  User type: all (standing request)
  Where: triage, Cheaper, Labs (no AI needed); AI answers (not tested)
  Problem: Every observed win is a wall of text. The chart/flow renderer in `src/components/markdown.tsx` is only reachable through chat, which is gated, so no visual was seen on any journey.
  Why it matters: Prices and ranges are exactly where a picture creates "I get it".
  Fix: Use the same chart component directly in non-AI screens: price bars in triage results and the Cheaper price card, a range gauge for lab values. Each with a spoken label.
  Severity: Medium
  Effort: S–M

---

## The single change that would help most

Fix first run, then make each door end in a tappable win without the AI: a telehealth button on the triage result, a real price card in Cheaper, and a "tests for you, with prices, order here" screen for Labs. Everything else (profile, visuals, Spanish) makes those three wins better; without them, there's nothing to personalize.
