# Data layer v2 (decision record, 2026-12-12)

Promise: Foundation (powers personalization for Doctor, Medicine and Labs).
Design source: `docs/audits/2026-12-12/architecture.md` §5–§6. Backlog: B-151 to B-156.

## What

- **Schema v2** (`src/lib/repo/schema.ts`): `people`, `conditions`, `allergies`, `medications`, `med_prices`, `care_contacts`, `contact_events`, `lab_results`, `documents`, `chat_summaries`, `facts`. Every health row has `person_id` (FK to `people`, `ON DELETE CASCADE`), integer-ms `created_at`/`updated_at`, soft delete `deleted_at`, and `source` + `source_ref` (provenance). Rows that can be learned have `status` = `suggested | confirmed | rejected`. `kv` is for settings; `entries` keeps logs (one row per item).
- **Repositories** (`src/lib/repo/index.ts`): `list(personId, {status})`, `get`, `add`, `update`, `remove` (soft), `restore`, `forget` (hard), plus `suggest` / `confirm` / `reject` on status tables. `list()` returns confirmed rows by default. Every write is one row, queued through `serialWrite`; `transaction()` groups writes.
- **Migration** (`getDB()`, `if (v < 2)`): one transaction with `PRAGMA user_version = 2` inside it; deterministic ids (`v1:med:{person}:{n}`) and `INSERT OR IGNORE`, so a crash leaves v1 intact and a re-run is a no-op. Reads the v1 kv blobs: health form (age → birth year, ticked boxes → conditions by code, free-text meds and allergies split on `,;` and newlines), memory facts (med/allergy/condition/care go to their tables, the rest to `facts`), people and household, emergency card (allergies, meds, conditions, doctor, contacts as `care_contacts(kind 'emergency')`). All rows get `source = 'migrated'` and `source_ref` = the original v1 source. v1 kv rows stay one release (`kv('v1-migrated-at')`); v3 deletes them. Phones upgrading from before the database get the copy re-run right after the AsyncStorage import.
- **Adapters**: `profile.ts`, `memory.ts`, `people.ts`, `household.ts` keep their exported functions but read and write the tables (web keeps the v1 blobs). The health form and memory now share one medicine, allergy and condition list (B-041 groundwork). `wins.ts` writes one `entries` row per win.
- **Encryption** (`db.ts`): `useSQLCipher: true` in the expo-sqlite config plugin. `PRAGMA cipher_version` is probed on an in-memory connection; when present, `superhealth2.db` is opened with a random 256-bit raw key (`PRAGMA key = "x'…'"`) kept in SecureStore with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. The old plaintext file is copied in with `sqlcipher_export` (marker `enc-imported-at`, redone if a crash interrupted it) and then deleted. If the binary has no SQLCipher (Expo Go, a build made before this change), the app logs a warning and keeps the plaintext file; `dbEncryption()` reports the mode. If the key can't open the file, a fresh database is started rather than locking the person out.
- **Forget everything** (`src/lib/repo/forget.ts`, called last by `privacy.ts eraseEverything()`): closes the database (kept closed until restart), deletes both database files with their `-wal`/`-shm`, deletes the Keychain key (crypto-shred), clears raw AsyncStorage and deletes `Paths.document/health/`.
- **Self-check**: `src/lib/repo/__selftest.ts` `runRepoSelfTest()` (dev only).

## Why

The profile could not drive hubs or prices while it lived in JSON blobs, every save rewrote whole lists, learned facts had no provenance or confirm step, the file was not encrypted and erasing was not complete.

## Rejected

- **A separate `sources` table** (architecture §5): provenance is 1:1 with a row, so `source` + `source_ref` columns avoid a join on every read. A `documents` or `chat_summaries` id goes in `source_ref`.
- **A unique index on `(person_id, rxcui)`**: dedupe happens in `suggest()`; a unique index would turn a duplicate into a crash on screens that still write free text.
- **UUID ids for people**: v1 storage keys (`hsl-mood-{id}`) and `logInfo()` only accept letters and digits, so people keep short ids. Other rows use UUIDs.
- **Rebuilding `entries` with a person FK** and moving the knowledge graph out of kv: deferred to v3 (B-157).
- **Passphrase key with PBKDF2**: a random raw key skips key derivation at startup.

## Before release

- **Needs a native rebuild** (`useSQLCipher` changes the binary). Until then the app runs in plaintext mode.
- Release checklist: in a production build, `dbEncryption().mode` must be `'sqlcipher'` (`runRepoSelfTest()` reports it).
- Say in You → Privacy that the key stays on this phone, so a new phone starts empty (B-158).
- Tests still to write: v1 fixtures (empty, one person, family of 3, the truncated "Metformin 500 mg tw" case) → migrate → row counts and provenance; re-run is a no-op; kill during migration; after forget, no db files, key or AsyncStorage keys remain.
