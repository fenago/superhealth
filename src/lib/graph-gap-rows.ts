/**
 * Pure mappings used to move personal data out of kv lists and side tables into the records the graph is
 * built from (docs/architecture/graph-coverage.md G2, G17, T3). No app imports: scripts/graph-gaps-meds-selftest.ts
 * runs them with bun.
 */

export const DAY = 86_400_000;

/** A local calendar day, YYYY-MM-DD. */
export const ymdLocal = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Local midnight of a YYYY-MM-DD day (NaN when it isn't one). */
export const dayStart = (ymd: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN;
};

/* ---------------- G2: refill countdowns ↔ prescriptions ---------------- */

/** A refill countdown as the screens show it. `id` is the prescriptions row (or the web list's own id). */
export type Refill = { id: string; name: string; count: number; perDay: number; filled: number; runsOut: number; reminderId?: string; medicationId?: string | null };
/** What the old kv list (hsl-refills) held, and what a screen adds. */
export type RefillInput = { id?: string; name: string; count: number; perDay: number; filled: number; reminderId?: string };

/** Whole days the fill lasts: pills ÷ pills a day, at least 1. */
export const daysSupply = (count: number, perDay: number) => Math.max(1, Math.floor(count / Math.max(perDay, 0.01)));
/** When a fill runs out (ms): the fill day plus the days it lasts. */
export const refillRunsOut = (r: { count: number; perDay: number; filled: number; runsOut?: number }) => r.runsOut ?? r.filled + daysSupply(r.count, r.perDay) * DAY;
/** Days until it runs out (0 or less: out). */
export const refillDaysLeft = (r: { count: number; perDay: number; filled: number; runsOut?: number }, now = Date.now()) => Math.ceil((refillRunsOut(r) - now) / DAY);

/** The prescriptions columns a refill countdown fills. */
export function refillToRx(r: RefillInput): { drug_text: string; quantity: string; days_supply: number; last_filled_on: string; next_fill_on: string } | null {
  const name = String(r.name ?? '').trim();
  const count = Number(r.count);
  const perDay = Number(r.perDay);
  if (!name || !(count > 0) || !(perDay > 0)) return null;
  const filled = Number.isFinite(Number(r.filled)) ? Number(r.filled) : Date.now();
  const days = daysSupply(count, perDay);
  const start = dayStart(ymdLocal(filled));
  return { drug_text: name.slice(0, 200), quantity: String(count), days_supply: days, last_filled_on: ymdLocal(filled), next_fill_on: ymdLocal(start + days * DAY + DAY / 2) };
}

type RxRow = { id: string; drug_text?: string | null; quantity?: string | null; days_supply?: number | null; last_filled_on?: string | null; next_fill_on?: string | null; medication_id?: string | null };

/** A prescriptions row back into a countdown; null when it lacks a fill day, a supply or a count. */
export function rxToRefill(row: RxRow, name?: string | null, reminderId?: string): Refill | null {
  const count = parseFloat(String(row.quantity ?? ''));
  const days = Number(row.days_supply);
  const filled = dayStart(row.last_filled_on);
  const label = String(row.drug_text || name || '').trim();
  if (!label || !(count > 0) || !(days > 0) || !Number.isFinite(filled)) return null;
  // Pills a day to the nearest half (the screen's choices); the run-out day comes from the row itself.
  const perDay = Math.max(0.5, Math.round((count / days) * 2) / 2);
  const next = dayStart(row.next_fill_on);
  return { id: row.id, name: label, count, perDay, filled, runsOut: Number.isFinite(next) ? next : filled + days * DAY, reminderId, medicationId: row.medication_id ?? null };
}

/** True when a prescriptions row already holds this old list item (same medicine name, count and fill day). */
export function sameRefill(row: RxRow, r: RefillInput): boolean {
  const rx = refillToRx(r);
  return !!rx && String(row.drug_text ?? '').trim().toLowerCase() === rx.drug_text.toLowerCase() && String(row.quantity ?? '') === rx.quantity && row.last_filled_on === rx.last_filled_on;
}

/* ---------------- G17: camera pulse history from vitals ---------------- */

type VitalLike = { name: string; value_text: string; value_num?: number | null; measured_at?: number | null; measured_on?: string | null; created_at: number; source_detail?: string | null };

/** The camera pulse checks among a person's vitals, oldest first (the last 60), as the screen lists them. */
export function pulseHistory<V extends VitalLike>(rows: V[]): { t: number; bpm: number; row: V }[] {
  return rows
    .filter((v) => v.name === 'Heart rate' && v.source_detail === 'camera')
    .map((v) => ({ t: Number(v.measured_at ?? (Number.isFinite(dayStart(v.measured_on)) ? dayStart(v.measured_on) : v.created_at)), bpm: Math.round(Number(v.value_num ?? parseFloat(v.value_text))), row: v }))
    .filter((h) => h.bpm > 0 && Number.isFinite(h.t))
    .sort((a, b) => a.t - b.t)
    .slice(-60);
}

/* ---------------- T3: skin spots → symptoms, receipt snaps → what was paid ---------------- */

export type SpotData = { name?: string; kind?: string; area?: string; side?: string };

/** A tracked skin spot as a conditions row (category symptom), found again by its code. */
export function spotCondition(snapId: string, d: SpotData, createdAt: number): { code: string; label: string; category: 'symptom'; since: string; note: string } {
  const kind = ['wound', 'mole', 'rash'].includes(String(d.kind)) ? String(d.kind) : 'spot';
  const area = d.area && d.area !== 'other' ? String(d.area) : '';
  const side = area && (d.side === 'left' || d.side === 'right') ? `${d.side} ` : area && d.side === 'both' ? 'both sides, ' : '';
  const where = area ? ` on the ${side}${area}` : '';
  const name = String(d.name ?? '').trim();
  const label = `Skin ${kind}${where}${name && name.toLowerCase() !== kind ? `: ${name}` : ''}`.slice(0, 200);
  return { code: spotCode(snapId), label, category: 'symptom', since: ymdLocal(createdAt), note: 'Tracked with photos in the skin tool' };
}
export const spotCode = (snapId: string) => `skin:${snapId}`;

export type PriceSnapData = { at?: number; drug?: string; strength?: string; qty?: number; paid?: number | null };

/** What the person paid at the counter (a receipt snap) as a med_prices row; null without a medicine or a price. */
export function priceSnapRow(snapId: string, d: PriceSnapData, createdAt: number): { id: string; medName: string; seller: string; kind: 'other'; price_cents: number; quantity_text: string | null; checked_at: number } | null {
  const medName = [d.drug, d.strength].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ');
  const paid = Number(d.paid);
  if (!String(d.drug ?? '').trim() || !(paid > 0)) return null;
  return { id: priceSnapId(snapId), medName, seller: 'Paid at the counter (receipt)', kind: 'other', price_cents: Math.round(paid * 100), quantity_text: Number(d.qty) > 0 ? `${Number(d.qty)}` : null, checked_at: Number(d.at) || createdAt };
}
export const priceSnapId = (snapId: string) => `snap-${snapId}`;
