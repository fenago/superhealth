# Imagineer: emotional journeys, first 60 seconds, Disney moments, cohesion

Evidence: walkthrough.md and screens 01–68 (QA walk, iPhone 17 Pro Max, Miami), plus code: `src/components/first-run.tsx`, `scene.tsx`, `celebrate.tsx`, `markdown.tsx`, `src/lib/wins.ts`, `persona.ts`, `needs.ts`, `src/app/(home)/index.tsx`, `need/[id].tsx`, `tools/triage.tsx`, `tools/cheaper.tsx`.

The short version: the app has good pieces for magic. `wins.ts` already records money saved. `celebrate.tsx` already fires haptics and a banner. `markdown.tsx` already draws bar charts and step flows. Triage already has honest cost ranges for every kind of care. **None of these are joined to the three promises.** Not one of the three journeys ever calls `addWin`. Charts only appear inside an AI chat that sits behind a 2.6 GB download. The only "savings" screen is a tool where you type your own savings in by hand. The magic is built. It just isn't plugged into the story.

Feeling scale used below: 1 = scared/lost, 3 = neutral, 5 = relieved and confident.

---

## 1. Emotional journey maps

### 0. First launch (everyone)

| Step | What happens | Feeling | Mark |
|---|---|---|---|
| Opens the app, worried | Moving sky video, Home visible behind an invisible modal (01) | 2 | |
| Taps a door | Nothing happens. Taps again. Force-quits, relaunches 3 times (02) | **1** | **Valley (Blocker).** First impression: "broken." Most people delete the app here. |
| (If it worked) 5 welcome steps | Language, safety "I understand", turn on AI (2.6 GB), Apple Health, "Let's get to know you" (35–39) | 2–3 | **Valley.** 5 asks before one win. The AI and Health asks are about *our* setup, not their worry. |
| 17-question interview | ~4 minutes, 13 taps on an age stepper, overlap bug (40–43) | 2 | **Valley.** Long, and some answers get cut off ("Penicilli"). |
| "Thanks, Carmen! Here's where I'd start" (44) | A personal list | 4 | **Peak (real).** The best moment in the app today. But it suggests 5 tools and no labs, and it ends on "Talk to my AI helper", which is a dead end without the download. |

### Doctor (Maria, sore throat and fever, no insurance)

| Step | Screen | Feeling | Mark |
|---|---|---|---|
| Home, "See a doctor" (03) | Clear door that already promises "about what it costs" | 3 | Good promise. |
| Hub (04) | 911 / 988, intro, Start | 3 | Fine. |
| Red flags (05) | 12 scary items, "Yes, call 911" / "No" | 2 | Needed for safety, but a scared person reads a list of emergencies first. The "No" button gives no "Good, that's a relief" moment. |
| Pick "Cold, cough, sore throat" (06) | No auto-scroll, no selected state | 2 | **Valley.** "Did it work?" |
| Result (07) | "Best choice: Telehealth $30–$90", two more options, ER warning | **4** | **Missed peak.** This is the turn ("I know where to go and what it costs") but it reads like 4 grey cards of text. No visual of how much cheaper telehealth is than the ER ($30 vs $1,000+). No "this is common and usually gets better" reassurance. No haptic. |
| Next (08) | Call script, Find care near me, notetaker, summary | 3 | Good handoffs, but no "Start a video visit" button, even though telehealth is the best choice. |
| Find care near me → Apple Maps (09–11) | Leaves the app | 2 | **Break in the story.** The app hands the person to Maps and never sees them again. No "Did you go? How much did it cost?" to close the loop. |

Ends on: Apple Maps. Peak: 4 (text-only). End: 2.

### Medicine (atorvastatin 20 mg, albuterol inhaler)

| Step | Screen | Feeling | Mark |
|---|---|---|---|
| Home, "Pay for my medicines" (14) | Hub: Start, plus bill tools | 3 | Bill tools crowd it. |
| Start (15) | "Cheaper medicine", placeholder "atorvastatin 40 mg" | 3 | Hopeful. |
| Types "atorvastatin 20 mg" (16) | "Not found in the FDA database. Check the spelling." | **1** | **Deep valley.** The app blames the person for typing what it suggested. |
| Types "atorvastatin" (17) | "No generic found… look at assistance programs" | **1** | **Deep valley, and false.** It is the generic. A person now believes there is no cheap version. |
| GoodRx / Cost Plus (18, 19) | External websites, wrong strength, paid upsell | 2 | **Break in the story.** The win (a $0–$9 price) happens on someone else's website, and Super Health gets no credit. |
| After profile (50–52) | Prefilled "Metformin 500 mg tw" → not found | 1 | **Valley.** Personalization makes it *worse*. |

Ends on: GoodRx. Peak: none in the app. This is the promise with the biggest gap between how good the moment *could* be ("You just saved $42") and what happens.

### Labs (Carmen, type 2 diabetes)

| Step | Screen | Feeling | Mark |
|---|---|---|---|
| Home, "Get lab tests" (03) | Door promises "low-cost blood tests and what your results mean" | 3 | |
| Hub (21) | A paragraph, "Find a lab near you", Quest/Labcorp links | 3 | No price anywhere. No "which tests do I need?" |
| Start (22) | The general "Care near me" list; labs are the 6th item | 2 | **Valley.** "Didn't I already say labs?" |
| Apple Maps (23) | Quest/Labcorp pins, all "Closed till Mon" | 2 | **Break in the story.** |
| Quest link (24) | Marketing homepage, cookie wall | 1 | **Valley.** |
| "Read my lab results" (25, 26) | "Download 2.6 GB" and a choice between model sizes | **1** | **Dead end.** The second half of the promise ("what your results mean") is locked. |
| After profile (56) | Hub unchanged. No A1C or kidney test for a diabetic | 2 | **Missed peak.** Personal picks (55) *does* know "metformin lowers B12", but the Labs hub doesn't use it. |

Ends on: a cookie wall. Peak: none.

### Ongoing personalization (Carmen, after the interview)

| Moment | Feeling | Mark |
|---|---|---|
| "Good evening, Carmen" on Home (49) | 4 | Small peak. |
| Hubs look the same as before (50, 56, 57) | 2 | **Missed peak.** "I told it all that and nothing changed." |
| Personal picks (54, 55) | 4 | A real peak, but it's 3 taps deep in More/My health, and it opens with GLP-1 brand drugs for someone earning $25–40k, with no prices. |
| "Did I take it?" shows a whole sentence as a pill name (58) | 2 | Feels sloppy. Trust drops. |
| The app never says "I noticed…" | 3 | **Missed peak** (the brief's "I noticed you take metformin" moment doesn't exist). |

---

## 2. The first 60 seconds, redesigned

**Principle: one win before one ask. Every question comes right before the answer it improves, never in a form up front.**

Also: this removes the Blocker by design. No full-screen `Modal` at cold start.

### 0–5 s: "This is for me, in my language"
- The app opens straight on Home (no modal). The still picture shows at once, then the video fades in over it. Use one calm scene for the first launch.
- At the top, in place of "Good evening", there's a small welcome card:
  - **"Hi. We help you get care, medicine and lab tests you can afford."**
  - Three language chips in a row: **English · Español · Kreyòl**. The phone's language is already picked. One tap switches everything live.
- At the bottom is one quiet line that is always there: "We teach, we don't diagnose. Emergency? Call 911." This replaces the safety *gate* with safety that is always *visible*. The clinical-safety-reviewer and privacy-compliance should confirm this is acceptable. If a formal acknowledgment is still needed, ask for it on the result screen of the first journey, as one line with "OK".

### 5–10 s: "One question"
- "What's worrying you most right now?" and the same three doors, one per promise.
- Each door shows one honest proof line:
  - Doctor: "A video visit can cost $30–$90. The ER can cost $1,000+."
  - Medicine: "The same medicine can be $4 or $90."
  - Labs: "An A1C test can be about $30 if you order it yourself."
- Seeing a real number before tapping is the hook.

### 10–45 s: the first win (no account, no profile, no AI)
- **Doctor**: 1 tap "No emergency signs", 1 tap symptom, then the **Cost ladder** (Moment D1 below).
- **Medicine**: type a name. Strength and dosage form are cleaned up first. You see the **Price drop** (Moment M1).
- **Labs**: "Which test?" chips (A1C, cholesterol, kidney, thyroid, CBC, "not sure"), then the **Lab price card** (Moment L1).

### 45–60 s: the invitation, after the win
On the result screen, under the win, show one soft card, one question, with the reason built in:
- After Doctor: "Want this to fit you better next time? **How old are you?**" (number pad, not a stepper) "Some advice changes with age."
- After Medicine: "**Save this medicine** so we can check prices for you each month?" One tap. It's added to the profile *and* to "Did I take it?"
- After Labs: "Do you have diabetes, high blood pressure or high cholesterol? **We'll show the tests that matter for you.**"

Each answer adds a small chip into a "Your profile" ring on Home ("3 of 8 things known") with a soft fill animation and a `tick()` haptic. That way the profile is *earned* a little at a time, never presented as a 17-question form.

### Later, never in the first minute
- **AI download**: offer it after the second win, only on Wi-Fi, framed by benefit: "Want to ask anything, even offline? It needs 2.6 GB, like 2 movies. Download tonight on Wi-Fi?" Never put it behind the Home "Ask anything" box. See the cohesion section.
- **Apple Health**: offer it when it's useful (after a first blood pressure or steps question).
- **The full interview** stays as "Tell me more about you (4 min)" for people who like forms.

### Profile invitation rules (the "trust moment")
1. Ask one thing at a time, at the moment it pays off.
2. Every ask says why, in under 10 words.
3. Every answer *visibly changes the next screen* (see P1–P3).
4. "Stays on this phone" lock icon next to every ask.
5. One home for it: "What Super Health knows about me". Merge the 5 places from the walkthrough into one screen with an edit pencil on each fact (not delete-and-retype).

---

## 3. Signature Disney moments

Each covers: trigger, what they see, what they feel, senses, the visual, guardrails, and effort.

### D1. Doctor: "The Cost Ladder" (the turn: "I know where to go, about what it costs, and it's OK")
- **Trigger**: the triage result appears (`tools/triage.tsx`).
- **What they see**:
  - The top line, big: **"Telehealth is your best choice. About $30–$90."**
  - Under it, a short horizontal bar chart of the same `PLACES` data the screen already has: Ask a pharmacist (free), Telehealth ($30–90, highlighted), Pharmacy clinic ($80–150), Urgent care ($100–250), ER ($1,000+, greyed, labeled "only for emergencies").
  - The bars grow in from the left (300 ms) and the chosen one glows.
  - Then a reassurance line: "Most sore throats with fever get better in about a week. A clinician can check if you need medicine." It must be written and checked by clinical safety, per symptom.
- **Then one big button: "Start a video visit"**, linking to a low-cost telehealth option or a CHC. A secondary "Find care near me" stays.
- **Feeling**: "Oh. I don't need the ER. I can afford this." Relief.
- **Senses**: one `success()` haptic when the best choice lands. No confetti: this person may be sick.
- **Visual**: reuse the `Chart` bars from `markdown.tsx` as a standalone component (no AI needed). The accessibility label reads every range out loud.
- **Guardrails**: they are ranges, labeled "typical self-pay price". The ER bar never looks like "bad"; it says when to go. Reduce Motion means it appears static.
- **Effort**: S–M (the data exists, and the chart exists).

### D2. Doctor: "The loop closes" (the end)
- **Trigger**: the person comes back to the app within 3 days of a triage result.
- **What they see**: a card on Home: "How did it go with your sore throat? **Feeling better · Went to a visit · Still sick**". If they went: "What did it cost?" and a number pad. If it was less than urgent care's midpoint: "You chose well. That's about $120 less than urgent care" and `addWin` with savings.
- **Feeling**: "It remembered me. It cares how I am."
- **Effort**: M.

### M1. Medicine: "The Price Drop" (the turn: "You just saved $42")
- **Trigger**: the person enters a medicine and the strength is understood.
- **What they see**:
  - A **price card**: the medicine name, strength, 30 tablets.
  - Two bars: "Typical pharmacy cash price: about $X" (grey) and "With a discount card / Cost Plus: about $Y" (bright).
  - The gap between them counts up: **"You could save about $42 a month."**
  - Buttons: "Show this at the pharmacy" (opens the GoodRx/Cost Plus page *deep-linked to the right strength*), and "**I got it for $___**".
- **When they confirm the price paid**: `addWin('Atorvastatin for $9', { saved })`. A short, warm banner ("$42 saved. That's yours to keep.") with a `success()` haptic, and the savings counter on Home ticks up.
- **Feeling**: pride and relief. It's the single most "Disney" moment the app can have, because the money is real.
- **Data honesty**: the app has *no* price data today (`cheaper.tsx` only checks FDA and links out). Options:
  - (a) A bundled, dated table of ~100 common generics with published Cost Plus prices and typical retail cash prices, sourced and dated ("Prices checked Dec 2026").
  - (b) Only show the savings the person confirms.
  - Start with (b) plus (a) for the top 30. Never invent a number. If there's no data: "We don't have a price for this one yet. Here's how to check in 1 minute."
- **Must fix first**: the lookup parsing ("20 mg", "inhaler") and the false "no generic" message. The magic can't sit on a lie.
- **Effort**: M for (b) plus 30 drugs; L for a live price source.

### L1. Labs: "The Lab Price Card" (the turn: "This lab does it for $29, 2 miles away")
- **Trigger**: the person taps a test chip (A1C, lipid panel, kidney (CMP), CBC, TSH, vitamin D, B12), or the app suggests one from their profile.
- **What they see**:
  - "**A1C test: about $29–$49** if you order it yourself. No doctor visit needed."
  - Bars by route: CHC sliding scale, Quest/Labcorp self-order, typical hospital bill (greyed).
  - Then "**Nearest lab: 1.8 mi**", using the existing nearby search, but in the app with distance, and "Order this test" deep-linked to the *test page* on Quest or Labcorp (not the homepage).
  - A 3-step `flow`: Order online → Walk in, no appointment for most → Results in 1–3 days → "Snap them and we'll explain".
- **Feeling**: "I can do this myself, this week, for less than I thought."
- **Data**: a bundled, dated price table for ~10 common tests from the labs' public self-pay prices. It's small and honest.
- **Effort**: M.

### L2. Labs: "Your value sits here" (the second turn: what my result means)
- **Trigger**: the person enters or snaps a result. **Manual entry must work without AI**: pick the test and type the number.
- **What they see**: a horizontal **range gauge** with colored bands (for A1C: below 5.7 / 5.7–6.4 / 6.5+). A dot slides to their value (e.g. 6.8) and stops. One plain sentence: "6.8 is in the diabetes range. Many people bring this down with medicine, food and walking. Bring this to your next visit." It also shows their last value if there is one: "Down from 7.4. That's progress." In that case use `addWin` and gentle celebration.
- **Feeling**: "I understand my own body." If the value improved: pride.
- **Guardrails**: no diagnosis words beyond the standard range labels. Clinical-safety reviews each test's copy. Critical values point to calling the doctor today.
- **Visual**: new `range` block (see section 3c).
- **Effort**: M.

### 3b. Ongoing personalization moments

**P1. "I noticed…" (the app learns out loud)**
- **Trigger**: a medicine typed into Cheaper medicine, snapped by pill scan, mentioned in chat, or found in a lab photo, that isn't in the profile.
- **What they see**: a small card slides up: "**I noticed you take metformin.** Add it to your list? I'll check its price each month and remind you about B12 tests." **Add** / **Not now** / **Never ask about this**.
- **Feeling**: "It's paying attention to me, and it asked first."
- **Rules**: never silent, and always undoable from the one profile screen.
- **Effort**: S for meds typed in Cheaper medicine (the input exists); M for chat and photos.

**P2. "Made for you" hubs (the profile visibly changes the three rooms)**
Add one card at the top of each hub, above Start, labeled with a small "For you" tag and a "because…" line:
- **Doctor**: "No insurance? A community health center near you can be your regular doctor for $20–$50 a visit." (because: no insurance, no regular doctor)
- **Medicine**: "Your 2 medicines" as rows, each with a price chip and "Check price".
- **Labs**: "Tests for people with diabetes: A1C every 3–6 months, kidney check yearly, B12 (metformin can lower it)", each with a price chip and "Order".

Small reveal: the "For you" card fades in 150 ms after the hub, so the person notices it's new.
- **Effort**: M (data from `profile.ts` and `memory.ts`, plus the price tables from M1 and L1).

**P3. Savings to date ("Look what you've done")**
- **Where**: Home, under the three doors, once there's at least one saved win: "**You've saved $186 this year** with Super Health" with a tiny bar per month. Tap it to open the existing `tools/wins.tsx`.
- **Monthly**: on the 1st, "In November you saved $42 on medicine and $60 by choosing telehealth." The `week.tsx` and `wrapped.tsx` pieces already exist.
- **Feeling**: cumulative pride. This is the "end on a high note" that makes people come back.
- **Rule**: only confirmed, person-entered savings count. Never estimated.
- **Effort**: S (`totalSaved` exists; the missing part is calling `addWin` from M1, D2 and L1).

**P4. "Since last time"**
- Returning to the Labs hub after entering an A1C: "Your A1C: 7.4 → 6.8" as a mini sparkline.
- Returning to Medicine: "Refill due in 5 days. Same pharmacy, $9."
- **Effort**: M.

### 3c. Visuals in answers (AI and non-AI)

**Big lesson: don't keep charts inside AI only.** Three of the best visual moments (D1, M1, L1) need no AI at all. Make the `Chart` and `Flow` renderers from `markdown.tsx` into standalone components (`<CostBars>`, `<StepFlow>`). Use them in triage, cheaper medicine and labs, and the chat uses the same ones. One visual language everywhere.

| Where | Visual | Block | Why it clicks |
|---|---|---|---|
| Triage result (Doctor) | Cost ladder: free → $30–90 → $80–150 → $100–250 → $1,000+ | `chart` (exists) | Seeing the ER bar 10x longer than telehealth is instant relief. |
| "Should I go to urgent care or telehealth?" (chat) | Where-to-go flow: "Trouble breathing? → 911. Fever over 3 days? → urgent care. Else → telehealth" | `flow` with branches → propose a **`decide`** block (yes/no tree) | A decision is a tree, not a list. |
| Medicine price (tool and chat) | Before/after bars with the savings number | `chart`, plus a new **`compare`** card (2 prices, a big difference, a source and date) | "You save $42" needs a hero number, not just bars. |
| Lab result (tool and chat) | Range gauge with colored bands and "you are here" | New **`range`** block: `{"test":"A1C","unit":"%","value":6.8,"bands":[[0,5.7,"Normal"],[5.7,6.5,"Prediabetes"],[6.5,14,"Diabetes"]]}` | This is the single most-requested "wow, I get it". |
| Lab price (tool and chat) | Price bars by route (CHC, self-order, hospital) | `chart` | |
| "How do I order my own lab test?" | 4-step flow | `flow` (exists) | |
| Value over time (A1C, BP) | A small line with dates | New **`trend`** block | "Down from 7.4" made visible. |
| Appointment prep, bill appeal | Timeline ("today, in 3 days, in 30 days") | New **`timeline`** block | Turns a scary process into a plan. |

For `persona.ts` FORMAT: change "Use charts and diagrams only when they help" to a firm rule. "**Always** add a `chart` when you mention 2 or more prices or numbers. **Always** add a `flow` for 3 or more steps. **Always** add a `range` when you talk about a test result." Keep "casual chat: no visuals." Every block gets a spoken accessibility label (the brief requires it).

---

## 4. Cohesion critique: does it feel like one place?

**No.** It feels like a beautiful lobby with three doors that lead to three different buildings, and two of them have their exits onto someone else's street.

### What breaks it (most to least)

1. **The story leaves the app at the moment of the win.**
   - Doctor ends in Apple Maps. Medicine ends on GoodRx. Labs ends on Quest's homepage.
   - The "turn" (worry → relief) happens somewhere Super Health can't see, so it can't celebrate, remember or build on it.
   - This is the biggest cohesion problem. The app has no ending, so it can't have a peak-end.
2. **The AI wall.** "Ask anything" on Home, the Chat tab, Read my lab results and pill scan all land on the same "Download 2.6 GB" card (25–28). The friendliest-looking entry points are the most broken, so the app feels like two apps: a working one and a locked one.
3. **Every room has a different wallpaper on purpose.**
   - `scene.tsx` says "Each kind of page gets its own place, so the app never feels like one wallpaper." Sunset for money, waves for care, forest for meds, rain for body, night for AI.
   - It's lovely, but it tells the brain "you've gone somewhere else" on every tap.
   - It also forces the always-dark look (67, 68): white text needs dark video, so a low-vision user in sunlight can't get a light mode.
4. **Three voices.**
   - The hubs speak a warm guide's voice ("take a photo and we'll explain").
   - The medicine tool speaks a database voice ("Not found in the FDA database").
   - The tools list speaks a feature-catalogue voice ("63 free ways to help", "Try this", "New: AI plus your phone's sensors").
   - Celebrations speak a party voice (emoji confetti 🎉🎊💪), which is wrong for someone who just learned their A1C is high.
5. **The profile is five places with three "+ Add family" buttons**, and it barely changes the three rooms.
6. **Hubs have different shapes.** Doctor has 911/988 at the top. Medicine has bill tools mixed in. Labs has a "Start" that opens a general list. "Also helps" lists vary from 1 to 8 items.

### One system to unify it: "The Path"

**One story structure, the same in every promise.** Every journey is three beats, using the same components:
1. **Ask**: one question per screen, big tap targets, a selected state, then auto-advance.
2. **Answer Card**: the turn. Always the same shape:
   - a hero line ("Telehealth. About $30–$90." / "About $9 a month." / "About $29.")
   - one visual (cost bars, price drop, range gauge)
   - one reassurance line
   - "Prices checked Dec 2026"
3. **Next Step**: one big button that does the thing (start visit, show coupon, order test), a quiet "Back home", and later a check-in that closes the loop and records the win.

**One visual language:**
- One place: a single calm scene per time of day across the whole app, not per section. The promises are told apart by **color + icon**, not by wallpaper:
  - Doctor: teal, stethoscope
  - Medicine: green, pill
  - Labs: violet, test tube
- That accent shows on the Home door, the hub header, the Answer Card edge, the chart's highlighted bar and the win banner. You always know which story you're in.
- Offer a **calm light mode**: soft paper tones, no video. Make it the default when Reduce Transparency or larger text is on.
- Charts use the same component inside and outside chat.

**One voice: "a calm friend who knows the system."**
- Short sentences, always "about $X", always a next step.
- Never blame ("Check the spelling" → "I couldn't find that. Try just the name, like 'atorvastatin'").
- Tools are named by what they do for the person, never by tech ("AI", "sensors", "Gemma").

**One way to celebrate:**
- Replace emoji confetti with a **"relief glow"**: the Answer Card's accent edge brightens once, plus a `success()` haptic, plus a warm line.
- Save confetti for money milestones the person chose to log ($100 saved this year).
- Never celebrate in triage beyond a calm "You're doing the right thing."

**One home for "you":** "What Super Health knows about me" is the only profile place. Everything learned shows up there with its source ("from your medicine search", "from chat") and an edit pencil.

---

## 5. Findings (team-brief format)

- Promise: Foundation
  User type: everyone, first launch
  Where: `src/components/first-run.tsx` (fullScreen Modal over ExpoVideo scene)
  Problem: Fresh install freezes; the welcome modal is invisible and eats every touch. Even when it works, it asks 5 things (incl. a 2.6 GB AI download) before any win.
  Why it matters: no first impression survives "this app is frozen"; the second-best case is "this app wants things from me".
  Fix: no modal at cold start. Inline welcome card on Home with language chips and an always-visible safety line; ask profile and AI questions only after a first win (section 2).
  Severity: Blocker
  Effort: M

- Promise: Medicine
  User type: Maria, Carmen
  Where: `src/app/(home)/tools/cheaper.tsx`
  Problem: No in-app price and no savings moment. Lookup fails on normal input and wrongly says atorvastatin has no generic. The win happens on GoodRx.
  Why it matters: the promise with the clearest possible peak ("you saved $42") has a valley instead.
  Fix: fix parsing and the generic check; add Price Drop card (M1) with confirmed-savings `addWin`; deep-link strength.
  Severity: High
  Effort: M

- Promise: Doctor
  User type: Maria, 2 a.m. panic
  Where: `src/app/(home)/tools/triage.tsx` result
  Problem: The turn is text cards; no visual cost comparison; no direct "start a video visit"; no follow-up.
  Why it matters: relief is there but not felt; the journey ends in Apple Maps.
  Fix: Cost Ladder (D1) and loop-close check-in (D2).
  Severity: Medium
  Effort: S–M

- Promise: Labs
  User type: Carmen, James
  Where: `src/lib/needs.ts` (labs → start: 'nearby'), `need/[id].tsx`, `tools/lab-photo.tsx`
  Problem: No test prices, no "which test", Start opens the generic care list, results reading is AI-gated.
  Why it matters: neither half of the Labs promise is kept in the app.
  Fix: Lab Price Card (L1), manual-entry Range Gauge (L2), Start goes to the test picker.
  Severity: High
  Effort: M

- Promise: Foundation (affects all three)
  User type: everyone
  Where: Home "Or ask anything", Chat tab, lab reader, pill scan
  Problem: All land on a 2.6 GB download card.
  Why it matters: the friendliest door is a wall; splits the app into "working" and "locked".
  Fix: until the AI is ready, "Ask anything" routes keywords to the three Paths (e.g. "A1C cost" → L1) and offers the download only as an optional upgrade after a win, on Wi-Fi.
  Severity: High
  Effort: M

- Promise: Foundation (profile)
  User type: Carmen, James
  Where: `need/[id].tsx` hubs; profile split across `profile.ts`, `persona.ts`, `memory.ts`, interview, Build my list
  Problem: The profile changes the greeting only; the three hubs ignore it. Five places to edit it.
  Why it matters: people feel filling it in was wasted.
  Fix: "For you" card per hub (P2); "I noticed…" (P1); merge into one profile screen.
  Severity: Medium
  Effort: M

- Promise: Foundation (cohesion)
  User type: everyone, especially Dee (low vision)
  Where: `src/components/scene.tsx` BY_GROUP
  Problem: A different video world per section, always dark.
  Why it matters: every tap feels like leaving; no light mode for low vision in sunlight.
  Fix: one scene per time of day across the app; promise identity via accent color and icon; calm light mode.
  Severity: Medium
  Effort: S (scene) / M (light mode)

- Promise: Foundation
  User type: everyone
  Where: `src/components/celebrate.tsx`, `src/lib/wins.ts`
  Problem: Win and savings infra exists but none of the three journeys calls `addWin`; confetti is emoji party style.
  Why it matters: wins aren't remembered, so there's no "you've saved $186 this year".
  Fix: call `addWin` from M1, D2 and L2; add a calmer "relief glow" variant; savings line on Home (P3).
  Severity: Medium
  Effort: S

- Promise: Extra (AI visuals)
  User type: everyone
  Where: `src/lib/persona.ts` FORMAT, `src/components/markdown.tsx`
  Problem: Charts are optional ("only when they help") and only inside chat.
  Why it matters: walls of text; visuals don't exist where there's no AI.
  Fix: make visuals mandatory for prices, steps and results; extract `<CostBars>`/`<StepFlow>`; add `range`, `compare`, `decide`, `trend`, `timeline` blocks (architect).
  Severity: Medium
  Effort: M

---

## 6. Ranked Disney moments to build

| # | Promise | Moment | What they see | Feeling | How to build (rough) | Effort |
|---|---|---|---|---|---|---|
| **1** | Doctor | **Cost Ladder** on the triage result | "Telehealth. About $30–$90." Then bars from free to ER $1,000+, the best one glowing. Reassurance line. "Start a video visit" button | Relief: "I don't need the ER, I can afford this" | Extract `Chart` from `markdown.tsx` into `<CostBars>`; feed the triage `PLACES` costs (parse low/high); `success()` haptic; clinical-safety copy per symptom; telehealth/CHC link | **S–M** |
| **2** | Foundation (all) | **Win-first welcome** (and the Blocker fix) | Home at once, a welcome card with 3 language chips, honest price hints on each door, a safety line always visible. Profile questions only after the first win, one at a time, each with a "why" | "This is for me, and it already helped" | Remove the cold-start `Modal`; inline card in `(home)/index.tsx`; move AI and Health asks to after a win; a one-question "invite" card component reused by all 3 Paths | **M** |
| **3** | Medicine | **Price Drop and savings counter** | Before/after price bars, "Save about $42 a month", "I got it for $__", then a warm banner and Home "You've saved $186 this year" | Pride, relief | Fix lookup parsing and the generic check; small dated price table (top 30 generics); `addWin({saved})` on confirmation; savings line on Home from `totalSaved` | **M** |
| 4 | Labs | **Lab Price Card** | Test chips, then "A1C: about $29–$49, no doctor needed", bars by route, the nearest lab in-app, a deep link to order, a 4-step flow | "I can do this myself this week" | Dated price table (~10 tests); Labs Start goes to the test picker; reuse `<CostBars>` and `<StepFlow>`; deep links per test | M |
| 5 | Labs | **"Your value sits here"** range gauge | Colored bands, a dot slides to 6.8, one plain sentence, "Down from 7.4" if there's history | "I understand my own body" | New `<RangeGauge>` (also a `range` chat block); manual entry without AI; per-test copy from clinical safety; `addWin` on improvement | M |
| 6 | All | **"For you" card** in each hub | Doctor: CHC nudge for no insurance. Medicine: "Your 2 medicines" with price chips. Labs: "Tests for people with diabetes" with prices | "It remembered me, and the app changed" | Read `profile.ts`/`memory.ts` in `need/[id].tsx`; "because…" line; fade-in | M |
| 7 | All | **"I noticed…"** | "I noticed you take metformin. Add it? I'll watch its price and remind you about B12." | "It's paying attention, and it asked first" | Hook on Cheaper medicine input first, then pill scan and chat summaries (`memory.ts`, `graph.ts`); add / not now / never | S → M |
| 8 | Doctor | **Loop closes** | "How did it go?" card, then "What did it cost?", then "You chose well: about $120 less than urgent care" | Cared for, proud | Store the last triage result and its timestamp; Home card in 1–3 days; `addWin` | M |
| 9 | Extra (AI) | **Visuals by default** in answers | Every price answer has bars, every process a flow, every result a range gauge | "Wow, I get it" | `persona.ts` FORMAT rule change; new `range`, `compare`, `decide`, `trend`, `timeline` blocks (architect), each with a spoken label | M |
| 10 | Foundation | **One house** | Same calm scene everywhere; promise colors teal/green/violet on doors, hubs, cards and win banners; calm light mode | "One place I know my way around" | `scene.tsx`: drop BY_GROUP, time of day only; accent tokens in `constants/theme`; light theme | S / M |
| 11 | All | **Relief glow** replaces party confetti on journeys | The accent edge brightens once, a haptic, a warm line; confetti only for logged money milestones | Calm pride | New `celebrate` variant in `celebrate.tsx`; respects Reduce Motion | S |
| 12 | All | **Monthly savings story** | "In November you saved $42 on medicine and $60 on care" with small bars | Lasting pride, a reason to return | Reuse `week.tsx`/`wrapped.tsx`, from real `addWin` data only | S |

### Top 3 buildable soon
1. **Cost Ladder** (Doctor). The data and the chart both exist. This is the fastest way to turn the one working win into a *felt* peak.
2. **Win-first welcome**. It fixes the Blocker as a side effect and sets the whole emotional arc.
3. **Price Drop and savings counter** (Medicine). This one needs the lookup bugs fixed first. Start with confirmed savings only plus 30 dated prices, so it is honest from day one.

### Guardrails for all of these
- **Speed and safety**
  - Under 1 second to see.
  - Reduce Motion means static.
  - Nothing playful on triage or emergency paths.
- **Honest numbers**
  - Every price is a dated range with a source.
  - Savings count only when the person confirms them.
- **Accessibility and language**
  - Every visual has a spoken label.
  - All three languages ship together. Spanish is barely translated today, so these moments need Spanish and Kreyòl copy from the plain-language writer *before* they ship.
