# Tide → Super Health: screen map

67 Tide screens from Mobbin, matched to the Super Health screen each one should shape.
"Have" = we have that screen today. "Gap" = Tide has it, we don't.

## 1. First open and sign-in

| Tide screen | Super Health screen | What to take |
|---|---|---|
| Welcome splash (rainy leaves, wordmark, white Start pill, "Log in" text) | First run, step 1 (today: language picker) | Open on a full scenery splash with the name and one line. **Start** and **I already have an account**. Language moves to a small chip on this screen. |
| Sign-in options sheet (Email / Google / Apple pills over a photo, terms checkbox, "Last used" badge) | **Gap: Sign-in** | New sheet: Continue with Apple, Continue with Google, Continue with email, and **Use without an account**. "Last used" badge on return. |
| Continue with email (one field, Send code, "use password instead") | **Gap: Email sign-in** | Email + 6-digit code. No passwords for most people. |
| Verify code (4 boxes, number pad, spinner) | **Gap: Code screen** | Same layout; iPhone fills the code from Mail/Messages. |
| Onboarding question (thin progress line, big question, 2x2 frosted tiles, Next disabled until chosen) | Get to know you (interview) | **Biggest fix.** One question per screen, 2x2 glass tiles, Next pinned above the tab bar. Today it's a long chip list where Next can sit under the tab bar on older iPhones (the Carlos bug). |
| Onboarding bedtime (wheel picker in a frosted card, Skip, "you can change it later") | Interview: age, household size, income | Wheel pickers for numbers instead of rows of chips. Skip on every question. |
| Paywall (trial timeline, benefits, sticky button) / plan picker (yearly vs monthly) | **Gap: Super Health Plus** (only if we sell a plan; see RevenueCat below) | Trial timeline (Today / Day 5 reminder / Day 7 billed) is the most honest paywall pattern. |
| Subscription card (member card, benefit list) | More → Your plan | Shows plan, renewal date, Restore purchases. |

## 2. Home and the everyday loop

| Tide screen | Super Health screen | What to take |
|---|---|---|
| Home: ocean / snow / dune scenery, greeting, week dots, "Now for you" tiles, glass tab bar | Home | **Have.** Done. |
| Home with mini player docked above the tab bar | Home while something is running | Docked glass bar while the overnight check, walk test or a reminder countdown is running: "Listening since 11:02 pm · Stop". |
| Streak completed (blurred gradient, 7 dots, Ok) | Evening check-in done, dose logged | Full-screen "Done for today" moment with the week dots. We have confetti; this is calmer. |
| Daily quote (full photo, date, quote, like, share) + calendar strip | **Gap: Daily tip** (Learn) | One short health or money tip a day on scenery, with share. Week strip of past tips. |
| Widgets gallery | Features → Widgets | Show our two widgets as previews like this. |

## 3. Setup sheet → running screen → report

Tide uses one frosted bottom sheet for every "start something" screen: big value, ruler or wheel picker, two option rows, white **Start** pill. Then the running screen is almost empty scenery with one big number. We should use the same pair everywhere.

| Tide screen | Super Health screens |
|---|---|
| Focus timer setup sheet (ruler scrubber, Start pill) | Walk test (6 minutes), Overnight check (wake-up time), Breathe (minutes) |
| Breathwork setup (method cards, ruler, Start) | Breathe (box, 4-7-8), Hearing screen (headphones check), Vision check (which eye) |
| Sleep alarm sheet (wheel time picker, Start) | Overnight cough and snore check, Reminders |
| Selection list inside a sheet (row: icon, title, one line, check) | AI settings (phone vs Google), AI personality, Moving backgrounds |
| Focus settings (grouped dark cards, toggles with helper text) | AI settings, Simple mode, Fall check-in settings |
| Timer running (empty scene, huge countdown, round stop button) | Walk test running, Overnight check running (we use a black screen today), Pulse check |
| Breathing: Inhale circle on gradient | Breathe (have, restyle to match), Pulse check |
| Meditation player (ripple animation, round pause) | Voice mood journal while recording, Chat voice mode |
| Player sound sheet | Mood journal / Hearing: headphone and volume check |

## 4. Reports, history and stats

| Tide screen | Super Health screens | What to take |
|---|---|---|
| Sleep report: big score on deep gradient, day ring selector, 3 stats | Your week, Overnight check results, Health Wrapped | One big number on top ("2 coughs/hr", "86% of doses"), week ring to pick a day. |
| Sleep report: white card with stages chart and tabs (Stages / Sounds / Heart rate) | Overnight check (Coughs / Snoring / Pauses tabs), Pulse history | Scene on top, white card slides up with the detail. |
| Efficiency card (range bar, 7/30-day compare) + regularity weekly bars | Steps, Progress, Mood trend, Hearing over time | Week/Month toggle and "vs last 7 days". |
| Focus statistics (Week/Month/Year, bar chart) | Steps, Wins and savings ($ saved per month) | |
| Focus log (day groups with scene thumbnail, colored rows) | **Gap: one History screen**: doses taken, check-ins, mood, readings, nights | One timeline for everything you logged, instead of each tool keeping its own list. |
| Error: "Heart rate unavailable" card with "Enable now" | Steps, Apple Health, Pulse when Health is off | Friendly error card with one fix button, not a grey message. |

## 5. Browse, search and save

| Tide screen | Super Health screen | What to take |
|---|---|---|
| Content library (hero card, 2-column pastel tiles, "duration · type") | Learn tab and the Features page | Features becomes a 2-column tile grid with a hero "Start here" card, instead of long rows. |
| Content detail (hero image, favorite, share, description, Related, sticky Start) | Feature detail / "Try this" | Each feature gets this page: what it does, privacy line, Related, sticky **Try it**. |
| Sleep home (hero carousel + white sheet with segments and tool cards) | My health tab | Hero carousel (Your week / Next refill / Last reading), sheet below with My list, Readings, Medicines segments. |
| Search suggestions + results with tabs | **Gap: search on Features** (Learn has search) | One search for tools and articles, with All / Tools / Learn tabs. |
| Favorites (chips + grid) and empty state | **Gap: Pinned tools** | Heart a tool, it shows on Home's "Now for you". |
| Empty states (soft icon + one line + outlined Start) | Every tool with no data yet | Replace "Nothing yet" text with this pattern. |

## 6. Settings and account

| Tide screen | Super Health screen | What to take |
|---|---|---|
| Settings (large title, grouped white cards, chevrons) | More tab | Group into: You (profile, family), Phone (AI, notifications, Apple Health, motion), Help (FAQ, Rate, About). |
| Profile (avatar, rows default to "Private") | My info (age, sex, height, weight) | "Private" as the default value is a great trust signal for us. |
| Account & security (connected accounts with Connect) | **Gap: Account** (after sign-in exists) | Email, Apple/Google connected, delete account (Apple requires it). |
| Notification preferences (grouped toggles with descriptions) | More → Notifications | One page for reminders, refill alerts, heat alerts, pharmacy tip, visit prep. |
| Reminder list (cards: toggle, big time, repeat, Setup) + Add reminder (wheel, type, repeat) | Reminders | **Have**; restyle to these cards. |
| Sign-out dialog | Account | Standard. |
| Message inbox (empty) | Updates | Have; use the empty state above. |

## Suggested order

1. **Interview as one question per screen** (fixes the older-iPhone Next problem for good).
2. **One setup-sheet / running-screen pair**, used by Walk test, Overnight check, Breathe, Hearing.
3. **Features as a tile grid with search and pinned tools.**
4. **Sign-in, then Account and the Plus paywall**, once the login choice below is made.
5. **History timeline and white report cards.**
