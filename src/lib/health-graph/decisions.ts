/**
 * The health plug-in's decision hooks (docs/architecture/graph-db-v3.md §4, lane WP4).
 *
 * Rule: if the records can hold a fix, change the record (with field_history, so it can be undone and so a
 * rebuild from records alone is still right); the graph's decision log keeps only what records can't say.
 *
 * What the records hold:
 * - "Not mine" on a record of a table with a status column → status 'rejected' (+ field_history, + its
 *   provenance 'declined'), exactly what the "I noticed" inbox's No does.
 * - An added, removed or changed link that is one of the app's own foreign key columns (a medicine's prescriber
 *   or pharmacy, a lab result's lab…) between two records → the column is set or cleared.
 * Everything else (merge, split, rename, confirm, reject, links between things) stays a graph decision.
 *
 * Works over the pocket-graph `Sql` (the app's database through the expo-sqlite adapter; bun:sqlite in tests).
 */
import type { DecisionBody, EdgeKey, RecordDecisionHook } from '@/lib/pocket-graph/core/decisions';
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { splitMedText } from '@/lib/med-name';

/**
 * Foreign key columns a person's link fix may set: (table, column, rel, the table it points at). The same
 * entries as FK_LINKS (health-graph/derive.ts) for links to a care contact.
 * scripts/pg-decisions-selftest.ts checks each one is still in FK_LINKS.
 */
export const FK_FIXABLE: readonly { table: string; col: string; rel: string; to: string }[] = [
  { table: 'medications', col: 'prescriber_id', rel: 'prescribed by', to: 'care_contacts' },
  { table: 'medications', col: 'pharmacy_id', rel: 'filled at', to: 'care_contacts' },
  { table: 'prescriptions', col: 'prescriber_id', rel: 'written by', to: 'care_contacts' },
  { table: 'prescriptions', col: 'pharmacy_id', rel: 'filled at', to: 'care_contacts' },
  { table: 'contact_events', col: 'contact_id', rel: 'with', to: 'care_contacts' },
  { table: 'lab_results', col: 'lab_id', rel: 'tested at', to: 'care_contacts' },
  { table: 'care_orders', col: 'from_contact_id', rel: 'ordered by', to: 'care_contacts' },
  { table: 'care_orders', col: 'to_contact_id', rel: 'sent to', to: 'care_contacts' },
  { table: 'bills', col: 'from_contact_id', rel: 'billed by', to: 'care_contacts' },
];

/** Who a graph decision's record change is written as in field_history (the screens' own edits use 'user'). */
export const DECISION_BY = 'user';

const REF = /^([a-z_]+):(.+)$/;
const parseRef = (ref: string) => {
  const m = REF.exec(ref);
  return m ? { table: m[1], id: m[2] } : null;
};

/** The FK column an edge key is, when both ends are records of the right tables. */
function fkOf(e: EdgeKey): { table: string; col: string; id: string; toTable: string; to: string } | null {
  const a = parseRef(e.a);
  const b = parseRef(e.b);
  if (!a || !b) return null;
  const f = FK_FIXABLE.find((x) => x.table === a.table && x.rel === e.rel && x.to === b.table);
  return f ? { table: f.table, col: f.col, id: a.id, toTable: f.to, to: b.id } : null;
}

/** The medicine row(s) a Check these medicine answer names, or null (graph-tools/med-checks.ts). */
function medRow(d: DecisionBody): { a: string; b?: string } | null {
  const id = (k: string) => (/^(medications|medname):/.test(k) ? k.replace(/^(medications|medname):/, '') : null);
  if (d.kind === 'rename') return id(d.thing) && d.thing.startsWith('medications:') ? { a: id(d.thing)! } : null;
  if (d.kind === 'confirm' && 'thing' in d.target) return id(d.target.thing) ? { a: id(d.target.thing)! } : null;
  if (d.kind === 'merge' && d.into.startsWith('medications:') && d.from.startsWith('medications:')) return { a: id(d.into)!, b: id(d.from)! };
  return null;
}

type Deps = { sql: Sql; now?: () => number; newId?: () => string };

export function healthDecisionHooks(deps: Deps): { onRecordDecision: RecordDecisionHook; onUndoRecordDecision: (scope: string, d: DecisionBody) => Promise<void> } {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  let n = 0;
  const newId = deps.newId ?? (() => `fh:${Date.now().toString(36)}:${(n++).toString(36)}:${Math.floor(Math.random() * 1e9).toString(36)}`);

  const cols = new Map<string, Set<string>>();
  const columns = async (table: string) => {
    if (!/^[a-z_]+$/.test(table)) return new Set<string>();
    let c = cols.get(table);
    if (!c) {
      c = new Set((await sql.all<{ name: string }>(`PRAGMA table_info(${table})`)).map((r) => r.name));
      cols.set(table, c);
    }
    return c;
  };
  /** The live row (this person's, not deleted), or null. */
  const row = async (scope: string, table: string, id: string) => {
    const c = await columns(table);
    if (!c.has('id') || !c.has('person_id')) return null;
    const [r] = await sql.all<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = ? AND person_id = ?${c.has('deleted_at') ? ' AND deleted_at IS NULL' : ''}`, id, scope);
    return r ?? null;
  };
  const history = async (scope: string, table: string, id: string, field: string, oldV: unknown, newV: unknown, by: string) =>
    sql.run(
      'INSERT INTO field_history (id, person_id, entity_table, entity_id, field, old_value, new_value, changed_by, provenance_id, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)',
      newId(),
      scope,
      table,
      id,
      field,
      oldV == null ? null : String(oldV),
      newV == null ? null : String(newV),
      by,
      now(),
    );
  const set = async (scope: string, table: string, id: string, field: string, value: string | null, by: string, before: Record<string, unknown>) => {
    await sql.tx(async () => {
      await sql.run(`UPDATE ${table} SET ${field} = ?, updated_at = ? WHERE id = ? AND person_id = ?`, value, now(), id, scope);
      await history(scope, table, id, field, before[field], value, by);
    });
  };

  /**
   * "Fix the name", "Merge" and "Keep" on a medicine row ("medications:<id>"), from Check these:
   * - rename: the row's text becomes the fixed name ("Rosuvastatin 40 mg"); directions that were glued to
   *   the name move to dose_text when it is empty;
   * - merge: the other row is turned down and points at the kept one (merged_into); the kept row gets its
   *   dose text when it has none. Nothing is deleted, so Undo puts both back;
   * - confirm (Keep / Keep as is): nothing to change.
   * Every change has a field_history row, so undo restores it.
   */
  const medDecision = async (scope: string, d: DecisionBody, ids: { a: string; b?: string }) => {
    const a = await row(scope, 'medications', ids.a);
    if (!a) return false;
    if (d.kind === 'confirm') return true;
    if (d.kind === 'rename') {
      const name = d.name.trim().slice(0, 200);
      if (!name || name === a.raw_text) return true;
      const dirs = splitMedText(a.raw_text).directions;
      await set(scope, 'medications', ids.a, 'raw_text', name, DECISION_BY, a);
      if (a.display != null && a.display !== '') await set(scope, 'medications', ids.a, 'display', null, DECISION_BY, a);
      if (dirs && (a.dose_text == null || a.dose_text === '')) await set(scope, 'medications', ids.a, 'dose_text', dirs.slice(0, 200), DECISION_BY, a);
      return true;
    }
    if (d.kind === 'merge' && ids.b) {
      const b = await row(scope, 'medications', ids.b);
      if (!b) return false;
      if ((a.dose_text == null || a.dose_text === '') && (b.dose_text || splitMedText(b.raw_text).directions))
        await set(scope, 'medications', ids.a, 'dose_text', String(b.dose_text || splitMedText(b.raw_text).directions).slice(0, 200), DECISION_BY, a);
      if (b.merged_into !== ids.a) await set(scope, 'medications', ids.b, 'merged_into', ids.a, DECISION_BY, b);
      if (b.status !== 'rejected') await set(scope, 'medications', ids.b, 'status', 'rejected', DECISION_BY, b);
      return true;
    }
    return false;
  };

  const onRecordDecision: RecordDecisionHook = async (scope, d) => {
    if (d.kind === 'not_mine' && 'record' in d.target) {
      const r = parseRef(d.target.record);
      if (!r) return 'graph';
      const c = await columns(r.table);
      if (!c.has('status')) return 'graph';
      const before = await row(scope, r.table, r.id);
      if (!before) return 'graph';
      if (before.status === 'rejected') return 'handled';
      await set(scope, r.table, r.id, 'status', 'rejected', DECISION_BY, before);
      await sql
        .run("UPDATE provenance SET decision = 'declined', decided_at = ? WHERE entity_table = ? AND entity_id = ? AND decision = 'pending'", now(), r.table, r.id)
        .catch(() => {});
      return 'handled';
    }
    // The medicines list's own questions (graph-tools/med-checks.ts) name medicine rows, not things.
    const med = medRow(d);
    if (med) return (await medDecision(scope, d, med)) ? 'handled' : 'graph';
    const fkSet = async (e: EdgeKey, value: 'to' | null, onlyIf: (cur: unknown, to: string) => boolean) => {
      const f = fkOf(e);
      if (!f) return false;
      if (!(await columns(f.table)).has(f.col)) return false;
      const before = await row(scope, f.table, f.id);
      if (!before || !(await row(scope, f.toTable, f.to))) return false;
      if (!onlyIf(before[f.col], f.to)) return false;
      await set(scope, f.table, f.id, f.col, value === 'to' ? f.to : null, DECISION_BY, before);
      return true;
    };
    if (d.kind === 'edge_add') return (await fkSet(d.edge, 'to', (cur, to) => cur == null || cur === '' || cur === to)) ? 'handled' : 'graph';
    if (d.kind === 'edge_remove' || (d.kind === 'reject' && 'edge' in d.target)) {
      const e = d.kind === 'edge_remove' ? d.edge : (d.target as { edge: EdgeKey }).edge;
      return (await fkSet(e, null, (cur, to) => cur === to)) ? 'handled' : 'graph';
    }
    if (d.kind === 'edge_fix') {
      // Same record and same column, another contact: one change of the column.
      const a = fkOf(d.from);
      const b = fkOf(d.to);
      if (a && b && a.table === b.table && a.col === b.col && a.id === b.id) return (await fkSet(d.to, 'to', (cur) => cur === a.to)) ? 'handled' : 'graph';
      return 'graph';
    }
    return 'graph';
  };

  /** Put a record back as it was before the decision, from field_history (written as 'undo'). */
  const revert = async (scope: string, table: string, id: string, field: string, setTo: string | null) => {
    const [h] = await sql.all<{ old_value: string | null }>(
      `SELECT old_value FROM field_history WHERE person_id = ? AND entity_table = ? AND entity_id = ? AND field = ? AND changed_by = ? AND ${setTo == null ? 'new_value IS NULL' : 'new_value = ?'} ORDER BY changed_at DESC, rowid DESC LIMIT 1`,
      ...([scope, table, id, field, DECISION_BY, ...(setTo == null ? [] : [setTo])] as string[]),
    );
    if (!h) return;
    const before = await row(scope, table, id);
    if (!before || (before[field] ?? null) !== setTo) return; // changed again since: leave the person's newer edit
    await set(scope, table, id, field, h.old_value, 'undo', before);
  };

  const onUndoRecordDecision = async (scope: string, d: DecisionBody) => {
    const med = medRow(d);
    if (med) {
      if (d.kind === 'rename') {
        const before = await row(scope, 'medications', med.a);
        const dose = before?.dose_text;
        await revert(scope, 'medications', med.a, 'raw_text', d.name.trim().slice(0, 200));
        await revert(scope, 'medications', med.a, 'display', null);
        if (dose != null) await revert(scope, 'medications', med.a, 'dose_text', String(dose));
      } else if (d.kind === 'merge' && med.b) {
        await revert(scope, 'medications', med.b, 'status', 'rejected');
        await revert(scope, 'medications', med.b, 'merged_into', med.a);
        const kept = await row(scope, 'medications', med.a);
        if (kept?.dose_text != null) await revert(scope, 'medications', med.a, 'dose_text', String(kept.dose_text));
      }
      return;
    }
    if (d.kind === 'not_mine' && 'record' in d.target) {
      const r = parseRef(d.target.record);
      if (r) await revert(scope, r.table, r.id, 'status', 'rejected');
      return;
    }
    const undoFk = async (e: EdgeKey, setTo: 'to' | null) => {
      const f = fkOf(e);
      if (f) await revert(scope, f.table, f.id, f.col, setTo === 'to' ? f.to : null);
    };
    if (d.kind === 'edge_add') await undoFk(d.edge, 'to');
    else if (d.kind === 'edge_remove') await undoFk(d.edge, null);
    else if (d.kind === 'reject' && 'edge' in d.target) await undoFk(d.target.edge, null);
    else if (d.kind === 'edge_fix') await undoFk(d.to, 'to');
  };

  return { onRecordDecision, onUndoRecordDecision };
}
