import AsyncStorage from '@react-native-async-storage/async-storage';

/** Household facts for the coverage and financial-aid screens. Saved only on this phone. */
const KEY = 'hsl-household';
export type Household = { state: string; size: number; income: string; kids: boolean; pregnant: boolean; over65: boolean; disabled: boolean };
export const EMPTY_HOUSEHOLD: Household = { state: 'FL', size: 1, income: '', kids: false, pregnant: false, over65: false, disabled: false };

export async function loadHousehold(): Promise<Household> {
  try {
    return { ...EMPTY_HOUSEHOLD, ...JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}') };
  } catch {
    return EMPTY_HOUSEHOLD;
  }
}


export const saveHousehold = (h: Household) => AsyncStorage.setItem(KEY, JSON.stringify(h));
