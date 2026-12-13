# AI v2: Gemma on the phone, visuals by default, learning with consent

Decision record, December 12, 2026 (wave 3B, corrected the same day by the owner). Backlog: B-048, B-049, B-056, B-058, B-059, B-063, B-067, B-068, B-069, B-082, B-083.

## The decision

Super Health's AI is **Gemma 4 running on the phone** (react-native-litert-lm, Gemma 4 E2B or E4B, `src/lib/ai.ts`). That is the default and the point of the app: private, free, works offline once downloaded.

There is **no Super Health server AI**: no proxy, no Edge Function, no usage table, no anonymous sign-in for AI. A first version of wave 3B (commit 4bd8d5c) added one; it was removed.

## Engines, in the order the app offers them

`engineKind()` in `src/lib/ai-engine.ts` reads the saved engine id:

1. **`'device'` — Gemma 4 on the phone (default).** A one-time download (E2B about 2.6 GB, E4B larger), best on Wi-Fi. Nothing leaves the phone, so no consent is needed. Sizes are picked in AI settings.
2. **A Google model id — the person's own Google key** (`src/lib/cloud-ai.ts`). For bigger Gemma models. The picker lists Gemma first under "Bigger Gemma models with your Google key", then Gemini. Called straight from the phone to Google; key in the Keychain (expo-secure-store).
3. **A `claude-…` id — the person's own Anthropic key** (`src/lib/anthropic-ai.ts`), under **Other options** in AI settings, not promoted. Default model `claude-sonnet-5-5`, other models from the key's own list. Called straight from the phone to Anthropic's Messages API (plain fetch, `x-api-key`, `anthropic-version: 2023-06-01`), low effort, server-side refusal fallback on models that support it. Key in the Keychain. Sensor tools are not offered on this path.

Any unknown or old saved id (for example `superhealth`) falls back to the phone.

## First-time setup (`AIGate`, `src/components/ai-ui.tsx`)

- Main choice: "Gemma AI, right on your phone" — size, Wi-Fi, stays private, free, one button to download. If it was downloaded before, it loads straight away.
- Second, smaller: "Use my own Google key for bigger Gemma models ›" opens AI settings.
- All words through `useT` (`src/i18n/ai.ts`, en/es/ht; es and ht NEED NATIVE REVIEW).

## Consent (`src/lib/consent.ts`)

- On-device Gemma needs none.
- Each own key (Google, Anthropic) has its own agreement and the same 5 per-type switches (list, health, location, notes, background), all off until turned on. The card names who receives the data.
- `cloudAllows(kind)` answers only for the key in use right now (ai.ts keeps it in step); it is false on the phone, so existing callers (`!cloud || cloudAllows(k)`) did not change.
- Without `background`, jobs the person didn't start (daily brief, deep memory, chat summaries) use Gemma on the phone if it is loaded, or wait.

## Kept from wave 3B

- **Visuals by default** (`src/lib/ai-format.ts`): the persona FORMAT asks for a block for prices, numbers, steps and time; `enrichAnswer` turns plain price lists into `compare` blocks (care places from `care-costs.ts`, other prices marked estimate), same-unit lists into `chart`, numbered steps into `flow`. Max 2 visuals, none in emergencies, no bar charts for lab values or doses. Every chart and compare/range/timeline block has **Read as text** (`markdown.tsx`).
- **Safety post-check** (`safetyPostCheck`): adds the prescriber/pharmacist line or "Only your doctor can say what this means for you" when needed. **Red flags are checked before any model call** (chat.tsx, ask.tsx).
- **Learning** (`ai-learn.ts`, `noticed.ts`, `ai-summary.ts`): chat summaries and `facts.suggest` run on whichever engine is active — Gemma on the phone by default; with an own key only if `background` is allowed; otherwise skipped quietly. Photo reads propose facts. The "I noticed" inbox shows at most 3 with Yes / Not right / Edit; rejected facts are never re-proposed; nothing is confirmed without a yes.
- **Persona** (`config/persona.json`): the words.md persona, bundled, no launch fetch. `node scripts/check-ai-prompt.mjs` checks banned words and that SAFETY is present.

## Rejected

- **Super Health cloud AI (Supabase proxy, any provider)**: rejected by the owner. The app's promise is private AI on the phone; a server would add cost, a data processor and a privacy story to defend.
- **Signing people in (even anonymously) to use AI**: not needed without a server.
- **Sensor tools for the Anthropic path**: not offered; they stay on-device and on the Google path.
- **Model-based post-check**: regex post-check is instant, offline and testable.

## Test

- `bun scripts/ai-selftest.ts` (post-check, summarizer parser, engine choice, Anthropic request body).
- `node scripts/check-ai-prompt.mjs`.
- On a phone: first open → Download Gemma → ask "Where can I get atorvastatin cheap?" (expect a compare block with Read as text) → New chat → check the "I noticed" card. Then AI settings → add a Google key → agree → pick a bigger Gemma model.
