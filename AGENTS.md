This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Version 2: graph and skills

- The person's health graph is the center (`docs/architecture/graph-core.md`). New inputs write points and links; answers walk the graph.
- **All personal data goes into the graph.** Every input anywhere in the app (forms, check-ins, readings, refills, plans, preferences, steps acted on) is saved as a record the graph is built from (vitals, loose_facts, conditions, …), and changing it updates the graph. Personal health data never lives only in kv/AsyncStorage; those are for settings and screen state. `scripts/graph-coverage-selftest.ts` fails on a new personal-data blob.
- Measurements take plain numbers with unit switches (height in feet + inches or cm, weight in lb or kg); never make people type units.
- Every feature the AI can use is a skill in `src/lib/skills.ts`. A new feature ships with its skill entry (kind, reads, writes, confirm). Run `bun scripts/skills-selftest.ts` and regenerate the map with `bun scripts/skills-map.ts`.
- New features attach as a quiet link to the thing they help (a medicine, result, reading, visit) in `src/lib/next-steps/links.ts`, not as another button on Home.

## Agent team

Super Health has a team of agents in `.claude/agents/` and shared skills in `.claude/skills/`. Start with `.claude/team-brief.md`: it holds the three promises (talk to a doctor, affordable medicine, affordable lab tests), the user types, the finding format, and the "show, don't just tell" rule for AI answers. Use the `orchestrate` skill to run several agents together (audits, multi-part features, releases).
