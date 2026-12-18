/**
 * How big the health database gets, and how long a graph rebuild takes, for a made-up person who wears a watch and
 * does the daily checks for 0, 1, 5 and 10 years (13 readings a day) on top of the kb test person's full chart.
 * Real tables and a real file; synthetic data only. Photos and the AI model files are not in the database.
 * Run: bun scripts/db-growth-bench.ts
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { syncKb, embedKb } from '@/lib/kb/write';
import { KB } from './kb-testset/generate';
import { bunSql } from './kb/bun-sql';
import type { Row } from '@/lib/graph/points';
import { DIM } from '@/lib/graph/vectors';
import { NEW_TABLES_DDL, RECORD_CODES_DDL, V2_DDL, YOU_DDL, LAB_REPORTS_DDL, ADD_COLUMNS } from '@/lib/repo/schema';

const fs = require('node:fs') as { statSync(p: string): { size: number }; rmSync(p: string, o: object): void; mkdtempSync(p: string): string };
const DAY = 86_400_000;
const now = Date.now();
const dayOf = (t: number) => new Date(t).toLocaleDateString('en-CA');
const dir = fs.mkdtempSync('/tmp/db-growth-');

for (const years of [0, 1, 5, 10]) {
  const snap = structuredClone(KB) as Record<string, Row[]>;
  snap.entries = snap.entries ?? [];
  snap.provenance = snap.provenance ?? [];
  let id = 0;
  for (let d = 0; d < years * 365; d++) {
    const t = now - d * DAY;
    const w = (name: string, v: string, unit: string, context: string | null = null) => {
      snap.provenance.push({ id: `9a1c2b7e-0000-4000-8000-${String(id + 1).padStart(12, '0')}`, person_id: 'rosa', entity_table: 'vitals', entity_id: `6f1c2b7e-0000-4000-8000-${String(id + 1).padStart(12, '0')}`, ref: `healthkit:0B7A11C2-0000-4000-8000-${String(id + 1).padStart(12, '0')}`, source: 'healthkit', created_at: t });
      snap.vitals.push({ id: `6f1c2b7e-0000-4000-8000-${String(++id).padStart(12, '0')}`, person_id: 'rosa', name, value_text: v, value_num: parseFloat(v), unit, measured_on: dayOf(t), measured_at: t, status: 'confirmed', source: 'healthkit', external_source: 'healthkit', external_id: `0B7A11C2-0000-4000-8000-${String(id).padStart(12, '0')}`, source_ref: `healthkit:0B7A11C2-0000-4000-8000-${String(id).padStart(12, '0')}`, context, created_at: t, updated_at: t });
    };
    w('Blood pressure', `${120 + (d % 15)}/${75 + (d % 9)}`, 'mmHg');
    w('Resting heart rate', String(58 + (d % 7)), 'bpm');
    w('Heart rate (day average)', String(72 + (d % 9)), 'bpm', 'all day; lowest 51, highest 132');
    w('Sleep', (6 + (d % 5) / 2).toFixed(1), 'hours', 'hours asleep that night');
    w('Oxygen level', String(95 + (d % 4)), '%');
    w('Oxygen level (day average)', String(95 + (d % 4)), '%', 'average of 22 readings; lowest 92, highest 99');
    w('Steps', String(5000 + (d * 37) % 6000), 'steps');
    w('Flights climbed', String(d % 12), 'flights');
    w('Time in daylight', String(20 + (d % 60)), 'min');
    w('Wrist temperature change', ((d % 9) / 10).toFixed(1), '°F', 'While asleep, compared with your usual');
    for (const med of ['Metformin', 'Losartan']) snap.entries.push({ id: String(++id), person: 'rosa', kind: 'dose', at: t, day: dayOf(t), value: null, data: JSON.stringify({ med, t }) });
    snap.entries.push({ id: String(++id), person: 'rosa', kind: 'checkin', at: t, day: dayOf(t), value: 3, data: JSON.stringify({ day: dayOf(t), mood: 3, energy: 3, pain: 2, note: 'ok day' }) });
  }
  const path = `${dir}/y${years}.db`;
  const sql = bunSql(path);
  const raw = `${dir}/raw${years}.db`;
  const r = bunSql(raw);
  for (const ddl of [V2_DDL, LAB_REPORTS_DDL, YOU_DDL, NEW_TABLES_DDL, RECORD_CODES_DDL]) r.db.exec(ddl);
  for (const [t, cols] of Object.entries(ADD_COLUMNS)) for (const [c, type] of cols) try { r.db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`); } catch {}
  r.db.exec('CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, src_key TEXT, seq INTEGER, person TEXT, kind TEXT, at INTEGER, day TEXT, value REAL, data TEXT)');
  r.db.exec('PRAGMA foreign_keys = OFF; BEGIN');
  let skipped = 0;
  for (const [t, rows] of Object.entries(snap)) {
    const cols = (r.db.query(`SELECT name FROM pragma_table_info('${t}')`).all() as { name: string }[]).map((c) => c.name);
    for (const x of rows) {
      const use = cols.filter((c) => x[c] !== undefined);
      try {
        r.db.query(`INSERT INTO ${t} (${use.join()}) VALUES (${use.map(() => '?').join()})`).run(...(use.map((c) => (x[c] !== null && typeof x[c] === 'object' ? JSON.stringify(x[c]) : x[c])) as never[]));
      } catch {
        skipped++;
      }
    }
  }
  r.db.exec('COMMIT; VACUUM');
  const t0 = performance.now();
  const s = await syncKb(sql, snap, 'rosa', { sig: 's' });
  const ms = performance.now() - t0;
  const zero = new Float32Array(DIM).fill(0.1);
  await embedKb(sql, 'rosa', { model: 'm', dim: DIM, embedDocs: async (xs: string[]) => xs.map(() => zero), embedQuery: async () => zero } as never);
  sql.db.exec('VACUUM');
  const mb = (p: string) => (fs.statSync(p).size / 1048576).toFixed(1);
  console.log(`${String(years).padStart(2)} years: ${String(snap.vitals.length + snap.entries.length).padStart(6)} readings; records ${mb(raw)} MB${skipped ? ` (${skipped} rows skipped)` : ''}; graph + meaning numbers ${mb(path)} MB, ${s.graph.nodes.length} nodes, ${s.graph.passages.length} passages; full rebuild ${Math.round(ms)} ms`);
}
fs.rmSync(dir, { recursive: true, force: true });
