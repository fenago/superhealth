# Super Health: simulator walkthrough (QA tester)

- Device: iPhone 17 Pro Max simulator, iOS 26.1 (UDID 58EE75D2-2C30-47A8-8D0C-1DB4200CB019)
- Build: com.drlee.superhealth 1.0.0 (1), from /private/tmp/claude-501/s/184094410195/scratchpad/simbuild/SuperHealth.app
- Location: set to Miami (25.7617, -80.1918). Not signed in. AI model not downloaded (needs 2.6 GB; I had no permission to download).
- Screenshots: screens/ (68 files, NN-journey-step.jpg)
- At the end: content size reset to `large`, appearance reset to `light`, language reset to English.

Tap counts start at Home. A tap that the app swallowed and I had to repeat counts as 2.

---

## 1. Onboarding

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 01-onboarding-firstlaunch.jpg | Fresh install, launched | Home behind a video background. No onboarding visible. **No tap or swipe does anything.** HOME button and OS work. | 0 | No: app looks frozen | **BLOCKER.** The FirstRun full-screen `Modal` seems to be presented invisibly at cold start and swallows every touch. Console: "Unbalanced calls to begin/end appearance transitions for ExpoRootViewController", alongside ExpoVideo AVPlayerViewController (moving background). |
| 2 | 02-onboarding-relaunch.jpg | Force-quit and relaunched (3 tries) | Same frozen state | 0 | No | Same. A real new user would likely delete the app. |
| 3 | (none) | Workaround: wrote `hsl-ack-first-run-v1 = 1` into the app's SQLite kv table (simulator data only) and relaunched | App works | n/a | n/a | Confirms the cause is the FirstRun modal |
| 4 | 35-39 (see Profile) | More > "See the welcome screens again" | The 5 onboarding steps render correctly: language, safety "I understand", AI helper (Turn on/Later), Apple Health (Connect/Not now), "Let's get to know you" | 5 | Yes | Only reachable after the workaround |

## 2. Home

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 03-home-top.jpg | Opened Home | "Good evening", one question, 3 doors (See a doctor / Pay for my medicines / Get lab tests), "Or ask anything" plus mic, evening "Check in" card, "Turn on your AI helper 0/6", "Everything else", "Emergency? Call 911". Fits one screen. | 0 | Yes, very clear | Home tab doesn't pop its stack to root when you come back from another tab; needs a 2nd tap |

## 3. Doctor (adult, sore throat and fever 2 days, no insurance)

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 04-doctor-hub.jpg | Tapped See a doctor | Call 911 / Crisis 988, intro, START HERE "Where to go now" Start | 1 | Yes | none |
| 2 | 05-doctor-triage-redflags.jpg | Start | 12 red flags, "Yes, call 911" / "No" | 2 | Yes | none |
| 3 | 06-doctor-triage-picked-cold.jpg | No, then picked "Cold, cough, sore throat or flu" | Choice list | 4 | Partly | No auto-scroll after No or after choosing; No shows no selected state. Never asked age, how long, fever, or insurance. |
| 4 | 07-doctor-triage-result-win.jpg | Scrolled | **Best: Telehealth $30–$90. Also okay: Pharmacy clinic $80–$150; Ask a pharmacist, free. "Go to the ER instead if…"** | 4 + scroll | Yes | Text cards only, no chart or visual price comparison |
| 5 | 08-doctor-triage-bottom-next.jpg | Scrolled | Call-script button, price disclaimer, 988/Poison, What's next (Find care near me, Visit notetaker, One-page summary) | 4 | Yes | none |
| 6 | 09-doctor-care-near-me.jpg | Find care near me | 7 types: pharmacies, urgent care, CHCs, free clinics, dentists, labs, ERs | 5 | Yes | Each one leaves the app |
| 7 | 10/11-doctor-urgentcare-maps*.jpg | Urgent care | Apple Maps opens; location prompt plus Maps promo, then real Miami urgent cares | 6 | Yes | Leaves the app. No prices or hours from Super Health. |
| 8 | 12-doctor-hub-also-helps.jpg | Back to hub, scrolled | 8 "also helps" tools, "When to call 911", 3 Learn links | n/a | n/a | Long |
| 9 | 13-doctor-also-callscripts.jpg | What to say on the phone | Call scripts | n/a | Yes | none |

**Win?** Yes. A clear "go to telehealth, about $30–$90" in **4 taps plus a scroll** from Home. No telehealth booking link was shown inside the result.

## 4. Medicine (atorvastatin 20 mg, albuterol inhaler)

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 14-medicine-hub.jpg | Pay for my medicines | START HERE "Pay less for your medicine"; also helps (bill tools, coverage, Did I take it?, Pharmacy arrival tip, Scan a medicine box) | 1 | Yes | No 911 on this hub (fine), but bill tools crowd out medicine tools |
| 2 | 15-medicine-start.jpg | Start | "Cheaper medicine" text box, placeholder suggests "atorvastatin 40 mg" | 2 | Yes | none |
| 3 | 16-medicine-atorvastatin20-notfound.jpg | Typed "atorvastatin 20 mg", Find cheaper options (needed 2 taps with keyboard up) | **"Not found in the FDA database. Check the spelling."** | 4 | No | **BUG:** fails on the exact format the placeholder suggests. |
| 4 | 17-medicine-atorvastatin-nogeneric.jpg | Typed "atorvastatin" | **"No generic found for atorvastatin calcium. Look at assistance programs below."** | 6 | No | **BUG, wrong and misleading:** atorvastatin *is* the generic. |
| 5 | 18-medicine-costplus.jpg | Cost Plus Drugs | In-app browser on the generic costplusdrugs.com medications page | 7 | No | Not deep-linked to the drug |
| 6 | 19-medicine-goodrx.jpg | GoodRx prices | GoodRx atorvastatin page with prices ($0.00 Walgreens / $9 CVS "with Companion" paid upsell) | 7 | Partly | Defaults to 40 mg, not 20 mg; paid upsell |
| 7 | 20-medicine-albuterol-notfound.jpg | "albuterol inhaler" | "Not found in the FDA database" | n/a | No | **BUG:** dosage forms break the lookup |

**Win?** **No in-app win.** A real price appears only on GoodRx's site, in **about 5–7 taps**, at the wrong strength, after the app told me something false about the drug.

## 5. Labs

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 21-labs-hub.jpg | Get lab tests | Intro, START HERE "Find a lab near you", Order your own test (Quest, Labcorp OnDemand), also helps "Read my lab results" | 1 | Yes | No prices for any test anywhere |
| 2 | 22-labs-start-care-list.jpg | Start | Opens the generic "Care near me" list; labs are the 6th item | 2 | Partly | Start should go straight to labs |
| 3 | 23-labs-maps.jpg | Lab test centers | Apple Maps "Quest Diagnostics OR Labcorp": real Miami locations (all "Closed till Mon") | 3 | Yes | Leaves the app, no prices |
| 4 | 24-labs-quest.jpg | Quest link | questhealth.com homepage with sales banner and cookie wall (not accepted) | 2 | No | Not deep-linked to a test (e.g. A1C); marketing first |
| 5 | 25-labs-reader-ai-gated.jpg | Read my lab results | "Set up the on-device AI, Download (2.6 GB)" | 2 | No | Dead end without the AI download |
| 6 | 26-labs-ai-settings.jpg | Pick a different size | E2B 2.6 GB / E4B 3.7 GB / your own Google AI key | 3 | n/a | Not a choice a typical user can make |

**Win?** **Partial.** Lab *places* in **3 taps** (outside the app, no prices). No test prices and no "which tests do I need" in the Labs hub. Results explainer blocked by the 2.6 GB download.

## 6. Chat

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 27-chat-tab-gated.jpg | Chat tab | Only the "Download (2.6 GB)" card | 1 | No | **Dead end** without the download |
| 2 | 28-home-askanything-gated.jpg | Home "Or ask anything" | Same gate | 1 | No | The main Home input leads to a 2.6 GB download |

Not tested: "How much does an A1C blood test cost without insurance?" and "My sore throat: urgent care or telehealth, and what does each cost?". No charts, flows, timing or errors could be observed (no download permission).

## 7. Tools list

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 29-tools-top.jpg | Everything else Super Health can do | "63 free ways to help", search, START HERE get-to-know-you card, then "New: AI plus your phone's sensors" | 1 | Partly | AI and sensor novelties come before the three promises |
| 2 | 30-tools-see-a-doctor.jpg | Scrolled | "See a doctor" group | 1 | Yes | none |
| 3 | 31-tools-understand-my-health.jpg | Scrolled | "Understand my health" is mostly AI meta-features (Magic Snap, room-checking AI, Deep memory…) | 1 | No | Grouping doesn't match the label |
| 4 | 32-tools-bottom.jpg | Scrolled to end | Talk instead of type, Face ID, History, AI setup, Moving backgrounds | 1 | n/a | Settings mixed with tools |

Feel: a long 2-column grid of 63 cards that all say "Try this". It sprawls, and many cards are AI-gated.

## 8. Profile (58-year-old woman, type 2 diabetes, metformin 500 mg twice daily, lisinopril 10 mg, penicillin allergy, no insurance, Spanish speaker, Miami)

### Where the profile lives: 5 separate places

1. **Onboarding step 5** "Let's get to know you" launches the interview (35–39).
2. **Get-to-know-you interview**, 17 questions (More > "Answer the get-to-know-you questions", or Tools START HERE).
3. **Health memory**, "What I know about Carmen" (More > "What Super Health knows about me"): facts by category, each with an X to delete, a "Tell me something new" box with category chips, "+ Add family", "Profile 75% complete".
4. **"From the health form"** card inside Health memory, plus the **My health tab "Build my list"** form: age, sex, checkboxes, allergies, meds, its own "+ Add family".
5. **Personal picks** (More, or My health > See personal picks): output built from the above.

There is also a separate **household** record (state, size, income) behind the scenes, and "+ Add family" appears in 3 places.

| # | screenshot file | what I did | what I saw | taps so far | next step obvious? | problems |
|---|---|---|---|---|---|---|
| 1 | 33-profile-more-top.jpg | More tab | Account, Plus, Language, Simple mode, Moving backgrounds | 1 | Yes | Personal-info entries are below the fold |
| 2 | 34-profile-more-aboutme-entries.jpg | Scrolled | What Super Health knows about me, Answer the get-to-know-you questions, See the welcome screens again, Personal picks, AI personality… | 1 | Partly | 3+ overlapping entries for "about me" |
| 3 | 35–39-profile-onboarding-*.jpg | See the welcome screens again; Later / Not now / Let's go | 5 steps, then the interview | ~6 | Yes | none |
| 4 | 40-profile-interview-age-stepper.jpg | Q2 age | Stepper, default 45 | +13 | Yes | **13 taps to reach 58**; no typing, no press-and-hold |
| 5 | 41-profile-interview-q4-anyofthese.jpg | Q4 "Any of these?" | Pregnant, kids, caregiver, Black or African-American | | Yes | No Hispanic/Latina option, but there is a Black option. Inconsistent for a Miami audience. |
| 6 | (no shot) | Q5–Q9 | No insurance; No regular doctor (Next needed 2 taps); household 1; $25–40k; state FL prefilled | | Yes | none |
| 7 | (no shot) | Q10 worries | Picked "My medicine costs too much" | | Yes | none |
| 8 | 42-profile-interview-q11-conditions-overlap.jpg | Q11 conditions: picked diabetes, typed "Type 2 diabetes. Allergic to penicillin." | Tiles run under the fixed Next button. **"Anything else?" label overlaps the Back / Skip links.** | | Partly | **Layout bug:** overlap of the free-text label with Back/Skip; last tile row hidden behind Next |
| 9 | (no shot) | Q12 meds: typed "metformin 500 mg twice daily, lisinopril 10 mg" | Text field | | Yes | See truncation bug below |
| 10 | (no shot) | Q13 allergies: typed "penicillin" | Text field | | Yes | Saved as "Penicilli" |
| 11 | (no shot) | Q14 family, Q15 habits | Skipped (no selection), Next | | Yes | none |
| 12 | 43-profile-interview-q16-goals-no-labs-option.jpg | Q16 goals: blood sugar, afford medicine, find a doctor I can afford | 10 goals | | Yes | **No "get my lab tests" goal**, though labs is one of the three promises |
| 13 | (no shot) | Q17 own words: "Affordable diabetes checkups and labs. I prefer Spanish." | Finish | | Yes | No language question in the interview; "I prefer Spanish" did nothing |
| 14 | 44-profile-interview-done-suggestions.jpg | Finish | "Thanks, Carmen! Here's where I'd start": coverage, care near me, pay less for medicine, never run out, where to go now. Then Talk to my AI helper / Go to Today / See everything I know | | Yes | Good moment. No lab suggestion despite diabetes. |
| 15 | 45-profile-health-memory-top.jpg | See everything I know | "What I know about Carmen", Me / + Add family, Profile 75% (missing: lab results, family history), Tell me something new | | Yes | none |
| 16 | 47-profile-health-memory-middle.jpg, 46-…-bottom-truncated.jpg | Scrolled | Conditions, Goals, Insurance, Money, Doctors cards, each fact with X. "From the health form": **"Medicines: Metformin 500 mg tw", "Allergies: Penicilli"**; lisinopril missing | | Yes | **BUG: truncated / lost data** (see bugs) |
| 17 | 48-profile-memory-added-med-editable.jpg | Picked "Medicines and supplements", typed both meds, Save | New "Medicines and supplements" card appears; deletable with X | | Yes | Editing works. Facts can be deleted but not edited in place. |
| 18 | 53-profile-myhealth-buildmylist.jpg | My health tab | "Build my list": Age 58, Female, "I have no health insurance" ticked; allergy field shows "Penicilli" | | Yes | A 4th profile form with overlapping fields |
| 19 | 54/55-profile-personal-picks-*.jpg | See personal picks | Real personalization: GLP-1s and SGLT2 "because of your blood sugar"; gum care; BP check; cholesterol; Lp(a); **"Vitamin D, B12, ferritin… Metformin lowers B12"** | | Yes | Good use of the profile, but **no prices**, and it opens with brand-name drugs (GLP-1s, Jardiance) for someone earning $25–40k without insurance |

**Time to fill:** **about 4 minutes (244 s)** from "Let's go" to the "Thanks, Carmen" screen, for 17 questions, typing by simulator (a person would take longer). Adding the medicines again in Health memory took about 30 s more.

**What it asks:** name, age, sex, "any of these", payment/insurance, regular doctor, household size, income, state, money worries, conditions plus free text, medicines, allergies, family history, habits, goals, own words. **Never asks** preferred language or city/ZIP.

### What visibly changed after the profile

| Place | Before | After | screenshot |
|---|---|---|---|
| Home | "Good evening", AI helper 0/6 | "Good evening, **Carmen**", AI helper **2/6**. Nothing else changes: same 3 doors, no "for you" cards | 49-profile-home-after.jpg |
| Doctor hub | as before | **Unchanged** (no "no insurance, try a CHC" nudge) | 57-profile-doctor-hub-after-unchanged.jpg |
| Medicine hub | as before | **Hub unchanged.** Start screen is now **prefilled with "Metformin 500 mg tw"**, which returns "Not found in the FDA database". Lisinopril is missing. | 50, 51, 52 |
| Labs hub | as before | **Unchanged.** No A1C or kidney test suggestion for a diabetic. | 56-profile-labs-hub-after-unchanged.jpg |
| Personal picks | (generic) | Personalized (B12 because of metformin, diabetes drugs) | 54, 55 |
| "Did I take it?" | n/a | Shows buttons "I took Metformin 500 mg tw" and "I took Metformin 500 mg twice daily and…" (the whole memory sentence as one pill) | 58 |
| Prices | n/a | **No price anywhere changed** | n/a |
| AI chat | n/a | Could not test ("What lab tests should I get this year and what will they cost?" not asked; chat is gated) | n/a |

## 9. Ongoing personalization

- **Chat learning:** not testable. Chat, "Ask anything" and the lab reader are all behind the 2.6 GB download, so nothing could be learned from chat.
- **Pill photo / lab photo:** "Did I take it?" (58) and "Read my lab results" (25) are both AI-gated. The simulator also has no camera. Nothing learned.
- **Memory screen:** Health memory (45–48) shows every interview fact grouped by category, with source "interview" in storage. Each fact has an **X to delete**. New facts can be added by typing or voice. **No in-place edit**: you delete and retype. The interview's "health form" card is read-only with an "Edit the health form" button.
- **Did the app say it learned?** After the interview: "It's all saved on this phone, and the AI helper will use it from now on." That is the only "I learned" message seen.
- **Truncation:** medicines and allergy saved as "Metformin 500 mg tw" and "Penicilli". Lisinopril was lost. These were the two fields where I pressed Next right after typing. The conditions field, where I paused before Next, saved in full. So it is likely a controlled-input race: the last keystrokes are dropped when Next is tapped quickly. Real users who type fast or use dictation could hit it. The bad value then spreads to the medicine search, "Did I take it?" and the health form.

## 10. Spanish

| # | screenshot file | what I did | what I saw | problems |
|---|---|---|---|---|
| 1 | 59-spanish-diditakeit-untranslated.jpg | More > Español | Tab bar becomes Inicio / Mi salud / Aprender / Chat / Más; screen body stays English | Mostly untranslated |
| 2 | 60-spanish-home-live-switch-english.jpg | Home | **Entirely English** except the tab bar | **Home not translated** |
| 3 | 61-spanish-home-after-relaunch.jpg | Relaunched app | Still entirely English | Not a refresh issue |
| 4 | 62-spanish-doctor-hub-untranslated.jpg | See a doctor | Entirely English, including the 911 text and triage intro | Safety text not in Spanish |
| 5 | 63-spanish-more-mostly-english.jpg | More | Only "Más" and "Idioma" translated. Note says "Most guide sections are translated." | Claim doesn't match what users see |

Switched back to English (confirmed `hsl-lang = en`). **Spanish is effectively unsupported on the screens tested**, a major gap for Miami and for this persona.

## 11. Big text (accessibility-extra-extra-extra-large)

| # | screenshot file | what I saw | problems |
|---|---|---|---|
| 1 | 64-bigtext-home.jpg | Text scales. Greeting truncated to **"Good eve…"** (name lost). Only the first door is visible above the fold. Tab-bar labels don't scale. | Truncation; heavy scrolling to reach doors 2 and 3 |
| 2 | 65-bigtext-doctor-hub.jpg | Title wraps, intro scales, 911/988 buttons stay small but readable | OK |
| 3 | 66-bigtext-triage-start-redflags-below-fold.jpg | A full screen of intro text before "First: is any of this happening?"; red flags below the fold | Emergency check pushed down; consider the red flags first |

Reset to `large` (verified).

## 12. Dark mode

| # | screenshot file | what I saw |
|---|---|---|
| 1 | 67-dark-home.jpg | Identical to light mode |
| 2 | 68-dark-labs-hub-identical.jpg | Identical to light mode |

The app is always dark (dark scenic video backgrounds), so system appearance changes nothing. No contrast regressions, but also no light option. Reset to `light` (verified).

---

## Wins summary

| Promise | Real win? | Taps from Home |
|---|---|---|
| Doctor | **Yes**: "Telehealth, $30–$90", with alternatives and ER warning | 4 plus a scroll |
| Medicine | **No in-app win.** FDA lookup fails or misinforms; price only on GoodRx at the wrong strength | about 5–7, external |
| Labs | **Partial**: lab locations in Maps, no prices, results reader AI-gated | 3, external |

## Bugs, crashes and dead ends (by severity)

1. **BLOCKER: Fresh install is frozen.** The first-run onboarding modal is invisible and swallows all touches. Every new user hits this. (01, 02; src/components/first-run.tsx `<Modal presentationStyle="fullScreen">` plus moving-background ExpoVideo; "Unbalanced calls to begin/end appearance transitions")
2. **High: Medicine lookup fails on normal input.** "atorvastatin 20 mg", "albuterol inhaler" and "Metformin 500 mg tw" give "Not found in the FDA database" (16, 20, 52).
3. **High: Wrong medical info.** "No generic found for atorvastatin calcium" (17). Atorvastatin is generic.
4. **High: Spanish barely works.** Only tab labels and a few headings are translated; Home, hubs and triage are English (59–63).
5. **High: Chat, Ask anything, lab reader and pill photo are all dead ends** behind a 2.6 GB download (25–28, 58).
6. **High: Profile text truncated or lost** on Next (meds "Metformin 500 mg tw", allergy "Penicilli", lisinopril dropped). It then spreads into the medicine search and "Did I take it?" (46, 51, 52, 58). Possibly a fast-typing race; worth checking with dictation.
7. **Medium: The profile barely changes the three hubs.** Only the greeting name and medicine prefill change. No A1C or kidney labs for a diabetic, no CHC nudge for no insurance, no prices (49, 50, 56, 57).
8. **Medium: Labs Start opens the generic care list**; Quest link goes to a marketing homepage with a cookie wall; no test prices (22, 24).
9. **Medium: Cost Plus not deep-linked; GoodRx defaults to the wrong strength** with a paid "Companion" upsell (18, 19).
10. **Medium: Interview Q11 layout.** The "Anything else?" label overlaps Back/Skip; tiles hide under Next (42).
11. **Medium: Big text truncates the Home greeting** ("Good eve…") and pushes triage red flags below the fold (64, 66).
12. **Low: Taps swallowed** after back/tab transitions and when the keyboard is up (Find cheaper options, interview Next, hub doors). Seen at least 5 times.
13. **Low: Navigation.** Home tab doesn't pop to root. My health > See personal picks > Back lands on "Cheaper medicine" (Home stack), not My health.
14. **Low: Age stepper** needs 13 taps for 58. Q4 lacks a Hispanic/Latina option. Goals lack "get lab tests". No language question.
15. **Low: Personal picks lead with expensive brand drugs** for an uninsured low-income user, with no prices.
16. **Low: Tools list sprawl.** 63 identical "Try this" cards; AI novelties above the three promises; "Understand my health" holds AI meta-features.
17. **Info: Dark mode is a no-op** (app is always dark).
18. **Info:** More screen content scrolls under the status bar without a blur (Language header under the clock).

## What I couldn't test

- **True first-run onboarding**: blocked by the frozen modal. Tested via "See the welcome screens again" instead.
- **Any AI answer**: both chat questions, the profile lab question, charts/flows in answers, response timing, errors, and whether chat learns into memory. The 2.6 GB model download needed permission I didn't have.
- **Pill scan / lab photo**: AI-gated, and the simulator has no camera.
- **Labcorp OnDemand link** (Quest checked only); **call buttons** (911/988/call scripts; I was told not to dial).
- **Sign-in, Super Health Plus purchase, Apple Health connect**: out of scope or not allowed.
- **Kreyòl**.

## Simulator changes I made (not app code)

- Wrote `hsl-ack-first-run-v1=1` into the app's SQLite kv table to get past the blocker.
- Set location to Miami; allowed Apple Maps location "While Using".
- Profile data for "Carmen" is still in the simulator app's storage.
- Content size, appearance and language were all reset.
