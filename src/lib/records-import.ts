import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

import { readFhir, type FhirItem, type FhirNone } from '@/lib/graph/fhir';
import { cleanRow } from '@/lib/lab-import';
import * as repo from '@/lib/repo';

/**
 * Bring hospital records into the person's graph (version 2, Phase 6).
 *
 * The person picks a FHIR file from their patient portal ("download my record", Blue Button) or from
 * the Files app. Every record becomes a suggested point in THIS person's graph only, with its source
 * ('health_records') and the record's own id in `source_ref`, so it shows in "I noticed" to confirm
 * and is never saved twice. Private results are marked sensitive (fhir.ts).
 *
 * Apple Health Records and Health Connect medical records give the same FHIR resources; reading them
 * needs one more native package and a new build (docs/architecture/graph-core.md, Phase 6).
 */
export type RecordsResult = { added: number; known: number; skipped: number; newest: string | null };

const SOURCE = 'health_records' as const;

async function save(personId: string, it: FhirItem): Promise<boolean> {
  const base = { source: SOURCE as never, source_ref: it.ref };
  switch (it.table) {
    case 'lab_results': {
      const d = it.data;
      const c = cleanRow({ id: it.ref, panel: d.panel, name: d.name, value: d.value, unit: d.unit, range: d.range, flag: d.flag });
      return !!(await repo.labResults.suggest(personId, { ...c, loinc: d.loinc, observed_on: d.observed_on, sensitive: it.sensitive ? 1 : 0, ...base } as never));
    }
    case 'vitals': {
      const known = await repo.vitals.list(personId, { status: ['suggested', 'confirmed', 'rejected'], includeDeleted: true }).catch(() => []);
      if (known.some((r) => r.source_ref === it.ref || r.external_id === it.ref)) return false;
      await repo.vitals.add(personId, { ...it.data, status: 'suggested', external_source: SOURCE, external_id: it.ref, ...base } as never);
      return true;
    }
    case 'medications': {
      const { start_stated, ...d } = it.data;
      // the record's own start goes into the words kept with it, so the graph knows this date is a real start
      const quote = start_stated ? { quote: `${d.raw_text}. Start: ${d.started_on}` } : {};
      return !!(await repo.medications.suggest(personId, { ...d, ...quote, kind: 'rx', sensitive: it.sensitive ? 1 : 0, ...base } as never));
    }
    case 'conditions':
      // category 'about': a fact about the person (smoking, a private screening score), not a diagnosis.
      return !!(await repo.conditions.suggest(personId, { ...it.data, category: it.data.category ?? 'condition', sensitive: it.sensitive ? 1 : 0, ...base } as never));
    case 'allergies':
      return !!(await repo.allergies.suggest(personId, { ...it.data, rxcui: null, verified: 'doctor', ...base } as never));
    case 'vaccines':
      return !!(await repo.vaccines.suggest(personId, { ...it.data, ...base } as never));
    case 'procedures':
      return !!(await repo.procedures.suggest(personId, { ...it.data, ...base } as never));
  }
}

/**
 * A hospital's "No known allergies / problems / medicines" (fhir.ts F1), saved as the person's "none"
 * answer, but only when their own list has nothing of that kind: a real allergy always wins.
 */
async function saveNone(personId: string, what: FhirNone): Promise<boolean> {
  const live: repo.ListOptions = { status: ['suggested', 'confirmed'] };
  if (what === 'allergies' || what === 'drug_allergies' || what === 'food_allergies') {
    if ((await repo.allergies.list(personId, live)).length) return false;
  } else if (what === 'meds') {
    if ((await repo.medications.list(personId, live)).some((m) => m.taking !== 'no')) return false;
  } else if ((await repo.conditions.list(personId, live)).some((c) => c.category === 'condition')) return false;
  if (what === 'allergies' || what === 'meds' || what === 'conditions') {
    if ((await repo.recordNone.list(personId)).includes(what)) return false;
    await repo.recordNone.set(personId, what, true);
  } else {
    if ((await repo.answeredNone.list(personId)).includes(what)) return false;
    await repo.answeredNone.set(personId, what, true);
  }
  return true;
}

/** Save records already read (from a file, or from the phone's health records later). */
export async function importRecords(personId: string, input: unknown): Promise<RecordsResult> {
  const r = readFhir(input);
  let added = 0;
  let known = 0;
  for (const it of r.items) {
    try {
      if (await save(personId, it)) added++;
      else known++;
    } catch {
      known++;
    }
  }
  for (const w of r.none) {
    try {
      if (await saveNone(personId, w)) added++;
      else known++;
    } catch {
      known++;
    }
  }
  return { added, known, skipped: r.skipped, newest: r.newest };
}

/** Let the person pick a FHIR file (.json) and import it. Null when they cancel; 'unreadable' when it isn't FHIR. */
export async function pickRecordsFile(personId: string): Promise<RecordsResult | 'unreadable' | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'application/fhir+json', '*/*'], copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.[0]) return null;
  let json: unknown;
  try {
    json = JSON.parse(await new File(res.assets[0].uri).text());
  } catch {
    return 'unreadable';
  }
  const read = readFhir(json);
  if (!read.items.length && !read.none.length) return 'unreadable';
  return importRecords(personId, json);
}
