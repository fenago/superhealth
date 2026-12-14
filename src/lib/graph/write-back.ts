/**
 * Skills write back to the graph (docs/v2-plan.md Phase 3): what a skill finds becomes points the super
 * brain can use later. A price found for one of the person's medicines becomes a dated price point
 * (med_prices) linked to that medicine, so "how can I pay less for metformin?" answers from it.
 */
import { useEffect } from 'react';

import { dbAvailable } from '@/lib/db';
import { activeId } from '@/lib/people';
import { medications, medPrices } from '@/lib/repo';

export type FoundPrice = { seller: string; kind: 'cash' | 'coupon' | 'discount_card' | 'mail_order' | 'nadac' | 'other'; dollars: number; quantity: string; url?: string; source: string };

const firstWord = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .find((w) => w.length >= 4) ?? '';

/** The person's own medicine with this ingredient, if they take it. */
async function myMedicine(personId: string, ingredient: string) {
  const w = firstWord(ingredient);
  if (!w) return null;
  const meds = await medications.list(personId).catch(() => []);
  return meds.find((m: any) => !m.stopped_on && firstWord(m.display || m.raw_text) === w) ?? meds.find((m: any) => !m.stopped_on && String(m.display || m.raw_text).toLowerCase().includes(w)) ?? null;
}

/** Save prices found for a medicine they take: one point per seller, updated with the newest price and date. */
export async function rememberPrices(personId: string, ingredient: string, found: FoundPrice[]): Promise<number> {
  if (!dbAvailable || !found.length) return 0;
  const med = await myMedicine(personId, ingredient);
  if (!med) return 0;
  const have = await medPrices.forMedication(med.id).catch(() => []);
  const today = new Date().toISOString().slice(0, 10);
  let n = 0;
  for (const f of found) {
    const cents = Math.round(f.dollars * 100);
    if (!(cents > 0)) continue;
    const old = have.find((p) => p.seller === f.seller && (p.quantity_text ?? '') === f.quantity);
    if (old) {
      if (old.price_cents !== cents || String(old.checked_at ?? '').slice(0, 10) !== today) await medPrices.update(old.id, { price_cents: cents, checked_at: today, url: f.url ?? old.url } as never, 'skill');
    } else await medPrices.add(personId, { medication_id: med.id, seller: f.seller, kind: f.kind, price_cents: cents, quantity_text: f.quantity, url: f.url ?? null, checked_at: today, source: f.source } as never);
    n++;
  }
  return n;
}

/** Drop into a price screen: saves the real prices it shows, once per change. Renders nothing. */
export function RememberPrices({ ingredient, found }: { ingredient: string; found: FoundPrice[] }) {
  const key = `${ingredient}|${found.map((f) => `${f.seller}:${f.dollars}:${f.quantity}`).join('|')}`;
  useEffect(() => {
    if (found.length) rememberPrices(activeId(), ingredient, found).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}
