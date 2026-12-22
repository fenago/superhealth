/**
 * Save a drugstore home test result into the person's health graph (Labs promise). Used by the home tests
 * screen and by chat (after the person taps Save: never silently).
 *
 * - A body result → lab results through lab-store.ts saveLabReport, marked as a home test (source 'typed',
 *   source_detail 'home_test'), one row per thing measured. Sensitive tests are saved sensitive.
 * - Tap water, radon, a product check, ancestry, paternity → loose_facts records the person owns
 *   (source 'typed', source_detail 'home_test', tagged), never a result about their body.
 * - A device number (oxygen, peak flow, temperature) → a reading in vitals through readings.ts saveReading.
 * Every write goes through the repo, so the graph re-indexes the new records (repo/base.ts onDataChanged).
 */
import type { HomeTest } from '@/data/home-tests';
import { deviceRow, factRecords, homeRows, type FactInput, type TempUnit } from '@/lib/home-test-results';

export type HomeSaveResult = { ok: true; where: 'labs' | 'record' | 'reading'; count: number } | { ok: false; why: 'empty' | 'number' | 'failed'; id?: string };

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A body result: picks map a catalog id to the word or number. `labName` is "Home test" in their language. */
export async function saveHomeBody(personId: string, test: HomeTest, picks: Record<string, string>, labName: string, alt?: string | null): Promise<HomeSaveResult> {
  const r = homeRows(test, picks, alt);
  if ('problem' in r) return { ok: false, why: 'number', id: r.id };
  if (!r.rows.length) return { ok: false, why: 'empty' };
  try {
    const { saveLabReport } = await import('@/lib/lab-store');
    await saveLabReport(personId, { collected: today(), lab: labName, doctor: '' }, r.rows, [], { homeTest: true });
    return { ok: true, where: 'labs', count: r.rows.length };
  } catch {
    return { ok: false, why: 'failed' };
  }
}

/** Not a body result: fact records about their home, a product, or their family. */
export async function saveHomeFact(personId: string, test: HomeTest, input: FactInput): Promise<HomeSaveResult> {
  if (!test.fact) return { ok: false, why: 'empty' };
  const facts = factRecords(test.fact, input, today());
  if (!facts.length) return { ok: false, why: input.kind === 'radon' && input.value.trim() ? 'number' : 'empty' };
  try {
    const { dbAvailable } = await import('@/lib/db');
    if (!dbAvailable) return { ok: false, why: 'failed' };
    const repo = await import('@/lib/repo');
    for (const f of facts)
      await repo.looseFacts.add(personId, {
        text: f.text,
        category: 'other',
        tags: JSON.stringify(f.tags),
        happened_on: f.happened_on,
        source_label: null,
        source: 'typed',
        source_detail: 'home_test',
        status: 'confirmed',
        sensitive: f.sensitive ? 1 : 0,
      } as never);
    return { ok: true, where: 'record', count: facts.length };
  } catch {
    return { ok: false, why: 'failed' };
  }
}

/** A home device's number → a reading in the person's record (vitals), like the other self-check tools. */
export async function saveHomeReading(personId: string, kind: 'oxygen' | 'peakflow' | 'temp', raw: string, unit?: TempUnit): Promise<HomeSaveResult> {
  if (!raw.trim()) return { ok: false, why: 'empty' };
  const row = deviceRow(kind, raw, unit);
  if (!row) return { ok: false, why: 'number' };
  try {
    const { saveReading } = await import('@/lib/readings');
    const saved = await saveReading(personId, { ...row, tool: 'home-tests' });
    return saved ? { ok: true, where: 'reading', count: 1 } : { ok: false, why: 'failed' };
  } catch {
    return { ok: false, why: 'failed' };
  }
}
