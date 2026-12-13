import { db } from '@/lib/repo/base';
import { dbEncryption } from '@/lib/db';
import * as R from '@/lib/repo';

/**
 * Dev-only self-check of the v2 data layer. Call from a dev screen or the JS console:
 *   (await import('@/lib/repo/__selftest')).runRepoSelfTest().then(console.log)
 * It makes a throwaway person, inserts / reads / updates / soft-deletes / restores / forgets one row
 * per table, checks suggest → confirm → reject and the cascade, then removes everything it made.
 * Nothing it writes outlives the run. Not shipped in any screen.
 */
export type SelfTestResult = {
  ok: boolean;
  encryption: ReturnType<typeof dbEncryption>;
  userVersion: number;
  checks: { name: string; ok: boolean; detail?: string }[];
};

export async function runRepoSelfTest(): Promise<SelfTestResult> {
  const checks: SelfTestResult['checks'] = [];
  const check = async (name: string, f: () => Promise<boolean | string>) => {
    try {
      const r = await f();
      checks.push({ name, ok: r === true, detail: typeof r === 'string' ? r : undefined });
    } catch (e) {
      checks.push({ name, ok: false, detail: String(e) });
    }
  };

  const userVersion = (await db().getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
  const fk = (await db().getFirstAsync<{ foreign_keys: number }>('PRAGMA foreign_keys'))?.foreign_keys ?? 0;
  checks.push({ name: 'schema v2', ok: userVersion >= 2, detail: `user_version ${userVersion}` });
  checks.push({ name: 'foreign keys on', ok: fk === 1 });

  const person = await R.people.add({ name: 'Self test', relation: 'other' });
  const pid = person.id;
  try {
    await check('people get/update', async () => {
      await R.people.update(pid, { birth_year: 1970, zip: '33101', insurance: 'none' });
      const p = await R.people.get(pid);
      return p?.birth_year === 1970 && p.insurance === 'none';
    });

    /** add → get → update → list → remove (hidden) → restore → forget, for one repo. */
    const crud = async <Row extends { id: string }>(
      name: string,
      repo: {
        add: (p: string, i: any) => Promise<Row>;
        get: (id: string) => Promise<Row | null>;
        update: (id: string, p: any) => Promise<void>;
        list: (p: string, o?: R.ListOptions) => Promise<Row[]>;
        remove: (id: string) => Promise<void>;
        restore: (id: string) => Promise<void>;
        forget: (id: string) => Promise<void>;
      },
      input: Record<string, unknown>,
      patch: Record<string, unknown>,
    ) =>
      check(name, async () => {
        const row = await repo.add(pid, input);
        const [k, v] = Object.entries(patch)[0];
        await repo.update(row.id, patch);
        const got = (await repo.get(row.id)) as Record<string, unknown> | null;
        if (!got || got[k] !== v) return `update did not stick (${k})`;
        if (!(await repo.list(pid)).some((r) => r.id === row.id)) return 'not listed';
        await repo.remove(row.id);
        if ((await repo.list(pid)).some((r) => r.id === row.id)) return 'soft delete still listed';
        await repo.restore(row.id);
        if (!(await repo.list(pid)).some((r) => r.id === row.id)) return 'restore failed';
        await repo.forget(row.id);
        return (await repo.get(row.id)) === null ? true : 'forget failed';
      });

    await crud('conditions', R.conditions, { code: 'c_bp', label: 'High blood pressure', category: 'condition' }, { note: 'since 2020' });
    await crud('allergies', R.allergies, { substance: 'Penicillin' }, { severity: 'severe' });
    await crud('medications', R.medications, { raw_text: 'Metformin 500 mg tw' }, { dose_text: 'twice daily' });
    await crud('care_contacts', R.careContacts, { kind: 'pharmacy', name: 'Corner Pharmacy' }, { phone: '555-0100' });
    await crud('lab_results', R.labResults, { test_key: 'a1c', value: 6.1, value_text: '6.1', unit: '%' }, { observed_on: '2026-12-01' });
    await crud('documents', R.documents, { kind: 'pill_bottle', file_path: 'selftest.jpg' }, { extracted_text: 'METFORMIN' });
    await crud('contact_events', R.contactEvents, { kind: 'visit', at: Date.now() }, { cost_cents: 4000 });
    await crud('chat_summaries', R.chatSummaries, { period_start: 1, period_end: 2, summary: 'Test', engine: 'device', source: 'chat' }, { summary: 'Edited' });
    await crud('facts', R.facts, { kind: 'worry', text: 'Worried about A1C' }, { promise: 'labs' });

    await check('med_prices (cheapest first, cascades with its medicine)', async () => {
      const m = await R.medications.add(pid, { raw_text: 'Lisinopril 10 mg' });
      await R.medPrices.add(pid, { medication_id: m.id, seller: 'B', price_cents: 900, checked_at: Date.now() });
      await R.medPrices.add(pid, { medication_id: m.id, seller: 'A', price_cents: 400, checked_at: Date.now() });
      const list = await R.medPrices.forMedication(m.id);
      if (list[0]?.price_cents !== 400) return 'not sorted';
      await R.medications.forget(m.id);
      return (await R.medPrices.forMedication(m.id)).length === 0 ? true : 'prices not cascaded';
    });

    await check('facts suggest → confirm, reject is never re-asked', async () => {
      const s = await R.facts.suggest(pid, { kind: 'money', text: "Can't afford inhaler" });
      if (!s || s.status !== 'suggested') return 'suggest failed';
      if ((await R.facts.list(pid)).some((f) => f.id === s.id)) return 'suggested listed as confirmed';
      if ((await R.pendingSuggestions(pid)) !== 1) return 'pending count wrong';
      await R.facts.confirm(s.id);
      if (!(await R.facts.list(pid)).some((f) => f.id === s.id)) return 'confirm failed';
      const r = await R.facts.suggest(pid, { kind: 'goal', text: 'Walk daily' });
      await R.facts.reject(r!.id);
      const again = await R.facts.suggest(pid, { kind: 'goal', text: 'walk daily ' });
      return again === null ? true : 'rejected fact proposed again';
    });

    await check('facts expire', async () => {
      const f = await R.facts.add(pid, { kind: 'symptom', text: 'Cough', expires_at: Date.now() - 1 });
      return !(await R.facts.list(pid)).some((x) => x.id === f.id);
    });

    await check('duplicates fold into one row (write and one-time merge)', async () => {
      const a = await R.medications.add(pid, { raw_text: 'Rosuvastatin', source: 'typed' });
      const b = await R.medications.add(pid, { raw_text: 'Rosuvastatin 10 mg', dose_text: 'take 1 daily', source: 'photo' });
      if (a.id !== b.id) return 'second add made a new row';
      if (!b.dose_text) return 'details not merged';
      if ((await R.medications.suggest(pid, { raw_text: 'rosuvastatin calcium 10mg' })) !== null) return 'duplicate suggested';
      const c1 = await R.conditions.add(pid, { label: 'High cholesterol', category: 'condition' });
      const c2 = await R.conditions.add(pid, { label: 'hyperlipidemia', category: 'condition' });
      const fam = await R.conditions.add(pid, { label: 'High cholesterol', category: 'family_history' });
      if (c1.id !== c2.id || fam.id === c1.id) return 'condition match wrong';
      // Old duplicates written straight to the table (as older versions did) are merged once.
      const now = Date.now();
      await db().runAsync(
        "INSERT INTO medications (id, person_id, raw_text, status, source, created_at, updated_at) VALUES ('st-dup', ?, 'ROSUVASTATIN CALCIUM 10 MG TABLET', 'confirmed', 'photo', ?, ?)",
        pid,
        now,
        now,
      );
      const folded = await R.mergeDuplicates(pid, { force: true });
      const left = (await R.medications.list(pid)).filter((m) => R.medKey(m.raw_text) === 'rosuvastatin');
      // Leave nothing behind in kv: the run flag and the provenance of this person's rows.
      await db().runAsync(
        `DELETE FROM kv WHERE key = ?1 OR key IN (SELECT 'prov:medications:' || id FROM medications WHERE person_id = ?2
           UNION SELECT 'prov:conditions:' || id FROM conditions WHERE person_id = ?2)`,
        `dedupe-v1-${pid}`,
        pid,
      );
      return folded >= 1 && left.length === 1 ? true : `folded ${folded}, left ${left.length}`;
    });

    await check('forgetting a person cascades', async () => {
      await R.medications.add(pid, { raw_text: 'Aspirin' });
      await R.people.forget(pid);
      const n = await db().getFirstAsync<{ n: number }>('SELECT count(*) AS n FROM medications WHERE person_id = ?', pid);
      return n?.n === 0;
    });
  } finally {
    await R.people.forget(pid).catch(() => {});
  }

  const encryption = dbEncryption();
  checks.push({ name: 'encrypted (SQLCipher)', ok: encryption.mode === 'sqlcipher', detail: encryption.cipherVersion ?? 'no cipher_version row' });
  return { ok: checks.every((c) => c.ok), encryption, userVersion, checks };
}
