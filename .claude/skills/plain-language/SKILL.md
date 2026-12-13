---
name: plain-language
description: Super Health's rules for plain, warm, multilingual writing (English, Spanish, Haitian Creole) at about a 6th-grade reading level, including how AI answers should use charts and diagrams. Use when writing or reviewing any words a user will see or the AI persona instructions.
---

# Plain language for Super Health

## Rules

1. **Short.** Most sentences are under 15 words. One idea per sentence.
2. **Common words.**

   | Instead of | Write |
   |---|---|
   | obtain | get |
   | physician | doctor |
   | medication | medicine |
   | laboratory | lab |
   | affordable options | lower prices |

3. **Say what to do next.** Every screen and answer ends with an action.
4. **Buttons say the result**: "Find a cheaper price", "Call 911", "Find a lab near you". Never "Submit", "Continue" or "OK" alone.
5. **Numbers beat adjectives**: "about $40" beats "affordable", and "15 minutes" beats "quick".
6. **Explain a medical word once**, the first time, when people need it: "A1C (your average blood sugar over 3 months)".
7. **Warm, not cute.** Calm and kind. No exclamation marks in health warnings. No blame ("you forgot").
8. **Name the promises the same way everywhere**: See a doctor, Pay for medicines, Get lab tests.
9. **Honest**: estimates are called estimates, and the app never promises what it can't control.

## Show, don't just tell (for AI answers)

When an answer has numbers that can be compared, steps, or a range, it should include a visual:
- **Prices or amounts**: a `chart` block (bar chart).
- **Steps or "where to go"**: a `flow` block.
- **A result against a normal range**: a chart now. Later, a range gauge if the architect adds one.

The words around the visual should say what it shows in one line, so screen readers and quick readers get it too. The formats are defined in `src/lib/persona.ts` and rendered in `src/components/markdown.tsx`.

## Languages

- **Spanish** (`es`): natural, warm, Latin American Spanish. Use "usted" in health content. Keep it as short as the English.
- **Haitian Creole** (`ht`): simple, spoken-style Kreyòl. Flag anything for a native speaker to check.
- Never translate word for word. Translate the meaning and the action.
- Check that the longer strings still fit the buttons in big-text mode.

## Quick test

Read it out loud. Would a tired, worried person understand it the first time, on a small phone, in their own language? If not, cut and simplify.
