import AsyncStorage from '@react-native-async-storage/async-storage';

import Engine from '@/lib/engine';
import { activeId, formKey, peopleReady } from '@/lib/people';

/** What the "Build my list" form holds. Mirrors the artifact's saved profile (localStorage "hsl-profile"). */
export type FormState = {
  age: string;
  sex: '' | 'M' | 'F';
  allergy: string;
  meds: string;
  on: string[]; // ticked checkbox ids, e.g. "c_chol"
  labs: Record<string, string>; // lab id -> typed value
  lpaU: 'nmol' | 'mg';
};

export const EMPTY_FORM: FormState = { age: '', sex: '', allergy: '', meds: '', on: [], labs: {}, lpaU: 'nmol' };

/** Load the active person's form (or a given person's). */
export async function loadForm(id?: string): Promise<FormState | null> {
  try {
    await peopleReady;
    const s = await AsyncStorage.getItem(formKey(id ?? activeId()));
    if (!s) return null;
    return { ...EMPTY_FORM, ...JSON.parse(s) };
  } catch {
    return null;
  }
}

export async function saveForm(f: FormState, id?: string) {
  try {
    await peopleReady;
    await AsyncStorage.setItem(formKey(id ?? activeId()), JSON.stringify(f));
  } catch {}
}

export async function clearForm() {
  try {
    await peopleReady;
    await AsyncStorage.removeItem(formKey(activeId()));
  } catch {}
}

/** Turn form state into the profile object the artifact's plan() expects (same as its readForm()). */
export function toProfile(f: FormState) {
  const p: any = { age: parseInt(f.age, 10) || 0, sex: f.sex, c: {}, f: {}, m: {}, d: {} };
  p.meds = Engine.matchMeds(f.meds);
  p.allergy = f.allergy || '';
  p.lab = { lpaU: f.lpaU };
  for (const k of Engine.LAB_IDS as string[]) {
    const v = parseFloat(f.labs[k]);
    if (!isNaN(v)) p.lab[k] = v;
  }
  p.meds.found.forEach((x: any) => {
    const fl = Engine.MEDS[x.k].flag;
    if (fl) p.m[fl] = true;
  });
  for (const id of Engine.IDS as string[]) {
    const on = f.on.includes(id);
    const k = id.slice(2);
    if (id[0] === 'c') p.c[k] = on;
    else if (id[0] === 'f') p.f[k] = on;
    else if (id[0] === 'd') p.d[k] = on;
    else if (id === 's_tex') p.tex = on;
    else if (id === 'i_under') p.underins = on;
    else if (id === 's_kids') p.kids = on;
    else if (id === 's_preg') p.preg = on;
    else if (id === 'i_none') p.noins = on;
    else if (id === 's_smoke') p.smoke = on;
    else if (id === 's_black') p.black = on;
    else if (id === 's_care') p.care = on;
    else if (id === 's_alc') p.alc = on;
    else if (id === 'g_muscle') p.muscle = on;
    else if (id === 'g_aging') p.aging = on;
  }
  return p;
}
