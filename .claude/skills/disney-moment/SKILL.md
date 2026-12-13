---
name: disney-moment
description: Method for finding and designing "Disney moments" in Super Health — peaks of relief, delight and confidence — across the three promises (doctor, medicine, labs), including visual moments in AI answers. Use when designing onboarding, celebrations, handoffs, or making the app feel cohesive and magical.
---

# Disney moments

Read `.claude/team-brief.md` first.

## The idea

People remember the peak and the end of an experience, not the average. So:
- Remove the valleys: confusion, waiting, dead ends.
- Build one clear peak per journey, then end every journey on a high note.
- Make the whole thing feel like one place, with one story.

## Find the moments

For each promise, ask:
1. **The turn**: when does "I'm worried" become "I've got this"? That's where the peak belongs.
   - **Doctor**: "Here's where to go, about what it costs, and it's going to be OK."
   - **Medicine**: "You just saved $42."
   - **Labs**: "This lab does it for $29, 2 miles away." Later: "Your result is in the normal range. Here's what that means."
2. **The proof**: what can the person see that makes the win real? A number, a chart, a map, a checkmark.
3. **The end**: what's the last thing they see? It should be a clear next step, plus a small "nice work".
4. **The first time**: what makes someone feel this app is for them in the first 60 seconds, before they're asked for anything?

## Design each moment

For each moment, cover:
- **Promise and user type.**
- **Trigger**: what the person just did.
- **What they see**: words, visual (chart, number reveal, map), and motion.
- **What they feel**: relief, pride, or "wow, I get it".
- **Senses**: haptics (`src/lib/haptics.ts`), celebration (`src/components/celebrate.tsx`), and sound only if it's helpful and can be turned off.
- **Visual**: if numbers or steps are involved, use a chart or flow (the `chart` and `flow` blocks in `src/components/markdown.tsx`), or propose a new visual type.
- **Guardrails**:
  - It must respect Reduce Motion.
  - It must take under a second to see.
  - It must never slow down an urgent path.
  - It must be honest: no fake savings, no promises the data can't back.
- **Effort**: S, M or L.

## Cohesion checklist

- [ ] One voice in every screen, in all three languages.
- [ ] The same names for the three promises everywhere.
- [ ] Every screen has one obvious main action and one obvious way back home.
- [ ] Hubs feel like rooms of the same house, not different apps.
- [ ] Wins are remembered and celebrated later, for example "You've saved $120 this year".

## Output

A ranked list of Disney moments: Promise | Moment | What they see | Feeling | How to build it | Effort. The top 3 should be buildable soon.
