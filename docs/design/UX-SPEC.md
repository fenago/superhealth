# Super Health: UX redesign spec

Status: proposal, Dec 2026. Expo SDK 58, Expo Router, NativeTabs (Liquid Glass). No code changes in this doc.

**The problem.** Home is a 27-tile wall sorted by *our* categories ("AI helpers"). A stressed person holding a bill must scan it to find "Bill decoder", a name they would never say, and nothing tells them financial help or a call script comes next. **Organize by need, not by feature**, and make every result lead to a next step.

---

## 1. Top user jobs and their paths

| # | Job (their words) | Entry | Path |
|---|---|---|---|
| 1 | "I got a bill I can't pay" | Home › **Lower a medical bill** | Check a bill (photo) → errors flagged + dispute letter → *Next:* Ask the hospital for help (charity care letter) → *Next:* Call script "payment plan / financial aid" → *Next:* See what coverage I can get |
| 2 | "I need a doctor and have no insurance" | Home › **Find low-cost care** | See what coverage I can get (5 questions) → if eligible, apply link; if coverage gap → Care near me (sliding-scale health centers) → Call script "finding a doctor without insurance" + "Good Faith Estimate" |
| 3 | "I'm sick, where do I go?" | Home › **I feel sick now** (always 2nd row, red-tinted icon) | 911 / 988 row on top → Where to go now (triage) → Care near me pre-filtered to the triage answer → *Next:* Record my visit → Doctor report PDF |
| 4 | "I can't afford my medicine" | Home › **Pay less for medicine** | Scan or say the medicine → Pay less for my medicine (generics, coupons, programs) → Call script "check a price" → Refill timing + reminder |
| 5 | "I want to understand my health / results" | Home › **Understand my health** | Read my lab results (photo) → saved to My list → My list shows what matters → Ask about my list → Doctor report PDF |
| 6 | "Storm / heat is coming" | Home › **Storm and heat safety** + automatic "For you" card when an alert is active | Weather alerts → medicine stock-up checklist (Refills) → Florida guide section → printable Doctor report for the go-bag |

---

## 2. Information architecture

### Tab bar (5 tabs)

| Tab | SF Symbol (default / selected) | Contents | Replaces |
|---|---|---|---|
| **Home** | `house` / `house.fill` | Emergency row, ask bar, "For you", 6 need cards | Home |
| **My health** | `heart.text.square` / `heart.text.square.fill` | My list (build + my results), my medicines, readings, reminders, Apple Health, steps | My list |
| **Learn** | `book` / `book.fill` | Guide topics + segmented control "Topics / All items" | Guide **and** Full list |
| **Search** | `magnifyingglass` (tab `role="search"`; check the SDK 58 NativeTabs docs) | Universal search across features, guide topics, list items; "Ask the AI helper" row at top | Home search field |
| **More** | `ellipsis.circle` / `ellipsis.circle.fill` | Language, Face ID lock, AI helper setup, voice, theme, everything Super Health can do, privacy, terms, sources, report a mistake | More |

"Full list" stops being a tab. It is reference material and belongs in Learn.

### Home, top to bottom
1. **Large title + promise** (Copy deck). **No language chips**: language lives in onboarding and More › Language.
2. **Emergency row**, always visible: `Call 911` (filled red) · `Crisis line 988` (tinted). Long emergency text moves to the sick hub.
3. **Ask bar** ("Ask anything…") opens the Search tab focused; 3 example chips below, drawn from chosen needs.
4. **For you**, max 3 cards, in priority order: active weather alert for saved ZIP → refill due in ≤ 5 days or reminder today → unfinished draft or list → "Make my health list (3 minutes)" if none → first unopened feature from each chosen need.
5. **What do you need help with?** 6 need cards, 2 columns (1 at large text), chosen needs first.
6. **Footer:** "See everything Super Health can do ›" (tour).

### Hub screens (`src/app/(home)/need/[id].tsx`)
One template: 2-sentence reassuring intro → **Start here** (one big action) → **Also helps** (3–5 rows) → 1–2 Learn topics. The sick hub adds the full emergency guidance.

### Feature mapping (all 27)
Primary hub is listed first. Features can also appear in other hubs.

| Feature | Primary home | Also in |
|---|---|---|
| bill (Bill decoder) | Bills hub · Start here | Search |
| aid (Hospital financial help) | Bills hub | Find care |
| appeal (Appeal writer) | Bills hub | |
| card (Insurance card) | Bills hub | Find care |
| call (Call scripts) | Bills hub | Find care, Medicine |
| coverage (Coverage checker) | Find care · Start here | Bills |
| nearby (Care near me) | Find care | Sick |
| triage (Where should I go) | Sick · Start here | Find care |
| visit (Visit notes) | Sick | Understand |
| report (Doctor report PDF) | Understand | Sick, Storm |
| cheaper (Cheaper medicine) | Medicine · Start here | |
| scan (Medicine scanner) | Medicine | My health › medicines |
| label (Label reader) | Medicine | My health › medicines |
| interactions | Medicine | My health › medicines |
| refills | Medicine | Storm, For you |
| reminders | My health | Medicine |
| labphoto (Lab reader) | Understand · Start here | My health |
| explain (Explain a paper) | Understand | Bills (for denial letters) |
| ask (Ask about my list) | Search tab top row | Understand, My health |
| meter (Meter reader) | My health › readings | Understand |
| health (Apple Health) | My health | |
| steps | My health | |
| plate (What's on my plate) | Understand | My health |
| alerts (Weather alerts) | Storm · Start here | For you |
| voice | Inline mic in My list + scanner | More › Voice |
| lock (Face ID) | More | Onboarding last step (optional) |
| aisettings | More › AI helper | Shown inline by `AIGate` |

---

## 3. Onboarding (replaces `first-run.tsx`)

Full-screen pager, 4 steps, progress dots. "Skip" on steps 1, 3, 4; step 2 is required. Target: under 40 seconds.

1. **Language.** Pre-selected from the phone via `expo-localization` `getLocales()`, shown as one confirmed row ("Español ✓"). "Choose another language" opens a searchable list, each name in its own script. First, so the safety text is readable.
2. **Safety (required).** The 5 current points become 3 rows with symbols: `stethoscope` "We teach, we don't diagnose. Ask a doctor or pharmacist before changing anything." · `phone.fill` "Emergency: 911. Crisis: call or text 988." · `lock.fill` "Your info stays on your phone. No account." Link to full terms. "I understand" still writes `ACK.firstRun`.
3. **What brings you here?** 6 large multi-select chips (the needs) + "Just looking". Saved to `hsl-needs-v1`; drives Home sort, For you and ask-bar examples.
4. **You're set.** "Start here:" 2–3 feature cards for their needs, plus optional switches for Face ID lock and weather alerts by ZIP. "Go to Home".

Re-run from More › "Change what I need help with".

---

## 4. Progressive discovery

- **Next-step cards.** Every result screen ends with `NextSteps`: one primary and up to 2 secondary actions from a `next: string[]` field in `features.ts`. Chains: bill → aid → call → coverage · coverage → nearby → call · triage → nearby → visit → report · cheaper → call → refills → reminders · labphoto → My list → ask → report · scan/label → interactions → reminders · alerts → refills → report · appeal → explain → call · meter → health → report · plate → ask.
- **Empty states that teach** (text in Copy deck): each names the 2–3 ways to fill it, as buttons.
- **Tour, "What Super Health can do"**, replaces `tools/index.tsx`: 6 swipeable cards, one per need, each feature with "Try it"; the what/source/privacy detail stays one tap deeper. Reached from Home footer, More, and onboarding step 4.
- **Just-in-time tips**: at most one per session, only right after a success ("Tip: photograph your lab report and we fill in the numbers"). Dismissed means gone.
- **No badges or red dots.** This audience is already anxious.

---

## 5. Copy principles

1. Write in the user's words, not ours: "Check a medical bill", not "Bill decoder".
2. Start with a verb. Keep titles to 6 words or fewer and taglines to 8 or fewer.
3. Aim for a 6th-grade reading level. Use one idea per sentence. Explain jargon on first use ("charity care, which means free or cheaper hospital bills").
4. Reassure before instructing: "Many bills have mistakes. Let's check yours."
5. Use "you/your", never "the user". Never blame ("You missed…" becomes "It's not too late to…").
6. Name the cost and the privacy up front when they apply ("Free. Stays on your phone.").
7. Write for translation: no idioms, puns or "fight back"-style metaphors that break in Creole.

| Current | Rewrite |
|---|---|
| Bill decoder | Check a medical bill |
| Hospital financial help | Ask the hospital to lower your bill |
| Insurance appeal writer / "Fight back" | Appeal an insurance "no" |
| Coverage checker | See what coverage you can get |
| Cheaper medicine finder | Pay less for your medicine |
| Interaction checker | Can I take these together? |
| Meter photo reader | Save a blood pressure or sugar reading |
| AI settings and your own key | Set up the AI helper |
| "How they work ›" | See everything Super Health can do |
| "Set up the on-device AI" | Turn on the free AI helper (one-time download, use Wi-Fi) |

---

## 6. Accessibility

- **Dynamic Type.** Replace hard-coded sizes (15.5, 13, 14.5) with a type scale in `constants/theme.ts` mapped to iOS text styles. Never disable font scaling. Grids drop to 1 column when `PixelRatio.getFontScale() >= 1.35`. Titles wrap and never truncate.
- **VoiceOver.** Hide emoji and symbols (`accessible={false}`). Each card is one element labeled "title, promise", with a hint like "Opens Check a medical bill". Section titles use `accessibilityRole="header"`. Set `accessibilityLanguage` for es/ht content. Never rely on color alone: rating pills and triage levels carry words.
- **Targets.** At least 44×44 pt everywhere (chips included, use `hitSlop`), with 8 pt between targets.
- **Contrast on glass.** Glass is for chrome only (tab bar, ask bar, sheets), never body cards. Text on it must hit 4.5:1 (3:1 large), tested over white and photos.
- **Reduce Transparency** (`AccessibilityInfo.isReduceTransparencyEnabled()`): swap glass for solid `c.surface` with a 1 px `c.line` border. **Reduce Motion**: crossfade instead of slide, no auto-rotating chips. **Increase Contrast**: darker `textSecondary`, 2 px borders.

---

## 7. Implementation (one engineer, one pass)

**Must**
1. `src/lib/needs.ts` (new): `NEEDS` (id, title, promise, SF Symbol, `start`, `also[]`, `learn[]`) + `useNeeds()` on AsyncStorage `hsl-needs-v1`.
2. `src/lib/features.ts`: add `need`, `next[]`, `sf`; apply Copy deck titles and taglines.
3. `src/components/first-run.tsx`: 4-step onboarding, keep `ACK.firstRun`; `npx expo install expo-localization`.
4. `src/app/(home)/index.tsx`: rewrite (emergency row, ask bar, For you, need cards, tour link). Remove tile wall, `LanguagePicker`, guide list, long emergency blocks.
5. `src/app/(home)/need/[id].tsx` (new) + register in `src/app/(home)/_layout.tsx`.
6. `src/components/next-steps.tsx` (new), added to `tools/` bill, aid, coverage, triage, cheaper, lab-photo, scan, label, alerts, appeal, plate, meter.
7. `src/lib/i18n.tsx`: new keys (en/es/ht); `src/components/app-tabs.tsx`: new tabs.

**Should**
8. `src/components/for-you.tsx` (new), reading `profile.ts`, `reminders.ts`, `weather.ts`.
9. `src/app/search.tsx` (new, search-role tab): features + guide + list, "Ask the AI helper" first.
10. Move `src/app/list.tsx` → `src/app/guide/items.tsx`; segmented control in `src/app/guide/index.tsx`.
11. `src/app/more/index.tsx`: Language (searchable), "Change what I need help with", tour. `src/app/(home)/tools/index.tsx` → tour by need.
12. `src/constants/theme.ts` type scale; `src/hooks/use-a11y.ts` (new) for transparency/motion/contrast.

**Later**
13. My health dashboard (`src/app/me/`); drafts ("Pick up where you left off"); just-in-time tips; usability test with 5 Spanish and 5 Creole speakers.

---

## Copy deck

### Home
- **Headline:** Health care help, in your pocket.
- **Subline:** Pay less, find care, understand your health. Free, private, no insurance needed.
- **Ask bar placeholder:** Ask anything, like "Is this bill right?"
- **Example chips:** "I can't pay my bill" · "Clinic with no insurance" · "Cheaper insulin" · "What does A1c mean?"
- **Emergency row:** Call 911 · Crisis line 988
- **For you header:** For you
- **Needs header:** What do you need help with?
- **Footer link:** See everything Super Health can do

### Need areas (title, then one-line promise)
| SF Symbol | Title | Promise |
|---|---|---|
| `doc.text.magnifyingglass` | Lower a medical bill | Find mistakes and get bills cut or forgiven. |
| `cross.case` | Find low-cost care | Get covered or find a clinic you can afford. |
| `stethoscope` | I feel sick now | Know where to go and what it costs. |
| `pills` | Pay less for medicine | Same medicine, lower price, on time. |
| `heart.text.square` | Understand my health | Your results and papers, in plain words. |
| `cloud.bolt` | Storm and heat safety | Get ready before the weather hits. |

### Hub intros
- **Lower a medical bill:** "Medical bills often have mistakes, and most nonprofit hospitals must offer help if you can't pay. Start with a photo of your bill. We'll show what's wrong and write the letter for you."
- **Find low-cost care:** "You may qualify for free or low-cost coverage today. If not, community health centers charge based on what you earn. Answer 5 quick questions to see your options."
- **I feel sick now:** "If someone can't breathe, has chest pain or signs of a stroke, call 911 now. Otherwise, answer a few questions and we'll show the right place to go and about what it costs."
- **Pay less for medicine:** "The same medicine can cost much more at one pharmacy than another. Scan your box or say the name, and we'll find cheaper ways to get it."
- **Understand my health:** "Lab results, letters and doctor notes can be hard to read. Take a photo and we'll explain it in plain words, in your language. Your photos stay on your phone."
- **Storm and heat safety:** "Heat, storms and bad air can hurt your health, especially with medicines or a long-term condition. Turn on alerts and get your medicines and papers ready now."

### Feature titles and taglines (27)
| id | Title | Tagline (≤ 8 words, benefit first) |
|---|---|---|
| bill | Check a medical bill | Find mistakes and get a dispute letter. |
| aid | Ask the hospital to lower your bill | Free or cheaper hospital bills, if you qualify. |
| appeal | Appeal an insurance "no" | Get the letter to ask them again. |
| card | Understand your insurance card | Know your costs and who to call. |
| call | What to say on the phone | Word-for-word scripts for hard calls. |
| coverage | See what coverage you can get | Find free or low-cost plans in 2 minutes. |
| nearby | Find care near me | Clinics, pharmacies and urgent care close by. |
| triage | Where to go now | The right place for care, with prices. |
| visit | Record my doctor visit | Never forget what the doctor said. |
| report | One-page summary for your doctor | Your health on one page, ready to share. |
| alerts | Heat, storm and air alerts | Know when the weather can hurt you. |
| interactions | Can I take these together? | Check your medicines for risky mixes. |
| cheaper | Pay less for your medicine | Same medicine, a lower price. |
| refills | Never run out of medicine | Know when to refill, before it's late. |
| explain | Explain a letter or form | Any medical paper, in plain words. |
| meter | Save a blood pressure or sugar reading | Snap your meter, we save the number. |
| scan | Scan a medicine box | See what's inside and what it's for. |
| label | Read a pill bottle | Directions and warnings in simple words. |
| plate | Check my meal | See how your food fits your health. |
| labphoto | Read my lab results | Snap your results, we explain them. |
| ask | Ask the AI helper | Answers about your own health, privately. |
| aisettings | Set up the AI helper | Free, private AI that runs on your phone. |
| steps | Count my steps | Walk more, with a goal that fits. |
| reminders | Reminders | Medicines and checkups, right on time. |
| health | Connect Apple Health | Your watch and cuff readings, in one place. |
| voice | Talk instead of type | Say your medicines, we write them. |
| lock | Lock with Face ID | Keep your health info private. |

### Empty states
- **My medicines:** "No medicines yet. Scan a box, read a label, or just say the names." Buttons: Scan · Photo of label · Speak
- **Readings:** "No readings yet. Snap your blood pressure cuff or sugar meter, or connect Apple Health."
- **My list:** "Your list is empty. Answer a few questions and get the tests and habits that matter for you. About 3 minutes."
- **Search, no results:** "We couldn't find that. Try fewer words, or ask the AI helper."
- **Reminders:** "Nothing scheduled. Add a medicine or checkup and we'll remind you."
- **AI helper not set up:** "Turn on the free AI helper. It's a one-time download (use Wi-Fi), and your photos never leave your phone."
