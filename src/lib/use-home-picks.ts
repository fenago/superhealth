import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as L from '@/lib/health-graph/learn';
import { pickForHome, type HomePick } from '@/lib/home-picks';
import { loadRefills } from '@/lib/refills';
import AsyncStorage from '@/lib/store';
import { loadCareSummary } from '@/lib/use-care';

/** Turned-down picks and when they may come back (screen state: which card is hidden, not a health record). */
const hiddenKey = (person: string) => `hsl-home-picks-hidden-${person}`;
const HIDE_MS = 90 * 86_400_000;

async function hidden(person: string): Promise<Record<string, number>> {
  try {
    return JSON.parse((await AsyncStorage.getItem(hiddenKey(person))) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

type Found = [Awaited<ReturnType<typeof L.missingLabs>>, Awaited<ReturnType<typeof L.earlyRiskNudges>>, Awaited<ReturnType<typeof L.nextCareSteps>>, Awaited<ReturnType<typeof L.medicineSavings>>, Awaited<ReturnType<typeof L.refillGapRisk>>, Awaited<ReturnType<typeof L.visitRiskNudge>>];
/** The model's answer per person, kept until the next pass over their graph, so opening Home costs nothing. */
const found = new Map<string, { at: number; v: Promise<Found> }>();
L.onModelReady((p) => void found.delete(p));

async function load(person: string): Promise<HomePick[]> {
  // Never waits for the model: without finished vectors there are no picks yet, and the pass runs behind.
  if (!(await L.modelReady(person))) return [];
  let f = found.get(person);
  if (!f || Date.now() - f.at > 6 * 3_600_000) {
    const o = { surface: 'home' as const };
    f = { at: Date.now(), v: (async () => [await L.missingLabs(person, o), await L.earlyRiskNudges(person, o), await L.nextCareSteps(person, { ...o, max: 5 }), await L.medicineSavings(person, o), await L.refillGapRisk(person, o), await L.visitRiskNudge(person, o)] as Found)() };
    f.v.catch(() => found.delete(person));
    found.set(person, f);
  }
  const [[labs, early, steps, savings, refills, visit], care, tracker, off] = await Promise.all([f.v, loadCareSummary(person).catch(() => null), loadRefills(person).catch(() => []), hidden(person)]);
  const doc = care?.doctors.filter((d) => d.kind !== 'telehealth');
  const primary = doc?.find((d) => d.isPrimary) ?? doc?.[0];
  return pickForHome({ labs, early, steps, savings, refills, visit, cues: care?.cues.slice(0, 1) ?? [], doctorRoute: primary?.id ? `/you/doctor/${primary.id}` : null, tracked: tracker.map((r) => r.name), hidden: off, now: Date.now() });
}

/** Home's model suggestions for this person, and what to do when they take one or turn it down. */
export function useHomePicks(person: string) {
  const [state, setState] = useState<{ person: string; xs: HomePick[] }>({ person, xs: [] });
  const run = useRef(0);
  const refresh = useCallback(() => {
    const me = ++run.current;
    load(person)
      .catch(() => [])
      .then((xs) => {
        if (me === run.current) setState({ person, xs });
      });
  }, [person]);
  useFocusEffect(
    useCallback(() => {
      refresh();
      return () => void run.current++;
    }, [refresh]),
  );
  useEffect(() => L.onModelReady((p) => void (p === person && refresh())), [person, refresh]);

  const take = (p: HomePick) => void L.answerSuggestion(person, p.source, 'yes').catch(() => {});
  const no = async (p: HomePick) => {
    setState((s) => ({ ...s, xs: s.xs.filter((x) => x.id !== p.id) }));
    await AsyncStorage.setItem(hiddenKey(person), JSON.stringify({ ...(await hidden(person)), [p.id]: Date.now() + HIDE_MS })).catch(() => {});
    await L.answerSuggestion(person, p.source, 'no').catch(() => {});
    refresh();
  };
  return { picks: state.person === person ? state.xs : [], take, no };
}
