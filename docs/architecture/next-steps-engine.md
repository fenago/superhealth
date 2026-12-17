# Next steps engine: proactive, predictive, prescriptive care for all three promises

Status: design, December 15, 2026 (architect). Builds on [graph-core.md](graph-core.md), [graph-db-v3.md](graph-db-v3.md)
and [gnn-build-50.md](gnn-build-50.md). Parallel work it consumes: `src/lib/risk/prevent.ts` (AHA PREVENT) and
`src/data/care-rules.ts` + `src/lib/care-rules.ts` (sourced screening and monitoring rules). Expo SDK 58; no new
native module and no new Expo API (notifications reuse `proactive.ts scheduleMorning`).

## 0. In plain words

Today the app has **six separate suggestion systems**, each with its own inputs, wording, ranking and snooze. None
knows what the others said, and the doctor ones send people to a video visit even when they have a doctor.

The engine makes **one list of next steps per person**: every step names its promise (Doctor, Labs, Medicine), why
it is there (with the records that prove it), one action, and what it is worth (dollars a year, numbers it fills in,
health impact). Every screen shows a slice of that one list. Every time a step is shown, opened, done or dismissed it
is logged on the phone, so we never nag and so the graph model can later learn which steps each person acts on.

Three rules do not bend:
1. **Your doctor first.** If the person has a doctor, a doctor step goes to that doctor. A generic video visit only
   when there is no doctor, it is after hours and the doctor has no after-hours line, or the person asks for video.
2. **Math in code.** Due dates, savings, risk scores and "which numbers are missing" are worked out in TypeScript.
   The AI only narrates them.
3. **Never diagnose, never nag, never leak.** No condition named next to the person's own number; at most one Home
   card and one notification a day; sensitive tests never on Home, a lock screen or a cloud prompt.

```mermaid
flowchart LR
  R[(Records + kv blobs)] --> F["facts.ts<br/>StepFacts"]
  F --> CR["care-rules.ts<br/>due / overdue"]
  F --> PV["risk/prevent.ts<br/>score + missing"]
  F --> SV["savings.ts<br/>$ per med"]
  F --> DR["doctor.ts<br/>who to go to"]
  CR & PV & SV & DR --> B["build.ts<br/>NextStep[]"]
  L[(step_log)] --> RK["rank.ts<br/>rules now, GNN later"]
  B --> RK --> S["surfaces.ts"]
  S --> H[Home] & MC[My Care] & LB[Labs] & DOC[Doctor] & MED[Medicine] & ASK[Ask] & N[Notification]
  H & MC & LB & DOC & MED --> L
```

## 1. Map of today (evidence)

### 1a. Where suggestions are made today

| System | File | Inputs | Surfaces | Snooze / cooldown |
|---|---|---|---|---|
| Personal picks | `src/lib/insights.ts:44` `buildInsights(FormState)` via `engine.js plan` | the health form only | Home ForYou (`src/components/for-you.tsx:63` `topThree`), `tools/insights.tsx` | none |
| Care cues | `src/lib/cues.ts:53` `buildCues` (7 rules), fed by `src/lib/use-care.ts:66` | care team, visits, labs flagged, `hsl-refills` | My Care (`you-dashboard.tsx:184` "Next step"), Home ForYou first card (`for-you.tsx:40`) | none |
| Nudges | `src/lib/proactive.ts:139` `findNudges` | AsyncStorage blobs (`hsl-refills`, `hsl-visits`, readings), memory facts, graph meds, weather | NowCard (`now-card.tsx:13`), HeadsUp, the 8:23 a.m. notification (`proactive.ts:284`) | global `hsl-nudge-snooze`, 3 days, not per person (`proactive.ts:132`) |
| Map attention | `src/lib/graph/map.ts:122` `badgeOf`, `:328` `attention` | graph points: orders, bills, prescriptions, out-of-range labs, `costly` meds | "What needs you" on the map (`tools/graph.tsx:156`), which is also the My Care tab (`(you)/you/index.tsx:8`) | none (state of records) |
| Weekly review | `src/lib/weekly-review.ts` `buildWeeklyReview`, `rankActions` `:480` | labs, meds, visits, doctors, refills, prices, `screeningsDue` from `engine.js` (`weekly-run.ts:209`) | Weekly screen, WeekCard on Home | weekly cadence |
| Hub "for you" | `src/components/hub.tsx:111-158` | form, last visit | each need hub | none |

Also: `profile-checkin.ts` questions, `noticed.ts` (facts waiting for a yes, not suggestions), and the
`recommended_screenings` AI tool (`sensor-tools.ts:478`, MyHealthfinder by age and sex from the form).

**How a new suggestion kind plugs in today:** you pick one of the six and add a branch with its own wording and
route. That is the root cause of the scatter. The weekly review's `Action` type (`weekly-review.ts:81`: promise,
impact, savings, cost, effort) and `rankActions` are the closest thing to the engine; the design below generalizes
them and makes the weekly review a consumer.

### 1b. Doctor and telehealth

**Stored "my doctor": yes, in records.** `care_contacts` (`repo/schema.ts:83`) has `kind`, `is_primary`, and added
columns `role`, `specialty`, `active`, `ended_on`, `portal_url`, `profile_json` (languages, offices, insurance)
(`repo/schema.ts:779-789`, `:667-685`). `care-team.ts:105` `careTeamOf` sorts primary first. Visits are
`contact_events` with `contact_id`. "My doctor is…" in Tell me becomes a contact suggestion (`tell.ts:122`) but does
not set `is_primary`. Preferences ("video visit", "in person", "Spanish-speaking") are only free text in
`loose_facts` with category `preference` (`care-parse.ts:254`), with a prompt hint at `:269`. There is **no graph
link** from the person to their doctor: the health schema has no `sees` rel (`health-graph/schema.ts:197-260`).

**Generic telehealth recommended even when the person has a doctor:**

| Where | What happens |
|---|---|
| `src/lib/cues.ts:71` follow-up overdue | `route: TELEHEALTH_ROUTE` (`/need/doctor`, `:51`) even when `due.doctor` or `primary` is known; the sub-text names the doctor (`i18n/care.ts:208`) but the button opens the video-visit hub |
| `src/lib/cues.ts:87` lab out of range | always `/need/doctor?q=<test>`; doctors are not consulted |
| `src/lib/cues.ts:108-118` no visit in 12 months | has `primary` in vars, still routes to telehealth; copy says "A video visit is about $…" (`i18n/care.ts:205`) |
| `src/lib/weekly-review.ts:184`, `:258`, `:379` | `visitAction` defaults to `TELE_ROUTE`; follow-ups coming route to telehealth |
| `src/components/hub.tsx:294-326` | the Doctor hub's top card is always "Circle Medical" plus the telehealth list, for everyone; the person's own doctor appears only as a small "follow up with" row below (`:121-139`) |
| `src/components/hub-agent.tsx:41-42` | the Doctor helper's brief: "Best first answer for most non-emergency problems: a video visit" |
| `src/lib/ai-ask.ts:80-83` `HUB_FOCUS.doctor` | same; no instruction to prefer the care team, though `ai-profile.ts:185` does put the care team in the profile |
| `tools/triage.tsx:64` | `best` falls back to `'tele'`; no check of the care team |

Correct today: `cues.ts:93` refill → telehealth only when `!i.doctors.length`; `proactive.ts:205` follow-up → `/tools/call`.

### 1c. Labs

- **Reading results:** `lab-store.ts:397` `loadLabSeries(person)` gives one series per `test_key` with `latest.date`
  (the "last done" date), points oldest first, the catalog test, and `sensitive`. In v3 the graph has the same as
  `lab_test` thing nodes with `last_on` and `query.series(thing)` (`pocket-graph/core/query.ts:110`).
- **Three vocabularies for one test:** range keys (`data/ranges.ts`: `a1c`, `chol`, `hdl`, `egfr`), catalog ids
  (`data/lab-catalog.ts`, approved refs `lab:hemoglobin-a1c`), and orderable ids (`data/lab-tests.ts:29`
  `LabTestId`: `a1c`, `lipid`, `cmp`…). `weekly-review.ts:137` `orderableFor` maps the first to the third. UACR is
  stored as `x:<printed name>` with `catalog_id = 'u-urine-albumin-creatinine-ratio'` (`lab-catalog.ts:185`), and is
  **not orderable** in `lab-tests.ts` (no `uacr` LabTestId).
- **PREVENT inputs and where they live:**

| Input | Source today | In the graph? |
|---|---|---|
| Total chol, HDL, eGFR, A1c | `lab_results` keys `chol`, `hdl`, `egfr`, `a1c` | yes |
| UACR | `lab_results` by `catalog_id` | yes |
| SBP | `vitals` (`readings.ts:46` `saveReading`, text "138/86"), Apple Health / Health Connect series in `entries`, **and** `hsl-readings` AsyncStorage (`readings.ts:6`, not per person), **and** the form's `labs.sbp` | partly |
| BMI | `body-basics.ts:100` `loadBody` (height, weights) in the key-value store | **no** |
| Smoker | `body-basics.ts` `smoke`, and the form (`toProfile(...).smoke`) | **no** |
| Diabetes | conditions (confirmed, not `suspected`) | yes |
| BP meds, statin | medications; `approved-links.ts:41-48` `DRUG_GROUPS` has `statin` and `ace-arb` only (no beta blockers, CCBs, thiazides) | partly |
| Age, sex | `people.birth_date`/`birth_year`, `sex` | yes |

- **Offered and ordered:** `data/lab-tests.ts` (Jason Health first, then Quest, Labcorp; `:13-17`), Labcorp OnDemand
  weekly file (`labcorp-ondemand.ts`), prices refreshed weekly (`price-file.ts`). The lab screen opens the seller's
  page (`tools/lab-tests.tsx:238` `openLink(o.url)`); nothing is recorded. `lab-request.ts` drafts a message asking
  the doctor's office for past results.
- **Loop today:** doctor-ordered tests become `care_orders` (`you.ts:1289`) and are closed when a report arrives
  (`lab-store.ts:315` `closeLabOrders`). A self-ordered test (Jason Health) leaves no record; the lab day plan is an
  AsyncStorage blob (`lab-day-run.ts:20` `hsl-lab-visit`). So "ordered → result → back into the graph" closes only
  for doctor orders.

### 1d. Medicines

- **Price sources:** bundled Cost Plus and NADAC (`drug-data.ts`), live Cost Plus API and the store $4 list
  (`retail-prices.ts`), NADAC fair-price anchor (`prices.ts`), maker programs (`price-lookup.ts:112`), therapeutic
  family via RxClass (`rxclass.ts:88` `familyPrices`, framed as "ask your doctor"), `cheapest.ts:36` `cheapestFor`
  (offline-capable, exact match only).
- **Saved prices:** `med_prices`, written passively when a price screen is open (`graph/write-back.ts:29`
  `rememberPrices`) or from a receipt/cabinet snap. "What I pay now" is a `med_prices` row with `source = 'person'`.
- **Savings shown:** map `costly` badge (`map.ts:139-147`, ≥ $5 a fill), Ask facts (`health-graph/facts.ts:202-212`,
  yearly from `days_supply`), weekly review `prices` input, Wins. The same math is written twice (map and facts).
- **Not proactive:** savings appear only after the person visited a price screen for that medicine. No sweep runs
  `cheapestFor` over current medicines. Refill timing has two sources: `prescriptions.next_fill_on` (graph) and the
  `hsl-refills` blob (`tools/refills.tsx:19`, `me` only, read in 5 places).

### 1e. Graph: approved layer and decisions

- Approved refs: `APPROVED_REF = /^(lab|panel|topic|supp|drug|price|place):/` (`health-graph/derive.ts:21`);
  `approvedGraph()` (`health-graph/approved.ts:22`) builds price pages from `LIBRARY` only, not from `lab-tests.ts`.
- `pg_decisions` (graph-db-v3 §4) holds the person's fixes to graph truth (merge, not mine, edge fix). GNN personal
  learning reads labels from it (gnn-build-50 §6). Offer feedback is a different thing (not a fact about the person's
  health) and must not go there.

## 2. Design

### 2a. The NextStep type (`src/lib/next-steps/types.ts`)

```ts
export type Promise3 = 'doctor' | 'labs' | 'medicine';
export type StepKind = 'proactive' | 'predictive' | 'prescriptive';
/** Where a step came from; also the first part of its id. */
export type StepSource = 'rule' | 'risk' | 'price' | 'refill' | 'care' | 'result';

/** One proof: a record ref (`lab_results:<id>`), an approved ref (`lab:hdl-cholesterol`), a rule (`rule:<id>`), or a score (`score:prevent`). */
export type Evidence = { ref: string; label: string; date?: string };

export type NextStep = {
  /** Stable across days: `${source}:${key}` (`rule:uspstf-lipid-40-75`, `price:medications:7f3a`, `care:followup:visit_summaries:9c`). */
  id: string;
  promise: Promise3;
  kind: StepKind;
  source: StepSource;
  /** i18n keys + vars; never free text, so every language and the plain-language rules apply. */
  title: MessageKey; body: MessageKey; action: MessageKey; vars: Record<string, string | number>;
  /** At least one; the screen shows them as "Because…" chips (cite-chips). */
  why: Evidence[];
  route: string;                       // Expo Router path with params
  target?: { doctorId?: string; labTest?: LabTestId; catalogId?: string; medicationId?: string };
  value: {
    impact: 1 | 2 | 3 | 4 | 5;         // health impact, from the rule's grade or the score band
    dollarsPerYear?: number;           // medicine savings, or lab cash vs. typical
    costDollars?: number;              // what acting costs (cheapest offer)
    unlocks?: string[];                // score ids this enables (`prevent-10y`)
    fills?: string[];                  // graph facts this fills (`hdl`, `chol`)
    effort: 1 | 2 | 3;                 // 1 tap, a call, a trip
  };
  due?: string;                        // YYYY-MM-DD it is due or became overdue
  urgent?: boolean;                    // overdue follow-up, result flagged urgent by lab-urgent.ts; never an emergency
  cooldownDays: number;                // after "Not now"
  sensitive: boolean;                  // never Home, notification, cloud
  /** Hash of the facts that made it; a dismissed step comes back only when this changes. */
  sig: string;
  priority: number;                    // set by rank.ts
};
```

Kinds: **proactive** = something in the records needs doing (overdue follow-up, refill in 5 days, result flagged).
**Predictive** = a score or due date ahead (PREVENT band, screening due in 60 days, refill run-out date).
**Prescriptive** = the one best action with its price (lipid panel at Jason Health $X fills HDL and total
cholesterol; metformin at Cost Plus saves $Y a year; call Dr. Patel's office).

### 2b. The pipeline (all pure except `facts.ts` and `log.ts`)

| Step | File | Signature |
|---|---|---|
| Gather | `src/lib/next-steps/facts.ts` | `loadStepFacts(personId: string, today: string): Promise<StepFacts>` |
| Doctor choice | `src/lib/next-steps/doctor.ts` | `pickCare(f: StepFacts, need: CareNeed, now: Date): CareChoice` |
| PREVENT inputs | `src/lib/next-steps/prevent-inputs.ts` | `preventInputs(f: StepFacts): { inputs: Partial<PreventInput>; asOf: Record<string, string>; stale: string[] }` |
| Savings | `src/lib/next-steps/savings.ts` | `savingsFor(f: StepFacts, quotes: Record<string, Cheapest | null>): MedSaving[]` (quotes from `cheapestFor`, cached weekly) |
| Build | `src/lib/next-steps/build.ts` | `buildSteps(f: StepFacts, x: { due: DueRule[]; prevent: PreventResult | null; savings: MedSaving[] }): NextStep[]` |
| Rank | `src/lib/next-steps/rank.ts` | `rankSteps(steps: NextStep[], log: StepLogRow[], o: { today: string; moneyTight: boolean; rerank?: Reranker }): NextStep[]` |
| Surfaces | `src/lib/next-steps/surfaces.ts` | `forSurface(s: Surface, steps: NextStep[], o?: { doctorId?: string; medicationId?: string; labTest?: LabTestId }): NextStep[]` |
| Log | `src/lib/next-steps/log.ts` | `logStep(personId, stepId, event: StepEvent, ctx: { surface: Surface; rank: number; sig: string }): Promise<void>`; `loadLog(personId, sinceDays = 365): Promise<StepLogRow[]>` |
| Hook | `src/lib/next-steps/use-next-steps.ts` | `useNextSteps(personId: string, surface: Surface): { steps: NextStep[]; act(id, e: StepEvent): void }` |
| Entry | `src/lib/next-steps/index.ts` | `nextSteps(personId: string, today = todayLocal()): Promise<NextStep[]>` (memoized per person until a record changes, as `use-care.ts` does) |

`StepFacts` is one plain object, so the selftest can feed fixtures:
`{ person: { age, sex, birthDate }, conditions[], meds[] (id, name, rxcui, groups: string[], startedOn, nextFillOn,
daysSupply, prices[]), labs: Record<labKey, { last: string; value; unit; flag; sensitive; ref }>,
vitals: { sbp?: {v, on}, bmi?: {v, on} }, smoker, doctors: CareMember[] (with sees props), lastVisitOn,
followUps[], orders[] (open care_orders), uninsured, prefs: { visit?: 'video' | 'in_person'; language? },
labState, budgetTight }`.

Reading rules for `facts.ts`:
- Records first (they are the truth and always there); the graph runtime is not required, so Home never waits on a
  rebuild. Lab "last done" per key comes from `loadLabSeries`, keyed by **one** map `labKeyOf(series)` that returns
  the range key, else the catalog id (so UACR is found). Move `orderableFor` from `weekly-review.ts:137` into
  `src/lib/next-steps/lab-keys.ts` and extend it with `catalogId → LabTestId`; weekly-review imports it.
- SBP: newest of `vitals` "Blood pressure", the BP series in `entries`, `hsl-readings`; average of the last 3 within
  90 days, else the newest within 1 year, else missing. BMI from `loadBody` (newest weight within 1 year).
- Medicine groups (`statin`, `bp-med`) from `DRUG_GROUPS`. Add a reviewed `bp-med` group to
  `src/data/approved-links.ts` (amlodipine, HCTZ, chlorthalidone, metoprolol…; one list replacing the regexes in
  `proactive.ts:48`). NEEDS CLINICIAN REVIEW, as the whole file says.
- Refills: one function `refillsOf(f)` that merges `prescriptions.next_fill_on` and `hsl-refills`, newest wins.

### 2c. Doctor first (`doctor.ts`) and the `sees` link

```ts
export type CareNeed = 'followup' | 'result' | 'yearly' | 'refill' | 'discuss-score' | 'new-problem';
export type CareChoice =
  | { to: 'my-doctor'; doctor: CareMember; how: 'call' | 'portal' | 'video'; route: string }   // `/you/doctor/<id>`
  | { to: 'telehealth'; reason: 'no-doctor' | 'after-hours' | 'asked' | 'specialist-gap'; route: string };

/** Primary first; for a result or a score, the doctor whose role matches the condition (cardiology for heart),
 *  else primary. Telehealth only if no active doctor, or isNight(now) and the doctor lists no after-hours phone,
 *  or prefs.visit === 'video' and the doctor does not offer video. */
export function pickCare(f: StepFacts, need: CareNeed, now: Date): CareChoice;
```

Storage, by the v3 rule "if the records can hold it, change the record":
- `care_contacts` keeps `is_primary`, `role`, `active`. Add three columns to `ADD_COLUMNS.care_contacts`
  (`repo/schema.ts:779`): `visit_modes TEXT` (`'video,in_person,phone'`), `after_hours_phone TEXT`, `languages TEXT`
  (copied from `profile_json` when known, editable).
- Person preferences: add `prefers_visit TEXT` and `prefers_language TEXT` to `ADD_COLUMNS.people`. `care-parse.ts`
  keeps writing the free-text `preference` fact; the check-in offers "Make this your preference?" which sets the column.
- Graph: add rel `sees` to `RELS` in `health-graph/schema.ts`:
  `sees: r(['person'], DOCTORISH, ['record', 'rule', 'decision'], { temporal: true, label: 'sees' })`, derived by a
  rule in `health-graph/derive.ts` from each active, non-staff `care_contacts` row (kinds doctor, clinic, chc,
  telehealth). Edge props: `role: 'primary' | 'specialist'` (from `is_primary`/`role`), `valid_from` = first
  `contact_events.at` with that contact else `created_at`, `valid_until` = `ended_on`. So "who do I see for my
  heart?" is one `neighbors()` call, and the GNN sees the care team.
- "My doctor is Dr. Patel" (`tell.ts:122`): when the person has no primary, the confirm sheet asks "Is this your
  main doctor?" and sets `is_primary`.
- Rejected: storing the link only in `graph_links`/`pg_decisions`. The You tab, cues and prompts read records; a
  graph-only link would be a second truth and lost on a "rebuild from records".

Cost: changing `RELS` changes `HEALTH_SCHEMA.rev`, which rebuilds every graph once. Ship it with the next schema
change, not alone.

### 2d. Rules, risk and gaps

- **Care rules** (being built): the engine expects
  `dueRules(f: StepFacts, today: string): DueRule[]` with
  `DueRule = { rule: CareRule; state: 'due' | 'overdue' | 'soon' | 'ok' | 'not-applicable'; lastDone?: string; dueOn?: string }`
  and `CareRule = { id; promise; source: { org, url, grade, checked }; who: (f) => boolean; test?: { catalogId; orderable?: LabTestId }; everyMonths; feeds: string[]; unlocks: string[]; sensitive?: boolean; impact }`.
  `feeds` must use the same keys as `labKeyOf` (range key or catalog id). Rules are code plus data and stay out of the
  graph; evidence cites them as `rule:<id>` with their source.
- **PREVENT** (being built): `prevent(inputs) → { score10y?, score30y?, band, missing: string[] } | null`. The engine:
  - all inputs present and fresh → a **predictive** step on My Care ("Your 10-year heart estimate"), impact by band,
    action = discuss with `pickCare(f, 'discuss-score')`; the number is shown only on My Care, the Labs screen
    result view and Ask, with a range gauge and its source, never on Home or a notification;
  - inputs missing → a **prescriptive** step per cheapest way to fill them: missing `{chol, hdl}` → lipid panel
    (Jason Health first); `{a1c}` → A1c; `{egfr}` → CMP; `{uacr}` → Labcorp OnDemand if listed, else "ask your
    doctor to add it"; `{sbp}` → "take a reading" (`/tools/meter`); `{bmi, smoker}` → body basics. `value.unlocks =
    ['prevent-10y']`, `value.fills = [...]`. One lab step can satisfy a care rule and PREVENT at once; `build.ts`
    merges them into one step whose `why` lists both.
- **Gaps → offers**, in `build.ts`: one function per source, each returning `NextStep[]`:
  `fromRules`, `fromPrevent`, `fromSavings`, `fromRefills`, `fromCare` (the seven cues of `cues.ts`, rewritten to
  use `pickCare`), `fromResults` (out of range with no visit since; urgent ones from `lab-urgent.ts`). Then
  `mergeSameAction` (same `target.labTest` or same doctor) keeps one step and unions `why`.

### 2e. Ranking and never nagging (`rank.ts`)

Score now (rules), documented in code and tested:
`priority = 20·impact + overdueBoost(days, cap 30) + 6·unlocks.length + min(dollarsPerYear / 25, 20) − 4·effort − 5·ignoredShows + (urgent ? 100 : 0)`.
Then: one doctor-visit step at most in any top 3 (as `rankActions` does); on Home, one step per promise in the top 3.

Filters, from `step_log`:
- `dismissed` ("Not now") → hidden `cooldownDays` (default 14; refills 2; screenings 30).
- `not_for_me` → hidden until `sig` changes (new result, new medicine, new doctor).
- `done` → hidden; the step's own detector confirms it (below) or it returns after `cooldownDays · 2`.
- Shown 3 times with no open → hidden 30 days (fatigue).
- Caps: Home shows 1 card (top step) plus the list behind "See all"; at most 1 notification a day across nudges and
  steps; at most 3 **new** steps a week per person (the rest wait), so the list never floods after an import.

Automatic "done" (outcome labels, no tap needed): a lab step is done when `loadLabSeries` has a result for its key
dated after the step was first shown; a doctor step when a `contact_events` visit with that doctor (or any visit,
for telehealth) is newer; a savings step when a `med_prices` `person` row at or below the offered price appears, or
the person taps "I switched"; a refill step when `next_fill_on` moves forward.

GNN later: `rerank?: (steps, features) => steps` with the same safety-gate pattern as gnn-build-50 §7b: it may
reorder within a band and lower a step, never raise a step past an `urgent` one, never surface a filtered step,
never touch sensitive steps.

### 2f. Offer log: implicit feedback on the phone

New table in `repo/schema.ts` (additive; FK cascade covers per-person delete; erase-everything drops the file):

```sql
CREATE TABLE IF NOT EXISTS step_log (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,       -- NextStep.id
  promise TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('shown','opened','done','dismissed','not_for_me','auto_done')),
  surface TEXT NOT NULL,       -- home | mycare | labs | doctor | medicine | ask | notification | weekly
  rank INTEGER, priority REAL,
  sig TEXT NOT NULL,           -- facts hash at the time
  features TEXT,               -- JSON: impact, unlocks, dollarsPerYear, effort, overdueDays (no names, no values)
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS step_log_person ON step_log (person_id, step_id, at);
```

Why not `pg_decisions`: decisions are fixes to graph truth and are replayed on every rebuild; offer feedback is
behaviour and must never change the graph. Why not AsyncStorage: per person, encrypted, deletable with the person,
and queryable for training. `shown` is written at most once per step per surface per day. Labels for the learner:
`done`/`auto_done` strong positive, `opened` positive, `shown` ×3 with no open weak negative, `dismissed` negative,
`not_for_me` strong negative for that `sig`. Never sent, never in a prompt, never in a backup that leaves the phone.

### 2g. Catalog knowledge in the approved layer

- Lab offers become approved price pages: `price:jason:lipid`, `price:quest:lipid`, `price:labcorp:<slug>` with
  props `cents`, `checked_on`, `source`, plus a `pick: 1` prop for Jason Health (owner's first pick; ranks first when
  sold in the person's state, regardless of a few dollars). Edges `price of → lab:<catalog id>` (or `panel:`) and
  `price at → seller`. Built in `health-graph/approved.ts` from `lab-tests.ts` and the Labcorp file, the same way
  `LIBRARY` prices are. This lets Ask and the map walk "what does my overdue test cost" without a second table.
- Medicine prices stay person-scoped `med_prices` rows (they depend on strength and quantity), as today.
- Care rules: not graph nodes (logic). Their `monitors`-type facts that are health meaning (UACR watches kidneys in
  diabetes) go to `approved-links.ts` with clinician review, as all health-meaning links must.

### 2h. Surfaces

| Surface | Shows | File change |
|---|---|---|
| Home | 1 card: the top non-sensitive step (no risk numbers), with "See all" to My Care. Replaces the cue + `topThree` items inside ForYou; NowCard stays for time-of-day items | `src/components/for-you.tsx` uses `useNextSteps(person, 'home')`; `insights.ts` stays as the `tools/insights` screen only |
| My Care "What needs you" | All steps, grouped by promise, with "Because…" chips; PREVENT estimate card when complete | `src/components/you-dashboard.tsx:184` renders steps instead of `care.cues`; `use-care.ts` drops `buildCues` |
| Doctor hub and doctor page | If a doctor exists: top card "Your doctor: Dr. X" with call / portal / video per `visit_modes`, and that doctor's steps ("bring up: your A1c, your follow-up"); telehealth card second. No doctor: today's Circle Medical card | `src/components/hub.tsx:294`; `(home,you,map,more,ask)/you/doctor/[id].tsx` adds a steps section |
| Labs screen | "Due for you" chips (preselect via existing `?test=`), "last done" per test, which numbers each test fills | `tools/lab-tests.tsx`; adds "I ordered this" → `care_orders` row (kind lab, `to_contact_id` = seller, state open) so `closeLabOrders` closes it when the result arrives and the step auto-completes |
| Medicine | Per medicine: "Save about $X a year at Cost Plus", refill in N days, "Ask your doctor about a cheaper one in the same family" (RxClass) | `tools/cheaper.tsx`, `(home,you,map,more,ask)/you/[kind].tsx` meds rows; the map `costly` badge and `facts.ts` reuse `savings.ts` |
| Ask | New tool `next_steps` returning the ranked steps as code facts (sensitive dropped for cloud by `audienceFor`); persona rule below | `src/lib/sensor-tools.ts`, `src/lib/persona.ts` |
| Weekly review | `actions` come from the engine (`forSurface('weekly')`); its own lab/visit branches retire | `src/lib/weekly-review.ts` input gains `steps: NextStep[]` |
| Notification | At most one a day, from a fixed template per `source`, no test, condition, medicine (if sensitive) or number named | `src/lib/proactive.ts scheduleMorning` takes `max(urgent nudge, top step)` |

Prompt changes (same PR as `doctor.ts`): `hub-agent.tsx:41`, `ai-ask.ts:80` and `persona.ts` gain:
"If the profile lists a care team, suggest the person's own doctor first (call, portal or video if they offer it).
Suggest a low-cost video visit only when there is no doctor, it is after hours, or the person asks." The weekly
`NARRATION_RULES` (`weekly-review.ts:519`, "never give a risk number") stays for narration; the PREVENT number is
shown by a card, not narrated by the AI.

### 2i. Safety and privacy rules the engine enforces in code

1. `sensitive` is set from `lab-catalog` `sensitive`, `isSensitiveName`, `lab-day.ts:41 SENSITIVE_TESTS`, and any
   sensitive evidence. Sensitive steps: My Care and their own screen only; never Home, notification, weekly
   narration, or a cloud prompt (unless `sensitiveToCloudAllowed()`).
2. Never diagnose: step text comes from i18n keys reviewed by clinical-safety; vars never put a condition next to the
   person's own value. PREVENT is "an estimate from a published formula, not a diagnosis; talk to your doctor".
3. Emergencies are not steps. `detectRedFlags` and `lab-urgent.ts` keep their own paths (911 / 988 / call now); an
   urgent lab result step says "call your doctor today" via `pickCare(…, 'result')` and the 911 line, as
   `proactive.ts:179-188` does.
4. On the phone only: no step, log row or score leaves the device. `cheapestFor` sends only a medicine name (as today).
5. Medicines: never "stop" or "switch"; family alternatives are always "ask your doctor or pharmacist".
6. Children (`age < 18`) get only rules marked for children; PREVENT only for ages 30–79.

### 2j. Skills (`src/lib/skills.ts`, AGENTS.md rule)

| Skill | Kind | reads | writes | confirm |
|---|---|---|---|---|
| `nextsteps` (new feature in `app-features.ts`, route `/you`) | answer | person, condition, medicine, prescription, lab_result, vital, series, doctor, order, visit, price, approved | — (the log is bookkeeping, not a point) | n/a |
| `heartscore` (new, PREVENT card) | answer | person, condition, medicine, lab_result, vital, series, approved | — | n/a |
| `labtests` (exists) | action | add `doctor` | `order` (the "I ordered this" row) | yes |
| `telehealth` (exists) | action | add `doctor` (so it can defer to the person's doctor) | visit | yes |
| `adddoctor` (exists) | action | doctor | doctor (sets `is_primary`, `visit_modes`) | yes |

Update the answer-skill count in `scripts/skills-selftest.ts:29`, run `bun scripts/skills-selftest.ts`, regenerate
`docs/architecture/skills-map.md` with `bun scripts/skills-map.ts`.

### 2k. Selftests

- `scripts/next-steps-selftest.ts` (new, pure, fixtures for the user types):
  Maria (uninsured, no doctor, no labs) → lipid/A1c step with Jason Health price, telehealth for doctor steps;
  James's mother (primary doctor, overdue follow-up, A1c high) → steps route to `/you/doctor/<id>`, never telehealth;
  same at 22:00 with no after-hours phone → telehealth allowed; `prefers_visit = 'video'` with a doctor who offers
  video → doctor by video; PREVENT missing HDL → one lipid step with `unlocks` and `fills`, merged with the care
  rule; complete inputs → predictive step, no number on Home; STI test due → never on Home/notification/cloud;
  savings ≥ $60/year → medicine step, < $5/fill → none; cooldowns (dismissed, not_for_me with same and changed
  `sig`, fatigue); auto-done for each source; caps (1 Home, 3 new a week); ranking stable for equal scores.
- `scripts/doctor-first-selftest.ts` (or a section of the above): every surface route builder (`cues` replacement,
  weekly `visitAction`, hub top card selector) returns the person's doctor when one exists.
- Extend `scripts/weekly-selftest.ts` (actions from steps), `scripts/care-selftest.ts` (cues removed),
  `scripts/graph-map-selftest.ts` (`costly` from `savings.ts`), `scripts/health-graph-derive-selftest.ts` (`sees`
  edges, props, `valid_until` from `ended_on`), `scripts/schema-selftest.ts` (new columns and `step_log`).
- Run `npx tsc --noEmit` and `npx expo lint` (this repo uses bun: `bunx`).

## 3. Build order

| Phase | What | Why first |
|---|---|---|
| 1. Doctor first | `doctor.ts pickCare`; use it in `cues.ts`, `weekly-review.ts visitAction`, `hub.tsx:294` top card; prompt lines in `hub-agent.tsx`, `ai-ask.ts`, `persona.ts`; `visit_modes`/`after_hours_phone`/`prefers_visit` columns; Tell me "main doctor?" | Fixes a live trust bug with small code; no engine needed |
| 2. Engine core | `types`, `facts`, `lab-keys`, `build` (care + results + refills), `rank`, `log` + `step_log`, `use-next-steps`; Home ForYou and My Care switch to it | One list replaces cues and Home picks |
| 3. Rules + PREVENT | wire `dueRules` and `prevent`; `prevent-inputs.ts`; `bp-med` group (clinician review); heart estimate card on My Care | Predictive and prescriptive labs |
| 4. Medicine | `savings.ts` weekly sweep with `cheapestFor` over current meds (offline lists, Wi-Fi refresh); unify refills; map and Ask reuse it | Proactive "$X a year" per medicine |
| 5. Labs loop | approved lab price pages; "I ordered this" → `care_orders`; lab-day plan from the order; auto-done on result | Closes order → result → graph |
| 6. Ask, weekly, notification | `next_steps` tool, weekly consumes steps, one daily notification | Every surface on one list |
| 7. Learn | `rerank` from `step_log` with gnn-build-50 gates | After real logs exist |

Migration risk: all tables and columns are additive (`ADD_COLUMNS`, new table). The `sees` rel changes the schema
rev and rebuilds each graph once (batch it). Retiring `buildCues` and Home's `topThree` changes what Home shows;
keep `insights.ts` for its own screen.

## 4. Decisions recorded

- One engine, many surfaces; the six systems become sources (rules, risk, prices, refills, care, results) or views.
- Records are the truth for "my doctor" and preferences; `sees` is a derived edge.
- Offer feedback lives in `step_log`, not `pg_decisions` and not AsyncStorage.
- Ranking is rules now; the GNN may only reorder within gates.
- Rejected: an AI-written step list (unreliable, slow, and math must be in code); a server-side engine (on the phone
  only); showing the PREVENT number on Home (too easy to read as a diagnosis, and it reaches lock screens).

## Quiet links: features attached to the thing they help

A medicine, lab result, reading, visit, contact or missing-detail row can carry **one** small link with words ("Add when you take it", "Talk to your doctor about this"). The rest wait under "More".

- **Choosing** is pure: `src/lib/next-steps/links.ts` (`linksFor`, `pickLinks`). A link shows only with a reason from the record. `use-row-links.ts` reads the facts; `src/components/quiet-links.tsx` draws it.
- **One memory.** A link carries its matching Home step, so acting on either counts for both (`step_log`, phone only). Ignored or declined links leave the row but stay under "More".
- **Adding data** is the same mechanism: dose, dose times, start date, lab date, height, visit details, phone, allergy reaction and so on open one box on the row and save to the graph.
- **Safety is never quiet.** Urgent alerts keep their own cards; while one applies, only missing-detail links may lead.
- **New features attach here**, to the thing they help, rather than as another button on Home.
- Check: `bun scripts/row-links-selftest.ts`.
