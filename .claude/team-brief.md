# Super Health team brief

Every agent and skill on this team reads this first. It is the shared north star.

## What Super Health is

A free iPhone app (Expo / React Native, Expo Router, Supabase) for people with little or no insurance, and the people who care for them. It speaks English, Spanish and Haitian Creole (`src/lib/i18n.tsx`).

## The three promises (never lose sight of these)

1. **Talk to a doctor**: get to the right care, a video visit, urgent care or a low-cost clinic, and know about what it costs.
2. **Get affordable medicine**: pay less for the medicines you need.
3. **Get affordable lab tests**: blood work and other tests at a fair price, and understand the results.

Everything else is **Foundation** (sign-in, safety, language, settings) or **Extra**. Extras are fine only when they don't crowd out the three promises.

Rules that follow from this:
- Every finding, feature, screen or idea names which promise it serves: **Doctor**, **Medicine**, **Labs**, **Foundation** or **Extra**.
- A promise is kept only when a person can go from Home to a clear win in a few taps: a place to go, a lower price, a booked test. A menu of tools isn't a win.
- When in doubt, fix the three main journeys before adding anything.

## The profile powers personalization

The profile is what lets the app deeply personalize the experience. The user called it "very important". It covers who the person is: age, conditions, medicines, allergies, labs, language, location, insurance or budget, and who they care for.
- Today it's spread across several places:
  - `src/lib/profile.ts` (the health form)
  - `src/lib/persona.ts` and `src/app/(home,you,map,more,ask)/tools/persona.tsx` (about you)
  - `src/lib/memory.ts` and the memory tool (what the AI remembers)
  - `src/lib/people.ts` and `household.ts` (the people someone cares for)
- Every agent asks two things:
  - Does filling in the profile feel worth it and easy, with one clear place for it?
  - Does the app visibly change because of it: Home, the three hubs, prices, suggested labs, and AI answers?
- Each promise should use it:
  - **Doctor**: triage knows the person's age and conditions.
  - **Medicine**: their medicines are already listed, with cheaper prices for each.
  - **Labs**: the tests recommended for their conditions and age, with prices.
- Asking for profile details is a trust moment. Ask a little at a time, show why each question matters, and keep the data private by default.
- **Personalization keeps going for the whole life of the app**, not just a form filled in once. The profile should grow from what people already do:
  - snapping a pill bottle, a lab result or a bill adds that medicine, test or cost
  - chatting with the AI: the app periodically summarizes chats into short facts, such as "worried about her A1C" or "can't afford her inhaler"
  - check-ins, readings and wins
- Parts of this exist today: `src/lib/memory.ts`, the "deep memory" step in `src/lib/graph.ts`, and `pill-scan.tsx` and `lab-photo.tsx`.
- Rules for anything learned this way:
  - Show it: "I noticed you take metformin. Add it to your profile?"
  - Let people see, edit and delete everything learned, in one place.
  - Prefer the phone over the cloud. Never send it to a third-party AI without clear consent.
  - Use it visibly, so people feel the app getting smarter for them.

## Show, don't just tell (standing request from the user)

The user wants **more visuals in AI answers**: charts, diagrams, price comparisons, step-by-step flows, timelines, ranges. A wall of text is a finding.
- Today the chat renders bar charts (a fenced `chart` block) and step diagrams (a fenced `flow` block) in `src/components/markdown.tsx`. The AI is told how to use them in `src/lib/persona.ts` (`How answers should look`), but only "when they help", so they rarely appear.
- Good fits for each promise:
  - **Doctor**: a where-to-go flow, or cost bars comparing telehealth, urgent care and the ER.
  - **Medicine**: price bars by pharmacy or by coupon versus cash.
  - **Labs**: result ranges ("your value sits here") and price bars by lab.
- New visual types (range gauge, timeline, comparison card) are welcome. The architect picks how to draw them; the Imagineer decides where they create a "wow, I get it" moment.
- Every visual needs an accessibility label that reads the numbers out loud.

## Where things are

- Home has three big doors: `src/app/(home)/index.tsx`.
- Each door opens a hub with one big starting action: `src/lib/needs.ts` (doctor, medicine, labs, plus other needs) and `src/app/(home,you,map,more,ask)/need/[id].tsx`.
- About 60 single-purpose tools live in `src/app/(home,you,map,more,ask)/tools/`. Their list is in `src/lib/features.ts`. **This sprawl is a known reason the app feels scattered.**
- Plain-language guide: `src/app/guide/`.
- Account, sign-in and Plus: `src/app/more/`. Sign-in is Apple, Google or an emailed link (`src/lib/auth.ts`).
- Shared UI: `src/components/`. Logic: `src/lib/`.
- Docs: `docs/` (TestFlight guide, store submission, privacy page).

## The people we serve (user types)

- **Maria, uninsured, 38**: works hourly, no insurance, worried about cost first.
- **James, caregiver, 52**: manages his mother's medicines and appointments.
- **Rosa, Spanish first**: comfortable in Spanish, reads English slowly.
- **Jean, Haitian Creole first**: new to the US health system.
- **Dee, low literacy or low vision**: needs big text, short words and voice.
- **2 a.m. panic**: someone scared, maybe sick, using one hand, who needs the next step right now.

## Hard rules

- Follow `AGENTS.md` (Expo SDK rules: check the versioned docs, never trust memory).
- Ask the user before any build, App Store or TestFlight submission, spending money, creating accounts, or sending email or messages.
- Never put secrets or service keys in app code. Never commit anything in `.secrets/`.
- Only commit files you changed on purpose. Leave the user's own uncommitted edits alone.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never give a diagnosis in the app. Emergency signs always point to 911, and crisis signs to 988.

## How to report a finding

Use this shape so the orchestrator can merge findings from everyone:

```
- Promise: Doctor | Medicine | Labs | Foundation | Extra
  User type: who hits this
  Where: screen name and file path
  Problem: what goes wrong, in one or two sentences
  Why it matters: the effect on the person
  Fix: the concrete change
  Severity: Blocker | High | Medium | Low
  Effort: S | M | L
```

## The team

| Role | Name to call | Type |
|---|---|---|
| Orchestrator | `/orchestrate` | skill (runs in the main session) |
| Meta agent (studio manager) | `meta-agent` | agent |
| Architect | `architect` | agent |
| Imagineer | `imagineer` | agent |
| Customer journey lead | `journey-lead` | agent |
| Plain-language and bilingual writer | `plain-language-writer` | agent |
| Accessibility reviewer | `accessibility-reviewer` | agent |
| Clinical safety reviewer | `clinical-safety-reviewer` | agent |
| Privacy and App Store compliance | `privacy-compliance` | agent |
| Mobile engineer | `mobile-engineer` | agent |
| QA tester | `qa-tester` | agent |
| Release manager | `release-manager` | agent |
| Design references (Mobbin) | `mobbin-researcher` | agent |
| Performance | `performance-engineer` | agent |
| Usability testing | `usability-tester` | agent |
| Security | `security-reviewer` | agent |

Shared skills: `journey-audit`, `disney-moment`, `plain-language`, `simulator-walkthrough`, `release-checklist`.

## Decisions made by the user (2026-12-12)

- Fix all 172 findings in `docs/audits/2026-12-12-backlog.md`, not just the top 10.
- Go ahead with the 4-tab layout (Home, You, Ask, More).
- Keep the option for a personal Google AI key, behind clear per-type consent (see the privacy fixes).
- Don't wait for the user on these. Ask only about things that need a person: native-speaker review, clinician sign-off, accounts, keys, spending.

## Protected product decisions (never change without the owner's explicit OK)

These are the spirit of the app. No agent may remove, replace or "simplify" them as a side effect of a fix. If a fix seems to need it, stop and ask the owner.
- **AI:** Gemma 4 runs on the phone by default. Second: the person's own Google key for bigger Gemma models. Third, tucked away under Other options: their own Anthropic key, with the latest Anthropic models to pick from. No server-side AI, ever. The AI knows every feature of the app, recommends the right one as you talk, and uses visuals where they help.
- **Beauty:** the themed scene videos (rain, forest, sunset, waves, dawn, day, dusk, night) and the animations are part of the product. Only Reduce Motion turns them still.
- **AI persona** loads from `config/persona.json` on GitHub at launch, cached, with the built-in copy offline.
- **Every tool stays reachable** and listed on the features page; extras sit under "Advanced".
- **Privacy first:** health data stays on the phone, encrypted. Nothing leaves without the person's consent.
- **Look:** dark by default; light mode is an option in Settings.
- **Emergency help** is always reachable but calm: a two-tap "Emergency?" sheet, plus the full 911/988 bar on symptom screens and when a red flag is detected.
- **Profile first:** setting up the profile is the first experience and stays prominent on Home until done.
- **Four tabs:** Home, You, Ask, More. Super Health Plus stays hidden until it unlocks something real.

## Always say what's happening (owner's rule, Dec 2026)

Every action the person starts has four visible states, and a feature is not done until all four exist:
1. **Running**: progress, and what to do meanwhile ("Hold still · 12 seconds left", "Downloading: 40%").
2. **Done**: the result, in plain words.
3. **Saved where**: every reading or fact the person gives about themselves goes into their health graph, and the screen says so with a way to see it ("Saved to your health record · See it in My Care").
4. **Failed why**: the real reason and the next step. Never a silent restart, a silent fallback or a generic setup screen. Device limits are named and checked *before* a download: "This phone has 6 GB of memory. The bigger model needs about 8 GB, so we use the smaller one."
