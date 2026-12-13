/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Saved lab results over time (the "Your lab results" screen, the history of one test, and the AI's
 * profile). Rows live in lab_results (v2 schema + ensureLabSchema columns), one per test per date;
 * each imported report has a lab_reports row that links its source files in documents.
 *
 * - Tests the app understands (engine.js LAB_IDS, ranges.ts) are stored under the app's id and unit
 *   ("ldl", mg/dL), so the health form, engine.plan's p.lab and the hubs pick up the newest value.
 * - Every other test is stored as printed, under "x:<name>".
 * - Same test + same date = the same result: saving it again updates the row instead of adding one.
 * Phones only (on web there is no database): reads return [] and saves throw.
 */
import { RANGES, type RangeKey } from '@/data/ranges';
import { dbAvailable } from '@/lib/db';
import { cleanRow, type ReviewMeta, type ReviewRow } from '@/lib/lab-import';
import { careContacts, documents, labReports, labResults, transaction, type DocumentRow, type LabResultRow } from '@/lib/repo';
import { db, uuid } from '@/lib/repo/base';

export type Source = { uri: string; name?: string; mime?: string | null; kind: 'photo' | 'pdf' | 'docx'; text?: string };

type FS = typeof import('expo-file-system');
const fs = (): FS | null => {
  if (!dbAvailable) return null;
  try {
    return require('expo-file-system') as FS;
  } catch {
    return null;
  }
};

/** Copy one source file into the app's private folder and add its documents row. Never throws. */
async function keepFile(personId: string, src: Source, label: string): Promise<DocumentRow | null> {
  const F = fs();
  if (!F) return null;
  try {
    const dir = new F.Directory(F.Paths.document, 'health');
    dir.create({ intermediates: true, idempotent: true });
    const fromName = (src.name ?? src.uri.split('?')[0]).toLowerCase();
    const ext = src.kind === 'pdf' ? 'pdf' : src.kind === 'docx' ? 'docx' : (fromName.match(/\.(jpe?g|png|heic|webp)$/)?.[1] ?? 'jpg');
    const name = `${uuid()}.${ext}`;
    await new F.File(src.uri).copy(new F.File(dir, name));
    const mime =
      ext === 'pdf'
        ? 'application/pdf'
        : ext === 'docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : ext === 'png'
            ? 'image/png'
            : ext === 'heic'
              ? 'image/heic'
              : ext === 'webp'
                ? 'image/webp'
                : 'image/jpeg';
    return await documents.add(personId, {
      kind: 'lab_report',
      file_path: name,
      mime,
      // Documents keep their text (on this phone) so a report can be searched and re-read later.
      extracted_text: (src.text ? src.text.slice(0, 20000) : label.slice(0, 200)) || null,
      keep_file: 1,
      source: src.kind === 'photo' ? 'photo' : 'other',
      source_ref: null,
    });
  } catch (e) {
    console.warn('lab report file not kept', e);
    return null;
  }
}

export type SaveResult = { added: number; updated: number; reportId: string; keys: string[] };

/** Save a reviewed report: its files, a lab_reports row and one lab_results row per test (deduped by test + date). */
export async function saveLabReport(personId: string, meta: ReviewMeta & { collected: string }, rows: ReviewRow[], sources: Source[]): Promise<SaveResult> {
  const clean = rows.map(cleanRow).filter((r) => r.name && r.value_text);
  const label = [meta.lab, meta.collected].filter(Boolean).join(' · ');
  const docs: DocumentRow[] = [];
  for (const s of sources) {
    const d = await keepFile(personId, s, label);
    if (d) docs.push(d);
  }
  const kind = sources[0]?.kind ?? 'photo';
  const source: 'photo' | 'other' = kind === 'photo' ? 'photo' : 'other';
  let added = 0;
  let updated = 0;
  let reportId = '';
  await transaction(async () => {
    const rep = await labReports.add(personId, {
      collected_on: meta.collected,
      lab_name: meta.lab.trim() || null,
      ordering_doctor: meta.doctor.trim() || null,
      file_kind: kind,
      document_ids: JSON.stringify(docs.map((d) => d.id)),
      result_count: clean.length,
      source,
      source_ref: null,
    });
    reportId = rep.id;
    for (const r of clean) {
      const row = { ...r, observed_on: meta.collected, report_id: rep.id, status: 'confirmed' as const, source, source_ref: `report:${rep.id}` };
      const hit = await db().getFirstAsync<{ id: string }>(
        `SELECT id FROM lab_results WHERE person_id = ? AND test_key = ? AND observed_on = ? AND deleted_at IS NULL AND status != 'rejected' LIMIT 1`,
        personId,
        r.test_key,
        meta.collected,
      );
      if (hit) {
        await labResults.update(hit.id, row);
        updated++;
      } else {
        await labResults.add(personId, row);
        added++;
      }
    }
  });
  // The ordering doctor and the lab go to the "I noticed" inbox, never straight into the care team.
  if (meta.doctor.trim())
    await careContacts.suggest(personId, { kind: 'doctor', name: meta.doctor.trim().slice(0, 120), source, source_ref: `report:${reportId}` }).catch(() => null);
  if (meta.lab.trim())
    await careContacts.suggest(personId, { kind: 'lab', name: meta.lab.trim().slice(0, 120), source, source_ref: `report:${reportId}` }).catch(() => null);
  try {
    (require('@/lib/ai-profile') as typeof import('@/lib/ai-profile')).forgetProfileBlock();
  } catch {}
  return { added, updated, reportId, keys: [...new Set(clean.map((r) => r.test_key))] };
}

/* ------------------------------- reading back ------------------------------- */

export type LabPoint = { id: string; date: string | null; value: number | null; text: string; unit: string | null; low: number | null; high: number | null; refText: string | null; flag: string | null; printed: string | null; reportId: string | null; source: string };
export type LabSeries = {
  key: string;
  name: string;
  panel: string | null;
  /** Oldest first. */
  points: LabPoint[];
  latest: LabPoint;
};

const point = (r: LabResultRow): LabPoint => ({
  id: r.id,
  date: r.observed_on,
  value: r.value,
  text: r.value_text ?? (r.value != null ? String(r.value) : ''),
  unit: r.unit,
  low: r.ref_low,
  high: r.ref_high,
  refText: r.ref_text ?? null,
  flag: r.flag ?? null,
  printed: r.printed ?? null,
  reportId: r.report_id ?? null,
  source: r.source,
});

/** Every confirmed result for a person, one series per test, newest test activity first. */
export async function loadLabSeries(personId: string): Promise<LabSeries[]> {
  if (!dbAvailable) return [];
  const rows = await labResults.list(personId);
  const by = new Map<string, LabResultRow[]>();
  for (const r of rows) by.set(r.test_key, [...(by.get(r.test_key) ?? []), r]);
  const out: LabSeries[] = [];
  for (const [key, rs] of by) {
    const sorted = [...rs].sort((a, b) => (a.observed_on ?? '').localeCompare(b.observed_on ?? '') || a.created_at - b.created_at);
    const pts = sorted.map(point);
    const last = sorted[sorted.length - 1];
    const named = [...sorted].reverse().find((r) => r.name);
    const panel = [...sorted].reverse().find((r) => r.panel)?.panel ?? null;
    out.push({ key, name: named?.name ?? '', panel, points: pts, latest: point(last) });
  }
  return out.sort((a, b) => (b.latest.date ?? '').localeCompare(a.latest.date ?? '') || a.name.localeCompare(b.name));
}

export async function loadReport(id: string) {
  if (!dbAvailable) return null;
  const rep = await labReports.get(id);
  if (!rep) return null;
  let ids: string[] = [];
  try {
    ids = JSON.parse(rep.document_ids ?? '[]');
  } catch {}
  const docs = (await Promise.all(ids.map((d) => documents.get(d)))).filter((d): d is DocumentRow => !!d && !d.deleted_at);
  return { report: rep, docs };
}

/** A file:// URI for a kept document (photo, PDF or Word file), or null if it is gone. */
export function documentUri(row: { file_path: string }): string | null {
  const F = fs();
  if (!F || !row.file_path) return null;
  try {
    const f = new F.File(F.Paths.document, 'health', row.file_path);
    return f.exists ? f.uri : null;
  } catch {
    return null;
  }
}

/* ---------------------------------- trends ---------------------------------- */

/** The usual range to draw for a result: the one printed on the report, else the app's checked table. */
export function usualRange(key: string, p: LabPoint): [number, number] | null {
  const table = key in RANGES ? RANGES[key as RangeKey].usual : null;
  if (p.low != null && p.high != null && p.high > p.low) return [p.low, p.high];
  if (p.low == null && p.high != null && p.high > 0 && (p.value == null || p.value >= 0)) return table ?? [0, p.high];
  if (p.low != null && p.high == null) return table;
  return table;
}

export type Trend = { dir: 'up' | 'down' | 'steady'; first: LabPoint; last: LabPoint; count: number };

/** Direction from the first to the newest dated number. Needs 2+ dates. Within 5% counts as steady. */
export function trendOf(s: LabSeries): Trend | null {
  const pts = s.points.filter((p) => p.value != null && p.date);
  const dates = new Set(pts.map((p) => p.date));
  if (dates.size < 2) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const a = first.value!;
  const b = last.value!;
  const base = Math.max(Math.abs(a), 1e-9);
  const dir = Math.abs(b - a) / base < 0.05 ? 'steady' : b > a ? 'up' : 'down';
  return { dir, first, last, count: pts.length };
}

/** Where a value sits against a range, in "usual range" words only. */
export const positionWord = (v: number, r: [number, number]) => (v < r[0] ? 'below' : v > r[1] ? 'above' : 'in');

/**
 * Short lines for the AI's profile block: every test's newest value with its date and printed
 * range, and the direction for tests with 2+ dates. Capped so a small on-phone model isn't flooded.
 */
export async function labProfileLines(personId: string, max = 30): Promise<string[]> {
  const series = await loadLabSeries(personId).catch(() => []);
  return series.slice(0, max).map((s) => {
    const p = s.latest;
    const name = s.name || s.key;
    const range = p.refText ? `, usual range on report ${p.refText}` : '';
    const flag = p.flag ? `, flagged ${p.flag}` : '';
    const tr = trendOf(s);
    const trend = tr ? `; ${tr.dir === 'steady' ? 'steady' : tr.dir === 'up' ? 'rising' : 'falling'} since ${tr.first.date} (was ${tr.first.text})` : '';
    return `${name} ${p.text}${p.unit ? ` ${p.unit}` : ''} on ${p.date ?? 'unknown date'}${range}${flag}${trend}`;
  });
}
