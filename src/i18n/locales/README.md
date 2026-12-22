# Full translation files

One flat JSON file per shipped language (beyond English, Spanish and Haitian Creole, which live in the
area files `src/i18n/<area>.ts`):

```json
{
  "safety.call911": "Gọi 911",
  "charts.saveAbout": "Tiết kiệm khoảng {amount}"
}
```

Rules for translators

- Keys are `area.key`, exactly as in the English catalog. Get the full list with
  `bun scripts/i18n-export.ts --out /tmp/en.json` (all English lines) and
  `bun scripts/i18n-export.ts --missing vi` (what is still missing for Vietnamese).
- Keep every `{placeholder}` exactly as written. Keep `911`, `988`, `1-800-222-1222`, `Super Health`, `Gemma`.
- Plain, warm words a 12-year-old could read. Speak to the person as "you".
- Safety lines (`safety.*`, anything with 911/988/Poison Control, medicine warnings) need a native speaker
  and the clinical-safety-reviewer before release.
- You may leave keys out. A missing key is translated on the phone by Gemma (labeled "Machine-translated
  on your phone"), or shown in English until then.
- Overwrite the file whole; don't hand-merge. `node scripts/i18n-coverage.mjs` shows coverage for every locale.

Order the app looks up a line: area file es/ht → this folder's `<lang>.json` → the on-phone translation cache → English.

Adding a language: put `<code>.json` here, add it to `index.ts`, and set `shipped: true` in `src/lib/languages.ts`.

## Needs a top-up

Keys whose English changed after the files were translated. They were taken out of every locale file so the stale
text never shows; `bun scripts/i18n-export.ts --missing <lang>` lists them with everything else that's missing.

- `profile.languageNote` (2026-12-13): no longer says only Español and Kreyòl are new.
- `onboarding.moreLangs` (2026-12-13): now points to the full language list instead of "more languages are coming".
- `medicine.listCheck` (2026-12-21): names the store and says the month plainly; new `{store}` placeholder.
- `doctor.teleCircleNote` (2026-12-21): now says Circle Medical is one choice that costs more than a one-time visit.
- `labres.impPrivacy` (2026-12-21): now says Labcorp, Quest and MyChart reports are read without the AI.

## Plurals

A line that depends on a number can have variants `key_zero`, `key_one`, `key_two`, `key_few`, `key_many`,
`key_other`. Call it with a `count` var: `t('care.pills', { count: 3 })`. The app picks the variant for the
language's plural rules (Russian uses one/few/many/other, Arabic all six), falling back to `key_other`, then `key`.
Locale files may add variants English doesn't have (for example `care.pills_few` in ru.json).
