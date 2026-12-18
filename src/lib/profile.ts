import { dbAvailable } from '@/lib/db';
import { allergies, conditions, facts, labResults, medications, people, transaction, type LabResultRow, type PersonRow } from '@/lib/repo';
import { isUnderSwitchFact, UNDER_TEXT } from '@/lib/profile-graph-rows';
import { categoryOf, FORM_CHECKS, norm, splitList } from '@/lib/repo/schema';
import AsyncStorage from '@/lib/store';

import Engine from '@/lib/engine';
import { activeId, formKey, peopleReady } from '@/lib/people';

/**
 * What the "Build my list" form holds. Mirrors the artifact's saved profile (localStorage "hsl-profile").
 *
 * On a phone this is a view over the v2 tables (adapter until screens use src/lib/repo directly):
 * age/sex → people, ticked boxes → conditions (by code), medicines → medications (one row each),
 * allergies → allergies, labs → lab_results (newest per test). saveForm() writes only the rows that
 * changed. Web keeps the v1 kv blob.
 */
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

/** The Lp(a) unit is a display setting, so it stays in kv. */
const lpaKey = (id: string) => `hsl-lpa-unit-${id}`;
/**
 * "My insurance has high deductibles or copays": coverage, not a condition, and people.insurance has no value for it,
 * so it is a `facts` row (kind insurance, UNDER_TEXT) the graph reads. The old kv key is only copied once.
 */
const underKey = (id: string) => `hsl-ins-under-${id}`;
const underMoved = (id: string) => `hsl-ins-under-graph-${id}`;
/** Insurance ticks. They live in people.insurance (and a facts row for i_under), never in conditions. */
export const INSURANCE_CODES = ['i_none', 'i_under'];
export const isInsuranceCode = (code: string | null | undefined) => !!code && INSURANCE_CODES.includes(code);

const cleaned = new Set<string>();
/**
 * Cleanup, once per person per launch (a no-op once clean): older versions saved "I have no health insurance" (and the high-deductible box)
 * as a condition. Move that answer to the coverage field and drop the condition rows.
 */
export async function cleanInsuranceConditions(pid: string) {
  if (!dbAvailable || cleaned.has(pid)) return;
  cleaned.add(pid);
  try {
    const rows = (await conditions.list(pid, { status: ['confirmed', 'suggested'] })).filter(
      (c) => isInsuranceCode(c.code) || /^(i have )?no health insurance$/i.test(c.label.trim()),
    );
    if (rows.length) {
      const p = await people.get(pid);
      if (rows.some((c) => c.code !== 'i_under') && p && !p.insurance) await people.update(pid, { insurance: 'none' });
      if (rows.some((c) => c.code === 'i_under')) await setUnderinsured(pid, true);
      for (const c of rows) await conditions.forget(c.id);
    }
  } catch (e) {
    cleaned.delete(pid);
    console.warn('insurance cleanup failed', e);
  }
}
/** A typed lab value edited again within this window updates the same row instead of adding history. */
const RETYPE_MS = 10 * 60 * 1000;
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
const labText = (r: LabResultRow) => r.value_text ?? (r.value != null ? String(r.value) : '');

/** Remember the "high deductibles or copays" answer as an insurance fact (the graph reads it; web keeps the form blob). */
export async function setUnderinsured(pid: string, on: boolean) {
  if (!dbAvailable) return;
  await moveUnderOnce(pid);
  const have = (await facts.list(pid)).filter(isUnderSwitchFact);
  if (on && !have.length) await facts.add(pid, { kind: 'insurance', text: UNDER_TEXT, status: 'confirmed', source: 'typed' });
  else if (!on) for (const f of have) await facts.remove(f.id);
}

/** Once per person: the old kv tick becomes the insurance fact, then the key is removed. */
async function moveUnderOnce(pid: string) {
  if (await AsyncStorage.getItem(underMoved(pid))) return;
  if ((await AsyncStorage.getItem(underKey(pid))) === '1' && !(await facts.list(pid)).some(isUnderSwitchFact))
    await facts.add(pid, { kind: 'insurance', text: UNDER_TEXT, status: 'confirmed', source: 'migrated' });
  await AsyncStorage.removeItem(underKey(pid));
  await AsyncStorage.setItem(underMoved(pid), '1');
}

/** Save the person's coverage and language (the people row). No-op on web. */
export async function saveBasics(u: { insurance?: PersonRow['insurance']; lang?: string | null }, id?: string) {
  if (!dbAvailable) return;
  try {
    await peopleReady;
    const pid = id ?? activeId();
    await people.ensureMe();
    const p = await people.get(pid);
    if (!p) return;
    const patch: Partial<Pick<PersonRow, 'insurance' | 'lang'>> = {};
    if (u.insurance !== undefined && u.insurance !== p.insurance) patch.insurance = u.insurance;
    // The people table only takes en/es/ht for now (schema CHECK in repo/schema.ts). Other languages live in
    // the app setting (hsl-lang); leave the row as it is rather than fail the save.
    if (u.lang !== undefined && (u.lang === null || u.lang === 'en' || u.lang === 'es' || u.lang === 'ht') && u.lang !== p.lang) patch.lang = u.lang;
    if (Object.keys(patch).length) await people.update(pid, patch);
  } catch (e) {
    console.warn('saveBasics failed', e);
  }
}

/** Load the active person's form (or a given person's). Null when nothing has been entered. */
export async function loadForm(id?: string): Promise<FormState | null> {
  try {
    await peopleReady;
    const pid = id ?? activeId();
    if (!dbAvailable) {
      const s = await AsyncStorage.getItem(formKey(pid));
      return s ? { ...EMPTY_FORM, ...JSON.parse(s) } : null;
    }
    await cleanInsuranceConditions(pid);
    await moveUnderOnce(pid).catch((e) => console.warn('high deductible → facts', e));
    const [p, conds, meds, alls, labs, lpaU, said] = await Promise.all([
      people.get(pid),
      conditions.list(pid),
      medications.list(pid),
      allergies.list(pid),
      labResults.latest(pid),
      AsyncStorage.getItem(lpaKey(pid)),
      facts.list(pid),
    ]);
    const on = conds.filter((c) => c.code && !isInsuranceCode(c.code)).map((c) => c.code!);
    // Coverage comes from the person, not from conditions.
    if (p?.insurance === 'none') on.push('i_none');
    if (said.some(isUnderSwitchFact)) on.push('i_under');
    if (!p?.birth_year && !p?.sex && !on.length && !meds.length && !alls.length && !labs.length) return null;
    return {
      age: p?.birth_year ? String(new Date().getFullYear() - p.birth_year) : '',
      sex: p?.sex === 'M' || p?.sex === 'F' ? p.sex : '',
      on: [...new Set(on)],
      meds: meds.map((m) => m.raw_text).join(', '),
      allergy: alls.map((a) => a.substance).join(', '),
      labs: Object.fromEntries(labs.map((l) => [l.test_key, labText(l)])),
      lpaU: lpaU === 'mg' ? 'mg' : 'nmol',
    };
  } catch {
    return null;
  }
}

/**
 * Keep the rows of a free-text list in step with the typed text. Rows whose text still appears are
 * kept; changed items update the remaining rows in order (ids stay stable while someone types);
 * extra items are added; rows no longer listed are soft-deleted (undo for 7 days).
 */
async function syncList<R extends { id: string }>(
  rows: R[],
  text: (r: R) => string,
  items: string[],
  ops: { add: (t: string) => Promise<unknown>; edit: (r: R, t: string) => Promise<unknown>; remove: (r: R) => Promise<unknown> },
) {
  const left = [...rows];
  const todo: string[] = [];
  for (const it of items) {
    const i = left.findIndex((r) => norm(text(r)) === norm(it));
    if (i >= 0) left.splice(i, 1);
    else todo.push(it);
  }
  for (let i = 0; i < todo.length; i++) {
    if (i < left.length) await ops.edit(left[i], todo[i]);
    else await ops.add(todo[i]);
  }
  for (const r of left.slice(todo.length)) await ops.remove(r);
}

export async function saveForm(f: FormState, id?: string) {
  try {
    await peopleReady;
    const pid = id ?? activeId();
    if (!dbAvailable) return void (await AsyncStorage.setItem(formKey(pid), JSON.stringify(f)));
    await transaction(async () => {
      await people.ensureMe();
      const p = await people.get(pid);
      if (!p) return;
      const age = parseInt(f.age, 10);
      const birth = age > 0 && age < 130 ? new Date().getFullYear() - age : null;
      const sex = f.sex === 'M' || f.sex === 'F' ? f.sex : null;
      const ins = f.on.includes('i_none') ? 'none' : p.insurance === 'none' ? null : undefined;
      if (birth !== p.birth_year || sex !== p.sex || (ins !== undefined && ins !== p.insurance))
        await people.update(pid, { birth_year: birth, sex, ...(ins !== undefined ? { insurance: ins } : {}) });

      // Ticked boxes, by code. Free-text conditions (no code) belong to memory and are left alone.
      // Insurance ticks are coverage (people.insurance above, kv below), never conditions.
      const conds = (await conditions.list(pid)).filter((c) => c.code && !isInsuranceCode(c.code));
      const want = new Set(f.on.filter((x) => !isInsuranceCode(x)));
      const have = new Set(conds.map((c) => c.code!));
      for (const code of want)
        if (!have.has(code)) await conditions.add(pid, { code, label: FORM_CHECKS[code] ?? code, category: categoryOf(code), source: 'typed' });
      for (const c of conds) if (!want.has(c.code!)) await conditions.remove(c.id);

      await syncList(await medications.list(pid), (m) => m.raw_text, splitList(f.meds), {
        add: (t) => medications.add(pid, { raw_text: t.slice(0, 200), source: 'typed' }),
        // The text changed, so any matched drug code no longer applies.
        edit: (m, t) => medications.update(m.id, { raw_text: t.slice(0, 200), rxcui: null, display: null }),
        remove: (m) => medications.remove(m.id),
      });
      await syncList(await allergies.list(pid), (a) => a.substance, splitList(f.allergy), {
        add: (t) => allergies.add(pid, { substance: t.slice(0, 200), source: 'typed' }),
        edit: (a, t) => allergies.update(a.id, { substance: t.slice(0, 200), rxcui: null }),
        remove: (a) => allergies.remove(a.id),
      });

      const latest = new Map((await labResults.latest(pid)).map((r) => [r.test_key, r]));
      const keys = new Set([...Object.keys(f.labs), ...(Engine.LAB_IDS as string[])]);
      for (const k of keys) {
        const t = String(f.labs[k] ?? '').trim();
        const cur = latest.get(k);
        if (!t) {
          // Emptied field: drop the newest result (older history, if any, stays).
          if (cur) await labResults.remove(cur.id);
          continue;
        }
        if (cur && labText(cur) === t) continue;
        const v = parseFloat(t);
        const value = isNaN(v) ? null : v;
        const unit = k === 'lpa' ? (f.lpaU === 'mg' ? 'mg/dL' : 'nmol/L') : (cur?.unit ?? null);
        if (cur && cur.source === 'typed' && Date.now() - cur.updated_at < RETYPE_MS) await labResults.update(cur.id, { value, value_text: t, unit });
        else await labResults.add(pid, { test_key: k, value, value_text: t, unit, observed_on: today(), source: 'typed' });
      }
    });
    if ((await AsyncStorage.getItem(lpaKey(pid))) !== f.lpaU) await AsyncStorage.setItem(lpaKey(pid), f.lpaU);
    await setUnderinsured(pid, f.on.includes('i_under'));
  } catch (e) {
    console.warn('saveForm failed', e);
  }
}

/** "Clear my list": the form part only (ticked boxes, medicines, allergies, labs, age and sex). Undoable for 7 days. */
export async function clearForm() {
  try {
    await peopleReady;
    const pid = activeId();
    if (!dbAvailable) return void (await AsyncStorage.removeItem(formKey(pid)));
    await transaction(async () => {
      for (const c of await conditions.list(pid)) if (c.code) await conditions.remove(c.id);
      for (const m of await medications.list(pid)) await medications.remove(m.id);
      for (const a of await allergies.list(pid)) await allergies.remove(a.id);
      for (const l of await labResults.list(pid)) await labResults.remove(l.id);
      await people.update(pid, { birth_year: null, sex: null });
    });
  } catch (e) {
    console.warn('clearForm failed', e);
  }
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
