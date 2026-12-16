# Testing and bug-finding playbook

Instructions for an AI coding agent. Paste this into the project's `AGENTS.md` or `CLAUDE.md`, then fill in the "This project" section.

**The main idea:** a change isn't done when the code looks right. It's done when you have watched it work, and watched the test fail without it.

## This project (fill in)

- Type check: `<command>`
- Lint: `<command>`
- All tests: `<command>`
- One test: `<command>`
- Start the app: `<command>`
- Where tests live: `<folder>`
- Must never break: `<3 to 5 rules, such as "never lose a saved record">`
- Ask me before: `<deploys, spending, sending messages, deleting data>`

## The loop for every change

1. **Read first.** Find where the data comes in, where it is saved, and every place that reads it.
2. **Make the smallest change that fixes the cause**, not the symptom.
3. **Check the other readers.** If you changed what a value can look like, search for everything that uses it.
4. **Add a test** for the new behavior.
5. **Run the type check, lint, the new test and the related tests.**
6. **Use the real app.** Do what a person would do, and look at the screen.
7. **Fix what you notice** along the way, if it is in scope. If it isn't, report it.
8. **Report honestly:** what works, how you checked, and what you did not check.

## When a test fails

- Never change or skip a test just to make it pass.
- Find the cause before editing anything. Follow one real example from start to finish.
- "It was already failing" is not an answer. Find out why; it is often a real bug.
- Decide which is wrong, the code or the test, and say why.
- If your own example gives a strange result, check the example too. Build test data with the app's real functions so it has the right shape.

## Prove the fix

1. Write a test that reproduces the bug.
2. Take the fix out. The test must **fail**.
3. Put the fix back. The test must **pass**.

A test that passes both ways proves nothing.

## What to test

| Kind | Examples |
|---|---|
| Normal | The thing most people will type or tap |
| Empty | Blank, spaces only, "not sure", no data at all |
| Partial | Only a year, only a first name, half a record |
| Messy | Typos, odd capitals, curly quotes, extra spaces |
| Impossible | Future dates, an end before a start, negative amounts |
| Boundaries | Exactly at the limit, one below, one above |
| Repeats | Saved twice, imported twice, the same item under two names |
| Languages | Every language the app supports |
| Unchanged | Open, change nothing, save: nothing should change |
| Undo | Add, then remove: is everything back as it was? |
| Scale | 10 times and 100 times the normal amount of data |
| Failure | No internet, permission denied, a full disk, a slow reply |

When the app can't understand something, it should ask again, never guess.

## Where bugs usually hide

- **Two rule lists that should match but don't.** One part allows something and another quietly drops it. Add a test that compares the lists.
- **Silent drops.** Look for empty `catch` blocks, `continue`, early `return`, and filters that don't log anything.
- **Saving too much.** An edit form that rewrites every field can erase data the person never touched. Save only what changed.
- **One field with several meanings.** A "date" that is sometimes a start, an order or a refill needs its source kept with it.
- **Shared layout.** If one screen has a problem, check whether the shared component causes it everywhere.
- **Old data.** Records saved by an earlier version may not fit the new rules.

## Check it on the real screen

- Restart the app first, so you aren't looking at an old version.
- Take a screenshot before and after each step, and read it.
- Turn on the on-screen keyboard. Does it cover the field or the Save button?
- Can a new person tell what to tap? Are two labels easy to confuse?
- Does the screen say what was saved, or exactly what went wrong?
- Try large text, dark mode and a small screen.
- Put back any data you changed while testing.

## Tests that guard the whole project

Write small scripts that check rules, not just functions. They catch mistakes nobody was looking for.

- **Coverage:** every place that saves personal data is on an approved list, and a new one fails the test.
- **Contracts:** both sides of a connection agree on names, types and allowed values.
- **Translations:** every phrase exists in every language.
- **Round trip:** save, load and save again gives the same result.
- **Safety:** forbidden words, actions or data never appear.
- **Speed:** key actions stay under a set time, measured on a real device when possible.

## Working with helper agents

- Give each one a clear goal, its own files, and what "done" means.
- Never let two agents edit the same file at once.
- Treat "fixed" as a claim. Read the change and run the tests yourself.
- Ask every agent to list what it did **not** verify.
- If tuning against test data, keep a separate hidden set that nobody tunes on.

## Before you say "done"

- [ ] Type check and lint are clean
- [ ] The new test fails without the change and passes with it
- [ ] Related tests pass, with real counts reported
- [ ] I used the feature in the running app
- [ ] Every other reader of the changed data still works
- [ ] Test data and temporary files are cleaned up
- [ ] No passwords, keys or personal data in code, tests or logs
- [ ] The report says what was not tested

## How to report

Keep it short and in plain words:

1. **What changed**, as the person using it will notice it.
2. **Problems found and fixed**, and what each one would have caused.
3. **How it was checked:** tests run, and what was seen on screen.
4. **Not checked:** devices, languages or cases still open.
5. **One question**, only if a decision is needed.

Never say "should work". Say "I ran it and saw this" or "I have not tested this".

## Testing an AI chat

Checking that a question reaches the AI is not enough. Read what the AI answers.

1. Keep a list of the plain questions people really ask, in every language, and run all of it after any change: alone, as a follow-up, and after an unfinished question.
2. Run the list through the **real model** and read the answers (here: `scripts/chat-real-answers.py` and `.ts`). Check every number against the record.
3. Let code do what must be exact: lists, dates, high or low, up or down, emergencies. The AI explains; it does not copy.
4. Test it on screen with real typing: autocorrect, a fast return key, the keyboard closing, New chat mid-answer.
5. Test when the AI is off, still loading, out of memory, offline and stopped. Each one gives an answer or a reason, never an endless wait.
