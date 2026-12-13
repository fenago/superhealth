# AI v2: Super Health AI, visuals by default, learning with consent

Decision record, December 12, 2026 (wave 3B). Backlog: B-048, B-049, B-056, B-058, B-059, B-063, B-067, B-068, B-069, B-082, B-083.

## What

1. **Three engines, one entry point** (`src/lib/ai.ts` `runAI`).
   - **Super Health AI** (new, default offer): the app's own cloud AI through the Supabase Edge Function `supabase/functions/ai-answer`. No provider key in the app. Client: `src/lib/ai-cloud.ts`, pure payload builder: `src/lib/ai-payload.ts`.
   - **Your own Google key** (kept, by the person's decision): `src/lib/cloud-ai.ts`, unchanged.
   - **Private mode**: the on-device Gemma model, a Wi-Fi download, offered beside Super Health AI on first open.
2. **Consent per provider** (`src/lib/consent.ts`). Each cloud provider has its own agreement and the same 5 per-type switches (list, health, location, notes, background), all off until turned on. `cloudAllows(kind)` answers for the active provider, so existing callers did not change. The consent card names the provider (Anthropic) and says the question is not kept or used for training.
3. **The function** (`supabase/functions/ai-answer/index.ts`): verifies the Supabase JWT (anonymous sign-in allowed), counts questions in `ai_usage` (migration `20261212000000_ai_usage.sql`, RLS on, service role only), validates size, builds the system prompt as `SERVER_HEADER + app instructions + SAFETY` (SAFETY last, server-owned in `prompt.ts`), calls the provider (`AI_PROVIDER`: anthropic default with `claude-sonnet-5-5`, effort low, refusal fallback; or google), and logs counts only.
4. **Visuals by default.** The persona FORMAT now requires a block whenever an answer has prices, numbers to compare, steps or things over time, with the app's own care-place prices in the prompt. When the model forgets, `enrichAnswer` (`src/lib/ai-format.ts`) turns plain price lists into `compare` blocks (care places use `care-costs.ts` numbers, other prices are tagged estimate), same-unit lists into `chart`, and numbered steps into `flow`. Max 2 visuals; none in emergency answers. Lab values and doses never become bar charts. Every chart and compare/range/timeline block has a "Read as text" toggle showing the same text VoiceOver reads (`markdown.tsx`).
5. **Safety post-check** (`safetyPostCheck`): adds "Don't start, stop or change a medicine without your prescriber or pharmacist" or "Only your doctor can say what this means for you" when the answer reads like a medicine change or a diagnosis. Red-flag detection still runs before any model call (chat.tsx, ask.tsx unchanged in that respect).
6. **Ongoing personalization** (`src/lib/ai-learn.ts`, `src/lib/noticed.ts`, `src/lib/ai-summary.ts`).
   - When a chat ends (New chat, leaving the screen, app to background): unanswered "remember this?" items go straight to the inbox (no model call), and chats of 4+ turns are queued for a 3-5 line summary.
   - The queue is drained gently: app in front, AI idle, at most 6 a day, 30 minutes apart, and only on the phone model or a cloud AI the person allowed to run in the background. Summaries go to `chat_summaries`; facts are proposed with `source='chat'`, `source_ref` = summary id.
   - Pill, lab and bill photo reads propose facts too (`source='photo'`); saving on the photo screen removes the duplicate suggestion.
   - Everything is `status='suggested'`. The "I noticed" inbox (`src/components/noticed-inbox.tsx`) shows at most 3 with Yes / Not right / Edit. Not right = `rejected`, never proposed again (dedupe checks every status). Unsure conditions become "Possible: …" worries that expire.
7. **Persona** (`config/persona.json`): the words.md "trusted nurse who is also good with money" persona, bundled. It is no longer fetched from GitHub at launch; `node scripts/check-ai-prompt.mjs` checks banned words and that app and server SAFETY match.

## Why

- First open must work without a 2.6 GB download (B-056); a key in the app would leak, so a proxy owns it.
- Reusing the consent switches per provider keeps one mental model for people and for App Review 5.1.2(i).
- Prices are where the model is most likely to be wrong and most harmful; code fills care prices from our own table.
- Learning must never surprise anyone: nothing is confirmed without a yes, and nothing is re-asked after a no.

## Rejected

- **SSE streaming from the function**: deferred. Answers arrive whole (low effort keeps them quick); the UI already shows "Thinking…". Add when measured latency needs it.
- **Sensor tools (steps, sleep) for the cloud**: not sent. Tools stay on-device and Google-key paths only.
- **Prompt fully on the server**: the app still sends its persona/FORMAT so device and cloud answers match; the server wraps it and owns SAFETY.
- **Signing people in to use AI**: a separate anonymous Supabase client (`sb-superhealth-ai-anon`) is used, so the app never shows as signed in.
- **Image resizing with a new native module**: photos are taken at quality 0.5 without EXIF, and both ends cap size. A 1.5 MP resize is still open (B-058).
- **Model-based post-check**: regex post-check is instant, offline and testable; the model check can come with the eval set.

## Deploy (not done in code)

1. Supabase dashboard → Authentication → enable **Anonymous sign-ins**.
2. `supabase db push` (or apply `supabase/migrations/20261212000000_ai_usage.sql`).
3. `supabase secrets set ANTHROPIC_API_KEY=… AI_PROVIDER=anthropic AI_MODEL=claude-sonnet-5-5 AI_DAILY_LIMIT=50 AI_DAILY_LIMIT_ANON=25` (optional: `AI_MAX_TOKENS`, `AI_EFFORT`, `GOOGLE_AI_KEY` when `AI_PROVIDER=google`).
4. `supabase functions deploy ai-answer`.
5. Sign a zero-data-retention / no-training agreement with the provider before release, and set a spend cap in the provider console.

## Test

- `bun scripts/ai-selftest.ts` (post-check, summarizer parser, payload builder; 51 checks).
- `node scripts/check-ai-prompt.mjs`.
- On a phone: first open → Use Super Health AI → agree → ask "Where can I get atorvastatin cheap?" (expect a compare block with Read as text), then New chat and check the "I noticed" card.
