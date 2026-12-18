import { useSyncExternalStore } from 'react';

/**
 * "Arrange My Care": the order of My Care's sections, which ones are folded down to their title, and which
 * are hidden. A screen setting (kv key below, classified as a setting in scripts/graph-coverage-selftest.ts),
 * never health data. The same for every person on the phone.
 *
 * applyLayout is pure (scripts/my-care-layout-selftest.ts runs it with bun): a saved order is laid over the
 * sections the screen has today, so a section added in a later build slots in at its default spot, a section
 * that no longer exists is dropped, and an urgent one (an emergency, a red-flag cue) is always shown, open, first.
 */

/** My Care's sections, in their default order (owner: body basics near the top). */
export const CARE_SECTIONS = [
  'next',
  'basics',
  'glance',
  'map',
  'tell',
  'visit',
  'meds',
  'supps',
  'conditions',
  'labs',
  'docs',
  'about',
  'record',
  'links',
  'control',
  'privacy',
] as const;
export type CareSectionId = (typeof CARE_SECTIONS)[number];

/** Folded by default: the full record is long and opens on a tap (it was the "Everything" toggle). */
export const DEFAULT_COLLAPSED: readonly string[] = ['record'];

export type CareLayout = { order: string[]; collapsed: string[]; hidden: string[] };

export type AppliedLayout = {
  /** Every section, in the person's order (urgent ones first). */
  order: string[];
  /** The ones to draw, in order. */
  visible: string[];
  /** The ones the person hid, in order (listed at the bottom so nothing gets lost). */
  hidden: string[];
  /** The ones folded down to their title. */
  collapsed: string[];
};

const uniq = (xs: readonly string[]) => [...new Set(xs)];

/** Lay the saved layout over today's sections. Pure. */
export function applyLayout(defaults: readonly string[], saved: CareLayout | null | undefined, urgent: readonly string[] = []): AppliedLayout {
  const known = new Set(defaults);
  const order = uniq((saved?.order ?? []).filter((id) => known.has(id)));
  // New sections (not in the saved order) go back where they sit by default: right after the nearest
  // section before them that the person already placed, or first if none is.
  defaults.forEach((id, i) => {
    if (order.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = order.indexOf(defaults[j]);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    order.splice(at, 0, id);
  });
  const must = defaults.filter((id) => urgent.includes(id));
  const ordered = [...must, ...order.filter((id) => !must.includes(id))];
  const hiddenSet = new Set((saved?.hidden ?? []).filter((id) => known.has(id) && !must.includes(id)));
  const collapsed = uniq((saved?.collapsed ?? DEFAULT_COLLAPSED).filter((id) => known.has(id) && !must.includes(id)));
  return {
    order: ordered,
    visible: ordered.filter((id) => !hiddenSet.has(id)),
    hidden: ordered.filter((id) => hiddenSet.has(id)),
    collapsed,
  };
}

/** The layout as it would be saved, from an applied one. */
const toSaved = (a: AppliedLayout): CareLayout => ({ order: a.order, collapsed: a.collapsed, hidden: a.hidden });

export type Move = 'up' | 'down' | 'top' | 'bottom';

/** Move one section. Pure; returns the layout to save. */
export function moveSection(defaults: readonly string[], saved: CareLayout | null | undefined, id: string, move: Move): CareLayout {
  const a = applyLayout(defaults, saved);
  const order = a.order.filter((x) => x !== id);
  const i = a.order.indexOf(id);
  if (i < 0) return toSaved(a);
  const at = move === 'top' ? 0 : move === 'bottom' ? order.length : move === 'up' ? Math.max(0, i - 1) : Math.min(order.length, i + 1);
  order.splice(at, 0, id);
  return { ...toSaved(a), order };
}

/** Show or hide one section. Pure. */
export function setSectionHidden(defaults: readonly string[], saved: CareLayout | null | undefined, id: string, hide: boolean): CareLayout {
  const a = applyLayout(defaults, saved);
  const hidden = a.hidden.filter((x) => x !== id);
  return { ...toSaved(a), hidden: hide && a.order.includes(id) ? [...hidden, id] : hidden };
}

/** Fold or open one section. Pure. */
export function setSectionCollapsed(defaults: readonly string[], saved: CareLayout | null | undefined, id: string, fold: boolean): CareLayout {
  const a = applyLayout(defaults, saved);
  const collapsed = a.collapsed.filter((x) => x !== id);
  return { ...toSaved(a), collapsed: fold && a.order.includes(id) ? [...collapsed, id] : collapsed };
}

/** A saved value back into a layout; anything malformed is ignored (defaults). Pure. */
export function parseLayout(raw: string | null | undefined): CareLayout | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<CareLayout>;
    const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : null);
    const order = list(v.order);
    const collapsed = list(v.collapsed);
    const hidden = list(v.hidden);
    if (!order || !collapsed || !hidden) return null;
    return { order, collapsed, hidden };
  } catch {
    return null;
  }
}

// ---------- Saved setting (kv) ----------

export const LAYOUT_KEY = 'hsl-my-care-layout-v1';
let current: CareLayout | null = null;
const subs = new Set<() => void>();
const notify = () => subs.forEach((s) => s());
// Loaded lazily so the pure functions above run in bun without the database.
const store = async () => (await import('@/lib/store')).default;
let loaded = false;
function loadOnce() {
  if (loaded) return;
  loaded = true;
  store()
    .then((s) => s.getItem(LAYOUT_KEY))
    .then((raw) => {
      current = parseLayout(raw);
      notify();
    })
    .catch(() => {});
}

/** Save the layout (null: back to the default). */
export async function saveCareLayout(next: CareLayout | null) {
  current = next;
  notify();
  const s = await store();
  if (next) await s.setItem(LAYOUT_KEY, JSON.stringify(next));
  else await s.removeItem(LAYOUT_KEY);
}

const subscribe = (cb: () => void) => {
  loadOnce();
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};

/** The saved layout (null: default), live. */
export function useCareLayout(): CareLayout | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
