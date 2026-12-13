# Privacy, security and App Store compliance audit (privacy-compliance)

Scope: code and config review only (no simulator, no app edits). Date: 2026-12-12. Repo: /Users/ernestolee/ClaudeProjects/SuperHealth.

**Limits:** The Supabase MCP returned "Not connected", so I could not run `get_advisors`, `list_tables` or `list_edge_functions` for project ygdswggaxtyzlcscgdrf. The repo has no `supabase/migrations/` or `config.toml`, so I could not verify row-level security from code. Reconnect the Supabase MCP (via /mcp) and run the security advisors before TestFlight.

**Secrets check: clean.** No service-role key, `sb_secret_`, RevenueCat `sk_`, Google `AIza` key, JWT or private key appears in tracked files or anywhere in git history. `.secrets/` (two App Store Connect `.p8` keys) is gitignored and has never been committed. `src/lib/config.ts:9-10` holds only the Supabase URL and the publishable key, which is fine. The RevenueCat keys come from env vars and are empty for now. `eas.json` (uncommitted edit) points at `./.secrets/AuthKey_….p8` by path and includes the key ID and issuer ID. Those are identifiers, not secrets, so committing them is fine as long as the `.p8` file itself stays ignored.

---

## Findings (most severe first)

- Promise: Foundation (affects Doctor, Medicine and Labs answers)
  User type: anyone who pastes a Google AI key (James the caregiver, power users)
  Where: Today brief `src/components/today.tsx:68-93`, deep-memory ingest `src/lib/graph.ts:205-212` (fed by doctor-visit transcripts `src/app/(home)/tools/visit.tsx:72`, translator `translate.tsx:114` and Magic Snap `snap.tsx:241`), cloud path `src/lib/ai.ts:205-218`, Gemini tool calls `src/lib/sensor-tools.ts:150-200` (`get_health_data`, `get_health_trends`, `get_saved_readings`, `get_medicines`, `get_location`, `search_health_history`)
  Problem: With a Google key saved, Apple Health readings (heart rate, BP, glucose, weight, sleep) and saved readings, reminders, memory facts and location go to Google's Gemini API. That includes **background jobs the person never tapped**: the daily brief runs by itself when Home opens, and visit transcripts (which include the doctor's voice) are sent off for graph extraction. The AI-settings disclosure (`ai-settings.tsx:130-132`) only names "questions, photos and the summary of your list". The privacy policy and the HealthKit purpose string (`app.json`, NSHealthShareUsageDescription) both say Apple Health data "never" leaves the phone. Free keys let Google train on what it receives.
  Why it matters: This is HealthKit data going to a third party AI service that may use it to train models, with no explicit consent. It conflicts with App Review Guideline 5.1.2(i), which requires explicit permission before sharing personal data with third-party AI, and with 5.1.3(i) on HealthKit data. It also makes our own policy and purpose strings untrue.
  Fix: When the engine is cloud, (a) never run background AI jobs (`today.tsx` brief, `graph.ts` ingest): keep them on-device or skip them; (b) remove the HealthKit tools (`get_health_data` and `get_health_trends`) from `GEMINI_TOOLS`, or ask each time with a one-tap "Send my Apple Health numbers to Google?" prompt; (c) add an explicit consent screen when the key is saved that lists Apple Health, readings, location and visit notes; (d) update `privacy.ts`/`docs/privacy.html` and the Health, camera and photo purpose strings to say "unless you turn on your own Google key".
  Severity: Blocker
  Effort: M

- Promise: Foundation
  User type: everyone, especially Maria and James, who trust "Clear my info"
  Where: `src/app/more/index.tsx:125-127`, `src/app/build.tsx:307-318`, `src/lib/profile.ts:38-43`, `src/lib/store.ts:24-44`
  Problem: "Clear my info" says it "removes everything you entered from this phone", but `clearForm()` only deletes the active person's My list (`hsl-profile`). Memory facts, the knowledge graph (visit transcripts), readings, mood, journal and dose logs, the emergency card (also mirrored to the widget App Group), household income, family profiles, the cached AI brief and the reminders all stay. `store.ts` also deliberately keeps the pre-SQLite AsyncStorage copy of all old data "as a backup" forever, so even a full SQLite wipe would leave a plaintext duplicate.
  Why it matters: A person who believes they erased their health history (for example before handing the phone over, or out of fear) has not. The privacy policy names this button as the way to delete data, so the policy is wrong too.
  Fix: Add a real "Erase everything on this phone" that drops both SQLite tables, clears the legacy AsyncStorage (`AsyncStorage.clear()` from the raw package), deletes the graph and vectors, cancels notifications and the geofence, clears the widget App Group and removes the Google key from the Keychain. Keep "Clear my list" as its own label for the narrow version. After a successful import, delete the legacy AsyncStorage copy (or do it after one release).
  Severity: High
  Effort: M

- Promise: Foundation
  User type: anyone who signed in with Apple and then deletes their account
  Where: `supabase/functions/delete-account/index.ts:28`, `src/lib/auth.ts:192-198`
  Problem: The function calls `auth.admin.deleteUser`, and that's all. It does not revoke the Sign in with Apple token (Apple's `/auth/revoke` REST call). It also leaves the RevenueCat customer (keyed by the Supabase user ID) in place. Because there are no migrations, I can't tell whether any public tables reference `auth.users`. A foreign key without `ON DELETE CASCADE` would make the delete fail, and a missing one would leave orphaned rows.
  Why it matters: Apple requires apps that offer Sign in with Apple to revoke the user's tokens when they delete their account, and reviewers do check this. Leftover rows also mean "removes it from our servers" isn't fully true.
  Fix: In the edge function, look up the user's Apple identity. Store the Apple refresh token at sign-in, or use Supabase's Apple provider token. Then call `https://appleid.apple.com/auth/revoke` with a client secret built from a server-side Apple key kept in Edge Function secrets, never in the app. Also call RevenueCat's `DELETE /v1/subscribers/{id}` with a server-side secret key. Check with the advisors and `list_tables` that every user-owned table cascades on delete.
  Severity: High
  Effort: M

- Promise: Extra (Plus)
  User type: everyone who opens More → Super Health Plus; App Review
  Where: `src/app/more/plus.tsx:9-20, 65, 91-93`, `src/lib/plus.ts`, `src/lib/config.ts:12-13`
  Problem: (1) Plus doesn't actually unlock anything. Nothing outside `more/` reads `plus.plus`, and the "Plus adds" items (family profiles, backup, monthly report, longer sound checks) are either already free or not built. (2) The trial timeline promises "Day 5: We remind you the trial is ending", but no code sends that reminder. (3) The screen shows no price, billing period, Terms of Use (EULA) link or privacy policy link. It relies on the RevenueCat dashboard paywall, which isn't verified. (4) With the RevenueCat keys empty, which is the TestFlight state today, the main button reads "Coming soon".
  Why it matters: This breaks Guideline 3.1.2: subscriptions must deliver ongoing value, and the purchase flow must show price, duration and links to the Terms and privacy policy. It also breaks 2.1/2.3, which reject placeholder ("Coming soon") features and features that are advertised but missing. The made-up reminder is a consumer-protection risk.
  Fix: For this build, hide the Plus row and screen until IAP products exist and something is really gated. Before launch, show only features that work, show price, period and trial terms from the RevenueCat offering, add Terms of Use and privacy links on the screen, and either schedule a local notification for day 5 or remove that step.
  Severity: High
  Effort: S (hide now) / M (launch properly)

- Promise: Foundation
  User type: everyone; App Review reads the policy
  Where: `docs/privacy.html`, `src/lib/privacy.ts` (the two copies match each other)
  Problem: The policy says things the app doesn't do, and leaves out things it does:
  - It says Apple Health data is "never" sent anywhere. That is false with a Google key (see finding 1).
  - It says we use no "third-party SDKs that collect data". RevenueCat does, once it's switched on: app user ID, purchases and device info.
  - It says medicine names go to the FDA and "never your … health details". Medicine names are health details. RxNorm and MedlinePlus (NLM) and the NPI Registry (`src/lib/health-apis.ts:44-95`) aren't mentioned at all.
  - It doesn't mention the GitHub persona fetch on every launch (`src/lib/persona.ts:15,104`), which reveals the user's IP address.
  - It doesn't mention calendar access, the always-on pharmacy geofence, or the lock-screen emergency widget.
  - It says location "is only passed to your maps app", which contradicts the weather and geofence features.
  - The Children section says the app "collects no information from anyone", which contradicts sign-in.
  - The only contact route is "Report a mistake", which opens a share sheet with no address.
  Why it matters: Guideline 5.1.1(i) requires an accurate policy. A mismatch with the privacy label or real behavior is a common reason for rejection and a trust problem for a health app.
  Fix: Rewrite the affected sections. Add a "Services we use" list (Supabase, RevenueCat, Expo Updates, Hugging Face, GitHub, FDA, NLM, CMS NPI, NWS, Open-Meteo, Google Gemini only with your own key). Say plainly that medicine names are sent. Add a real privacy contact email. Update the date on both copies.
  Severity: High
  Effort: S

- Promise: Foundation
  User type: Dee, Rosa, Jean (who read permission prompts literally); App Review
  Where: `app.json` infoPlist and plugin strings (generated into `ios/SuperHealth/Info.plist`)
  Problem:
  - **Microphone:** doesn't mention doctor-visit notes or the translator. Both record other people's speech.
  - **Camera:** mentions barcodes only, not photos of labels, meals and lab reports for the AI readers.
  - **Camera, Photos and Health:** all say data stays on the phone or isn't shared, which is false with a Google key.
  - **`NSLocationAlwaysUsageDescription`:** describes finding clinics in maps, which is a when-in-use purpose, not the geofence.
  - **`NSLocalNetworkUsageDescription`:** the "Expo Dev Launcher" string ends up in the native project because `expo-dev-client` is a regular dependency.
  - **`UIBackgroundModes` `audio`:** used for the overnight cough check. Reviewers often question it.
  Why it matters: Guideline 5.1.1(ii) requires purpose strings that clearly and completely describe the use. Vague or untrue strings are a common rejection, and the background audio mode usually triggers a reviewer question.
  Fix: Rewrite each string to cover every feature that uses the permission, adding "…and, only if you add your own Google AI key, sent to Google". Make the "Always" string describe the pharmacy arrival reminder. Move `expo-dev-client` to development-only builds, or confirm the production Info.plist leaves out the local-network string. Add App Review notes explaining the overnight cough check's background audio, with steps to see it.
  Severity: Medium
  Effort: S

- Promise: Foundation
  User type: App Review; anyone reading the App Store label
  Where: `ios/SuperHealth/PrivacyInfo.xcprivacy` (generated; configure via `app.json` `ios.privacyManifests`)
  Problem: `NSPrivacyCollectedDataTypes` is empty, but the app collects email, name and user ID through Supabase sign-in, and purchase history through RevenueCat once it's on.
  Why it matters: The privacy manifest, the App Store Connect privacy label and the policy should agree. Apple flags mismatches.
  Fix: Add `ios.privacyManifests.NSPrivacyCollectedDataTypes` in `app.json` for Email Address, Name and User ID (linked, App Functionality, not tracking), plus Purchase History when Plus ships. Match the App Store Connect label (draft below). Check against the Expo SDK 58 docs for the `privacyManifests` key.
  Severity: Medium
  Effort: S

- Promise: Foundation
  User type: iPhone users when the Supabase settings request fails
  Where: `src/lib/auth.ts:88-90`, `src/app/more/sign-in.tsx:54-56`
  Problem: If the `/auth/v1/settings` fetch fails, `providers()` falls back to `{ apple: false, google: true, email: true }`, and `appleAvailable()` also needs `providers().apple`. So the Google button can show up without Sign in with Apple. The same thing happens if the Apple provider is switched off in the Supabase dashboard.
  Why it matters: Guideline 4.8 requires an equivalent privacy-focused login option (Sign in with Apple) whenever Google login is offered.
  Fix: On iOS, never show Google unless Apple is also shown: make the fallback `apple: true` on iOS, or hide Google whenever Apple is hidden. Confirm the Apple provider is on in Supabase for project ygdswggaxtyzlcscgdrf.
  Severity: Medium
  Effort: S

- Promise: Foundation
  User type: everyone (AI answers for all users)
  Where: `src/lib/persona.ts:15-16, 102-115`, hidden admin screen `src/app/(home)/tools/admin.tsx` (opened by tapping the version line in More 5 times, `src/app/more/index.tsx:140`)
  Problem: The default AI persona for every user is loaded on every launch from a public GitHub raw URL and changes AI behavior without an app update. Anyone with write access to the repo (or a compromised account) could change what the health assistant tells people. A hidden 5-tap admin screen ships in the release build.
  Why it matters: Guideline 2.3.1 forbids hidden or undocumented features. Guideline 2.5.2 requires apps to be self-contained, and remote-controlled behavior gets reviewer attention. In a health app, prompt tampering is a safety risk.
  Fix: Gate `tools/admin` behind `__DEV__` (or remove it from production builds). Pin the persona to a reviewed file bundled with the app, or serve it through EAS Update so it goes through the same release process. Keep the SAFETY block local and non-overridable (it already is, so keep it that way).
  Severity: Medium
  Effort: S

- Promise: Foundation
  User type: App Review / legal
  Where: App Store Connect account (team owner "fenago")
  Problem: Guideline 5.1.1(ix) says apps in highly regulated fields such as healthcare should be submitted by a legal entity rather than an individual developer. Super Health is information and navigation, not a provider, but it helps people find doctors, records visits and reads lab results.
  Why it matters: Apps submitted from an individual account in this area are sometimes rejected.
  Fix: Confirm the developer account is an organization. In the review notes, state that the app gives no diagnosis or treatment, just information and links.
  Severity: Medium
  Effort: S

- Promise: Foundation
  User type: anyone signed in
  Where: `src/lib/auth.ts:23-27`
  Problem: The Supabase session (including the refresh token) is kept in `expo-sqlite/localStorage`, a plain SQLite file, rather than the Keychain.
  Why it matters: The risk is low (the app sandbox and data protection still apply), but it is weaker than SecureStore for a long-lived credential.
  Fix: Use a small SecureStore-backed storage adapter (large-value chunking or AES key in SecureStore, per Supabase's Expo guide).
  Severity: Low
  Effort: S

- Promise: Foundation
  User type: James, caregivers
  Where: EmergencyWidget (`app.json` widgets, `src/lib/widget-sync.ts:80`)
  Problem: The `accessoryRectangular` family puts allergies and medicines on the lock screen, readable without unlocking.
  Why it matters: This is intended for first responders, but people may not realize it's public on the lock screen.
  Fix: Explain this in the widget description and the policy, and on the setup screen. Let people choose which fields appear.
  Severity: Low
  Effort: S

- Promise: Foundation
  User type: developer hygiene
  Where: repo root (untracked `.eas-build/` with `build.tar.gz` and `SuperHealth.app`, `*.log`, `supabase/.temp/`)
  Problem: These aren't gitignored, so a `git add .` would commit build artifacts and logs. No secrets were found in them today.
  Fix: Add `.eas-build/`, `*.log`, `supabase/.temp/` to `.gitignore`.
  Severity: Low
  Effort: S

---

## Draft data map

| Data | Where stored | Sent where | Why | In privacy policy? |
|---|---|---|---|---|
| My list (age, sex, conditions, meds, allergies, labs) per person | SQLite `kv` (`hsl-profile[-id]`), plus legacy AsyncStorage copy | Nowhere by default. To Google Gemini if own key (list summary, `get_medicines` tool) | Personal plan, AI context | Yes (partly: AsyncStorage duplicate not mentioned) |
| Health memory facts (conditions, symptoms, insurance, money, care) | SQLite `kv` `hsl-memory-<id>` | Google Gemini if own key (Today brief, chat) | AI personalization | No (only "My list" described) |
| Knowledge graph and vectors (visit transcripts, Magic Snap, translations) | SQLite `kv` `hsl-graph-<id>` | Google Gemini if own key, **in the background** | Deep memory / RAG | No |
| Health logs (doses, mood, nights, hearing, vision, journal, check-ins, BP/sugar readings, wins) | SQLite `entries` | Google Gemini if own key (`get_saved_readings`, Today brief) | History, trends, reports | Partly (readings) |
| Apple Health reads (steps, HR, resting HR, sleep, BP, weight, glucose) | Read live; not persisted except what the person saves | Google Gemini if own key (tools + Today brief) | Show trends, AI brief | Yes, but says "never sent anywhere" (inaccurate) |
| Apple Health writes (BP, glucose) | HealthKit | None | Save meter readings | Yes |
| Household (state, size, income, kids, pregnant, over 65, disabled) | SQLite `kv` `hsl-household` | Nowhere seen (`check_coverage` tool result to Gemini if own key) | Coverage / aid eligibility | No |
| Family profiles (names, relation) | SQLite `kv` `hsl-people` | Nowhere | Caregiver mode | No |
| Emergency card (name, contact, allergies, meds, conditions) | SQLite + widget App Group `group.com.drlee.superhealth` | Lock-screen widget | First responders | No |
| Photos (labels, meals, lab reports, meters) | Not saved | Google Gemini if own key | AI readers | Yes |
| Microphone / speech (voice typing, visit notes, translator, cough check) | Transcripts saved locally; no audio saved | Apple speech service when not on-device; transcripts to Gemini if own key | Dictation, visit notes | Partly (cough check, translator, Gemini path missing) |
| Location (precise, when in use) | Pharmacy coordinates saved locally | NWS and Open-Meteo (2-decimal rounding); maps app; Gemini via `get_location` if own key | Weather alerts, care nearby | Partly |
| Location (always, geofence) | iOS region monitoring | None | Pharmacy arrival tip | No |
| Calendar events | Read only | Not seen sent | Visit prep | No |
| Medicine names / barcodes | Not stored remotely | openFDA, NLM RxNorm, MedlinePlus | Lookups, interactions, cheaper options | Partly (FDA only; claims "no health details") |
| Clinician search (name, specialty, ZIP) | No | CMS NPI Registry | Find a doctor | No |
| Email, name, Supabase user ID, last sign-in | Supabase Auth (ygdswggaxtyzlcscgdrf); session token on phone in SQLite localStorage | Supabase; Apple/Google as identity providers | Optional sign-in | Yes |
| Purchase / subscription status, app user ID (= Supabase ID) | RevenueCat + Apple | RevenueCat (when keys set) | Plus | **No** |
| Google AI key | iOS Keychain (SecureStore) | Google only | Optional cloud AI | Yes |
| AI model downloads | On phone | Hugging Face (file request, IP) | On-device Gemma | Yes |
| Persona config fetch | Cached in `kv` | GitHub raw (request, IP) on each launch | Remote default persona | No |
| App updates | On phone | Expo Updates | OTA updates | Yes |
| Settings (language, lock, theme, acks) | SQLite `kv` | None | Preferences | Partly |

### Draft App Store privacy label (current build, RevenueCat off)
- **Data linked to you:** Contact Info (Email Address, Name) and Identifiers (User ID), used for App Functionality, only if the person signs in.
- **Not collected by the developer:** Health and Fitness, Location, Photos, Audio. They stay on the device or go only to public lookups that send no identifiers. Data sent to Google with the user's own key goes to the user's own Google account and not to the developer, but the policy must still disclose it.
- **When Plus ships:** add Purchases (Purchase History), linked, App Functionality, and Identifiers (User ID) for RevenueCat.
- **Tracking:** No.
