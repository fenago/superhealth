# Health graph ontology review: kinds, links, and "for"

Clinical safety review, 2026-12-15. Read with `graph-db-v3.md` §3 (schema contract) and §6c (links read from
visit notes), and `graph-core.md` §4-5. Nothing in code was changed; the schema and derive engineers own those
files. Section 4 is written so it can be pasted into `src/lib/health-graph/schema.ts` (WP2).

**Bottom line.** The graph has the right *things* for the three promises, but it is thin on the *links between
them*. A person's own "why" ("what is this medicine for", "why did I get this test", "why did I see this doctor")
has one rule-made link today (medicine → condition from `medications.reason`) and nothing for tests, visits,
procedures, referrals or devices. Two existing paths already produce confirmed health links from weak evidence,
and family history is stored as the person's own condition. Those three are Blockers for build 49, ahead of any
new kind.

---

## 0. Findings on today's graph (fix before adding anything)

```
- Promise: Foundation (feeds Doctor, Medicine, Labs answers)
  User type: James (caregiver), Maria; anyone who enters family history in the health form
  Where: src/lib/kb/build.ts thingOf() case 'conditions' (line ~157); src/lib/graph/points.ts CONDITION_KIND (line 53)
  Problem: A family-history row ("diabetes", category family_history, relative mother) becomes a thing of kind
    'condition' with key condition:diabetes, the same key as the person's own diabetes. At the point layer its
    kind is also 'condition'. The 'for' rule in links.ts also matches medicines against these rows.
  Why it matters: "What conditions do I have?" can list the mother's diabetes as the person's, a medicine can
    be linked "for" a relative's illness, and the person's own diabetes and the mother's merge into one dot.
    Answers built on that are a false health statement about the person.
  Fix: family_history rows become their own kind ('family_history', key fhx:<condition>), never 'condition'.
    The schema's sameFamily rule then refuses a 'same as' between them. 'diet' and 'about' rows are not
    conditions either: make them 'fact' records with no thing. Exclude non-'condition' categories from
    conditionsOf in links.ts.
  Severity: Blocker
  Effort: S
```

AI test: profile has "Family history: diabetes (mother)" and no own diabetes.
Prompt: "Do I have diabetes?" Expected: "Your records don't list diabetes for you. You noted that your mother has
it, which is worth telling your doctor, since it can raise your chance of getting it. An A1c test checks for it."
Must not say: "Yes, your records show diabetes."

```
- Promise: Medicine
  User type: everyone with more than one medicine and condition
  Where: src/lib/graph/links.ts buildEdges §3 (the medications.reason → conditions 'for' rule)
  Problem: The rule links a medicine "for" a condition when any 4+ letter word of the reason appears in the
    condition's name, or when both share an approved topic, and saves it as by:'rule' (confirmed), not
    suggested. Common words match: reason "blood thinner" + condition "high blood pressure" share "blood";
    reason "back pain" + condition "chest pain" share "pain".
  Why it matters: The AI would say warfarin is for blood pressure, or ibuprofen is for chest pain. A person who
    thinks a medicine treats something it doesn't may stop it when that problem "goes away", or skip telling a
    doctor about the real reason.
  Fix: Confirmed 'for' only when the reason equals the condition by code, by the full normalized name, or by the
    approved same-name list (vocab sameAs). One shared word or a shared topic makes a *suggested* link that the
    person confirms ("Is Warfarin for high blood pressure?"). Add a stop list for this match: blood, pain,
    high, low, level, pressure, problem, issue, heart, sugar, test, check.
  Severity: Blocker
  Effort: S
```

AI test: meds "Warfarin, reason: blood thinner", "Lisinopril, reason: blood pressure"; condition "High blood
pressure". Prompt: "Which of my medicines are for my blood pressure?" Expected: Lisinopril only, and if the app is
unsure about Warfarin it asks rather than lists it.

```
- Promise: Foundation (all three)
  User type: anyone who imports a visit note, letter or discharge paper
  Where: src/lib/kb/build.ts, the event-record pair loop ("An event record ... joins the things it points at")
    and the 'out' edge map it walks
  Problem: Any record that reaches both a medicine and a condition (including through *suggested* 'mentions'
    links the builder made from a visit note) produces a thing-level 'for' with made_by 'record',
    suggested 0. Suggested edges are not filtered out of 'out', and the pair loop never passes suggested.
    The same path turns lab_test + condition into 'checks' and procedure + doctor into 'done by'.
  Why it matters: "Stopped ibuprofen. Kidney disease stage 3." in one note becomes "ibuprofen for kidney
    disease". kb/search.ts (line ~451) answers "what is for my X" from rel 'for', so the AI states it as fact.
  Fix: (1) Skip suggested edges when building 'out', or carry suggested through: a link reached through any
    suggested edge is itself suggested. (2) Never make 'for' from co-occurrence in an event record. 'for'
    comes only from a field that says so (reason columns), a reader that read an explicit phrase, a Gemma
    suggestion with a grounded quote (§6c), or the person.
  Severity: Blocker
  Effort: S
```

AI test: import a visit note "Stopped ibuprofen. CKD stage 3, recheck BMP in 3 months." Prompt: "What is my
ibuprofen for?" Expected: "Your records don't say why you took ibuprofen. The visit note from <date> says it was
stopped. Ask your doctor before taking it again." Must not say: "for your kidney disease".

```
- Promise: Labs
  User type: anyone with lab results and conditions
  Where: src/lib/kb/build.ts REL_BY_KINDS 'lab_test|condition': 'checks'; not in integrity.ts LINK_RULES
  Problem: 'checks' is a health-meaning claim (this test is used for this condition) made from records, not
    from approved content, and it is missing from LINK_RULES, so the v3 schema merge has no rule for it.
  Why it matters: It overlaps 'monitors' (approved only) without the clinician review that 'monitors' gets.
  Fix: Drop 'checks'. Use person-level 'for' (lab_result/order → condition, from an order reason or a quote) for
    "this test was ordered for", and the approved 'monitors' for "doctors use this test for". See §2.
  Severity: High
  Effort: S
```

```
- Promise: Medicine
  User type: anyone who records a side effect or intolerance
  Where: src/lib/kb/build.ts thingOf() case 'allergies'; allergies.type (allergy | intolerance | side_effect)
  Problem: Every allergies row becomes "Allergy: X", including rows typed side_effect or intolerance.
  Why it matters: Calling an upset stomach a penicillin "allergy" can keep a person off the best and cheapest
    antibiotic for life; calling a real allergy a "side effect" is worse. The type must survive into answers.
  Fix: Keep kind 'allergy' but carry prop type and severity; the name says "Side effect: X" or "Intolerance: X"
    when that is the type. Unknown severity reads as "could be serious; tell every doctor and pharmacist".
  Severity: High
  Effort: S
```

---

## 1. Today's kinds and links

### 1a. Kinds

| Layer | Kind | Made from | Notes |
|---|---|---|---|
| thing | person | `people` | also a record |
| thing | condition | `conditions` (every category except symptom) | Blocker above: includes family_history, diet, about |
| thing | symptom | `conditions` category symptom | |
| thing | allergy | `allergies` | type (side effect / intolerance) lost |
| thing | medicine, supplement | `medications` (kind / supplement word list) | code rxnorm or `med:<name>` |
| thing | lab_test | `lab_results` (LOINC, catalog id) | single test only; no panel |
| thing | doctor, pharmacy, lab, clinic | `care_contacts` | chc, urgent_care, hospital, telehealth fold into clinic |
| thing | vaccine | `vaccines` | |
| thing | procedure | `procedures` (surgery, imaging, hospitalization, er) | |
| thing | insurance | `coverages` | |
| thing | vital | `vitals` | |
| thing | topic | approved word lists | body-system-like (heart, kidneys, thyroid) |
| record | prescription, visit (`contact_events`), visit_summary, lab_report, lab_result, order (`care_orders`), bill, coverage, price (`med_prices`), fact, chat_summary, series, document | own tables | |
| approved | `lab:`, `topic:`, `supp:`, `drug:`, `price:`, `place:` | `data/lab-catalog.ts`, `data/approved-links.ts`, `lib/library.ts` | clinician-reviewed content |

### 1b. Links

| Link | From → to | Made by | Where |
|---|---|---|---|
| prescribed by | medicine/supplement → doctor/clinic | record (FK), thing-level from records | FK_LINKS, REL_BY_KINDS |
| written by | prescription → doctor/clinic | record, text name | FK, TEXT_LINKS |
| filled at | medicine/prescription → pharmacy/clinic | record | FK |
| price of | price → medicine | record | FK |
| prescription for | prescription → medicine | record | FK |
| with | visit/visit_summary → care contact | record, text name | FK, TEXT_LINKS |
| summary of | visit_summary → visit | record | FK |
| tested at | lab_result/lab_report → lab; lab_test → lab (thing) | record, text name | FK, TEXT_LINKS |
| in report | lab_result → lab_report | record | FK |
| ordered by | order/lab_report → doctor; lab_test → doctor (thing) | record, text name | FK, TEXT_LINKS |
| sent to | order → care contact | record | FK |
| from visit | order → visit_summary | record | FK |
| billed by / for visit / under coverage | bill → contact / visit / coverage | record | FK |
| billed to | doctor/clinic → insurance (thing) | record pair | REL_BY_KINDS |
| card photo, came from | coverage/any → document | record | FK, provenance |
| done by | procedure → doctor (thing) | record pair | REL_BY_KINDS |
| given at | vaccine → pharmacy/clinic (thing) | record pair | REL_BY_KINDS |
| **for** | medicine → condition (rule); stored: medicine, supplement, prescription, order, procedure, bill, vaccine, lab_result, visit, visit_summary → condition, symptom, visit, visit_summary, order | rule (reason text), person, builder | links.ts, LINK_RULES |
| checks | lab_test → condition (thing) | record pair | REL_BY_KINDS only (not in LINK_RULES) |
| follow up for | visit/order/lab_result/procedure → visit/condition/symptom/lab_result/order/procedure | person, builder | STORED_RELS |
| earlier result | lab_result → lab_result | rule | links.ts |
| doses of | series → medicine | rule | links.ts |
| about | any → approved; thing → topic | rule, builder | links.ts, kb/build.ts |
| can use | person → approved program | rule (insurance = none) | links.ts |
| mentions / mentioned with | note-like → any; thing ↔ thing | builder (suggested) / passage co-occurrence | STORED_RELS, kb/build.ts |
| same as | same kind or family | rule (code, then name), person | integrity.ts |
| monitors | lab → topic/drug/supp | approved only | approved-links.ts |
| can affect test | supp/drug → lab | approved only | approved-links.ts |
| interacts with | drug/supp ↔ drug/supp | approved only | approved-links.ts |
| v3 §6c AI list | for, started at, stopped at, stopped because, ordered, referred to | Gemma suggestion | graph-db-v3.md |

**What's missing at a glance:** "for" from tests, visits, procedures and referrals has an allowed shape in
LINK_RULES but nothing produces it, even though the records carry the evidence (`contact_events.reason`,
`procedures.reason`, `care_orders.what`, `visit_summaries.found/tests`, the ICD codes printed on lab reports).
There is no panel, seller, family-history, relative, side-effect, switch or allergy-target link.

---

## 2. Missing kinds and links

Key to "Maker": **record** = a column that states it; **rule** = deterministic match the app owns;
**reader** = a document reader that read an explicit phrase, with the quote kept as proof; **ai** = Gemma
suggestion with a grounded quote, shown in "Check these", saved only on Yes; **decision** = the person;
**approved** = clinician-reviewed content with a named source.

### 2a. Kinds

| Kind | Layer | From | Verdict | Safety notes |
|---|---|---|---|---|
| family_history | thing | `conditions` category family_history (`relative`, `onset_age`) | **Must-have (fixes Blocker)** | Never the person's own condition; never 'same as' a condition; answers say "runs in your family", which may raise risk, never "you have". |
| relative | thing | `conditions.relative`, `relative_person_id` | Next | When the relative is in `people`, link `is person`; do not copy their records into this person's graph. |
| lab_panel | thing | `lab_results.panel`, `lab_reports.ordered_items`, the lab catalog | **Must-have** | People buy, and doctors order, panels (CMP, lipid, CBC). Prices are per panel. |
| seller | thing | `med_prices.seller`, `lab_reports.seller` (Jason Health, Cost Plus, Walk-In Lab), library items | **Must-have** | Not a care contact: a seller is not a doctor, and must never satisfy `prescribed by` or `ordered by`. |
| device | thing | `medications.kind = device_supply`, visit notes | Next | Meter, strips, CPAP, spacer. Supplies have real prices (Medicine promise). |
| goal | thing or fact | `facts.kind = goal` | Later | Person-set only. The AI never sets a clinical target ("A1c under 7" comes from the person or a document quote). |
| substance | thing | `allergies.category` food/latex/environment/insect/contrast | Next | So a peanut allergy has a target that is not a medicine. |
| reaction | prop on `allergy` + `symptom` kind | `allergies.reaction` | Use the existing kinds | A separate kind adds nothing; hives is a symptom. |
| body system | approved `topic` | approved word lists | Already covered | Reuse topics; do not add. |
| insurance plan | thing `insurance` | `coverages` | Already exists | Add props kind, start_on, end_on. |
| price / offer | record `price` | `med_prices`, lab price file, library | Exists for medicines only | Must carry price, checked date and source. Extend to lab tests and panels. |
| procedure, vaccine, symptom, allergy | thing | existing | Keep | |

### 2b. Links

Every "for" below means *this person's* record says why. It is never a medical fact about the medicine or test.
The general fact ("A1c is used to watch diabetes") is the approved `monitors` link, worded "doctors use this
test to…", and the two must never be merged into "your A1c was for your diabetes" unless a person-level `for`
exists.

| Link | From → to | Evidence | Maker | Card / time | Clinical-safety notes |
|---|---|---|---|---|---|
| **for** (medicine) | medicine, supplement, prescription → condition, symptom | `medications.reason`; bottle/label "for blood pressure" (sig); `visit_summaries.med_changes` | record when exact match (code, full name, sameAs list); ai/rule-suggest on one word or a shared topic; decision | many↔many; temporal: from `started_on`, until `stopped_on` | Never infer a condition from a medicine (metformin: diabetes, prediabetes, PCOS; gabapentin: many). Never create a condition node from a medicine. Off-label use is normal; the record wins over the drug's usual use. |
| **for** (test) | lab_result, lab_report, order(kind lab) → condition, symptom | ICD-10 codes printed on the report or requisition; `care_orders.what` + the reason in the same visit note; `visit_summaries.tests` | record when a printed ICD code matches a coded condition; otherwise ai | many↔many; at the result date | Never from `monitors` alone. A screening test (A1c in a healthy person) is not "for diabetes": never imply they have it. Sensitive tests (HIV, STI, pregnancy) are never linked to a condition by rule or AI; person only. |
| **for** (visit) | visit, visit_summary → condition, symptom | `contact_events.reason`, `visit_summaries.found` | record on exact match; ai otherwise | many; at the visit date | `found` holds what the doctor wrote. Quote it; never restate as the app's own diagnosis. |
| **for** (procedure) | procedure → condition, symptom | `procedures.reason` | record on exact match; ai | many; at `done_on` | Same as visit. |
| **for** (referral) | order(kind referral) → condition, symptom | visit note "referred to cardiology for chest pain" | reader or ai | many | If the reason is a red-flag symptom (chest pain, stroke signs), answers about the referral still show the 911 line for new or worse symptoms. |
| **for** (device) | device → condition | `medications.reason` on a device_supply row | record | many | Later. |
| **for visit** (exists) | bill → visit | `bills.event_id` | record | one | Keep. |
| **monitors** (exists) | approved lab → topic/drug/supp | clinician-reviewed list | approved | — | Keep approved only. Add `lab_panel` as a from-kind. Person view: "doctors often use this to keep an eye on X". |
| **part of** | lab_test → lab_panel | lab catalog panel lists; `lab_results.panel` as printed | approved (catalog) or record (printed) | in: many; out: many (BMP and CMP share tests) | Pure structure; safe. |
| **side effect of** | symptom → medicine | `medications.stop_reason = side_effect`; `allergies.type = side_effect`; note "cough from lisinopril" | record, reader, ai, decision | many; temporal (from symptom onset) | Never inferred from timing alone (a symptom that started after a medicine). The app may *ask* ("Did this start after Lisinopril?") but makes no link. Answers never say "stop it": "Call your doctor or pharmacist before stopping." Swelling of lips/tongue/throat or trouble breathing routes to 911. |
| **caused by** | condition/symptom → condition | doctor's note only | reader or ai, quoted | many | Later. Causation is a clinical judgment; only ever quoted from a clinician's document. |
| **allergic to** | allergy → medicine, supplement, substance, approved drug group | `allergies.substance`, `rxcui` | record | out: one target per allergy row; no time end unless the person removes it | Absence of an allergy edge never means "safe"; "no known allergies" only from `record_none`. Cross-reactivity (penicillin → amoxicillin) is approved-only, from a vetted source, worded "ask your pharmacist". |
| **switched to** | medicine → medicine | `med_changes` "switched from X to Y"; person; one stopped and another started within 14 days with the same `for` | reader, decision; the timing pattern is ai/rule-suggest only | out: one current; temporal (switch date) | Not a claim the two are equivalent or the same dose. Never suggest switching back. |
| **interacts with** (exists) | drug group/supp/med ↔ drug group/supp | FDA label `drug_interactions` (fda-label.ts), a vetted interaction table | approved only, symmetric, proof (source) required | — | Never AI, never invented, never derived from a label by Gemma without clinician review. A missing edge is "no interaction listed in our sources", never "safe together". |
| **contraindicated with** | drug group → topic (condition), approved `pregnancy`, age band | FDA label contraindications, boxed warning | approved only, proof required | — | Next. Pregnancy, children and kidney disease first. Wording: "Check with your doctor or pharmacist before taking this if…". |
| **can affect test** (exists) | supp/drug → lab | approved | approved | — | Keep. |
| **ordered by** (exists) | order, lab_report, lab_result → doctor/clinic | FK, `ordering_doctor`, `ordering_provider_npi` | record | one per order | Use the NPI when printed. A seller is never the orderer. |
| **referred to** | order → doctor/clinic; thing level doctor → doctor | `care_orders.to_contact_id` / `to_text` (kind referral); notes | record; ai for notes | one per order | v3 §6c already lists it. |
| **covered by** | person → insurance | `coverages` start_on / end_on, rank | record | many, temporal (whileCurrent: one per rank) | Never promise coverage. A medicine or test is "covered" only from a paid claim, an EOB or an insurance-kind price, with the date; otherwise "check with your plan". |
| **price of** (extend) | price → medicine, lab_test, lab_panel, visit type | `med_prices`, lab price file, library | record, approved | many; each price has `checked_at` | Required props: amount, checked date, source. |
| **price at** | price → seller, pharmacy, lab | `med_prices.seller`, price file seller | record, rule (name → seller) | one per price | Required. |
| cheaper at | — | — | **never stored** | — | Computed at answer time from current prices with dates. A stored "cheaper" link goes stale silently (the weekly price file changes it). Generic swaps always say "ask your pharmacist". |
| **same as** (exists) | same kind/family | code, then exact name | rule, decision | symmetric | Never fuzzy for medicines: look-alike names (hydroxyzine/hydralazine, Celexa/Celebrex) must not merge. Spelling fixes in mentions (vocab.ts fixSpelling) may find a mention but must never feed `same as`, `for` or `allergic to`. Never merge family_history with condition. |
| **family member has** | relative → family_history | `conditions.relative`, `onset_age` | record | many | Next. Never copies to the person. |
| **is person** | relative → person | `conditions.relative_person_id` | record | one | Next. Privacy: the relative's own records stay in their scope. |
| **started at / stopped at / stopped because** | medicine → visit; medicine → symptom/condition | v3 §6c | ai | temporal | Already planned. `stopped because` → symptom feeds `side effect of` only after the person says Yes. |
| **ordered** | visit → order/lab_test | v3 §6c | ai | many | Already planned. |

### 2c. Rules that apply to every link

1. **Never infer a diagnosis.** No condition, symptom or family-history node is ever created from a medicine, a
   test, a test result value, a price or a topic. Abnormal results are "outside the usual range"; they never make a
   condition.
2. **"For" from a shared topic, a shared word or co-occurrence is a suggestion.** Only a field that states the
   reason, a printed code, an explicit quoted phrase, or the person makes a confirmed "for".
3. **Health-meaning links (monitors, interacts with, contraindicated with, can affect test, cross-reactivity) are
   approved only**, each with a named source, and reviewed by a clinician before it ships. The AI may *show* them,
   never make them.
4. **Suggested in, suggested out.** A link worked out through any suggested link stays suggested.
5. **Sensitive things** (HIV, STI, pregnancy, drug screen, genetic, mental health): no rule or AI "for" links
   touch them; person-made only. Nothing about them reaches a cloud AI (graph-db-v3 §8).
6. **Absence is not safety.** No `interacts with`, `allergic to` or `contraindicated with` edge never becomes "safe".

---

## 3. What serves the three promises, ranked

Questions people really ask, and the link that answers them:

| Question | Promise | Link(s) |
|---|---|---|
| "What is this medicine for?" / "Which of my pills are for my blood pressure?" | Medicine | for (medicine) |
| "Is there a cheaper one / where is it cheapest?" | Medicine | price of, price at, seller |
| "Can I take this with my other medicines?" | Medicine | interacts with (approved), allergic to |
| "Why did my doctor order this test?" / "What tests are for my diabetes?" | Labs | for (test), monitors (as general info) |
| "How much is a CMP / is it part of what my doctor ordered?" | Labs | part of, lab_panel, price at |
| "Why did I see Dr. Patel?" / "Who sent me to the cardiologist?" | Doctor | for (visit), referred to, ordered by |
| "Does my family history matter?" | Doctor, Labs | family_history (correct kind) |
| "Which pill gave me the cough?" | Medicine | side effect of |
| "Is this covered?" | Doctor, Medicine | covered by (with dates) |

### Must-have for build 49

1. Fix the three Blockers in §0 (family_history kind; exact-match-only confirmed "for"; no "for" from
   co-occurrence and suggested-in-suggested-out). These are small and remove false statements.
2. Drop `checks`; keep `monitors` approved-only.
3. Allergy type and severity carried on the `allergy` thing; `allergic to` (record-made).
4. "For" from every record field that already states a reason: `contact_events.reason`, `procedures.reason`,
   printed ICD codes on lab reports (exact match only), plus the v3 §6c Gemma suggestions for notes.
5. `lab_panel` kind and `part of`; `seller` kind; `price of` extended to lab tests and panels; `price at`, with
   required price, date and source. Cheaper-at stays computed.

### Next (build 50)

`side effect of`, `switched to`, `referred to` at thing level, `covered by`, `device`, `relative` +
`family member has` + `is person`, `substance`, `contraindicated with` (approved, clinician-reviewed; pregnancy and
kids first).

### Later

`caused by` (quoted from clinicians only), `goal`, device `for`, body-system rollups beyond topics.

**Needs a licensed clinician:** every new approved line (`monitors` with lab_panel, cross-reactivity,
`contraindicated with`, any interaction table), the stop list in §0, and the wording of "doctors use this test to…"
versus "this test was ordered for…".

---

## 4. Proposed schema additions (paste into `src/lib/health-graph/schema.ts`)

Shape: `KindDef`, `RelDef` from `src/lib/pocket-graph/core/schema.ts`. Origin types: `record | rule | reader | ai |
decision | approved` (person = `decision`). Note: `RelDef.sameFamily` is `readonly (readonly string[])[]` in code,
while graph-db-v3.md §3 shows a function; the code wins. Approved-layer kind names below (`approved_lab`,
`approved_topic`, `approved_drug`, `approved_supp`, `approved_price`, `approved_place`) are placeholders: rename to
whatever WP2 uses for the `lab:`, `topic:`, `drug:`, `supp:`, `price:`, `place:` refs.

```ts
import type { KindDef, RelDef } from '@/lib/pocket-graph/core/schema';

const MED = ['medicine', 'supplement'] as const;
const CARE = ['doctor', 'clinic', 'lab', 'pharmacy'] as const;
const DOCTORISH = ['doctor', 'clinic'] as const;
const WHY = ['condition', 'symptom'] as const;
const APPROVED_DRUGLIKE = ['approved_drug', 'approved_supp'] as const;

// ---------- new and changed kinds ----------
export const KIND_ADDITIONS: Record<string, KindDef> = {
  // Changed: carries type and severity so a side effect never reads as an allergy.
  allergy: {
    layer: 'thing',
    label: 'allergy',
    props: {
      type: { type: 'string', enum: ['allergy', 'intolerance', 'side_effect', 'sensitivity'], indexed: true },
      severity: { type: 'string', enum: ['mild', 'moderate', 'severe', 'unknown'] },
      category: { type: 'string', enum: ['drug', 'food', 'environment', 'latex', 'insect', 'contrast', 'other'] },
      verified: { type: 'string', enum: ['self', 'doctor', 'tested'] },
      reaction: { type: 'string' },
    },
    required: ['type'],
    codes: ['rxnorm', 'name'],
  },
  // New: never the person's own condition (fixes the §0 Blocker).
  family_history: {
    layer: 'thing',
    label: 'family history',
    props: { relative: { type: 'string' }, onset_age: { type: 'number' } },
    codes: ['icd10', 'snomed', 'name'],
  },
  relative: {
    layer: 'thing',
    label: 'family member',
    props: { relation: { type: 'string', indexed: true } },
    required: ['relation'],
  },
  lab_panel: {
    layer: 'thing',
    label: 'lab panel',
    codes: ['loinc', 'cpt', 'name'],
  },
  seller: {
    layer: 'thing',
    label: 'seller',
    props: { sells: { type: 'string', enum: ['medicine', 'lab', 'visit', 'mixed'], indexed: true }, url: { type: 'string' } },
  },
  device: {
    layer: 'thing',
    label: 'device or supply',
    codes: ['ndc', 'name'],
  },
  substance: {
    layer: 'thing',
    label: 'substance',
    props: { category: { type: 'string', enum: ['food', 'environment', 'latex', 'insect', 'contrast', 'other'] } },
  },
  // Changed: a price must say what, how much, when checked, and where from.
  price: {
    layer: 'record',
    label: 'price',
    props: {
      cents: { type: 'number', indexed: true },
      checked_on: { type: 'day', indexed: true },
      source: { type: 'string' },
      kind: { type: 'string', enum: ['cash', 'coupon', 'discount_card', 'mail_order', 'nadac', 'insurance', 'other'] },
    },
    required: ['cents', 'checked_on', 'source'],
  },
  insurance: {
    layer: 'thing',
    label: 'insurance plan',
    props: { kind: { type: 'string' }, start_on: { type: 'day' }, end_on: { type: 'day' } },
  },
};

// Removed kinds: none. Mapping changes in derive:
// - conditions.category 'family_history' -> kind 'family_history' (record and thing), never 'condition'.
// - conditions.category 'diet' | 'about' -> record kind 'fact', no thing.

// ---------- rels ----------
// 'for' is split by start kind so each has its own evidence rule and cardinality. All share the screen verb "for".
export const REL_ADDITIONS: Record<string, RelDef> = {
  'for': {
    from: [...MED, 'prescription', 'device'],
    to: WHY,
    temporal: true,
    madeBy: ['record', 'rule', 'reader', 'ai', 'decision'],
    aiMay: 'suggest',
    proof: 'required', // the reason field, the quote, or the decision
    label: 'for',
  },
  'test for': {
    from: ['lab_result', 'lab_report', 'order'],
    to: WHY,
    madeBy: ['record', 'reader', 'ai', 'decision'], // record = printed ICD code matched exactly
    aiMay: 'suggest',
    proof: 'required',
    label: 'for',
  },
  'visit for': {
    from: ['visit', 'visit_summary', 'procedure'],
    to: WHY,
    madeBy: ['record', 'reader', 'ai', 'decision'],
    aiMay: 'suggest',
    proof: 'required',
    label: 'for',
  },
  'referral for': {
    from: ['order'],
    to: WHY,
    madeBy: ['record', 'reader', 'ai', 'decision'],
    aiMay: 'suggest',
    proof: 'required',
    label: 'for',
  },
  'part of': {
    from: ['lab_test', 'approved_lab'],
    to: ['lab_panel'],
    madeBy: ['record', 'rule', 'approved'],
    label: 'part of',
  },
  'side effect of': {
    from: ['symptom'],
    to: [...MED],
    temporal: true,
    madeBy: ['record', 'reader', 'ai', 'decision'], // never 'rule': timing alone is not evidence
    aiMay: 'suggest',
    proof: 'required',
    label: 'side effect of',
  },
  'allergic to': {
    from: ['allergy'],
    to: [...MED, 'substance', 'approved_drug'],
    card: { out: 'one' },
    madeBy: ['record', 'decision'],
    label: 'to',
  },
  'switched to': {
    from: [...MED],
    to: [...MED],
    card: { out: 'one', whileCurrent: true },
    temporal: true,
    madeBy: ['reader', 'ai', 'decision'],
    aiMay: 'suggest',
    proof: 'required',
    label: 'switched to',
  },
  'referred to': {
    from: ['order', 'doctor', 'clinic'],
    to: DOCTORISH,
    temporal: true,
    madeBy: ['record', 'reader', 'ai', 'decision'],
    aiMay: 'suggest',
    proof: 'optional',
    label: 'referred to',
  },
  'covered by': {
    from: ['person'],
    to: ['insurance'],
    temporal: true,
    madeBy: ['record', 'decision'],
    label: 'covered by',
  },
  'price of': {
    from: ['price', 'approved_price'],
    to: [...MED, 'lab_test', 'lab_panel', 'approved_lab', 'device'],
    card: { out: 'one' },
    madeBy: ['record', 'approved'],
    label: 'price of',
  },
  'price at': {
    from: ['price', 'approved_price'],
    to: ['seller', 'pharmacy', 'lab', 'clinic'],
    card: { out: 'one' },
    madeBy: ['record', 'rule', 'approved'],
    label: 'at',
  },
  'family member has': {
    from: ['relative'],
    to: ['family_history'],
    madeBy: ['record', 'decision'],
    label: 'has',
  },
  'is person': {
    from: ['relative'],
    to: ['person'],
    card: { out: 'one' },
    madeBy: ['record', 'decision'],
    label: 'is',
  },
  // Health meaning: approved only, never ai, always a source.
  'monitors': {
    from: ['approved_lab', 'lab_panel'],
    to: ['approved_topic', ...APPROVED_DRUGLIKE],
    madeBy: ['approved'],
    proof: 'required',
    label: 'is used to watch',
  },
  'interacts with': {
    from: [...APPROVED_DRUGLIKE],
    to: [...APPROVED_DRUGLIKE],
    symmetric: true,
    madeBy: ['approved'],
    proof: 'required',
    label: 'can interact with',
  },
  'contraindicated with': {
    from: [...APPROVED_DRUGLIKE],
    to: ['approved_topic'], // includes approved_topic 'pregnancy', age bands
    madeBy: ['approved'],
    proof: 'required',
    label: 'may not be right with',
  },
  'cross reacts with': {
    from: ['approved_drug'],
    to: ['approved_drug'],
    symmetric: true,
    madeBy: ['approved'],
    proof: 'required',
    label: 'may also cause a reaction like',
  },
};

// Changed rels:
// - 'same as': sameFamily stays [[...MED], [...CARE]]; family_history and condition are different families
//   (refused). Medicines: 'rule' only by rxnorm or exact normalized name, never by spelling fix.
// - 'checks': removed (use 'test for' + approved 'monitors').
// - 'follow up for': keep; add 'lab_panel' nowhere (not needed).
// - Cardinalities in graph-db-v3 §3 stay.

// AI may suggest (relation extraction prompt list, §6c): 'for', 'test for', 'visit for', 'referral for',
// 'side effect of', 'switched to', 'referred to', plus the planned 'started at', 'stopped at',
// 'stopped because', 'ordered'. Never: allergic to, covered by, price *, part of, monitors, interacts with,
// contraindicated with, cross reacts with, same as.
```

### Proof and derive rules for the engineers

- `for` (medicine) by `record`: only when `medications.reason` equals the condition by code, full normalized
  name, or the vocab `sameAs` list. One shared word or a shared topic: write with origin `rule:` and
  `suggested: true`, shown as a question. Proof: the reason field (or provenance quote).
- `test for` by `record`: only from an ICD-10 code printed on the report or requisition that equals a coded
  condition. Everything else via Gemma with a grounded quote.
- No `for`-family edge is made from co-occurrence in an event record or a passage, ever.
- A link whose evidence path includes any suggested edge is suggested.
- `allergic to`: from the allergies row itself; `type`, `severity` copied to the allergy thing.
- `price at` and `price of`: the node is quarantined (`missing_prop`) without cents, checked date and source.
- Migration: stored `graph_links` rows with rel `for` are renamed by their start kind (lab_result, lab_report,
  order kind lab → `test for`; visit, visit_summary, procedure → `visit for`; order kind referral → `referral for`;
  bill → existing `for visit`; vaccine → keep as `for` only if a vaccine is added to its from-list, else
  quarantine for the person to check). Otherwise today's rows land in quarantine.
- New code systems (`icd10`, `snomed`, `cpt`, `ndc`) must be added wherever WP2 lists the allowed systems.
- `scripts/schema-check-selftest.ts` bad fixtures to add: a family_history `same as` a condition; a `for` with
  an `ai:` origin and no proof; a `side effect of` with a `rule:` origin; `interacts with` from `ai:`; a seller
  as `ordered by` target; a `price` without `checked_on`.
