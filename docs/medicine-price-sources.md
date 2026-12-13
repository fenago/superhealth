# Medicine price sources (B-021)

Checked 2026-12-13. Promise: **Medicine** ("Lower prices for the medicines you take").

The owner asked: "Do any have APIs, or can we search?" Short answer:

- **Cost Plus Drugs** has an official, keyless pricing API. The app now calls it from the phone and shows real Cost Plus prices.
- **NADAC** (already used) is public government data.
- **Walmart's** low-price generic list is public. It's now bundled in the app with its date.
- **GoodRx, SingleCare and Amazon Pharmacy** have no public price API. The app opens their own search pages, pre-filled with the drug name. Showing their prices *inside* the app needs a signed agreement.

## At a glance

| Source | API or list | Key or agreement | In the app now | Owner action |
|---|---|---|---|---|
| Cost Plus Drugs | Official pricing API, no key | None found for the API | **Real price shown** for exact pill matches; link to their product page | Send a short confirming email (see below) |
| NADAC (CMS) | data.medicaid.gov API, no key | Public domain | **Shown** as "fair cash price" estimate (marked estimate) | None |
| Walmart $4 / $9 list | PDF on walmart.com | None (public facts) | **Bundled table**, "check with the store", dated | Review every quarter |
| GoodRx | Partner API (V2) | **API Distributorship Agreement** | Link out only | Decide whether to apply |
| SingleCare (RxSense) | Partner-only API | **Partner agreement** | Link out only | Optional |
| Amazon Pharmacy / RxPass | No public API | Associates (unverified for pharmacy) | Link out only, plus the RxPass flat-fee fact | None needed |
| Costco | Member price lookup tool, no list or API | n/a | Not included | None |

## 1. Mark Cuban Cost Plus Drugs

- **API:** documented at https://mccpdc-llc.github.io/pricing-api-documentation/ (see `cpd.html`). It says authentication is not required.
  - Base URL: `https://api.costplusdrugs.com`
  - Search: `GET /pricelist/cpd/search?term=atorvastatin` (also `strength=`, `ndc=`, `gpi=`). It returns up to 50 items, and `X-Total-Count` gives the total.
  - Full list: `GET /pricelist/cpd` (about 2,400 items, about 4 MB).
  - Each item has `rxnorm_id`, `strength`, `form`, `unit` and `url`. Under `cpd_channel` it also has `price_per_unit` (markup included), `cash_dispensing_fee`, `cash_shipping_cost` and `in_stock`.
  - Checked live: atorvastatin 20 mg ×30 costs $0.41 for the drug, plus a $5 fee and $5.25 shipping, for $10.66 in all.
  - The API sends no CORS header. That's fine on iPhone and Android, but on Expo **web** the call fails, and the app falls back to the link.
- **Terms:** the website Terms (https://www.costplusdrugs.com/terms/) forbid scraping or crawling the *website* and grant a "personal, noncommercial" license to view content. The API has no separate terms that we could find. It's an official, published API, and its links carry `utm_source=api`, so it reads as meant for third parties. Calling it is not scraping the site.
- **How the app uses it** (`src/lib/retail-prices.ts`):
  - It sends only the medicine name, from the phone. Nothing about the person.
  - A price is shown only on an exact match: the same RxNorm code, or the same name, strength and plain tablet or capsule.
  - Extended-release versions never match plain pills.
  - The total shown is drug + their pharmacy fee + standard shipping. It is labeled "mailed".
- **Links:** product pages come from the API's `url` field. When the API finds nothing, the app opens `https://www.costplusdrugs.com/medications/?query=<drug>`. That search format is **unverified**.

## 2. GoodRx

- **API:** the V2 API has Price Compare and Coupon endpoints. It needs an application and a key: https://www.goodrx.com/developer.
- **Terms of the API** (https://www.goodrx.com/developer/usage-guide) are governed by an "API Distributorship Agreement":
  - Don't store API data for later.
  - Designs need GoodRx approval and "Powered by GoodRx" branding.
  - **Don't show GoodRx prices alongside other price sources.** That conflicts with our comparison chart, which also shows Cost Plus and the store list. If we sign, GoodRx prices would need their own card.
- **Site terms** (https://www.goodrx.com/about/terms-of-use, updated Aug 28, 2026) ban scrapers. The same sentence also bans "deep-link to any feature or content". Plain links to drug pages are common practice, but read strictly, that sentence covers them too. **Owner decision:** keep the plain link to `goodrx.com/<drug>` (what the app did before this change too), or ask GoodRx.
- **Link used:** `https://www.goodrx.com/<drug>?dosage=<strength>&form=<tablet|capsule>&quantity=<n>` for pills, otherwise `https://www.goodrx.com/<drug>`.
- **Affiliate program:** unverified. A third-party tracker lists it as paused.

## 3. SingleCare

- **API:** there is no public API. Its parent, RxSense, offers partners "landing pages or API integration" (https://rxsense.com/discountcards).
- **Terms** (https://www.singlecare.com/terms-and-conditions) allow personal, non-commercial use of content.
- **Link used:** `https://www.singlecare.com/prescription/<drug>`.

## 4. Amazon Pharmacy and RxPass

- **API:** there is no public price API.
- **Link used:** `https://pharmacy.amazon.com/s?k=<drug strength>`. It redirects to Amazon's pharmacy search. Note that `pharmacy.amazon.com/search?k=` returns 404.
- **RxPass** (https://pharmacy.amazon.com/rxpass) costs $5 a month for a list of 50+ generics.
  - It requires Prime.
  - Medicaid and CHIP members can't use it.
  - It doesn't ship to some states (CA and WA, per its FAQ).
  - Medicare members became eligible in 2024.
  - The app shows this as a one-line fact with a link, never as the price of a specific medicine.

## 5. Store generic lists

- **Walmart:** the list is at https://www.walmart.com/cp/4-prescriptions/1078664. The linked PDF is "Effective 03/24/2025" and has several tiers:
  - $4 for 30 days / $10 for 90 days: for example atenolol, furosemide, HCTZ, ramipril, warfarin, levothyroxine, amitriptyline, folic acid.
  - $9 for 30 days / $24 for 90 days: for example metformin (60 pills), glipizide, simvastatin, amlodipine, lisinopril, losartan, metoprolol, sertraline.
  - Some items cost $15 / $38.
  - The albuterol HFA inhaler is $24.
  - Atorvastatin is **not** on the list.
  - Prices "may be higher or vary in some states including, but not necessarily limited to, CA and MN". The program isn't offered in North Dakota stores.
- **In the app:** `STORE_GENERICS` in `src/lib/retail-prices.ts` holds a short table of common single-ingredient generics with their listed strengths.
  - It shows "On Walmart's $4 list" or "On Walmart's low-price list", with the list date and "Check with the store".
  - A store bar goes on the chart only when the strength is listed and the pill count matches the list.
  - We deliberately do **not** say "on many $4 lists". Most other chains ended their programs (see below), so it would be untrue.
- **Costco:** no $4 list. Members get a price lookup tool.
- **Publix:** its free-drug program ended in 2022.
- **Kroger and CVS/Target:** their programs are reported as ended; unverified for 2026. Kroger now carries Cost Plus pricing.

## 6. NADAC (already used)

- **Dataset:** the 2026 dataset is `fbb83258-11c7-47f5-8b18-5f8e79f7e704` on data.medicaid.gov. It's public domain, needs no key and allows CORS. Each year has a new dataset ID.
- **Endpoint:** `https://data.medicaid.gov/api/1/datastore/query/<id>/0`, filtered by NDC and the latest `as_of_date`. See `src/lib/prices.ts`.
- **Wording:** NADAC is what pharmacies **pay** to buy a drug, not a patient price. The app shows it only as a "fair cash price" range marked as an estimate, with the rule written out.

## What needs the owner (signed agreements or decisions)

1. **GoodRx API Distributorship Agreement** is needed to show GoodRx coupon prices in the app.
   - Its rules: no storing, design approval, and no showing GoodRx prices next to other sources.
   - Also decide whether the plain drug-page link is acceptable under their "no deep-link" clause.
2. **SingleCare / RxSense partner agreement** is needed to show their prices in the app.
3. **Cost Plus Drugs:** send a short email confirming that a free consumer app may show API prices with a link back. No agreement seems required, but their API has no written terms.
4. **Affiliate income** (GoodRx, SingleCare, Amazon Associates) would each need their own agreement. None is used now, and the app earns nothing from these links.
5. **Quarterly review** of the bundled Walmart table (`STORE_LIST.checked`).
6. **Clinical review** of the "I ran out" steps (B-024):
   - Emergency-supply rules differ by state.
   - The 911 signs for inhaler and insulin need checking.
7. **Pharmacist review** of the label reader's reminder rule (B-027). It shares the high-alert list with the pill scan.
