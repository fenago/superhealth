# Build 30: free, trusted health data sources

Owner request (2026-12-13): bundle drug prices instead of looking each one up, keep links to GoodRx
and others, and add the trusted (mostly government) health APIs. For each one: what the person sees,
how it feeds the AI, how it works with the phone's sensors, and what leaves the phone.

Rules that apply to all of them:

- Nothing that identifies the person is sent: only a medicine name, a test code, a ZIP code or a
  rounded location. The only exception is the Marketplace subsidy estimate, which needs household
  size and income, and is shown first and sent only after the person agrees.
- Anything we can download as a whole list is **bundled and refreshed in the background**, so lookups
  happen on the phone, work offline, and send nothing at all.
- Every source's facts go into the AI's context as *tool results with their source and date*, so the
  AI answers from real data and cites it ("Cost Plus, checked Dec 13") instead of guessing.
- Android and iPhone both, every row.

## Table

| # | Source (who runs it) | Promise | What the person sees | How the AI uses it | Sensors | What leaves the phone | How we build it | Effort |
|---|---|---|---|---|---|---|---|---|
| 1 | **Cost Plus Drugs price list** (Mark Cuban Cost Plus, official API) | Medicine | Real Cost Plus price for every medicine on their list, instantly, even offline. "Price drop" note when it changes. | New tool `price_lookup` reads the bundled list, so "how much is my metformin?" is answered with the real price and a link. Weekly review totals possible yearly savings. | Camera: pill bottle, receipt and cabinet scans match against the bundled list on the phone. | **Nothing per medicine.** One weekly download of the whole public list (no name, no ID). | Bundle `GET /pricelist/cpd` (~2,400 items) trimmed to a compact table; refresh weekly in the background; keep the live search as fallback. Send Cost Plus the courtesy email first. | S |
| 2 | **Store $4 / low-price generic lists** (Walmart; add Kroger, Publix, Meijer where public) | Medicine | "Check with the store: $4 for 30" next to the Cost Plus price. | Same `price_lookup` tool, with the store and the list's date. | Location (rounded): only shows stores that exist near you, via the maps app. | Nothing (bundled). | Bundled, dated tables, reviewed every quarter. | S |
| 3 | **Discount-card and pharmacy links** (GoodRx, SingleCare, Amazon Pharmacy, Costco) | Medicine | "Compare more prices" buttons that open each site's page for that exact medicine. Never shown as our prices. | AI can suggest "also check GoodRx" and attach the button. | None. | Only the medicine name, in the link the person taps. | Links only (no public price APIs without an agreement). GoodRx link stays per the owner's decision on their deep-link terms. | S |
| 4 | **NADAC: what pharmacies pay** (CMS / Medicaid, weekly) | Medicine | A "fair price" bar: what the pharmacy pays vs. the price quoted. "You were charged $45; pharmacies pay about $3." | Tool `fair_price`: the AI can say if a quote or receipt is unfair, with the number. Feeds receipt snap. | Camera: receipt snap and shelf tags get the fair-price check. | Nothing (bundled, by NDC/ingredient). | Bundle a trimmed ingredient + strength table from data.medicaid.gov; weekly refresh. | M |
| 5 | **openFDA drug shortages** (FDA) | Medicine | Warning on your medicine list if it's in short supply, with "ask your pharmacist about…". | AI sees shortage status in the medicine tool and plans refills early. | None. | Medicine names, or one daily download of the shortage list. | Download the whole list daily (small); match on the phone. | S |
| 6 | **DailyMed** (NLM) | Medicine | Official label and pill pictures: "is this the right pill?" | AI reads the official label section (dose, warnings) instead of guessing. | Camera: pill photo compared with DailyMed pictures (imprint, color, shape). | Medicine name or NDC. | Live lookup, cached per medicine. | M |
| 7 | **RxClass** (NLM) | Medicine | "Cheaper medicines in the same family to ask your doctor about." | AI suggests same-class lower-cost options, always as "ask your doctor", never "switch". | None. | Medicine name. | Live lookup + cache; join with the Cost Plus table. | S |
| 8 | **HRSA health centers** (HHS) | Doctor | Community health centers near you with sliding-scale fees by income, open hours, phone, directions. | Tool `find_care`: "I have no insurance and need a doctor" returns real centers near you. | Location (rounded to ~7 miles) or a ZIP the person types. | Rounded location or ZIP. | Bundle the national site list (~15,000 sites, public download); refresh monthly; search on the phone. | M |
| 9 | **FindTreatment.gov** (SAMHSA) | Doctor | Mental health and addiction care near you, filterable to free or sliding scale. Shown with the 988 line. | `find_care` with a mental-health filter; AI never replaces 988 in a crisis. | Location (rounded). | Rounded location + care type. | Live API. | S |
| 10 | **Healthcare.gov Marketplace API** (CMS, free key) | Doctor | "You may qualify for a $0 or low-cost plan": plans and estimated savings for your ZIP and income, plus open-enrollment dates. | AI explains plans in plain words and adds an enrollment reminder. Uses the profile's household and income only with consent. | None. | ZIP, household size, income, ages, **only after the person sees and agrees**. | Live API with our free key (owner signs up). | M |
| 11 | **Care Compare** (CMS) | Doctor | Star ratings for hospitals, urgent care and clinics on the care cards. | AI can say "this hospital is rated 4 of 5 stars by Medicare". | Location (rounded). | Facility name or ZIP. | Bundle the facility ratings file; quarterly refresh. | S |
| 12 | **MedlinePlus Connect** (NLM) | Labs | Plain-language explanations of lab tests and conditions, in English and Spanish, from the U.S. National Library of Medicine. | AI quotes MedlinePlus as its source for "what does this test mean?" Fills the English-only gap in our lab catalog. | None. | A lab test code (LOINC) or condition code; nothing about the person. | Live lookup by code, cached forever on the phone. | S |
| 13 | **NLM Clinical Tables** (NLM) | Labs, all | Autocomplete when typing a condition, a lab test or a medicine; clean, matched names. | Better matching means the AI sees the right condition and test codes in the profile. | Voice: what's said is matched to the right code. | The letters typed (no person data). | Live API, debounced. | S |
| 14 | **MyHealthfinder** (HHS / ODPHP) | Labs, Doctor | "Screenings and shots recommended for you": by age and sex, in English and Spanish. | Feeds the weekly review's prescriptive step ("You're 50: ask about colon screening; a home FIT kit is $25"). | None. | Age and sex only (no name). | Live API, cached monthly. | S |
| 15 | **USPSTF Prevention TaskForce** (federal, free key) | Labs, Doctor | The official screening recommendation behind each suggestion, with its grade. | AI cites the official recommendation in the weekly review and lab requests. | None. | Age, sex, pregnancy and tobacco flags (no name). | Live API with our free key (owner signs up). | S |
| 16 | **National Weather Service alerts** (NOAA, no key) | Foundation | Official heat, cold and storm alerts tuned to your conditions (asthma, COPD, heart, pregnancy, 65+). | Weather triggers use official alerts; AI adds "your heat plan" tips. | Location (rounded); barometer stays the main pressure source. | Rounded location. | Live, next to Open-Meteo. | S |
| 17 | **AirNow** (EPA, free key) | Foundation | The official air quality index for your area. | Asthma and COPD advice uses the official AQI. | Location (rounded). | Rounded location or ZIP. | Live API with our free key (owner signs up). | S |
| 18 | **Your records from patient portals** (FHIR patient access, required by the 21st Century Cures Act; Epic, Cerner and others) | All three | "Connect my patient portal": visits, lab results, medicines and allergies pulled into the profile automatically. | The profile fills itself, so every AI answer is about the real chart; lab trends get years of history. | None. | The person signs in to their own portal; records come straight to the phone. | SMART on FHIR in the app; register as a patient app with Epic (free) and others. Biggest item. | L |
| 19 | **Health Records in Apple Health and Health Connect** (Apple, Google) | All three | The same records, read from the phone's health app if the person already connected their hospital there. | Same as above. | Phone health app. | Nothing (read on the phone). | iOS HealthKit clinical records; Android Health Connect medical records. | M |
| 20 | **Blue Button 2.0** (CMS) | All three | Medicare members pull their claims: every doctor, medicine and test Medicare paid for. | Profile and medicine list built from real claims. | None. | The person signs in with Medicare. | OAuth app registration with CMS. | M |

## Order for build 30

1. **Prices first (rows 1–5):** bundled Cost Plus, store lists, links, NADAC fair price, shortages.
   The medicine promise gets faster, works offline, and sends nothing.
2. **Care finder (rows 8, 9, 11):** health centers and treatment near you, with ratings.
3. **Lab and prevention words (rows 12–15):** MedlinePlus explanations in Spanish, autocomplete,
   recommended screenings for the weekly review.
4. **Weather (16, 17):** official alerts for the triggers feature.
5. **Marketplace (10):** on hold, owner's decision (2026-12-13).
6. **Health Records in Apple Health and Health Connect (19):** next. No key or registration needed;
   HealthKit is already on for the app ID (checked 2026-12-13). Needs a new development build.

## Out of scope (owner's decision, 2026-12-13)

- **AirNow (17):** Open-Meteo's air quality is enough. Code removed.
- **USPSTF (15):** no key; MyHealthfinder covers screenings. Code removed.
- **Patient portals / Epic (18) and Medicare Blue Button (20).**

## Owner to-dos (free sign-ups and emails; I can't create accounts)

- Healthcare.gov Marketplace API key (developer.cms.gov), when Marketplace comes off hold
- Courtesy email to Cost Plus Drugs about showing API prices (already on the list)
- GoodRx decision: keep the plain drug-page link, or ask them
