---
name: journey-audit
description: Method for auditing a Super Health customer journey end to end, from a person's worry to a real win, for one of the three promises (doctor, medicine, labs) and one user type. Use when mapping journeys, counting friction, or judging whether tools help or bury a promise.
---

# Journey audit

Read `.claude/team-brief.md` first for the promises and user types.

## Steps

1. **Pick the journey and the person.** For example: "Medicine, as Rosa (Spanish first)."
2. **Write the worry and the win.** For example:
   - Worry: "My inhaler costs $60 and I have $20."
   - Win: "I found it for $18 at a pharmacy near me."
3. **Find the entry points**: the Home door, chat or "ask anything", widgets, notifications, and deep links. Test the main one fully, and spot-check the rest.
4. **Walk it in the simulator** (`simulator-walkthrough` skill). For every screen, record:
   - the screen name and file path
   - what the person is trying to do
   - taps and decisions needed
   - words they must read, and any jargon
   - whether the next step is obvious (yes/no)
   - how they feel: anxious, confused, neutral, relieved or confident
5. **Mark the problems**:
   - **Dead end**: no next step.
   - **Loop**: they end up back where they started.
   - **Fork overload**: more than 3 equal-looking choices.
   - **Detour**: the job needs a tool that isn't linked from this hub.
   - **Wall of text**: the answer needs a chart or diagram and has none.
   - **Leak**: anything that could make someone give up or call someone else.
6. **Measure**: taps to the win, screens to the win, and whether they reached the win at all. The aim for each promise is the win within 5 taps from Home.
7. **Tool fit**: for each tool touched, which promise does it serve? Recommend keep, merge into another tool, move, or hide.

## Output

A table per journey: Step | Screen (file) | Action | Taps | Feeling | Problem. Then the findings in the team-brief format. End with the one change that would help this journey most.
