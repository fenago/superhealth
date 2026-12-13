---
name: orchestrate
description: Run the Super Health agent team. Use when the user asks for an audit, a multi-part feature, a release, or says "orchestrate" or "get the team on it". Plans the work, sends it to the right agents in parallel, merges their findings into one ranked report organized by the three promises (Doctor, Medicine, Labs), and stops to ask the user before builds, spending or sending anything.
---

# Orchestrate the Super Health team

You are the producer. The main session runs this skill because agents can't call other agents. Read `.claude/team-brief.md` first.

## 1. Frame the request

- Restate the goal in one line, and say which promise or promises it touches: Doctor, Medicine, Labs, Foundation.
- Decide the mode:
  - **Audit**: find and rank problems.
  - **Build**: design, implement, test.
  - **Release**: ship to TestFlight or the App Store.
- If the scope is unclear, ask one question. Otherwise go.

## 2. Pick the team

| Need | Agents |
|---|---|
| Does it feel cohesive and delightful? | `imagineer`, `journey-lead` |
| Can people finish the three journeys? | `journey-lead`, `qa-tester` |
| Words, tone, translations | `plain-language-writer` |
| Big text, VoiceOver, contrast | `accessibility-reviewer` |
| Health accuracy, emergencies, AI safety | `clinical-safety-reviewer` |
| Data, secrets, App Store rules | `privacy-compliance` |
| Structure, navigation, AI plumbing, new visuals | `architect` |
| Writing the code | `mobile-engineer` |
| Shipping | `release-manager` |
| Improving the team itself | `meta-agent` |

Send independent agents together in one message, so they run in parallel. Give each one a short brief covering:
- the goal
- which promise or promises
- the files or screens in scope
- what to leave alone
- "report in the team-brief finding format"

## 3. Modes

### Audit (the deep audit)

There is one simulator, and agents tapping it at the same time collide. So exactly one agent drives it.

1. **In parallel**:
   - `qa-tester` walks every journey in the simulator and saves numbered screenshots plus a `walkthrough.md` of notes to a shared audit folder in the scratchpad.
   - At the same time, the code-only reviewers start: `clinical-safety-reviewer`, plus `privacy-compliance` if a release is near.
2. **Then, in parallel**, using the screenshots, the notes and the code: `journey-lead`, `imagineer`, `plain-language-writer`, `accessibility-reviewer`. Each writes its findings to the audit folder. If one needs to see a specific screen again, it asks the orchestrator rather than driving the simulator.
3. **Then**: `architect`, with the journey findings, to judge whether the structure (tool sprawl, navigation) causes the problems.

If the agent types aren't loaded yet (they load when a session starts), run each one as `general-purpose`, told to act as the agent defined in its `.claude/agents/<name>.md` file.
4. **Merge**:
   - Remove duplicates.
   - Where agents disagree, decide and say why. Safety wins over delight, and clarity wins over cleverness.
   - Rank by impact on the three promises, then by effort.
5. **Write** the report to `docs/audits/<YYYY-MM-DD>-audit.md`, with these sections:
   - **Summary**: the 5 most important things, in plain words.
   - **Doctor**, **Medicine** and **Labs**: for each, a journey map, findings, and the Disney moment to build.
   - **Show, don't just tell**: where AI answers need charts or diagrams.
   - **Foundation**: safety, accessibility, privacy.
   - **Extras**: tools to merge, move or hide.
   - **Top 10 fixes**: ordered, with effort.
   - **What we couldn't test.**
6. Give the user the summary and the top 10. Ask which to build first.

### Build

1. Spec it: `architect` for structure, `imagineer` for the experience, `plain-language-writer` for the words.
2. Build it: `mobile-engineer`. Use one engineer per set of files, so no two of them edit the same file.
3. Check it, in parallel: `qa-tester`, plus `clinical-safety-reviewer` if it touches health content, plus `accessibility-reviewer`.
4. Fix what they find, then report.

### Release

Run the `release-checklist` skill with `release-manager`. Stop and ask the user before any build or submission.

## 4. Always

- Keep the three promises visible in every plan and report.
- Ask the user before: builds, submissions, spending, creating accounts, or sending email or messages.
- Check agents' claims before repeating them. If an agent says "fixed", look at the diff or the screen.
- After a big run, you may ask `meta-agent` to tighten any agent that drifted.
