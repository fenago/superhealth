# Super Health: architecture audit (architect)

Date: 2026-12-12. Expo SDK 58 (`expo ~58.1.2`, `expo-router ~58.0.35`, `expo-sqlite ~58.0.18`, `expo-video ~58.0.14`, RN 0.88.2).
Scope: code review plus evidence in `walkthrough.md`, `clinical.md`, `privacy.md`. I did not drive the simulator or edit app code.
Docs checked for this report: SDK 58 `sdk/sqlite` (SQLCipher, `openDatabaseSync` options, kv-store, migrations), Router `advanced/native-tabs`, Router `advanced/protected`. Live API probes: openFDA NDC, RxNav `approximateTerm`, data.medicaid.gov NADAC catalog. Only drug names were sent.

The order follows the questions I was asked. The phased plan is at the end.

---

## 1. Fresh-install freeze (release blocker)

### Finding

```
- Promise: Foundation (blocks Doctor, Medicine and Labs for every new user)
  User type: everyone, on first install
  Where: src/app/_layout.tsx:52-58 (FirstRun mounted as a sibling of NativeTabs), src/components/first-run.tsx:64-66 (<Modal presentationStyle="fullScreen" visible>), src/lib/consent.ts:8-13 (async ack read), src/components/scene.tsx (FreeScene: VideoView inside the modal)
  Problem: On cold start the app presents a native full-screen modal view controller during the same moments that the native tab bar controller is doing its first appearance transition and the splash screen is being dismissed. iOS rejects or half-finishes the presentation ("Unbalanced calls to begin/end appearance transitions for ExpoRootViewController"). The modal's view ends up invisible while still catching every touch, so the app looks frozen.
  Why it matters: Every new user sees a dead app. Most will delete it.
  Fix: Don't present a native modal at startup. Render the welcome flow as a plain full-screen React view (Phase 0), then move it to a guarded route (Phase 2). Keep the splash screen up until the "welcome done" flag is read. Show the still picture, not the video, in the welcome flow.
  Severity: Blocker
  Effort: S (stopgap) / M (route)
```

### Why it happens (root cause in code)

1. `_layout.tsx` hides the splash in a `useEffect` on first mount (`SplashScreen.hideAsync()`), before anything has loaded.
2. On the same first frames, `<AppTabs/>` (NativeTabs, which is a `UITabBarController`) mounts and starts its first appearance transition. Home's `<Scene/>` also adds an `expo-video` `VideoView`, which on iOS embeds an `AVPlayerViewController` as a child view controller and therefore triggers its own appearance callbacks.
3. `useAck(ACK.firstRun)` starts at `null` and becomes `false` once the SQLite store has finished `init()`. On a fresh install, `init()` also imports from AsyncStorage (`store.ts:25-45`), which is quick. That timing lands `done === false` right inside step 2's transition window.
4. `FirstRun` then renders `<Modal presentationStyle="fullScreen" visible>`. React Native presents it as a new view controller from the root controller, which is mid-transition. That's the UIKit warning in the log. The presentation is left in a broken state: React Native believes the modal is showing, so its host view sits over the window and receives touches, but the presented controller's content never appears. A second `AVPlayerViewController` (the `FreeScene` video inside the modal) adds yet another child-controller transition during the presentation.
5. Supporting evidence: the same `FirstRun` component works when opened later from More (`more/index.tsx:81`, "See the welcome screens again"), because by then no transition is in flight. Writing `hsl-ack-first-run-v1=1` by hand removes the freeze (walkthrough step 1.3), so the modal is the cause and the video is a contributor.

I couldn't reproduce this without a simulator, so the exact UIKit mechanism above is inferred. The fix below removes every ingredient: no native modal at startup, no video during the first transitions, and no splash hide before state is known.

### Fix spec

**Phase 0 (S, ship in the next build):**
- `src/app/_layout.tsx`
  - Read the ack before hiding the splash:
    ```tsx
    const { done } = useAck(ACK.firstRun);
    useEffect(() => { if (done !== null) SplashScreen.hideAsync(); }, [done]);
    ```
  - Keep `<AppTabs/>` always mounted. Expo Router needs the navigator for deep links, so don't swap it out.
  - Render the welcome flow as `{done === false ? <Welcome onDone={accept} /> : null}` after `<AppTabs/>`.
- `src/components/first-run.tsx`
  - Split it into `WelcomeFlow` (content only) and two thin wrappers.
  - **Startup wrapper:** a `<View style={[StyleSheet.absoluteFill, { zIndex: 10 }]} accessibilityViewIsModal>` with **no `<Modal>`**. Use `accessibilityViewIsModal` so VoiceOver doesn't read the tabs underneath.
  - **More wrapper:** may keep `<Modal>`, since it is presented from a settled screen.
- `FreeScene` inside the welcome flow: pass a new `still` prop, or render only the `<Image>`. Start the video at the earliest after the flow's first step has finished its enter animation, and never in the same frame as the tabs mounting.
- "Let's go" does `finish(); router.push('/tools/interview')`. Keep it, but call it after `accept()` has applied, for example with `requestAnimationFrame`, so the push doesn't race the overlay unmounting.
- Also apply the Home tab pop-to-root behavior. Native tabs do it by default per the Router docs ("tapping a tab that is already active closes all screens in that tab's stack"). The walkthrough says it didn't happen, so check that `disablePopToTop` isn't set anywhere and that the Home stack is the tab's direct child.

**Phase 2 (M, the durable structure):** make the root a Stack: `src/app/_layout.tsx` → `<Stack>` with a `(tabs)` group, which holds today's NativeTabs, plus a `welcome` screen, using `Stack.Protected guard={onboarded} redirectTo="welcome"`. `redirectTo` is new in SDK 58 per the Protected routes doc. Route groups don't change URLs, so deep links keep working. The welcome flow becomes an ordinary screen, with no view-controller presentation at all.

**How to test:**
1. Delete the app, install, launch on an iOS 26 simulator: the welcome flow is visible and taps work.
2. Repeat with Reduce Motion on, with the device language set to Spanish, and after force-quitting mid-step-2.
3. Check that the console no longer shows "Unbalanced calls".
4. Add a Maestro or Detox smoke test, `fresh-install → tap Continue`, to the release checklist. This bug could only ship because no test covered a fresh install.

---

## 2. Structure and cohesion

### Findings

```
- Promise: Doctor, Medicine, Labs
  User type: all, especially Maria and the 2 a.m. user
  Where: src/lib/features.ts (64 entries, 6 groups: ai 15, body 16, care 10, meds 8, money 8, app 6), src/lib/needs.ts (8 needs; 3 are doors, 5 hidden), src/app/(home)/need/[id].tsx, src/app/(home)/tools/*
  Problem: The data model has no idea of "promise". Each tool is a peer in one flat catalog. Groups are by technology ("AI helpers", "Your body") rather than by promise. Hubs are static config (`start` + an `also` list of 8–13 tool ids) that never read the profile (need/[id].tsx imports no profile or memory module). Every tool lives at /tools/x inside the Home stack, so "back" and "where am I" don't follow the promise (walkthrough: Personal picks → Back lands on Cheaper medicine).
  Why it matters: Hubs read as menus, not answers, which is the scattered feel. The profile can't change hubs because hubs have no data inputs.
  Fix: Make "promise" a first-class field and give each hub a data-driven "For you" section (spec below). Cut each hub to 1 start action, a "For you" section and at most 4 supporting tools. Move settings out of the tool catalog.
  Severity: High
  Effort: M

- Promise: Foundation (profile)
  Where: My health tab (src/app/build.tsx), tools/memory, tools/interview, tools/persona, tools/insights, More entries; src/lib/profile.ts, memory.ts, people.ts, household.ts
  Problem: Five entry points and four stores for one person: form JSON, facts JSON, household JSON and people JSON. "+ Add family" appears in three places. Free-text medicines are stored twice (`form.meds` and `med` facts) and drift apart.
  Fix: One "You" tab backed by the v2 schema (item 5). The interview, the health form and memory become views and editors of the same tables.
  Severity: High
  Effort: L (it rides on the schema work)
```

### Target information architecture

Tabs, all within the 5-tab native limit:

| Tab | Holds | Replaces |
|---|---|---|
| **Home** | The question, 3 doors, Now card, 911 | same |
| **You** | Person switcher (me / mom), Medicines, Conditions, Allergies, Lab results, Care team (doctors, clinics, pharmacy, lab), Documents and photos, **"I noticed" inbox** (suggested facts), Privacy and "Forget everything" | My health tab, tools/memory, interview entry, insights, household, people |
| **Ask** | Chat that works on first open (item 3) | Chat tab, tools/chat, tools/ask |
| **More** | Account, language, AI choice, Simple mode, Learn guide, Extras | More, Learn tab (fold the guide into More and into hub "Learn" links) |

Routes (Expo Router groups, so URLs stay stable where it matters):
```
src/app/_layout.tsx                 Stack (Protected guard → welcome)
src/app/welcome.tsx
src/app/(tabs)/_layout.tsx          NativeTabs: (home) you ask more
src/app/(tabs)/(home)/index.tsx
src/app/(tabs)/(home)/doctor/index.tsx     hub   (+ doctor/triage, doctor/near, doctor/visit…)
src/app/(tabs)/(home)/medicine/index.tsx   hub   (+ medicine/[rxcui] price page, medicine/scan…)
src/app/(tabs)/(home)/labs/index.tsx       hub   (+ labs/[test] price page, labs/read…)
src/app/(tabs)/(home)/tools/[...].tsx      Extras, unchanged URLs
src/app/(tabs)/you/...
```
- Hub screens become real components with their own data hooks. `need/[id]` stays only for the 5 secondary needs, or is retired: fold `sick` into Doctor, `bills` into Medicine/Doctor "Cost help", and `storm`/`understand` into Extras.
- Old `/tools/triage`, `/tools/cheaper` and similar paths: add a small map in `+native-intent.tsx` (`redirectSystemPath`) so notifications, widgets, Shortcuts and `features.ts` `next` links still resolve.
- `features.ts`: add `promise: 'doctor'|'medicine'|'labs'|'you'|'extra'|'setting'` and `tier: 'start'|'core'|'extra'`. Derive hub lists and the Tools screen from it. Settings entries (`aisettings`, `lock`, `voice`, `persona`, moving backgrounds, `admin`) leave the tool grid. Gate `admin` behind `__DEV__`, per the privacy finding.
- Each hub layout is the same, so it feels like one app: **Start here** (one action) → **For you** (profile-driven cards, item 6) → **Also helps** (≤4) → **Learn** (≤3) → 911/988 where relevant.

Migration risk: Low for data. Medium for navigation: typed routes regenerate, and every `router.push('/tools/…')` needs a check, which a grep plus `tsc` will catch. Test: tap-count script for the three journeys (Home → win in ≤4 taps), back from every hub child returns to its hub, and deep links from notifications.

---

## 3. AI availability on first open

### Findings

```
- Promise: Doctor, Medicine, Labs
  User type: all
  Where: src/lib/ai.ts (startAI, aiReady), cloud-ai.ts (bring-your-own Google key only), tools/lab-photo.tsx:56, pill-scan.tsx:67, chat
  Problem: Chat, "Ask anything", lab reader and pill photos all require a 2.6 GB on-device model (Gemma via react-native-litert-lm), or a personal Google AI Studio key. Nothing works on first open (walkthrough 25–28). The only cloud path sends Apple Health, location and background jobs to Google with weak disclosure (privacy.md Blocker).
  Why it matters: The main Home input ("Or ask anything") is a dead end. The Labs "understand your results" promise is blocked.
  Fix: (a) Make the three promises work with no AI at all (deterministic paths). (b) Add a first-party cloud path through a Supabase Edge Function, with explicit, granular consent and data minimization. (c) Keep on-device as an optional "private mode" that downloads in the background. (d) Retire bring-your-own-key, or keep it as an advanced setting.
  Severity: High (Blocker for the privacy part)
  Effort: M
```

### Design

**Principle:** AI explains. Data and rules decide. Triage is already deterministic. Medicine prices (item 4) and lab ranges and prices (item 7) must also come from data, so no promise depends on a model.

**Engines.** `ai.ts` gets an `Engine` interface with three implementations, picked by `resolveEngine(task, consent)`:

| Engine | When | Data sent |
|---|---|---|
| `rules` | always available | none |
| `device` | person turned on private mode and the model is ready | none |
| `cloud` (Super Health AI) | person gave consent for that **data scope** | only the minimum for that request |

**Cloud path:**
- `supabase/functions/ai/index.ts`, called with `supabase.functions.invoke('ai', …)`.
- Auth: Supabase **anonymous sign-in** (or the existing session) so the function can verify a JWT and rate-limit per user without asking for an account. Add a per-user daily cap in a tiny `ai_usage` table (counts only, no content).
- The provider key lives only in Edge Function secrets.
- Pick a provider with a **zero-data-retention / no-training** agreement. Use one model for text and vision.
- The function is **stateless**: no request or response bodies in logs (log only status, latency and token counts) and no database writes of content. Stream with SSE so answers start fast.
- The function owns the **system prompt** (SAFETY + FORMAT + visual-block spec) and its version. That fixes the privacy finding about the persona being loaded from a public GitHub raw URL: the server prompt goes through deploys, and the app sends only `persona_id`.
- Request shape:
  ```ts
  { task: 'chat'|'lab_photo'|'pill_photo'|'summarize', lang: 'en'|'es'|'ht',
    messages: {role, text}[], image?: base64 (≤1.5 MP, EXIF stripped),
    context?: { age_band?: '50-59', conditions?: string[], meds?: string[] } }  // only scopes the person allowed
  ```
- No HealthKit, location or readings unless the person opted into that scope. For example, "use my location for nearby clinics" sends a ZIP3, not coordinates.

**Consent model (Foundation):**
- New `consents` table (item 5): `scope` = `cloud_ai_basic` | `cloud_ai_profile` | `cloud_ai_photos` | `cloud_ai_health_data`, plus `granted_at`, `revoked_at` and `text_version`.
- First tap on Ask shows one plain-language screen: what is sent, to whom (named provider), not stored, not used for training, with two buttons, "Use Super Health AI" and "Keep everything on my phone". The second offers the private-mode download, or works without AI.
- Background jobs (Today brief, deep-memory ingest, chat summaries) run **only on device**, or with an explicit `cloud_ai_profile` consent and a visible "summarized just now" receipt.
- This lines up with App Review 5.1.1/5.1.2 (disclose and get permission before sharing personal data with third parties, including AI; check the current guideline text before submission) and the FTC Health Breach Notification Rule, which treats unauthorized sharing of health data by apps as a breach. Have privacy-compliance confirm the wording.
- Update `docs/privacy.html`, `privacy.ts` and the HealthKit, camera and photos purpose strings in `app.json`.

**On-device (optional):**
- Offered as "Private mode".
- Downloads only on Wi-Fi, in the background, after consent. If `litert-lm` supports resumable downloads, use them.
- While it downloads, cloud or rules answer.
- Default the device model to E2B and drop the E4B choice from the main UI.

**Files touched:** `ai.ts` (engine router, keep the job queue), new `ai-cloud.ts` (replaces the `cloud-ai.ts` default path), `cloud-ai.ts` (move behind an "advanced" flag), `persona.ts` (stop fetching from GitHub; server-owned prompt with a bundled fallback for device mode), `today.tsx` and `graph.ts` (respect consent and device-only rules), `sensor-tools.ts` (tools filtered by consent scope), new `supabase/functions/ai/`, new `you/privacy` screen.

**Tradeoffs:**
- Cloud costs money per question. Cap it and cache. Rule-based answers handle the common cases for free.
- An edge function adds a server dependency. Offline still works through rules and device.
- Rejected: shipping with on-device as the only AI. Too big, and it blocks the promises.
- Rejected: keeping bring-your-own-key as the default cloud. Users can't manage keys, and free keys allow training.

**Test:**
- Airplane mode: the three promises still give a win.
- With consent off, no network call to `functions/v1/ai` (check with a network log).
- With consent on, the request payload contains only allowed fields (unit test on the request builder).
- Revoking consent stops background jobs.

---

## 4. Medicine data: lookup, generics, prices

### Findings

```
- Promise: Medicine
  User type: Maria, James, everyone who types a strength
  Where: src/lib/fda-label.ts:23-27 (getLabel), :86-97 (hasGeneric), src/app/(home)/tools/cheaper.tsx:69-74
  Problem 1: The name is sent verbatim as an exact phrase to openFDA (`brand_name:"atorvastatin 20 mg"`). Any strength, form or abbreviation ("20 mg", "inhaler", "tw") gives a 404, shown as "Not found in the FDA database". I confirmed the 404 for `(brand_name:"atorvastatin 20 mg" generic_name:"atorvastatin 20 mg")`.
  Problem 2: `hasGeneric` treats every failure (rate limit, network, first hit being a bulk-ingredient record, odd salt names) as `available: false`. The screen then asserts "No generic found for atorvastatin calcium", which is false. The same ANDA query works from curl, so the bug is the logic (unknown → "no"), not the data. The first query also takes `limit=1` across brand and generic, and the first hit for atorvastatin was a "DRUG FOR FURTHER PROCESSING" record. It is the wrong question to ask anyway: "is any ANDA listed under this generic_name" is a fragile stand-in for "is there a generic".
  Problem 3: No prices in the app. GoodRx deep link uses a slug, so it defaults to the wrong strength. The Cost Plus link isn't drug-specific.
  Why it matters: A false statement about a medicine (clinical-safety issue) and no in-app win for the Medicine promise.
  Fix: Normalize names with RxNorm, use three-state answers, and add a price anchor from NADAC (spec below).
  Severity: High
  Effort: M
```

### Spec: RxNorm normalization

New `src/lib/rx.ts`. All calls go to the public NLM RxNav API (no key; only the drug text is sent). Cache results in the `drug_concepts` table (item 5).
1. `normalize(text)`:
   - Local cleanup first: split lists on `,;\n` and " and "; expand `tw/bid/tid`, then strip frequency words.
   - Then `GET /REST/approximateTerm.json?term=<text>&maxEntries=3`. I confirmed "atorvastatin 20 mg" → rxcui 597966 "atorvastatin 20 MG", and "albuterol inhaler" → albuterol inhalation candidates.
   - Return `{ rxcui, name, tty, score }`.
   - If the score is low, show "Did you mean…?" chips instead of "not found".
2. `ingredient(rxcui)` → `/REST/rxcui/{id}/related.json?tty=IN+MIN` for the generic name, and `tty=SCD+SBD` for strength and form pairs (lets the person pick "20 mg tablet").
3. `genericStatus(rxcui)` → **three states**, `'yes' | 'no' | 'unknown'`.
   - `yes` if an SCD (generic clinical drug) exists for the ingredient and openFDA NDC by `openfda.rxcui:<scd>` returns an `ANDA` product.
   - `no` only when both calls succeeded and found none.
   - Anything else is `unknown`, which the UI never turns into a claim ("We couldn't check right now").
   - When the typed name *is* the ingredient, say "Atorvastatin is the generic name. Ask for it by that name."
4. `getLabel` searches by `openfda.rxcui` or the normalized ingredient, not raw text. Apply the same change in the interaction checker.
5. Profile meds store `raw_text` and `rxcui` (item 5). Normalization runs once when a med is added, so "Metformin 500 mg tw" becomes metformin 500 MG oral tablet, with the original text kept for display.

### Price source for an in-app win

| Source | What it gives | Use |
|---|---|---|
| **NADAC** (CMS, data.medicaid.gov, dataset "NADAC 2026", updated weekly, last modified 2026-12-07) | Average pharmacy acquisition cost per unit by NDC | Public data, no PII. A Supabase cron job pulls the weekly file into a `drug_prices` table keyed by NDC and rxcui. The app reads `price per 30 tablets` through a cached edge endpoint, and can bundle a top-300-generics snapshot for offline use. Show it as "**Fair price: about $X for 30.** Pharmacies pay about $Y. If you're asked for much more, try the options below." This is an honest anchor, not a quote. |
| **Mark Cuban Cost Plus Drugs** | Real retail cash price. The pricing formula is public: cost + 15% markup + pharmacy fee + shipping. | Check their terms or partner API before showing prices in the app. If allowed, show "$X at Cost Plus" with a deep link to the product. Otherwise keep the link, but deep-linked by drug. |
| **GoodRx** | Pharmacy-by-pharmacy coupon prices | Needs a partner API agreement. Until then, link with strength (`/atorvastatin?dosage=20mg&form=tablet&quantity=30`; verify the URL format) and don't present it as a Super Health price. |
| $4 lists (Walmart and others) | Fixed generic lists | A small bundled table, reviewed quarterly. Show "On many $4 lists". |

A first in-app win for Medicine looks like this: "Atorvastatin 20 mg: generic ✓ · fair price about $4–$10 for 30 · Cost Plus about $X" shown as a **price comparison block** (item 7), personalized for each saved med on the Medicine hub.

Files: new `src/lib/rx.ts`, `src/lib/prices.ts`; changes to `fda-label.ts` and `tools/cheaper.tsx`; new `supabase/functions/prices`, plus a cron and a `drug_prices` table in Supabase (public reference data only; RLS read-only for anon).
Test: unit tests for normalize with "atorvastatin 20 mg", "Lipitor", "albuterol inhaler", "metformin 500 mg tw", "lisinopril" and a misspelling; a forced-network-failure test must show "couldn't check", never "no generic".

---

## 5. SQLite schema v2

### Findings

```
- Promise: Foundation (powers personalization in all three)
  Where: src/lib/db.ts (kv + entries only), src/lib/store.ts, profile.ts, memory.ts, people.ts, household.ts, graph.ts
  Problem:
  - Everything about a person is JSON blobs in `kv` (`hsl-profile-{id}`, `hsl-memory-{id}`, `hsl-graph-{id}`, `hsl-people`, `hsl-household`, `hsl-ice-{id}`…). Medicines are a free-text comma string.
  - No tables for medicines, conditions, allergies, lab results, care team, documents, provenance or chat summaries.
  - Every save rewrites the whole list: `setItem` deletes and reinserts all `entries` rows for a key.
  - The store API is AsyncStorage-shaped, so screens can't query.
  - `store.ts:9-12` keeps the old AsyncStorage copy forever in plaintext.
  - There is no single "forget everything" (privacy.md High).
  Why it matters: The profile can't drive hubs or prices, learned facts have no provenance or confirm step, a fast typer's last keystrokes plus whole-list rewrites cause truncation and drift, and deletion isn't real.
  Fix: v2 schema, typed repositories, one-time migration, delete the legacy copy, SQLCipher.
  Severity: High
  Effort: L
```

### Design rules
- IDs are `TEXT` UUIDs (`expo-crypto` `randomUUID`, already a dependency), so a future encrypted backup or sync never collides.
- Every health row has `person_id`. Times are integer milliseconds.
- `status` describes how sure we are: `suggested` | `confirmed` | `rejected`. Only `confirmed` rows drive hubs, prices and AI context. `suggested` rows only appear in the "I noticed" inbox.
- `source_id` links every fact to its provenance: photo, chat summary, typed entry, interview, HealthKit or v1 import.
- Soft delete (`deleted_at`) gives a 10-second undo and tombstones. A purge on app start hard-deletes rows soft-deleted more than 7 days ago. "Forget this" on a single fact hard-deletes right away. "Forget everything" deletes the whole database file.
- Codes where they exist: `rxcui` for medicines, `loinc` for lab tests, `snomed`/`icd10` optional for conditions. Dedupe on codes, not text.

### DDL (v2)

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE people (
  id          TEXT PRIMARY KEY,                 -- 'me' kept for the owner
  name        TEXT NOT NULL,
  relation    TEXT NOT NULL CHECK (relation IN ('me','child','partner','parent','other')),
  birth_year  INTEGER,                          -- not full DOB; enough for age bands
  sex         TEXT CHECK (sex IN ('F','M','X')),
  lang        TEXT CHECK (lang IN ('en','es','ht')),
  zip         TEXT,                             -- 5 digits, for prices and clinics; never sent without consent
  insurance   TEXT CHECK (insurance IN ('none','medicaid','medicare','employer','marketplace','other','unknown')),
  household_size INTEGER, income_band TEXT,     -- from household.ts, for sliding-fee and FPL
  created_at  INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);

-- Where a fact came from. One row per photo, chat summary, interview, typed entry or import.
CREATE TABLE sources (
  id          TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('typed','interview','photo','chat_summary','healthkit','barcode','import_v1','ai_suggestion')),
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,     -- the photo, if any
  chat_summary_id TEXT REFERENCES chat_summaries(id) ON DELETE SET NULL,
  engine      TEXT,                              -- 'rules' | 'device' | 'cloud' (what read it)
  confidence  REAL,                              -- 0..1 from the extractor
  created_at  INTEGER NOT NULL
);
CREATE INDEX sources_person ON sources(person_id, created_at);

CREATE TABLE drug_concepts (                     -- RxNorm cache, shared, not person data
  rxcui TEXT PRIMARY KEY, name TEXT NOT NULL, tty TEXT, ingredient_rxcui TEXT,
  ingredient TEXT, strength TEXT, dose_form TEXT, generic_status TEXT CHECK (generic_status IN ('yes','no','unknown')),
  fetched_at INTEGER NOT NULL
);

CREATE TABLE medications (
  id          TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  raw_text    TEXT NOT NULL,                     -- exactly what the person typed or the label said
  rxcui       TEXT REFERENCES drug_concepts(rxcui),
  display     TEXT,                              -- "Metformin 500 mg tablet"
  dose_text   TEXT,                              -- "twice daily"
  started_on  TEXT, stopped_on TEXT,             -- YYYY-MM-DD, optional
  pharmacy_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
  prescriber_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
  monthly_cost_cents INTEGER,                    -- what they pay, if they told us
  status      TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested','confirmed','rejected')),
  source_id   TEXT REFERENCES sources(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX meds_person ON medications(person_id, status) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX meds_dedupe ON medications(person_id, rxcui) WHERE rxcui IS NOT NULL AND deleted_at IS NULL AND status != 'rejected';

CREATE TABLE conditions (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  code TEXT,                                     -- form id (c_sugar) or SNOMED/ICD-10
  label TEXT NOT NULL, since TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested','confirmed','rejected')),
  source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX cond_person ON conditions(person_id, status) WHERE deleted_at IS NULL;

CREATE TABLE allergies (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  substance TEXT NOT NULL, rxcui TEXT, reaction TEXT, severity TEXT CHECK (severity IN ('mild','moderate','severe','unknown')),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested','confirmed','rejected')),
  source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX allergy_person ON allergies(person_id) WHERE deleted_at IS NULL;

CREATE TABLE lab_results (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  test_key TEXT NOT NULL,                        -- app key: a1c, ldl, egfr… (maps to LOINC)
  loinc TEXT, value REAL, value_text TEXT, unit TEXT,
  ref_low REAL, ref_high REAL,                   -- from the report when printed, else null
  observed_on TEXT,                              -- YYYY-MM-DD; null for v1 imports with no date
  lab_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested','confirmed','rejected')),
  source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX labs_person_test ON lab_results(person_id, test_key, observed_on) WHERE deleted_at IS NULL;

-- Doctors, clinics, pharmacies, labs, urgent cares: one table, typed.
CREATE TABLE care_contacts (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('doctor','clinic','chc','pharmacy','lab','urgent_care','hospital','telehealth','other')),
  name TEXT NOT NULL, npi TEXT, phone TEXT, address TEXT, lat REAL, lng REAL, url TEXT,
  sliding_fee INTEGER NOT NULL DEFAULT 0, notes TEXT, is_primary INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested','confirmed','rejected')),
  source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX care_person_kind ON care_contacts(person_id, kind) WHERE deleted_at IS NULL;

-- Each contact with care: a visit, a call, a fill, a test, a telehealth session.
CREATE TABLE encounters (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES care_contacts(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('visit','telehealth','call','fill','lab_draw','er','other')),
  at INTEGER NOT NULL, cost_cents INTEGER, notes TEXT,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,  -- visit notes, receipt
  source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX enc_person_at ON encounters(person_id, at) WHERE deleted_at IS NULL;

-- Photos and files live in the app's private document folder; the row holds the path, never the bytes.
CREATE TABLE documents (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pill_bottle','lab_report','bill','insurance_card','visit_audio','visit_notes','other')),
  file_path TEXT NOT NULL,                       -- relative to Paths.document/health/
  mime TEXT, extracted_text TEXT,                -- OCR/AI text, for search
  keep_file INTEGER NOT NULL DEFAULT 1,          -- person can keep only the facts and drop the photo
  created_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX docs_person ON documents(person_id, kind, created_at) WHERE deleted_at IS NULL;

CREATE TABLE chat_summaries (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  period_start INTEGER NOT NULL, period_end INTEGER NOT NULL,
  summary TEXT NOT NULL,                         -- 3–5 short lines, shown to the person
  engine TEXT NOT NULL,                          -- device | cloud
  created_at INTEGER NOT NULL, deleted_at INTEGER
);

-- Short free-form facts that don't fit a typed table ("worried about her A1C", "can't afford inhaler").
CREATE TABLE facts (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('goal','worry','money','life','symptom','care','insurance','other')),
  text TEXT NOT NULL,
  promise TEXT CHECK (promise IN ('doctor','medicine','labs')),   -- which hub it can change
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested','confirmed','rejected')),
  source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
  expires_at INTEGER,                            -- worries/symptoms fade unless re-confirmed
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE INDEX facts_person ON facts(person_id, status, kind) WHERE deleted_at IS NULL;

CREATE TABLE consents (
  scope TEXT PRIMARY KEY,                        -- cloud_ai_basic, cloud_ai_profile, cloud_ai_photos, cloud_ai_health_data, location_prices
  granted_at INTEGER, revoked_at INTEGER, text_version TEXT NOT NULL
);

-- Kept from v1, now scoped and linked: logs (dose, mood, reading, checkin, win…). One row per item.
-- entries gains: person_id via existing `person` column (FK added through the rebuild below), and edits become row updates.
-- kv stays for settings only (theme, lang, simple mode, acks); no health data in kv after v2.
```

### Migration from v1 (in `getDB()`, `if (v < 2)`)
1. **Before anything:** if SQLCipher is turned on (below), open a new encrypted `superhealth2.db`, `ATTACH` the old plaintext file and copy across with `SELECT sqlcipher_export('main', 'old')`, or copy table by table. Otherwise migrate in place.
2. Do it in **one transaction**, with `PRAGMA user_version = 2` set inside it, so a crash leaves v1 intact and it re-runs.
3. **Deterministic IDs** (`v1:med:{person}:{n}`) with `INSERT OR IGNORE`, so a re-run is safe.
4. Mapping:
   - `hsl-people` + `'me'` → `people`.
   - `hsl-household` → the `people('me')` household columns. `hsl-my-name` → `people('me').name`. `hsl-lang` → `people('me').lang`.
   - `hsl-profile[-id]` form: `age` → `birth_year` (this year minus age); `sex`; `on[]` → `conditions(code=form id, label=CHECKS[id])`; `meds` string split on `,;\n` → `medications(raw_text)` with `rxcui` null (normalized later in the background, item 4); `allergy` → `allergies`; `labs{}` → `lab_results(test_key, value, observed_on NULL)`.
   - `hsl-memory-{id}` facts: `med` → `medications` (dedupe by lowercase raw text against the form), `allergy` → `allergies`, `condition` → `conditions`, `care` → `care_contacts(kind 'other')`, everything else → `facts`. Each fact gets a `sources(kind 'import_v1')` row, or `'interview'` when `source==='interview'`. Status is `confirmed`, because the person already saved them.
   - `hsl-visits`, `hsl-refills`, `hsl-pharmacy` → `encounters` / `care_contacts(kind 'pharmacy')`.
   - `hsl-graph-{id}`: leave in kv for now (owned by graph.ts). Move it in v3, or drop it with graph's own "forget".
5. Keep the v1 kv rows for one release, marked `kv('v1-migrated-at')`, so a bad migration can be rolled back by an OTA update. Delete them in v3.
6. **Legacy AsyncStorage:** after the v1→SQLite import has been verified (the `db-imported-v1` row exists and the counts match), call `AsyncStorage.clear()` from the raw package. This closes the privacy.md finding.
7. Rebuild `entries` with a `person_id` FK: create the new table, copy, drop, rename. Indexes are unchanged.

### Store API changes
- Keep `store.ts` (`getItem`/`setItem`) **for settings only**. Optionally switch it to `expo-sqlite/kv-store`, which the SDK 58 docs call a drop-in AsyncStorage replacement with sync getters. That also removes the async `useAck` null state behind item 1.
- New typed repositories in `src/lib/data/`: `people.ts`, `meds.ts`, `conditions.ts`, `allergies.ts`, `labs.ts`, `care.ts`, `documents.ts`, `facts.ts`, `sources.ts`, `consent.ts`. Each one exposes `list(personId, {status})`, `get`, `add`, `update(id, patch)`, `remove(id)` (soft), `forget(id)` (hard), `confirm(id)` and `reject(id)`. **Row-level writes only. No whole-list rewrites.**
- Reactivity: open with `openDatabaseSync('superhealth.db', { enableChangeListener: true })`. Its option names are confirmed in the SDK 58 docs. Add one `useRows(sql, params, tables[])` hook built on `useSyncExternalStore` that re-runs when `addDatabaseChangeListener` reports a change to a listed table. Hubs, You and the AI context builder all read through it.
- `profile.ts`, `memory.ts` and `people.ts` become thin adapters over the repositories during the transition, so screens migrate one at a time.
- `listContext()` (ai.ts) reads confirmed rows only and lists medicines by `display`.
- The truncation bug (walkthrough 8.16) is separate from storage. The interview `Next` handler reads state that hasn't caught up with the last keystrokes. With row writes, make the field commit on `onEndEditing`/`onSubmitEditing` and read the text from the event or a ref. The mobile-engineer should fix this alongside.
- **Forget everything** (`src/lib/data/forget.ts`), with nothing left behind:
  1. `db.closeAsync()`, then `deleteDatabaseAsync('superhealth.db')`, plus the `-wal` and `-shm` files.
  2. Delete `Paths.document/health/` (photos).
  3. Delete the SQLCipher key from SecureStore (crypto-shred).
  4. Raw `AsyncStorage.clear()`.
  5. Clear the SecureStore Google key.
  6. Cancel all notifications; stop geofencing.
  7. Clear the widget App Group.
  8. Remove the graph vectors and, if the person wants, the model files.
  9. Sign out and offer account deletion.
  10. Relaunch to the welcome screen.

### SQLCipher (SDK 58)
The docs say: set `useSQLCipher: true` in the expo-sqlite config plugin, run `PRAGMA key` right after opening, check `PRAGMA cipher_version`, and note that `PRAGMA key` **silently does nothing** if the binary lacks SQLCipher. It isn't available in Expo Go.

**Recommendation: yes, and do it in the same v2 migration, so data moves only once.**
- Why:
  - iOS file protection for app data is usually "until first unlock", so the file is readable while the phone is on.
  - Local backups and forensic copies carry plaintext health data.
  - With the key in the Keychain (`expo-secure-store`, `keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`), "forget everything" becomes a provable crypto-shred.
  - The app already needs a dev build (litert-lm), so the Expo Go limit costs nothing.
- Costs and risks:
  - Some CPU overhead (the docs don't give numbers, so measure startup and History queries).
  - A migration step (`sqlcipher_export`).
  - A ThisDeviceOnly key means restoring to a new phone loses local data. That fits "phone first", but say it in the You → Privacy screen and plan an opt-in encrypted backup later.
- Guard: if `cipher_version` returns no row, log it and keep working (don't lock users out). Add a check to the release checklist that it returns a row in production builds.

Test plan: fixtures of v1 kv/entries dumps (empty, one person, family of 3, the truncated "Metformin 500 mg tw" case) → migrate → assert row counts, provenance and that a re-run is a no-op. Kill-during-migration test. A forget-everything test then lists the app container: no db, no photos, no AsyncStorage keys.

---

## 6. Ongoing personalization pipeline

```
- Promise: Doctor, Medicine, Labs
  Where: src/lib/agent.ts (memory block), memory.ts, graph.ts (deep memory), tools/pill-scan.tsx, lab-photo.tsx, need/[id].tsx
  Problem: Learned facts go straight into JSON memory (after a tap), with no provenance beyond a 4-value `source`, no typed destination and no link to hubs. Hubs don't read the profile (walkthrough 8: Doctor, Medicine and Labs hubs unchanged after the profile).
  Fix: One pipeline: capture → extract → propose (suggested rows) → confirm in the "I noticed" inbox or inline → typed tables → hub selectors.
  Severity: High
  Effort: M (after item 5)
```

### Flow
1. **Capture.** Each of these writes a `documents` row where there's a file, plus a `sources` row:
   - Pill bottle photo, lab report photo, bill photo or barcode scan.
   - Chat (every conversation).
   - Interview, typed entry, HealthKit.
2. **Extract.** Each extractor has a fixed JSON schema:
   - Pill photo → `{drug_text, strength, directions, pharmacy, prescriber, fill_date, price}`.
   - Lab photo → `[{test, value, unit, ref_low, ref_high, date}]`.
   - The engine is device, or cloud with `cloud_ai_photos` consent. OCR-only fallback: Apple Vision text recognition through a small native module or an Expo module, if one is available. Barcode uses openFDA NDC.
   - Drug text is normalized with RxNorm. Test names map to `test_key` and LOINC through a bundled table.
3. **Chat summaries.**
   - When the app goes to the background after a chat with ≥4 turns, or once a day, run `task: 'summarize'` on device. Cloud only with `cloud_ai_profile` consent.
   - Output: `chat_summaries.summary` (3–5 lines) plus `facts[]` in the **same JSON schema the `memory` block already uses** (`agent.ts`), so one parser and one validator.
   - Store the facts as `status='suggested'`, with `expires_at` for worries and symptoms (for example 60 days).
4. **Propose.**
   - Inline right after a photo or chat: "I noticed you take **metformin 500 mg**. Add it to Carmen's medicines?" with **Add / Not now / Wrong**.
   - Anything not answered lands in **You → I noticed** (badge count).
   - Dedupe against confirmed rows by `rxcui`/`test_key`/`code`, so we never ask twice. Rejected suggestions stay as `rejected` so the same fact isn't proposed again.
5. **Confirm** sets `status='confirmed'`, keeps `source_id`, and records the change in a small "What changed" feed on the You tab ("Added from your pill photo, Dec 12"). You → each row shows its source ("from a photo", "from a chat on Dec 3", "you typed it") with **Edit**, **Forget** and **Show the photo**.
6. **Use it visibly.** Selector hooks read confirmed rows only:
   - `useDoctorHub(person)`:
     - Insurance `none` → a "Community health center with sliding fee near you" card, with ZIP from the profile. Look up HRSA's Find a Health Center data on the server.
     - Conditions → triage prefilled with age and conditions, which clinical-safety should review.
     - Last encounter → "Follow-up with Dr. X?".
   - `useMedicineHub(person)`: one row per confirmed medication with a **price comparison block** (NADAC fair price, Cost Plus, $4 list), generic status and "running low?" from refills.
   - `useLabsHub(person)`:
     - "Due for you" from `Engine.plan()`, which already computes tests from age and conditions (A1C, kidney panel/uACR and B12 for metformin users).
     - Each test with a cash price (bundled Quest/Labcorp direct-to-consumer list prices, reviewed quarterly; or CHC sliding fee).
     - Last result shown as a **range gauge**.
   - AI context: `listContext()` reads the same confirmed rows. The answer can say "Because you take metformin…" and cite the source.
   - Home: one "For you" line under the doors, for example "Your metformin: about $4 at…".

Rules from the brief are built in: show it (inline card), let people see, edit and delete everything (You), phone first (device extractors; cloud only by scope), and use it visibly (the hub cards).

Test: fixtures of three photos plus one chat transcript produce the expected suggested rows → confirm → hub snapshot contains the med price row, the A1C due card and the CHC card. Reject → never proposed again.

---

## 7. Visuals in AI answers

### Findings

```
- Promise: Doctor, Medicine, Labs
  Where: src/components/markdown.tsx (chart, flow), src/lib/persona.ts FORMAT ("Use charts and diagrams only when they help")
  Problem: Only 2 visual types. The instructions make them optional, so small models rarely use them. Numbers inside charts come from the model, which is a hallucination risk for prices and lab ranges. Accessibility labels exist but the chart isn't marked as an image, and the flow label has no step count.
  Fix: Add range, prices and timeline blocks, plus an app-filled "data reference" mode so prices and reference ranges come from our data, not the model. Make the format rules trigger-based. Auto-insert blocks deterministically when the answer mentions a known lab value or drug.
  Severity: Medium
  Effort: M
```

### Block format
Keep fenced blocks, one language tag per type, JSON body, because small on-device models handle these best and the parser already supports it (`parseBlocks`). All fields are short and flat.

````
```range
{"test":"a1c","value":7.2,"unit":"%"}
```
````
- Range gauge. The app looks up the bands for `test` in a bundled `src/data/ranges.ts` (a1c, glu, ldl, hdl, tg, sbp, dbp, egfr, vitd…; clinical-safety signs it off). The model's own `bands` are used **only** if the test is unknown, and then the gauge is labeled "from the answer".
- Renders a horizontal bar of colored bands (normal / watch / high), a marker at the value and the value label.
- a11y: "A1C 7.2 percent. That is in the diabetes range, which starts at 6.5. Normal is below 5.7."

````
```prices
{"title":"Atorvastatin 20 mg, 30 tablets","drug":"atorvastatin 20 mg","items":[{"label":"Telehealth","low":30,"high":90}]}
```
````
- Price comparison. Two modes:
  - **App-filled:** if `drug` (or `lab_test`, or `care:"telehealth|urgent_care|er|chc"`) is given, the app fills `items` from `prices.ts` (NADAC, Cost Plus, $4 lists, lab cash prices, a care-cost table) and ignores model numbers.
  - **Model-filled** only for items we have no data for. These are rendered with an "estimate" tag.
- Renders horizontal low–high range bars, cheapest highlighted, and a tap to open the source link.
- a11y: "Prices for atorvastatin 20 milligrams, 30 tablets. Cost Plus about 5 dollars. Fair price about 4 to 10 dollars. Lowest: Cost Plus."

````
```timeline
{"title":"Getting your A1C test","steps":[{"when":"Today","what":"Order online, about $35"},{"when":"1–3 days","what":"Blood draw at the lab"},{"when":"1–2 days later","what":"Results in your email"}]}
```
````
- Renders a vertical timeline with a time label column. It reuses Flow's layout with a `when` column.
- a11y: "Timeline, 3 steps. Today: order online, about 35 dollars. Then…"

Keep `chart` (generic bars) and `flow` (steps) as they are.

### Rendering (`src/components/markdown.tsx` → split into `src/components/viz/`)
- Pure `View`s, like the existing BarChart. No new native dependency, and no SVG needed for bars or gauges. Each block is memoized on its body string.
- While streaming, keep the existing "Drawing…" placeholder for open fences.
- Validate with tiny hand-written guards (no zod): clamp numbers and drop non-finite values. On invalid JSON, render nothing rather than raw text, as today.
- Each block root: `accessible`, `accessibilityRole="image"`, a full `accessibilityLabel` built by a pure function (`describeRange`, `describePrices`, `describeTimeline`, unit-tested and translated with the item 8 catalog), and colors that also differ in pattern or label (not color alone). Respect Dynamic Type: labels wrap, with no fixed heights on text rows.
- **Auto-insert:** after the answer completes, `enrichAnswer(text, person)` scans for a known lab key plus a number, or a confirmed medication or known drug name plus a cost question. If no block of that type is present, it appends the app-filled block. This makes visuals appear reliably even with E2B.

### Persona and FORMAT change (`persona.ts`, and the server prompt in item 3)
Replace "only when they help" with triggers:
- "If your answer mentions a lab value → add a `range` block with `test` and `value`."
- "If it mentions a medicine price, a lab price or where to get care and what it costs → add a `prices` block with `drug` or `lab_test` or `care`. Do not invent prices. Leave `items` out and the app fills them."
- "Steps in order → `flow`. Steps with times or waits → `timeline`. Other numbers to compare → `chart`."
- "At most 2 blocks per answer. Never for casual chat or emergencies (911/988 first, no visuals)."

Add one short example per block type. Keep it compact for the E2B context window. The imagineer decides where they create the "wow" moment, and clinical-safety reviews `ranges.ts` and the wording.

Test: snapshot tests for each block from fixture JSON; a11y label unit tests; fuzz with malformed or partial JSON (no crash, no raw JSON shown); an E2B prompt eval set of 20 questions measuring the % of answers with the expected block.

---

## 8. i18n structure

```
- Promise: Foundation (Doctor safety text especially)
  User type: Rosa (Spanish first), Jean (Kreyòl first)
  Where: src/lib/i18n.tsx (16 keys in `UI`, `t(key, lang)`), plus English literals inline in ~70 route files and the data catalogs src/lib/needs.ts, features.ts and first-run.tsx (SAFETY array)
  Problem: There's no message catalog for the app. Only tab labels and a handful of headings go through `t()`. Hubs, triage, Home and welcome text are English literals in TSX and in config objects. The guide is translated only because it comes from content.json with `tr` runs. Nothing (type check, lint or CI) flags a new literal, so coverage can only shrink. `LanguageProvider` starts at 'en' and loads async, so the first frames show English. The interview never asks for a language (walkthrough 8.13).
  Why it matters: Spanish users see English on safety-critical screens (911 intro, triage red flags; walkthrough 62). That's a safety and trust issue, not polish.
  Fix: A typed message catalog plus a lint rule plus keyed data catalogs (spec below).
  Severity: High
  Effort: M for the infrastructure; the translation volume is L and belongs to plain-language-writer
```

### Spec
- `src/locales/en.ts` as the source of truth (`export default { home: { greet: 'Good {part}, {name}' }, doctor: {...} } as const`). `es.ts` and `ht.ts` are typed `DeepPartial<typeof en>`, so a missing key falls back to English and a **wrong key fails `tsc`**.
- Library: keep it dependency-free with a ~40-line `useT()` (interpolation plus plural via `Intl.PluralRules`, which Hermes supports). Or use `i18n-js` with `expo-localization`, the pairing the Expo localization guide shows; check the SDK 58 localization page before adding it. I lean dependency-free for size; the tradeoff is no tooling for translators, so export and import as JSON with a script.
- Data catalogs: `needs.ts` and `features.ts` store **keys** (`title: 'need.doctor.title'`) or `{en, es, ht}` objects. Hubs render through `useT()`.
- Language state: read `hsl-lang` synchronously (kv-store sync getter, item 5) or fall back to `getLocales()` on the first frame. Put `lang` on `people` so caregivers can set Mom's language. AI requests carry `lang`.
- Guardrail: ESLint `no-restricted-syntax` for JSXText containing letters in `src/app/**` and `src/components/**`, or `eslint-plugin-i18next`'s no-literal-string, whichever `npx expo lint` takes cleanly. Start it as a warning, then make it an error per folder as folders are converted.
- A CI script, `scripts/i18n-coverage.ts`, prints % of keys translated for es and ht. The release checklist requires 100% for: welcome, Home, the 3 hubs, triage, the 911/988 strings and the price and range block a11y labels.
- Order: safety strings → welcome → Home → Doctor hub and triage → Medicine → Labs → You → the rest.

Test: switch to es → screenshot pass over welcome, Home and the 3 hubs (qa-tester). `tsc` catches bad keys. A unit test checks that every `SAFETY`/911/988 key exists in es and ht.

---

## Other architecture notes (short)

- **Startup work:** `_layout.tsx` runs `initNotifications`, `definePharmacyTask`, `initPlus` and `initAuth` at module load. `persona.ts` fetches GitHub on import. `ai.ts`, `graph.ts` and `people.ts` all read storage on import.
  - Keep `definePharmacyTask`, which must run at load.
  - Defer the rest until after the first frame (`InteractionManager` or a `useEffect` after the splash hides).
  - Remove the GitHub persona fetch (item 3).
- **Scenes:** 8.8 MB of bundled mp4. The app is always dark, so system light mode does nothing (walkthrough 12).
  - Only one `VideoView` should play at a time, which the code mostly does.
  - Never play video during a transition or on the welcome flow.
  - Consider a lighter default (still images) with video as an opt-in "moving backgrounds" setting, which already exists. Keep it off on first run.
- **Supabase:** health data stays off Supabase. Server tables only for public reference data (`drug_prices`, `lab_prices`, `clinics_cache`) and `ai_usage` counts. Add `supabase/migrations/` to the repo so RLS can be reviewed (privacy.md couldn't verify it).
- **Auth session** in `expo-sqlite/localStorage` → a SecureStore adapter (privacy.md Low). If SQLCipher is on, an unkeyed localStorage db stays plaintext, which is another reason to move it.

---

## Phased plan

**Phase 0: unblock the build (this week; S each)**
1. Fix the fresh-install freeze: overlay instead of Modal, splash held until the ack is read, still image in welcome (item 1). Add a fresh-install smoke test.
2. `cheaper.tsx` / `fda-label.ts`: three-state generic status. Never say "No generic found" on unknown. Strip strength and form words before the openFDA query, as a stopgap until RxNorm (item 4).
3. Privacy blockers from privacy.md that touch AI: no background cloud jobs, no HealthKit tools to Google, consent text (item 3a).
4. Translate the 911/988 and triage red-flag strings for es and ht via a minimal catalog (item 8, safety slice).

**Phase 1: make the three promises win without AI (2–3 weeks; M)**
5. `rx.ts` RxNorm normalization, plus a NADAC cron and `prices.ts`. Medicine price comparison block (items 4, 7).
6. Lab test catalog with cash prices plus `ranges.ts`. Range gauge. Labs Start goes straight to labs (items 6, 7).
7. Message catalog, lint rule and coverage script. Convert Home, the hubs and triage (item 8).

**Phase 2: one person, one place (3–4 weeks; L)**
8. Schema v2 plus SQLCipher plus migration plus typed repositories plus forget-everything. Delete legacy AsyncStorage (item 5).
9. "You" tab. Retire the 4 duplicate profile entry points. Root Stack with Protected welcome (items 1, 2).
10. Hubs become data-driven (`useDoctorHub`/`useMedicineHub`/`useLabsHub`), with `features.ts` `promise`/`tier` and settings out of the tool grid (items 2, 6).

**Phase 3: AI everywhere, privately (2–3 weeks; M)**
11. Supabase `ai` edge function, consent scopes, engine router. On-device becomes optional Private mode (item 3).
12. Personalization pipeline: extractors, "I noticed" inbox, chat summaries (item 6).
13. Trigger-based FORMAT, `timeline` block, auto-insert enrichment, E2B eval set (item 7).

Hand-off: Phase 0 items 1–2 go to mobile-engineer with the specs above. Item 3a is a joint job with privacy-compliance. Item 4 goes to plain-language-writer. Item 8 needs the user's go-ahead on the move to a 4-tab IA before implementation.
