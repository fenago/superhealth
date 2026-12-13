import { dbAvailable } from '@/lib/db';
import { peopleReady } from '@/lib/people';
import { people } from '@/lib/repo';
import AsyncStorage from '@/lib/store';

/**
 * Household facts for the coverage and financial-aid screens. Saved only on this phone.
 * On a phone they are columns of the owner's `people` row ('me'); web keeps the v1 kv blob.
 */
const KEY = 'hsl-household';
export type Household = { state: string; size: number; income: string; kids: boolean; pregnant: boolean; over65: boolean; disabled: boolean };
export const EMPTY_HOUSEHOLD: Household = { state: 'FL', size: 1, income: '', kids: false, pregnant: false, over65: false, disabled: false };

export async function loadHousehold(): Promise<Household> {
  try {
    if (dbAvailable) {
      await peopleReady;
      const me = await people.get('me');
      if (!me) return EMPTY_HOUSEHOLD;
      return {
        state: me.us_state || EMPTY_HOUSEHOLD.state,
        size: me.household_size ?? EMPTY_HOUSEHOLD.size,
        income: me.income ?? '',
        kids: !!me.hh_kids,
        pregnant: !!me.hh_pregnant,
        over65: !!me.hh_over65,
        disabled: !!me.hh_disabled,
      };
    }
    return { ...EMPTY_HOUSEHOLD, ...JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}') };
  } catch {
    return EMPTY_HOUSEHOLD;
  }
}

export async function saveHousehold(h: Household): Promise<void> {
  if (!dbAvailable) return AsyncStorage.setItem(KEY, JSON.stringify(h));
  await peopleReady;
  await people.ensureMe();
  await people.update('me', {
    us_state: h.state || null,
    household_size: Number(h.size) > 0 ? Math.round(Number(h.size)) : null,
    income: h.income === '' ? null : String(h.income),
    hh_kids: h.kids ? 1 : 0,
    hh_pregnant: h.pregnant ? 1 : 0,
    hh_over65: h.over65 ? 1 : 0,
    hh_disabled: h.disabled ? 1 : 0,
  });
}
