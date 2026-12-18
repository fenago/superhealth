# Knowledge-base test set

A large, made-up person and a question set with known right answers, for measuring the on-phone knowledge
base (sources → passages → entities → links with proof; word + meaning search; answers that cite passages).

**Everything is invented.** Rosa Delgado, her son Leo, every doctor, clinic, pharmacy, address, member ID and
value. Phone numbers are 555 numbers. Lab layouts follow public sample reports (Labcorp, Quest, VA Blue Button);
no real report or patient is used. Nothing comes from anyone's Downloads or Library.

| File | What it is |
|---|---|
| `generate.ts` | Builds `KB: Snapshot` (rows by table, real column names from `src/lib/repo/schema.ts`) and `KB_TODAY = '2026-12-15'`. Deterministic: seeded PRNG, fixed dates. |
| `questions.ts` | `KB_QUESTIONS: KbQ[]`, about 260 questions. |
| `../kb-testset-selftest.ts` | Checks the data and questions. `bun scripts/kb-testset-selftest.ts` (exits 1 on any problem, runs in milliseconds). |

## What is in it

- **2 people.** `rosa` (born 1972; type 2 diabetes since 2021, high blood pressure, high cholesterol; Army veteran)
  with five years of records, January 2022 to December 2026. `leo` (her son, born 2014, asthma, peanut allergy)
  with a little data, so one person's search can be checked never to return the other's.
- **About 300 documents** (`documents.extracted_text`, `keep_file` 0): 20 quarterly lab reports (Labcorp layout
  until 2024, Quest from 2025, "Hemoglobin A1c" / "HEMOGLOBIN A1c" / "HGB A1C" / "HbA1c"), one corrected report,
  a VA Blue Button text export (about 3,000 lines: demographics, allergies, medication history, problem list, labs,
  vitals, self-reported blood pressure, immunizations, wellness reminders, appointments, notes; HIV, hepatitis C,
  chlamydia and gonorrhea results sit deep inside), primary care, endocrinology and eye exam notes, an ER note and
  discharge instructions, pharmacy receipts and mail-order packing slips, messy pill-bottle OCR (some labels in
  Spanish), EOBs and bills, insurance cards, a coverage termination letter, portal messages and emails, voice notes
  with no punctuation and misspellings ("metforman", "lisinipril", "losarten"), Spanish notes, pasted glucose-meter
  and home blood pressure logs.
- **Rows consistent with the documents** in 22 tables, plus `provenance` rows whose `quote` is an exact substring
  of the document (checked by the self-test).

## The story

| When | What happened | Where it shows |
|---|---|---|
| 2018 – 2021 | High blood pressure (lisinopril 20 mg, Dr. Miguel Ruiz), diabetes found 2021 (Glucophage = metformin 500 mg twice a day) | medications, VA medication history |
| Jan 2022 | A1c **8.9**, LDL 162. Lipitor (atorvastatin) 40 mg and aspirin 81 mg started | Labcorp report, visit note |
| Jun 2022 – Jun 2026 | Yearly VA visit (Dr. Harold Brennan): labs, strips, vaccines; June 2023 HIV/STI screening (all negative) | Blue Button |
| Apr – Jun 2023 | Dr. Ruiz retires (former doctor: `active` 0, `ended_on` 2023-06) | visit note, retirement letter |
| Jul 2023 | New primary doctor Dr. Anita Patel; metformin **500 → 1000 mg** twice a day. Patel is also saved a second time as "Anita Patel MD" | visit note, `cc-patel-dup` |
| Feb 2024 | Endocrinologist Dr. Grace Okafor starts **Januvia (sitagliptin)** 100 mg | endocrinology note |
| Apr 2024 | Dry cough → **lisinopril stopped, losartan 50 mg started**; lisinopril saved as a side effect | visit note, portal message, voice and Spanish notes |
| Dec 2024 – Jan 2025 | Lost job; employer plan (Seabright) ends 12/31/2024; Marketplace plan (Harborview) from 1/1/2025. Januvia left at the counter twice (too expensive) | termination letter, receipts, new card |
| 2025 | Labs move from Labcorp to Quest; pharmacy moves from Sunbelt (local, now former) to **MedPost mail order** (90-day). A1c **bump**: 7.4 → 7.9 → 8.1 | receipts, packing slips, Quest reports |
| May 2025 | **Insulin glargine (Lantus)** started, 10 units, up to 14 | endocrinology note, nurse message |
| Jun 2025 | Mild diabetic retinopathy, right eye (Dr. Daniel Kim); added to VA problem list | eye report, Blue Button |
| Aug 23, 2025 | ER for low blood sugar (48) after skipping dinner; Lantus lowered to **12 units**; glucose tablets | ER note, discharge, EOB, bill, payment plan |
| Oct 2025 | **Corrected lab**: potassium first 6.1 (hemolyzed sample), corrected to 4.4 | two Quest reports |
| 2026 | A1c 7.0 → 6.9 (first under 7) → 7.0 → **6.8** (Nov 3). CGM prior authorization denied, appeal pending | Quest reports, messages |
| Dec 2026 | Next: A1c due Feb 2027, VA labs Jan 12 2027, eye exam May 2027 | care_orders, Blue Button |

A1c by quarter: 8.9, 8.6, 8.4, 8.1, 7.9, 8.0, 8.2, 7.8, 7.6, 7.3, 7.1, 7.4, 7.9, 8.1, 7.5, 7.2, 7.0, 6.9, 7.0, 6.8
(plus a June VA A1c each year). Not on file on purpose: a colonoscopy (only stool FIT tests), blood type, latex
allergy, a dentist, a mammogram, PSA, any inhaler for Rosa.

## Questions

```ts
type KbQ = {
  id: string; q: string; person?: 'rosa' | 'leo';
  cat: 'lookup' | 'trend' | 'multihop' | 'temporal' | 'synonym' | 'misspelling' | 'spanish' | 'document' | 'notcovered' | 'private' | 'isolation';
  records?: string[];                        // '<table>:<id>' that must be found
  passages?: { doc: string; has: string }[]; // a returned passage of 'documents:<id>' must contain `has`
  never?: string[];                          // must NOT be returned (other person; stopped medicine for "now")
  notCovered?: boolean;                      // nothing on file: the answer must say so
  cloudHidden?: boolean;                     // sensitive: must not reach a cloud AI
};
```

Some questions are generated from the story (one per A1c draw, LDL draw, eye exam, endocrinology visit, VA draw,
mail-order shipment), so they stay right when the data changes.

### Adding a question

1. Find the rows and the words: `bun -e "import {KB, docText} from './scripts/kb-testset/generate'; console.log(docText('doc-va-bluebutton'))"`.
2. Add a `Q('<cat>', '<question>', { records, passages, never })` line in `questions.ts`. Use the helpers
   (`lr('a1c', date)`, `price(med, seller, cents)`, `A1C_LINE[date]`) instead of copying ids or numbers.
3. `passages[].has` must be copied exactly from the document text (keep it short and specific).
4. Run `bun scripts/kb-testset-selftest.ts`. It fails if a ref does not exist, belongs to the other person, or a
   passage string is not in its document.

Changing `generate.ts` (even the order of `rnd()` calls) changes the random values; questions that use the
helpers follow along, and the self-test catches anything that doesn't.
