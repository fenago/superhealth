import { vitalNumbers } from '@/lib/vital-numbers';
import { db, makeRepo, now, sameText, withStatus, write, type RowBase, type WithStatus } from '@/lib/repo/base';

/**
 * Repositories for the You-tab tables in schema.ts (YOU-TAB ADDITIONS block): loose facts,
 * procedures, vaccines, vitals, doctor-visit summaries, per-medicine dose times and "none" answers
 * ("No known allergies"). Same shape as the other repos in index.ts.
 */

// ---- Loose facts (anything worth remembering, with a date and where it came from) ---------------
export type LooseFactRow = RowBase &
  WithStatus & { text: string; happened_on: string | null; source_label: string | null; category?: string | null; tags?: string | null /* JSON string[] */; sensitive?: number };
export const looseFacts = withStatus(
  makeRepo<LooseFactRow>({
    table: 'loose_facts',
    cols: ['text', 'happened_on', 'source_label', 'status', 'source', 'source_detail', 'source_ref', 'category', 'tags', 'sensitive'],
    hasStatus: true,
    order: 'created_at DESC, id',
  }),
  (_p, i) => sameText('text', i.text ?? ''),
);

// ---- Procedures and surgeries ---------------------------------------------------------------------
export type ProcedureRow = RowBase &
  WithStatus & {
    name: string;
    done_on: string | null;
    notes: string | null;
    kind?: 'surgery' | 'procedure' | 'hospitalization' | 'er' | 'imaging' | null;
    end_on?: string | null; // discharge
    facility?: string | null;
    doctor_id?: string | null;
    reason?: string | null;
  };
export const procedures = withStatus(
  makeRepo<ProcedureRow>({
    table: 'procedures',
    cols: ['name', 'done_on', 'notes', 'status', 'source', 'source_detail', 'source_ref', 'kind', 'end_on', 'facility', 'reason', 'doctor_id'],
    hasStatus: true,
    order: "COALESCE(done_on, '') DESC, created_at, id",
  }),
  // The same procedure on another day is a new one (a second filling), as with vaccines.
  (_p, i) => {
    const t = sameText('name', i.name ?? '');
    return { where: `${t.where} AND COALESCE(done_on, '') = ?`, params: [...t.params, i.done_on ?? ''] };
  },
);

// ---- Vaccines ------------------------------------------------------------------------------------
export type VaccineRow = RowBase & WithStatus & { name: string; given_on: string | null; dose_number?: number | null; series_doses?: number | null; next_due_on?: string | null; place?: string | null; place_id?: string | null };
export const vaccines = withStatus(
  makeRepo<VaccineRow>({
    table: 'vaccines',
    cols: ['name', 'given_on', 'status', 'source', 'source_detail', 'source_ref', 'dose_number', 'series_doses', 'next_due_on', 'place', 'place_id'],
    hasStatus: true,
    order: "COALESCE(given_on, '') DESC, created_at, id",
  }),
  (_p, i) => {
    const t = sameText('name', i.name ?? '');
    return { where: `${t.where} AND COALESCE(given_on, '') = ?`, params: [...t.params, i.given_on ?? ''] };
  },
);

// ---- Vitals (blood pressure, weight, pulse… a single reading with its date) ---------------------
export type VitalRow = RowBase &
  WithStatus & {
    name: string;
    value_text: string;
    unit: string | null;
    measured_on: string | null;
    value_num?: number | null;
    value2_num?: number | null; // diastolic
    measured_at?: number | null;
    context?: string | null;
    external_id?: string | null; // the health app's sample id
    external_source?: 'healthkit' | 'health_connect' | 'manual' | null;
    device?: string | null;
  };
const vitalsBase = withStatus(
  makeRepo<VitalRow>({
    table: 'vitals',
    cols: ['name', 'value_text', 'unit', 'measured_on', 'status', 'source', 'source_detail', 'source_ref', 'value_num', 'value2_num', 'measured_at', 'context', 'external_id', 'external_source', 'device'],
    hasStatus: true,
    order: "COALESCE(measured_on, '') DESC, created_at DESC",
  }),
  (_p, i) => {
    const t = sameText('name', i.name ?? '');
    return {
      where: `${t.where} AND value_text = ? AND COALESCE(measured_on, '') = ?`,
      params: [...t.params, i.value_text ?? '', i.measured_on ?? ''],
    };
  },
);
export { vitalNumbers };
/** Vitals: the numbers are filled from the text, and a health-app sample (Apple Health or Health Connect: external_source + external_id) is saved once. */
export const vitals = {
  ...vitalsBase,
  async add(personId: string, input: Parameters<typeof vitalsBase.add>[1]): Promise<VitalRow> {
    if (input.external_id) {
      const hit = await db().getFirstAsync<VitalRow>(
        "SELECT * FROM vitals WHERE person_id = ? AND COALESCE(external_source, '') = ? AND external_id = ?",
        personId,
        input.external_source ?? '',
        input.external_id,
      );
      if (hit) return hit;
    }
    const [a, b] = vitalNumbers(input.value_text);
    return vitalsBase.add(personId, { value_num: a, value2_num: b, ...input });
  },
  async suggest(personId: string, input: Parameters<typeof vitalsBase.add>[1]): Promise<VitalRow | null> {
    const [a, b] = vitalNumbers(input.value_text);
    return (await vitalsBase.suggest(personId, { value_num: a, value2_num: b, ...input })) as VitalRow | null;
  },
};

// ---- Doctor-visit summaries ("What did the doctor say?") ----------------------------------------
export type VisitSummaryRow = RowBase & {
  visited_on: string | null; // YYYY-MM-DD
  doctor: string | null;
  summary: string;
  found: string | null; // JSON string[]
  med_changes: string | null; // JSON {name, change, how}[]
  tests: string | null; // JSON string[]
  follow_up: string | null;
  follow_up_on: string | null; // YYYY-MM-DD
  raw_text: string | null;
  event_id: string | null;
};
export const visitSummaries = makeRepo<VisitSummaryRow>({
  table: 'visit_summaries',
  cols: ['visited_on', 'doctor', 'summary', 'found', 'med_changes', 'tests', 'follow_up', 'follow_up_on', 'raw_text', 'event_id', 'source', 'source_detail', 'source_ref'],
  hasStatus: false,
  order: "COALESCE(visited_on, '') DESC, created_at DESC",
});

// ---- When each medicine is taken ------------------------------------------------------------------
export type DoseMode = 'times' | 'as_needed';
export type MedDoseRow = {
  medication_id: string;
  person_id: string;
  mode: DoseMode;
  times: string; // JSON ["08:00","21:00"]
  reminder_ids: string; // JSON reminder ids from lib/reminders
  updated_at: number;
};
export const medDoses = {
  async forPerson(personId: string): Promise<MedDoseRow[]> {
    return db().getAllAsync<MedDoseRow>('SELECT * FROM med_doses WHERE person_id = ?', personId);
  },
  async get(medicationId: string): Promise<MedDoseRow | null> {
    return db().getFirstAsync<MedDoseRow>('SELECT * FROM med_doses WHERE medication_id = ?', medicationId);
  },
  async set(personId: string, medicationId: string, mode: DoseMode, times: string[], reminderIds: string[]): Promise<void> {
    await write(() =>
      db().runAsync(
        'INSERT OR REPLACE INTO med_doses (medication_id, person_id, mode, times, reminder_ids, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        medicationId,
        personId,
        mode,
        JSON.stringify(times),
        JSON.stringify(reminderIds),
        now(),
      ),
    );
  },
  async clear(medicationId: string): Promise<void> {
    await write(() => db().runAsync('DELETE FROM med_doses WHERE medication_id = ?', medicationId));
  },
  /** Move a schedule to the kept row when duplicates merge (keeps the kept row's own if it has one). */
  async move(fromId: string, toId: string): Promise<void> {
    await write(() => db().runAsync('UPDATE OR IGNORE med_doses SET medication_id = ? WHERE medication_id = ?', toId, fromId));
    await write(() => db().runAsync('DELETE FROM med_doses WHERE medication_id = ?', fromId));
  },
};

// ---- "None" answers: No known allergies, no medicines, no conditions -------------------------------
export type NoneWhat = 'allergies' | 'meds' | 'conditions';
export const recordNone = {
  async list(personId: string): Promise<NoneWhat[]> {
    const rows = await db().getAllAsync<{ what: NoneWhat }>('SELECT what FROM record_none WHERE person_id = ?', personId);
    return rows.map((r) => r.what);
  },
  async set(personId: string, what: NoneWhat, on: boolean): Promise<void> {
    await write(() =>
      on
        ? db().runAsync('INSERT OR IGNORE INTO record_none (person_id, what, created_at) VALUES (?, ?, ?)', personId, what, now())
        : db().runAsync('DELETE FROM record_none WHERE person_id = ? AND what = ?', personId, what),
    );
  },
};
