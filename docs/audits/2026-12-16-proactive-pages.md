# Making every page personal and actionable

Read from the code on 2026-12-16 (not a user test). Goal: each page opens with something about this person, one clear action, and the reason.

## What is wrong

- The app already works out most of what a person needs, but in about seven separate places. It shows low on the page or not at all.
- It forgets. "Get this test" opens a website; nothing saves that the person ordered it or asks if they got it.
- A phone with an empty record gets the same page as everyone else.

## The fix: one "next step" card at the top of every page

> **About you** (one line) · **one button that starts it** · **why** (one line) · Done / Not now / Not for me

One ranked list feeds every page, remembers the answer, and goes quiet when the record shows it is done.
The design is `docs/architecture/next-steps-engine.md`. It is not built.

## Page by page, biggest gain first

| Page | Opens with today | Should open with (made-up examples) | Button |
|---|---|---|---|
| Medicine | Empty search box | "Your metformin: $X at Y. That is the lowest price we have." | Get this price |
| Labs | Three panels, the same order for everyone | "You're 52 and have no cholesterol result. This one is due." Panels after | Get this test |
| Doctor, telehealth | A list of services | "Your A1c came back high on Dec 1. Talk it over." Own doctor first, else one visit that fits budget and hour | Call / Start visit |
| Home | Greeting and three doors | The single most important step across all pages | That step |
| Screenings | Topics to read | "Colon screening: due at your age." A timeline of done, due and next | Book it |
| Refills | Blank form | "Lisinopril runs out in 6 days", filled from the record | Refill |
| Lab results | List of results | "LDL is down 18 since June. Check again in March." | Remind me |
| Interactions | Pick medicines | Already checked when a medicine is added | Ask the pharmacist |
| Ask | Five fixed questions | Questions from the record: "Why is my A1c high?" | Tap to ask |
| Bills and aid | Text and a camera | "Your household size may qualify for aid at this hospital" | Start the form |
| Pulse, vitals | Instructions | "Last time 128/82, three weeks ago" | Check now |
| Sleep, mood | Setup or a prompt | "Two hard weeks in a row. Want to talk to someone?" Private, never on Home | Find someone |
| Learn | Same tip for everyone | A tip for this person's condition | Do it |

## Lab recommendations

| Test | When | How it is worded |
|---|---|---|
| Tests due by age, conditions and medicines | By the guideline's interval | "Due for you", always first; usually costs less |
| Full checkup (65+ markers) | Every 6 months | "Our suggestion", not "due": no guideline calls for this panel twice a year |
| Genetic test | Offered once; stronger with family history | Optional, counselor included, what it can and can't tell. Not on Home or in notices |
| Heart blood test (ApoB, Lp(a)) | When cholesterol, family history or risk fits; Lp(a) usually once | Says it shows risk, not plaque |
| Plaque test (heart calcium scan) | Mostly 40–75 when risk is borderline or uncertain | A scan ordered through a doctor. The blood test is not a plaque test |

Each one: why for you, what it checks, price, how to get ready, what to do with the result, then "Did you get it?"

Needed first: save the order when tapped; record the last full panel, genetic test and scan; give the rules smoking, weight, risk score and past tests, which they don't get today.

## More ideas

1. **One blood draw:** everything due, one visit, one total. The sum is already written and no page uses it.
2. **Results to action:** new result in, the next step is ready the same minute (recheck date, question for the doctor, lower-cost option).
3. **Before my visit:** three things to raise, built from new results, refills and symptoms.
4. **Savings so far, and savings waiting:** per medicine, per year.
5. **Follow-through:** "You planned a visit Tuesday. Did it happen?" The sick-visit checkup on Home already works this way; copy it.
6. **Family line:** "Your parent had colon cancer at 48, so you start earlier."
7. **The season and the day:** flu shot in the fall, heat with water pills, the last weeks of a deductible.
8. **An empty record is a first step too:** one question, then one recommendation at once.

## Order to build

1. The card, its memory, and Labs, Medicine and Doctor.
2. Save orders and ask "Did you get it?"
3. The lab schedule above, after a clinician reviews the wording.
4. Home, Screenings, Refills, Lab results, Ask.
5. The rest, and retire the duplicate logic.

## Found and fixed while looking

- A flagged private lab result (HIV, STI, pregnancy) could be named on Home.
- The blood pressure alert read the oldest reading as the newest, needed four readings, and ignored a very high bottom number.
- Urgent alerts hid behind the visit, morning pills and evening cards, and never showed in Simple mode.
- The AI was given the oldest saved readings instead of the newest.
- The morning notice was only set from the Updates page.
