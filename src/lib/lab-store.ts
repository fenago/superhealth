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
import { catalogRange, matchTest, sameUnit, testById, type LabTest } from '@/data/lab-catalog';
import { RANGES, type RangeKey } from '@/data/ranges';
import { dbAvailable } from '@/lib/db';
import { bloodTypeOf, cleanRow, previousRow, type ReportProvider, type ReviewMeta, type ReviewRow } from '@/lib/lab-import';
import { careContacts, careOrders, documents, facts, labReports, labResults, people, transaction, writeProvenance, type CareContactRow, type DocumentRow, type LabReportRow, type LabResultRow } from '@/lib/repo';
import { labKeyOrSlug } from '@/lib/lab-name';
import { resultMeta } from '@/lib/lab-interpret';
import { isSensitiveName } from '@/lib/sensitive';
import { db, uuid } from '@/lib/repo/base';
import { normOrg, roleFromText } from '@/lib/care-team';
import { doctorName, sameDoctor } from '@/lib/found-plan';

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
      source_detail: src.kind === 'photo' ? null : src.kind,
      source_ref: null,
      subkind: src.kind === 'pdf' ? 'pdf' : 'lab_report',
      origin: src.kind === 'photo' ? 'camera' : 'files',
      title: (src.name ?? label).slice(0, 160) || null,
      extract_state: 'done',
    });
  } catch (e) {
    console.warn('lab report file not kept', e);
    return null;
  }
}

export type SaveResult = { added: number; updated: number; previous: number; reportId: string; keys: string[]; doctor: 'added' | 'updated' | 'suggested' | null; bloodType: string | null };

/** What the person chose on the review screen. Patient details are saved only when switched on. */
export type SaveChoices = {
  /** Add or update the ordering doctor in the care team (off: only suggest it in "I noticed"). */
  addDoctor?: boolean;
  /** Patient details printed on the report → the profile, each only if switched on. */
  dob?: boolean;
  zip?: boolean;
  phone?: boolean;
  /** A result the person typed from a drugstore home test (tools/home-tests.tsx): source 'typed' + source_detail 'home_test', no files, no lab contact. */
  homeTest?: boolean;
};

const PREV_REF = 'prev:report:';

/**
 * The ordering doctor → care team (care_contacts), through the repo only. Matches an existing
 * doctor by NPI, else by name; fills in what is missing and never overwrites what the person typed.
 */
async function saveDoctor(personId: string, p: ReportProvider, add: boolean, source: 'photo' | 'other' | 'typed', ref: string): Promise<SaveResult['doctor']> {
  // "PATEL, ANITA" or "A PATEL" as printed: a readable name, matched to the doctor already saved (found-plan.ts).
  const name = (doctorName(p.name) || p.name.trim()).slice(0, 120);
  if (!name) return null;
  // The practice goes in its own columns (care team), not in notes.
  const practice = p.practice.trim().slice(0, 160) || null;
  const fields = { npi: p.npi.trim() || null, phone: p.phone.trim() || null, address: p.address.trim() || null };
  const team = { practice, organization: practice ? normOrg(practice) : null, role: roleFromText(p.practice) ?? ('other' as const), related_ref: ref };
  if (!add) {
    const r = await careContacts.suggest(personId, { kind: 'doctor', name, ...fields, ...team, source, source_ref: ref }).catch(() => null);
    return r ? 'suggested' : null;
  }
  const hit = await db().getFirstAsync<CareContactRow>(
    `SELECT * FROM care_contacts WHERE person_id = ? AND deleted_at IS NULL AND kind = 'doctor' AND ((? IS NOT NULL AND npi = ?) OR lower(trim(name)) = ?) ORDER BY (npi = ?) DESC LIMIT 1`,
    personId,
    fields.npi,
    fields.npi,
    name.toLowerCase(),
    fields.npi ?? '',
  );
  const same =
    hit ??
    (await db()
      .getAllAsync<CareContactRow>(`SELECT * FROM care_contacts WHERE person_id = ? AND deleted_at IS NULL AND kind = 'doctor'`, personId)
      .then((rs) => rs.find((r) => sameDoctor(r.name, name)) ?? null)
      .catch(() => null));
  if (same) {
    const hit = same;
    const patch: Partial<CareContactRow> = {};
    if (!hit.npi && fields.npi) patch.npi = fields.npi;
    if (!hit.phone && fields.phone) patch.phone = fields.phone;
    if (!hit.address && fields.address) patch.address = fields.address;
    if (!hit.practice && team.practice) patch.practice = team.practice;
    if (!hit.organization && team.organization) patch.organization = team.organization;
    if (!hit.role || hit.role === 'other') if (team.role !== 'other') patch.role = team.role;
    if (Object.keys(patch).length) await careContacts.update(hit.id, patch);
    if (hit.status !== 'confirmed') await careContacts.confirm(hit.id);
    return 'updated';
  }
  await careContacts.add(personId, { kind: 'doctor', name, ...fields, ...team, status: 'confirmed', source, source_ref: ref });
  return 'added';
}

/** "1 Main St, Tampa, FL, 33607" → { zip: "33607", state: "FL" }. */
export function zipState(address: string): { zip: string | null; state: string | null } {
  const m = /\b([A-Z]{2}),?\s+(\d{5})(?:-\d{4})?\b/.exec(address);
  return { zip: m?.[2] ?? /\b(\d{5})(?:-\d{4})?\s*$/.exec(address)?.[1] ?? null, state: m?.[1] ?? null };
}

/**
 * Save a reviewed report: its files, a lab_reports row with every printed field, one lab_results row
 * per test (deduped by test + date), and each previous result printed on it as its own dated row
 * (source 'other', source_ref 'prev:report:<id>'; skipped when that date already has a result, and
 * replaced when the real report for that date is added later).
 */
export async function saveLabReport(
  personId: string,
  meta: ReviewMeta & { collected: string },
  rows: ReviewRow[],
  sources: Source[],
  choices: SaveChoices = {},
): Promise<SaveResult> {
  const ready = rows.filter((r) => r.name.trim() && r.value.trim());
  const clean = ready.map(cleanRow);
  const d = meta.details ?? {};
  const label = [meta.lab, meta.collected].filter(Boolean).join(' · ');
  const docs: DocumentRow[] = [];
  for (const s of sources) {
    const doc = await keepFile(personId, s, label);
    if (doc) docs.push(doc);
  }
  const kind = sources[0]?.kind ?? 'photo';
  const home = !!choices.homeTest;
  const source: 'photo' | 'other' | 'typed' = home ? 'typed' : kind === 'photo' ? 'photo' : 'other';
  const sourceDetail = home ? 'home_test' : kind === 'photo' ? null : kind;
  const t = (v: string | undefined, n = 200) => (v?.trim() ? v.trim().slice(0, n) : null);
  const prov = d.provider;
  let added = 0;
  let updated = 0;
  let previous = 0;
  let reportId = '';
  const specimen = t(d.specimenId, 60);
  const company = t(d.labCompany, 80) ?? (meta.lab.trim() || null);
  const reportStatus = d.status ?? null;
  let reused: LabReportRow | null = null;
  const superseded: string[] = [];
  await transaction(async () => {
    // The same report imported twice (a photo, then the PDF): match on lab + specimen ID, then link
    // the new files to the first report instead of making a second one.
    reused = specimen
      ? await db().getFirstAsync<LabReportRow>(
          'SELECT * FROM lab_reports WHERE person_id = ? AND specimen_id = ? AND lower(COALESCE(lab_company, lab_name, \'\')) = lower(?) AND deleted_at IS NULL ORDER BY created_at LIMIT 1',
          personId,
          specimen,
          company ?? '',
        )
      : null;
    if (reused) {
      let ids: string[] = [];
      try {
        ids = JSON.parse(reused.document_ids ?? '[]');
      } catch {}
      await labReports.update(
        reused.id,
        {
          document_ids: JSON.stringify([...new Set([...ids, ...docs.map((x) => x.id)])]),
          result_count: Math.max(reused.result_count, clean.length),
          report_status: reportStatus ?? reused.report_status ?? null,
          reported_at: t(d.reportedAt, 40) ?? reused.reported_at ?? null,
        },
        'import',
      );
    }
    const rep = reused ?? await labReports.add(personId, {
      collected_on: meta.collected,
      lab_name: meta.lab.trim() || null,
      ordering_doctor: meta.doctor.trim() || null,
      file_kind: home ? null : kind,
      document_ids: JSON.stringify(docs.map((x) => x.id)),
      result_count: clean.length,
      lab_company: t(d.labCompany, 80) ?? (meta.lab.trim() || null),
      specimen_id: t(d.specimenId, 60),
      control_id: t(d.controlId, 60),
      alt_control_id: t(d.altControlId, 60),
      account_number: t(d.accountNumber, 60),
      lab_patient_id: t(d.labPatientId, 60),
      collected_at: t(d.collectedAt, 40),
      received_at: t(d.receivedAt, 40),
      entered_at: t(d.enteredAt, 40),
      reported_at: t(d.reportedAt, 40),
      fasting: t(d.fasting, 40),
      ordered_items: d.orderedItems?.length ? JSON.stringify(d.orderedItems.slice(0, 60)) : null,
      report_status: d.status ?? null,
      performing_labs: d.performingLabs?.length ? JSON.stringify(d.performingLabs.slice(0, 10)) : null,
      report_format: t(d.format, 20),
      seller: t(d.seller, 60),
      order_number: t(d.orderNumber, 60),
      comments: t(d.comments, 300),
      ordering_provider_name: t(prov?.name, 120) ?? (meta.doctor.trim() || null),
      ordering_provider_practice: t(prov?.practice, 160),
      ordering_provider_address: t(prov?.address, 240),
      ordering_provider_phone: t(prov?.phone, 40),
      ordering_provider_npi: t(prov?.npi, 20),
      source_pages: d.sourcePages ?? (sources.length > 1 ? sources.length : null),
      source,
      source_detail: sourceDetail,
      source_ref: null,
    });
    reportId = rep.id;
    // Every source file of the report, in provenance (deleting a document then finds its report).
    for (const doc of docs)
      await writeProvenance({ personId, table: 'lab_reports', entityId: rep.id, documentId: doc.id, sourceRef: `doc:${doc.id}`, source, status: 'confirmed', extractor: 'parser' });
    const existing = (key: string, date: string) =>
      db().getFirstAsync<{ id: string; value_text: string | null; result_status: string | null }>(
        `SELECT id, value_text, result_status FROM lab_results WHERE person_id = ? AND test_key = ? AND observed_on = ? AND deleted_at IS NULL AND status != 'rejected'
           AND id NOT IN (SELECT supersedes_id FROM lab_results WHERE supersedes_id IS NOT NULL) LIMIT 1`,
        personId,
        key,
        date,
      );
    const corrected = reportStatus === 'corrected' || (reportStatus as string | null) === 'amended';
    for (const r of clean) {
      const m = resultMeta(r, testById(r.catalog_id), reportStatus);
      const { reader_sensitive, ...rest } = r;
      const row = {
        ...rest,
        value: r.value ?? m.comparedValue,
        observed_on: meta.collected,
        report_id: rep.id,
        result_type: m.result_type,
        interpretation: m.interpretation,
        comparator: m.comparator,
        ref_source: m.ref_source,
        result_status: m.result_status,
        sensitive: reader_sensitive ? 1 : m.sensitive,
        status: 'confirmed' as const,
        source,
        ...(home ? { source_detail: 'home_test' } : {}),
        source_ref: `report:${rep.id}`,
      };
      // The same test on the same date is the same result: a real report also replaces a "previous" copy,
      // and a re-import fills a result that was pending. A corrected report with a different value keeps
      // the old row (hidden from trends) and adds the new one pointing at it.
      const hit = await existing(r.test_key, meta.collected);
      if (hit && corrected && hit.result_status !== 'pending' && (hit.value_text ?? '') !== r.value_text) {
        await labResults.add(personId, { ...row, supersedes_id: hit.id });
        superseded.push(hit.id);
        added++;
      } else if (hit) {
        await labResults.update(hit.id, row, 'import');
        updated++;
      } else {
        await labResults.add(personId, row);
        added++;
      }
    }
    if (!reused && clean.some((r) => r.reader_sensitive || testById(r.catalog_id)?.sensitive || isSensitiveName(r.name))) await labReports.update(rep.id, { sensitive: 1 }, 'import');
    for (const r of ready) {
      const p = previousRow(r);
      if (!p || p.date >= meta.collected) continue;
      const { reader_sensitive, ...c } = cleanRow(p.row);
      if (!c.value_text || (await existing(c.test_key, p.date))) continue;
      await labResults.add(personId, { ...c, ...(reader_sensitive ? { sensitive: 1 } : {}), observed_on: p.date, report_id: rep.id, status: 'confirmed', source: 'other', source_ref: `${PREV_REF}${rep.id}` });
      previous++;
    }
  });
  const ref = `report:${reportId}`;
  // The ordering doctor: added to (or updated in) the care team when the person left that on, else only suggested.
  let doctor: SaveResult['doctor'] = null;
  const docInfo: ReportProvider = prov?.name ? prov : { name: meta.doctor, practice: '', address: '', phone: '', npi: '' };
  if (docInfo.name.trim()) doctor = await saveDoctor(personId, docInfo, !!choices.addDoctor, source, ref).catch(() => null);
  const lab0 = d.performingLabs?.[0];
  if (meta.lab.trim() && !home)
    await careContacts
      .suggest(personId, { kind: 'lab', name: meta.lab.trim().slice(0, 120), address: lab0?.address || null, phone: lab0?.phone || null, source, source_ref: ref })
      .catch(() => null);
  // Blood type goes to the "I noticed" inbox for a yes (noticed.ts proposeBloodType; a yes fills the
  // profile field). The person started this import, so it is not gated by "Learn about me".
  const bloodType = bloodTypeOf(ready);
  if (bloodType) {
    const { proposeBloodType } = require('@/lib/noticed') as typeof import('@/lib/noticed');
    await proposeBloodType(personId, bloodType, { source, source_ref: ref, personInitiated: true }).catch(() => []);
  }
  // A lab-day plan (lab-plan.ts) with one of these tests is done, linked to this report; first, so its planned draw is marked done with it.
  await import('@/lib/lab-plan').then((m) => m.closeLabDayOrders(personId, reportId, clean.map((r) => r.name))).catch(() => 0);
  // Then other open orders their results now cover (the doctor → labs loop): only a result dated on or after the order.
  await careOrders.closeCovered(personId).catch(() => 0);
  // Patient details: only what the person switched on.
  const pt = meta.patient ?? {};
  const personPatch: { birth_year?: number; zip?: string; us_state?: string } = {};
  if (choices.dob && pt.dob) {
    const y = +pt.dob.slice(0, 4);
    if (y > 1900 && y <= new Date().getFullYear()) personPatch.birth_year = y;
  }
  if (choices.zip && pt.address) {
    const z = zipState(pt.address);
    if (z.zip) personPatch.zip = z.zip;
    if (z.state) personPatch.us_state = z.state;
  }
  if (Object.keys(personPatch).length) await people.update(personId, personPatch).catch(() => {});
  if (choices.phone && pt.phone?.trim())
    await facts.add(personId, { kind: 'other', text: `Phone number: ${pt.phone.trim().slice(0, 30)}`, promise: null, expires_at: null, status: 'confirmed', source, source_ref: ref }).catch(() => null);
  try {
    (require('@/lib/ai-profile') as typeof import('@/lib/ai-profile')).forgetProfileBlock();
  } catch {}
  return { added, updated, previous, reportId, keys: [...new Set(clean.map((r) => r.test_key))], doctor, bloodType };
}

/** True for a result copied from the "previous result" column of a newer report. */
export const isPreviousCopy = (sourceRef: string | null | undefined) => !!sourceRef?.startsWith(PREV_REF);

/* ------------------------------- reading back ------------------------------- */

export type LabPoint = {
  id: string;
  date: string | null;
  value: number | null;
  text: string;
  unit: string | null;
  low: number | null;
  high: number | null;
  refText: string | null;
  flag: string | null;
  printed: string | null;
  reportId: string | null;
  source: string;
  /** The lab's interpretive note, the previous interval ("*"), calculated, and a copy from a newer report's "previous" column. */
  note: string | null;
  prevRef: string | null;
  calculated: boolean;
  previousCopy: boolean;
  catalogId: string | null;
};
export type LabSeries = {
  key: string;
  name: string;
  panel: string | null;
  /** Oldest first. */
  points: LabPoint[];
  latest: LabPoint;
  /** The catalog test (data/lab-catalog.ts), when known: category, plain words, fallback range. */
  test: LabTest | null;
  /** HIV, STD, pregnancy, drug screen (catalog), or marked sensitive: left out of sharing, the
   * emergency card and cloud AI unless the person chooses. */
  sensitive: boolean;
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
  note: r.lab_note ?? null,
  prevRef: r.prev_ref_text ?? null,
  calculated: !!r.calculated,
  previousCopy: isPreviousCopy(r.source_ref),
  catalogId: r.catalog_id ?? null,
});

/** Every confirmed result for a person, one series per test, newest test activity first. */
export async function loadLabSeries(personId: string): Promise<LabSeries[]> {
  if (!dbAvailable) return [];
  const all = await labResults.list(personId);
  // A corrected result replaces the one it supersedes; the old row stays (history) but not in trends.
  const gone = new Set(all.map((r) => r.supersedes_id).filter(Boolean));
  const rows = all.filter((r) => !gone.has(r.id));
  const by = new Map<string, LabResultRow[]>();
  // Earlier builds filed a typed result under the words typed ("LDL"): read it with the rest of that test.
  const keyOf = (r: LabResultRow) => (/[A-Z]/.test(r.test_key) ? labKeyOrSlug(r.test_key) : r.test_key);
  for (const r of rows) by.set(keyOf(r), [...(by.get(keyOf(r)) ?? []), r]);
  const out: LabSeries[] = [];
  for (const [key, rs] of by) {
    const sorted = [...rs].sort((a, b) => (a.observed_on ?? '').localeCompare(b.observed_on ?? '') || a.created_at - b.created_at);
    const pts = sorted.map(point);
    const last = sorted[sorted.length - 1];
    const named = [...sorted].reverse().find((r) => r.name);
    const panel = [...sorted].reverse().find((r) => r.panel)?.panel ?? null;
    const catId = [...sorted].reverse().find((r) => r.catalog_id)?.catalog_id;
    const test = testById(catId) ?? (named?.name ? matchTest(named.name, { panel: panel ?? '' }) : null);
    const sensitive = !!test?.sensitive || sorted.some((r) => r.sensitive === 1) || isSensitiveName(named?.name) || isSensitiveName(key);
    out.push({ key, name: named?.name ?? '', panel, points: pts, latest: point(last), test, sensitive });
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

/**
 * The usual range to draw for a result: the one printed on the report, else the app's checked table,
 * else the catalog's typical range (only when the units are the same, and not for sex-specific ranges).
 */
export function usualRange(key: string, p: LabPoint): [number, number] | null {
  let table: [number, number] | null = key in RANGES ? RANGES[key as RangeKey].usual : null;
  if (!table && p.low == null && p.high == null) {
    const t = testById(p.catalogId);
    const r = t && sameUnit(p.unit, t.unit) ? catalogRange(t) : null;
    if (r && (r.low != null || r.high != null)) table = [r.low ?? 0, r.high ?? Math.max((r.low ?? 0) * 2, 1)];
  }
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
  // Sensitive results (HIV, STD, pregnancy, drug screen) stay private: never in the AI's profile.
  const series = (await loadLabSeries(personId).catch(() => [])).filter((s) => !s.sensitive);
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
