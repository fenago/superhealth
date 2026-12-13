# Super Health: accessibility audit (deep audit, phase 2)

Reviewer: accessibility-reviewer. Date: 2026-12-12. No app code was edited and the simulator was not driven.

## How this was checked

| Check | Method |
|---|---|
| VoiceOver labels, roles, reading order, announcements | **Code only.** No VoiceOver run was possible. Findings marked "verify with VoiceOver" are based on how React Native behaves on iOS. |
| Big text | Screenshots 64, 65, 66 (AX extra-extra-extra-large) and the code (`numberOfLines`, `maxFontSizeMultiplier`, fixed paddings) |
| Contrast | (a) Theme tokens computed against the solid base `#2A2229` (script below). (b) Text over the moving video **estimated** from screenshots 03, 04, 05, 07, 14, 21, 36, 40, 64, 66. I split each into 66x44 px tiles and compared the brightest text pixels with the tile's median background. This is approximate, and the text shadow is not counted. |
| Tap targets | **Code only.** Sizes were worked out from style values. |
| Reduce Motion | **Code only** (`scene.tsx`, `glass.tsx`, `calm.tsx`, `celebrate.tsx`) |
| One-handed and stress use | Screenshots 03, 05, 64, 66 plus code (`triage.tsx`, `emergency.tsx`, `simple-home.tsx`, `index.tsx`) |
| Spanish and Creole layouts | **Code only** (truncation rules). The walk showed the screens are mostly untranslated, so long strings were never rendered. |
| Charts and flows in chat | **Code only.** Chat is behind the 2.6 GB download, so no chart was ever drawn. |
| Light mode | Not applicable. The app forces dark (`src/lib/theme-pref.tsx` line 42). |

### Token contrast, always-dark theme (all pass)

| Pair | Ratio |
|---|---|
| Primary button `#04121B` on cyan `#61D8FE` | 11.5:1 |
| Danger button `#3A0B08` on `#FFB4AE` | 10.1:1 |
| Human button `#2A0A1C` on `#FF5CAD` | 6.4:1 |
| textSecondary (white 88%) on `#2A2229` | 12.2:1 |
| Link `#A5E9FF` on `#2A2229` | 11.6:1 |
| Danger text `#FFB4AE` on `#2A2229` | 9.1:1 |
| OnScene.faint (white 72%) / placeholders | 8.6:1 |
| Tab label inactive (white 70%) on `#15171F` | 9.1:1 |
| Rating pills (strong, good, modest, skip) on their tinted backgrounds | 6.2 to 7.1:1 |
| Selected option tile subtext on white | 6.7:1 |
| Chart bar fills vs. bar track (non-text, needs 3:1) | 5.0 to 6.3:1 |
| **Adjacent chart bar colors vs. each other** | **1.03 to 1.23:1** (bars can only be told apart by their labels, which is acceptable because each bar has a label) |

Over the moving video, the worst case is a white sun or sky pixel. Even with the `dim` overlay, white text reaches only 4.47:1, and 88% white text reaches 3.89:1. Plain `Frost` glass gives 3.88:1. `Frost dark` (6.3:1) is the only backing that is always safe.

### Text over the video, measured from screenshots

| Screen | Result |
|---|---|
| 03 Home (default size), 05 triage red flags, 07 triage result, 40 interview | All text tiles at or above about 4.5:1 (most 7:1 or more). Pass. |
| 14 Medicine hub, 21 Labs hub, 04 Doctor hub | A few body-text tiles at **4.1 to 4.5:1** over brighter parts of the scene. Borderline. |
| **64 Home, big text** | "What do you need help with?" over the sunset horizon: **2.5 to 3.1:1**. This fails 3:1 even for large text. |
| **66 Triage, big text** | Intro paragraph over sunlit water: **3.4 to 4.2:1** |
| 36 Onboarding safety | Text passes. The low tiles are scenery with no text. |

---

## Findings (ranked)

- Promise: Foundation (blocks all three)
  User type: every new user; VoiceOver users hit it hardest
  Where: First run, `src/components/first-run.tsx` (lines 64-66), mounted over `FreeScene` video
  Problem: On a fresh install the full-screen RN `Modal` is presented but not visible, and it swallows every touch (walk steps 01 and 02). There is no way out: `onRequestClose` does nothing on a real first run, and no Skip control exists. VoiceOver angle (code only, verify): a presented modal is treated as modal by VoiceOver, so focus is likely trapped inside it. A VoiceOver user may hear "Welcome to Super Health… Continue" while seeing Home. A low-vision user who relies on sight sees a Home they cannot use. Even when the modal works, step changes never move VoiceOver focus, so after "Continue" focus lands on nothing or jumps to the top. The step dots (`accessibilityLabel="Step 1 of 5"` on a plain `View`) are never read. Separately, a person who picks Español on step 1 gets the safety step (911/988) in English, because every first-run string is hard-coded English.
  Why it matters: Nobody can complete any of the three journeys. Most people will think the app is broken and delete it.
  Fix: Stop using RN `Modal` over `ExpoVideo`. Render onboarding as a route (`src/app/welcome.tsx` with `presentation: 'fullScreenModal'` in the root Stack, redirected from `_layout` when `ACK.firstRun` is false) or as an absolute-fill `View`. Start the scene video only after the first frame shows. Add a visible "Skip for now" that writes the ack. On every step change, call `AccessibilityInfo.setAccessibilityFocus` on the step header. Add `accessible` to the dots. Translate the steps with `t()`. WCAG 2.1.2 No Keyboard Trap (VoiceOver equivalent), 2.4.3 Focus Order, 3.1.2 Language of Parts.
  Severity: Blocker
  Effort: M

- Promise: Doctor (emergency path)
  User type: 2 a.m. panic, Dee (low vision), anyone at big text
  Where: Home `src/app/(home)/index.tsx` 133-135; Triage `src/app/(home)/tools/triage.tsx` 58-68; Emergency card `src/app/(home)/tools/emergency.tsx`; Simple Home `src/components/simple-home.tsx` line 69
  Problem: The emergency exits are the hardest controls to reach.
  (1) Home "Emergency? Call 911" is 13 pt at 92% white, and its tap target is about 26 pt tall. It is the smallest and last item on Home. At big text it sits several screens below the fold (screenshot 64 shows only the first door).
  (2) Triage puts an intro paragraph and 12 bullets before "Yes, call 911". At big text the question itself is a full screen down (66) and the button is about 3 to 4 screens down. "First: is any of this happening?" has no header role, so the VoiceOver headings rotor cannot jump to it.
  (3) The Emergency card screen, which Simple mode's big red "Emergency" button opens, has **no Call 911 button at all**. On first use it opens a 10-field form. The spoken prompt says "Call 9 1 1", but the screen gives no way to do it.
  Why it matters: A scared person using one hand, or a low-vision person, can't get to 911 quickly. The Simple mode "Emergency" button leads to a form.
  Fix: Triage: put a sticky danger bar ("Call 911", "Text or call 988", 54 pt tall) at the top, in thumb reach. Put the Yes/No question first, show the 12 signs in a collapsible list below the buttons, and move the intro to the end. Home: make 911 a 44 pt minimum danger pill and show it before "Everything else" whenever `fontScale > 1.3`. Emergency card: add a full-width "Call 911" danger button at the top of both the view and edit states. Simple mode "Emergency": call `tel:911` directly with a confirm, or open the card with 911 first. WCAG 2.5.8 Target Size, 1.4.4 Resize Text, 1.3.2 Meaningful Sequence, 2.4.6 Headings.
  Severity: High (Blocker for Simple mode "Emergency", which can't reach 911 without leaving the app)
  Effort: S

- Promise: Doctor, Medicine, Labs (visuals in AI answers)
  User type: VoiceOver users; Dee
  Where: `src/components/markdown.tsx` BarChart 128-130 and Flow 161; also `src/components/qr.tsx` 53, `tools/week.tsx` 121, `tools/pulse.tsx` 136, `tools/interview.tsx` 346, `first-run.tsx` 56, `components/session.tsx` 45
  Problem (code only, verify with VoiceOver): The chart and flow summaries are set with `accessibilityLabel` on a `View` that lacks `accessible={true}`. On iOS that label is ignored. VoiceOver walks the pieces one by one instead: it reads "bar chart" for the 📊 emoji, then the title, then each label and number as loose items, and "down arrow" between flow steps. The full sentence that reads the numbers aloud never plays. The same pattern hides the emergency QR description and the interview progress. The "adjustable" slider in `session.tsx` has the same gap, so its increment and decrement actions may never be exposed. Units are added after the number (`30$` if the AI sends `"unit":"$"`). Markdown headings have no header role. Links inside AI text are nested `Text`, so VoiceOver may not be able to activate them separately (verify).
  Why it matters: The team brief requires every visual to read its numbers aloud. Today the charts that are meant to create the "I get it" moment are noise to a blind user.
  Fix: Add `accessible` and `accessibilityRole="image"` to BarChart, and build the label as "Chart: Cost by place. Telehealth, $30. Urgent care, $150. Lowest: Telehealth." (currency prefix, highest and lowest). Add `accessible` to Flow with "4 steps. Step 1 of 4: …", and hide the ↓ arrows and 📊 with `accessibilityElementsHidden`. Give `h` blocks `accessibilityRole="header"`. Apply the same fix to QR, week, pulse, session and the progress indicators. Render AI links as separate `Pressable` link rows, or check the rotor. WCAG 1.1.1 Non-text Content, 1.3.1 Info and Relationships, 4.1.2 Name, Role, Value.
  Severity: High
  Effort: S

- Promise: Foundation (voice entry to all three)
  User type: Dee, Jean, Rosa (people who would rather talk than type) using VoiceOver
  Where: Home "Or ask anything" bar, `src/app/(home)/index.tsx` 91-105
  Problem (code only, verify): The mic button "Talk to your AI helper" is a `PressableScale` nested inside another accessible `PressableScale` ("Ask anything"). On iOS an accessible parent hides its accessible children, so VoiceOver can't reach the voice button. The top search icon uses `accessibilityRole="search"`, which VoiceOver announces as a search field, but it is a button that opens chat.
  Why it matters: The path built for people who can't read or type well is unreachable for exactly the users who most need it.
  Fix: Make the bar a plain `View` holding two sibling buttons, "Ask anything" (flex) and "Talk" (46 pt). Change the search icon's role to `button`. WCAG 4.1.2, 2.1.1 Keyboard (switch/VoiceOver operable).
  Severity: High
  Effort: S

- Promise: Foundation (the profile that powers personalization)
  User type: older users, Dee, anyone setting an age over about 50
  Where: Interview `Stepper`, `src/app/(home)/tools/interview.tsx` 434-467 (age line 205, household size line 244)
  Problem: Reaching 58 takes 13 taps (walk step 40). Typing looks broken from the code: `onChangeText` ignores an empty value, so the last digit can't be deleted. Backspacing "45" leaves "4", and typing "58" then gives "458", which clamps to 110. Nothing on screen shows the number can be typed; the placeholder "45" looks like a value. The input has no `accessibilityLabel`. The −/+ buttons are labelled "Less"/"More" with no subject, the new value is never announced, and there is no `adjustable` role and no press-and-hold repeat.
  Why it matters: Profile filling feels like a chore for exactly the users the brief calls "very important". A VoiceOver user hears "More, button" 13 times with no number.
  Fix: Make the whole control `accessible` and `accessibilityRole="adjustable"`, with `accessibilityLabel="Age"`, `accessibilityValue={{text: '58 years old'}}` and increment/decrement actions (step 1, plus 10 with a long press). Let the field be empty while typing and validate on Next. Auto-focus the number pad and add a hint ("Type your age or use − and +"). Add press-and-hold repeat, or decade chips (20s to 80s) that jump close to the age. WCAG 4.1.2, 3.3.2 Labels or Instructions, 2.5.1.
  Severity: High
  Effort: S

- Promise: Doctor, Medicine, Labs (all screens)
  User type: Dee, older users at the largest text sizes; Rosa and Jean (longer strings)
  Where: Home greeting `index.tsx` 49 (`numberOfLines={2}`, shares a row with 3 icons); `GlassButton` `src/components/glass.tsx` 365 (`numberOfLines={1}`, `maxFontSizeMultiplier={1.4}`); `Hero` `ui.tsx` 61 (`maxFontSizeMultiplier={1.6}`); `OptionTile` `interview.tsx` 410 (`numberOfLines={3}` at 48.5% width); interview footer `interview.tsx` 341/382 (fixed `+150` bottom pad under an absolute footer)
  Problem: At big text the greeting is cut to "Good eve…" and the name is lost (64). Every button title is one line and capped at 1.4x, so "Get a call script to ask the price", "Later, take me to the app", "Call Maria (daughter)" and longer Spanish or Creole titles get cut with "…". Answer tiles cut at 3 lines. The interview footer (Next plus Back/Skip) grows taller than its 150 pt reserve, so the last answers and the "Anything else?" field slide under it (overlap already seen at default size, 42).
  Why it matters: People can't read what a button does, or they miss options, exactly when text is big enough for them to read at all.
  Fix: Drop `numberOfLines` on the greeting and move the icon cluster to its own row when `fontScale > 1.3`. Let `GlassButton` wrap to 2 to 3 lines (remove `numberOfLines={1}`, keep `minHeight`). Use one column of `OptionTile` when `fontScale > 1.3` and remove the 3-line cap. Measure the footer with `onLayout` and pad the scroll by its real height. WCAG 1.4.4 Resize Text, 1.4.10 Reflow.
  Severity: Medium
  Effort: S

- Promise: Doctor, Medicine, Labs
  User type: low vision, older users, use outdoors
  Where: Scene backgrounds `src/components/scene.tsx` 93-95; Home heading `index.tsx` 70; `Screen` uses `Scene dim`; `Frost` (non-dark) 137
  Problem: White text sits on a moving video. Measured at big text: the Home heading over the sunset is about 2.5 to 3.1:1 (64), and the triage intro is about 3.4 to 4.2:1 (66). The hubs have spots at 4.1 to 4.5:1 (04, 14, 21). The theoretical worst case (sun behind text) is 3.9:1 for 88% white even with `dim`, and 3.9:1 on plain `Frost`. Contrast changes as the video plays and with time of day, and the text shadow isn't counted by WCAG. Every solid token pair passes (table above).
  Why it matters: Text that reads at dusk may wash out over the daytime or sunrise scene.
  Fix: Put body text and headings on `Frost dark` (6.3:1 worst case) or raise the `dim` overlay to 0.6. On Home, add a darker gradient band behind the heading. Use full white, not 88%, for body text that sits directly on the scene. Honor Increase Contrast (`AccessibilityInfo.isHighTextContrastEnabled` / `useColorScheme` contrast on iOS) by switching to the still image plus a solid fill. WCAG 1.4.3 Contrast (Minimum), 1.4.11.
  Severity: Medium
  Effort: S

- Promise: Doctor (triage), Foundation
  User type: VoiceOver users, low-literacy users
  Where: app-wide. There are no `announceForAccessibility` or `setAccessibilityFocus` calls in `src/`. Triage `triage.tsx` 65-95; Celebrations `src/components/celebrate.tsx` 44
  Problem (code only): In triage, tapping "No" or a problem adds content below with no announcement and no focus move. Nothing scrolls, and "No" shows no selected state. VoiceOver users don't know the result (the win) appeared. The celebration banner uses `accessibilityLiveRegion`, which is Android only, so iOS VoiceOver never hears "You saved $X". The banner also disappears after 3.4 s. Its 28 confetti emoji are `pointerEvents="none"` but not hidden from accessibility.
  Why it matters: The doctor "win" and the delight moments are invisible to blind users.
  Fix: After "No", move focus to "What's going on?" and set the No button's state to selected. After a problem is chosen, `setAccessibilityFocus` on the "Best choice" card and announce "Best choice: Telehealth, about $30 to $90". For Celebrations, call `AccessibilityInfo.announceForAccessibility(text)`, hide the confetti (`accessibilityElementsHidden`), and keep the banner up longer when a screen reader is on. WCAG 4.1.3 Status Messages, 2.4.3, 2.2.1 Timing Adjustable.
  Severity: Medium
  Effort: S

- Promise: Doctor, Foundation
  User type: everyone; motor and tremor users; one-handed use
  Where: Home top bar `index.tsx` 53-62 (search and grid icons about 35x41 pt, settings avatar 38x38 with no `hitSlop`); `Links` `src/components/tool-ui.tsx` 56 (988 and Poison Control links about 27 pt tall); hub "Learn more" and "Order your own test" text links (`need/[id].tsx` 82-122); triage "No" button
  Problem: Several targets are below 44x44 pt. They pass the WCAG 2.2 AA minimum of 24 pt but fail Apple's 44 pt and the team's own rule. `Links` renders `Text onPress` with no `accessibilityRole="link"`, so VoiceOver doesn't say the 988 and Poison Control lines are tappable. Home actions sit at the top-right, out of thumb reach.
  Why it matters: Shaky hands miss the crisis and poison lines. VoiceOver users don't know these lines can be tapped.
  Fix: Add `hitSlop` to reach 44 pt on the icons and avatar. Turn `Links` rows into `Pressable`s with role `link` and `minHeight: 44`. Make 988 a real button beside 911 on triage. WCAG 2.5.8 Target Size (Minimum), 4.1.2.
  Severity: Medium
  Effort: S

- Promise: Doctor (emergency card), Foundation
  User type: VoiceOver users; caregivers like James filling a card for someone else
  Where: `Field` `src/components/tool-ui.tsx` 14-27, used across tools; Emergency card form `emergency.tsx` 91-112
  Problem (code only): `Label` is a separate `Text`, and the `TextInput` gets no `accessibilityLabel`. VoiceOver reads only the placeholder, or just "text field" for blood type, birth date, doctor, insurance and notes, which have no placeholder. The placeholder (88% white) looks like real text, so people may think a field is already filled.
  Why it matters: Blind users can't tell which emergency field they're filling. Sighted users may skip fields that only show example text.
  Fix: Give `Field` a `label` prop that sets `accessibilityLabel` and renders the label. Show placeholders at 55 to 60% white in italic, and still keep them at 4.5:1. WCAG 1.3.1, 3.3.2, 4.1.2.
  Severity: Medium
  Effort: S

- Promise: Foundation
  User type: VoiceOver users who turn on Simple mode; Spanish and Creole speakers
  Where: `src/components/simple-home.tsx` 35, 43
  Problem: Simple Home starts speaking with `expo-speech` as soon as it mounts and on every button press, always in English. With VoiceOver on, the two voices talk over each other.
  Why it matters: Speech overlaps for blind users and is in the wrong language for Rosa and Jean.
  Fix: Skip the self-voicing when `AccessibilityInfo.isScreenReaderEnabled()` is true. Pass `language` from `useLang()` to `Speech.speak`.
  Severity: Low
  Effort: S

- Promise: Foundation
  User type: anyone sensitive to motion
  Where: `scene.tsx` 58-91, `glass.tsx` 91-95 / 119-131 / 287-299 / 427-435, `calm.tsx` 29-41, `celebrate.tsx` 42
  Problem: Mostly a **pass** (code only). The moving video becomes a still picture when system Reduce Motion or the in-app "Moving backgrounds" switch is on. Breathe, FadeIn, the press spring and confetti all respect it. Two small gaps: the video can start for a moment before the async Reduce Motion flag resolves, and "Moving backgrounds" is on by default and buried in More, though it does satisfy 2.2.2 Pause, Stop, Hide.
  Fix: Start the scene player only after `isReduceMotionEnabled()` resolves. Offer "Calm, still background" on onboarding step 1.
  Severity: Low
  Effort: S

- Promise: Doctor, Foundation
  User type: VoiceOver users
  Where: `ui.tsx` Disclosure 221 (the "›" is read as part of the label); `need/[id].tsx` 88/121 ("›" inside link text); triage `triage.tsx` 61/84-86 ("👍 Best choice:" read as "thumbs up sign", and result titles aren't headers); `NextSteps` header "WHAT'S NEXT" is fine
  Problem: VoiceOver reads decorative glyphs aloud ("right-pointing angle quotation mark", "thumbs up sign"). Key titles on triage aren't headers, so the headings rotor skips the answer.
  Fix: Wrap the glyphs in `Text accessibilityElementsHidden importantForAccessibility="no"`, or put them in the icon. Add `accessibilityRole="header"` to "First: is any of this happening?", "What's going on?" and the "Best choice" title. WCAG 1.1.1, 1.3.1, 2.4.6.
  Severity: Low
  Effort: S

- Promise: Foundation
  User type: low-vision users who read better with dark text on light (astigmatism, glare)
  Where: `src/lib/theme-pref.tsx` 40-45
  Problem: The app forces dark, and the Light/Dark/System choice is silently ignored (walk 67 and 68). Native tab labels don't scale with Dynamic Type. That is standard `UITabBar` behavior, and long-press Large Content Viewer should work (verify).
  Fix: Either remove the theme choice from More, or offer a "Clear, plain background" mode: still image, solid light surfaces, the light tokens that already exist.
  Severity: Low
  Effort: M

## What passed

- Shared `GlassButton`, `Chip`, `Disclosure` (`expanded` state), `FeatureRow`, `NeedCard`, Home doors and Simple Home buttons all have a label and the right role.
- Option tiles use `checkbox` with a `checked` state, and the language picker uses `radio` with a selected state.
- `IconBadge` correctly hides decorative icons.
- Simple Home buttons are 112 pt tall at 30 pt text, which is excellent for stress use.
- Solid color tokens all meet AA (table above).
- Reduce Motion is honored nearly everywhere.

## Not checked

- A real VoiceOver pass: the simulator was reserved, so everything marked "code only" needs confirming.
- Charts in chat (AI is behind the download).
- Spanish and Kreyòl rendered at big text (screens are mostly untranslated).
- Switch Control, Voice Control names. Voice Control uses `accessibilityLabel`, so the icon buttons ("Settings" for the gradient avatar) may not match what people say.
