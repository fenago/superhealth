/**
 * Which result fulfils which lab order, and which visit fulfils a follow-up or referral, worked out in code
 * (repo/records.ts careOrders.closeCovered). Pure: no database, no imports, so the repo layer and tests can share it.
 *
 * Only clear evidence closes an order:
 * - a lab order: a result for the same test, or for a test in the same panel ("Lipid panel" ← "LDL cholesterol"),
 *   dated on or after the order;
 * - a follow-up: a visit with the doctor who asked for it, after the day it was asked for;
 * - a referral: a visit with the doctor it sends them to, on or after the day it was written.
 * A result from before the order never closes it (an old report imported today is not this order's result).
 */

/** Words that show a result belongs to an orderable test or panel. */
export const LAB_FAMILIES: Record<string, RegExp> = {
  a1c: /\ba1c\b|glycated|glycohemoglobin|hemoglobin a1/i,
  lipid: /cholesterol|\bldl\b|\bhdl\b|triglycer|lipid/i,
  cmp: /glucose|sodium|potassium|creatinine|\begfr\b|albumin|\balt\b|\bast\b|metabolic|calcium|bun\b|urea/i,
  cbc: /hemoglobin(?! a1)|hematocrit|platelet|white blood|\bwbc\b|\brbc\b|blood count|\bcbc\b/i,
  tsh: /\btsh\b|thyroid stimulating|thyrotropin|thyroid panel|\bt4\b/i,
  vitd: /vitamin d|25-?oh|calcidiol/i,
  b12: /\bb-?12\b|cobalamin/i,
  urine: /urinalysis|urine|\bua\b|microalbumin|\bacr\b/i,
  sti: /chlamydia|gonorr|syphilis|\bhiv\b|\brpr\b|trichomon|herpes|hepatitis/i,
  pregnancy: /\bhcg\b|pregnan/i,
  fit: /\bfit\b|occult blood|fecal immuno/i,
  psa: /\bpsa\b|prostate specific/i,
};
/** A test in one of these is only covered by a result in the same one ("urine albumin" is not the blood albumin). */
const ONLY_OWN = ['urine', 'sti', 'pregnancy', 'fit', 'psa', 'a1c'];

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The panels an order or a result name belongs to; a name in an only-own family keeps just that family. */
export function familiesOf(name: string): string[] {
  const all = Object.keys(LAB_FAMILIES).filter((k) => LAB_FAMILIES[k].test(name));
  const own = all.filter((k) => ONLY_OWN.includes(k));
  return own.length ? own : all;
}

/** Is this result (its printed name and app key) a result for this lab order's test? */
export function resultCoversOrder(orderWhat: string, resultName: string, testKey = ''): boolean {
  const w = plain(orderWhat);
  const names = [resultName, testKey.replace(/_/g, ' ')].map(plain).filter((x) => x.length > 2);
  if (!w) return false;
  const of = familiesOf(orderWhat);
  const rf = new Set([resultName, testKey].flatMap(familiesOf));
  // Both in known panels: the panels decide ("Hemoglobin A1c" is not the blood-count hemoglobin).
  if (of.length && rf.size) return of.some((f) => rf.has(f));
  return names.some((x) => w === x || (w.length > 2 && x.includes(w)) || (x.length > 3 && new RegExp(`\\b${x}\\b`).test(w)));
}

/** YYYY-MM-DD of a stored day or a time in ms. */
export const dayOf = (v: string | number | null | undefined): string => (typeof v === 'number' ? new Date(v).toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

export type OpenOrder = { id: string; kind: string; what: string; ordered_on: string | null; created_at: number; from_contact_id: string | null; to_contact_id: string | null };
export type ResultSeen = { id: string; name: string | null; test_key: string | null; observed_on: string | null; report_id: string | null; created_at: number };
export type VisitSeen = { id: string; contact_id: string | null; at: number; kind: string; state: string | null };

/** What fulfils an open order, or null. Pure: the caller saves `done` with this `done_ref` (null when no report). */
export function fulfilment(o: OpenOrder, results: ResultSeen[], visits: VisitSeen[], nowMs: number): { done_ref: string | null } | null {
  const since = o.ordered_on ? dayOf(o.ordered_on) : null;
  if (o.kind === 'lab') {
    const hit = results
      .filter((r) => (since ? !!r.observed_on && dayOf(r.observed_on) >= since : r.created_at > o.created_at))
      .filter((r) => resultCoversOrder(o.what, r.name ?? '', r.test_key ?? ''))
      .sort((a, b) => dayOf(a.observed_on).localeCompare(dayOf(b.observed_on)))[0];
    return hit ? { done_ref: hit.report_id ? `report:${hit.report_id}` : null } : null;
  }
  const who = o.kind === 'follow_up' ? o.from_contact_id : o.kind === 'referral' ? o.to_contact_id : null;
  if (!who || !since) return null;
  const happened = (v: VisitSeen) => (v.state ? v.state === 'done' : v.at < nowMs);
  const hit = visits
    .filter((v) => v.contact_id === who && (v.kind === 'visit' || v.kind === 'telehealth') && happened(v))
    .filter((v) => (o.kind === 'follow_up' ? dayOf(v.at) > since : dayOf(v.at) >= since))
    .sort((a, b) => a.at - b.at)[0];
  return hit ? { done_ref: `event:${hit.id}` } : null;
}
