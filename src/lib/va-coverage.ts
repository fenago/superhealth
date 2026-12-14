import { useEffect, useState } from 'react';

import { dbAvailable } from '@/lib/db';
import { activeId, usePeople } from '@/lib/people';
import { coverages, facts } from '@/lib/repo';
import { onDataChanged } from '@/lib/repo/base';
import AsyncStorage from '@/lib/store';
import { isVeteran, mentionsVA } from '@/lib/va';

/**
 * Is this person a veteran who gets care from the VA? Read from their coverage (a current `coverages`
 * row of kind 'va'), or a saved insurance fact that names the VA ("I use the VA"). Web has no database,
 * so the answer is a setting there. Everything stays on the phone.
 */
const webKey = (pid: string) => `hsl-va-${pid}`;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export async function loadIsVeteran(pid = activeId()): Promise<boolean> {
  try {
    if (!dbAvailable) return (await AsyncStorage.getItem(webKey(pid))) === '1';
    const today = new Date().toISOString().slice(0, 10);
    const rows = await coverages.list(pid);
    if (isVeteran(rows.filter((r) => !r.end_on || r.end_on >= today).map((r) => r.kind))) return true;
    const said = await facts.list(pid).catch(() => []);
    return said.some((f) => f.kind === 'insurance' && mentionsVA(f.text));
  } catch {
    return false;
  }
}

/** The VA screen's "I get care from the VA" switch. On adds a VA coverage row; off removes it (soft delete, undoable). */
export async function setVeteran(on: boolean, pid = activeId()): Promise<void> {
  try {
    if (!dbAvailable) {
      await AsyncStorage.setItem(webKey(pid), on ? '1' : '0');
    } else {
      const rows = await coverages.list(pid);
      const va = rows.filter((r) => r.kind === 'va');
      if (on && !va.length) {
        const today = new Date().toISOString().slice(0, 10);
        const hasPrimary = rows.some((r) => r.rank === 1 && (!r.end_on || r.end_on >= today));
        await coverages.add(pid, { kind: 'va', payer: 'U.S. Department of Veterans Affairs', rank: hasPrimary ? 2 : 1, status: 'confirmed', source: 'typed' });
      } else if (!on) for (const r of va) await coverages.remove(r.id);
    }
  } finally {
    emit();
  }
}

/** For screens: true once we know the active person uses the VA. Updates when their record changes. */
export function useIsVeteran(): boolean {
  const { active } = usePeople();
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => {
      loadIsVeteran(active).then((v) => live && setOn(v));
    };
    load();
    subs.add(load);
    const off = onDataChanged(load);
    return () => {
      live = false;
      subs.delete(load);
      off();
    };
  }, [active]);
  return on;
}
