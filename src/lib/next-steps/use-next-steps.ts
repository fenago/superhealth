import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { mapData } from '@/lib/graph';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import { onDataChanged } from '@/lib/repo/base';
import { todayLocal } from '@/lib/use-care';
import { useHomePicks } from '@/lib/use-home-picks';
import { buildSteps, withPicks } from './build';
import { loadStepFacts, type LoadedFacts } from './facts';
import { highlightOfDay, highlights, type Highlight } from './highlight';
import { loadLog, logStep, unlogStep } from './log';
import { dayNo, finishedSince, priority, rankSteps, weekProgress } from './rank';
import type { LogEntry, NextStep, StepPromise, Surface } from './types';

type Loaded = { key: string; facts: LoadedFacts; log: LogEntry[]; now: number };
/** The last answer, so coming back to Home doesn't move the page while it reads again. */
let last: Loaded | null = null;

/** The active person's ranked steps for one place (Home: all; a hub: its own promise), and what to do with them. */
export function useNextSteps(surface: Surface) {
  const { active } = usePeople();
  const { lang } = useLang();
  const key = `${active}|${lang}`;
  const { picks, take, no } = useHomePicks(active);
  const [state, setState] = useState<Loaded | null>(last);
  const run = useRef(0);

  const refresh = useCallback(() => {
    const me = ++run.current;
    (async () => {
      const facts = await loadStepFacts(active, lang);
      const log = await loadLog(active);
      for (const e of finishedSince(buildSteps(facts), log, Date.now()))
        log.push(await logStep(active, { id: e.stepId, promise: e.promise as StepPromise, source: e.source as NextStep['source'], sig: e.sig }, 'auto_done', surface));
      if (me !== run.current) return;
      last = { key, facts, log, now: Date.now() };
      setState(last);
      // Nothing is suggested from a record that couldn't be read: the rest of the page still works.
    })().catch((e) => console.warn('next steps', e));
  }, [active, lang, key, surface]);
  useFocusEffect(
    useCallback(() => {
      refresh();
      const off = onDataChanged(refresh);
      return () => {
        off();
        run.current++;
      };
    }, [refresh]),
  );

  const st = state?.key === key ? state : null;
  const { built, all } = useMemo(() => {
    if (!st) return { built: [] as NextStep[], all: [] as NextStep[] };
    const xs = withPicks(buildSteps(st.facts), picks);
    // A very high blood pressure this week has its own card (now-card.tsx): nothing sits above or beside it.
    return { built: xs, all: st.facts.urgentNow ? [] : rankSteps(xs, st.log, st.now) };
  }, [st, picks]);
  const steps = useMemo(() => (surface === 'home' ? all : all.filter((s) => s.promise === surface)), [all, surface]);

  const add = (e: LogEntry) => {
    if (last?.key === key) last = { ...last, log: [...last.log, e], now: Date.now() };
    setState((s) => (s?.key === key ? { ...s, log: [...s.log, e], now: Date.now() } : s));
  };
  const act = async (s: NextStep, event: 'opened' | 'done' | 'dismissed' | 'not_for_me'): Promise<LogEntry> => {
    const e = await logStep(active, s, event, surface);
    add(e);
    if (s.pick && event === 'opened') take(s.pick);
    if (s.pick && event === 'not_for_me') void no(s.pick);
    return e;
  };
  /** Counted once a day per place, so three quiet days put a step away. */
  const seen = async (s: NextStep) => {
    if (!st || st.log.some((e) => e.stepId === s.id && e.event === 'shown' && e.surface === surface && dayNo(e.at) === dayNo(Date.now()))) return;
    add(await logStep(active, s, 'shown', surface, { rank: 1, priority: priority(s, st.log, st.now) }));
  };
  const undo = async (e: LogEntry) => {
    await unlogStep(active, e.id);
    const without = (xs: LogEntry[]) => xs.filter((x) => x.id !== e.id);
    if (last?.key === key) last = { ...last, log: without(last.log), now: Date.now() };
    setState((s) => (s ? { ...s, log: without(s.log), now: Date.now() } : s));
  };
  return { person: active, steps, built, week: st ? weekProgress(st.log, all.length, st.now) : { done: 0, total: 0 }, act, seen, undo };
}
export type NextSteps = ReturnType<typeof useNextSteps>;

const found = new Map<string, Promise<Highlight | null>>();
async function findHighlight(person: string, today: string): Promise<Highlight | null> {
  const d = await mapData(person);
  return highlightOfDay(highlights({ person, points: d.points, edges: d.edges, today }), today);
}

/** Today's true thing from the person's map. Worked out a moment after the page shows, once a day until the record changes. */
export function useHighlight(): Highlight | null {
  const { active } = usePeople();
  const [st, setSt] = useState<{ person: string; h: Highlight | null } | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const read = () => {
        const key = `${active}|${todayLocal()}`;
        let p = found.get(key);
        if (!p) {
          p = findHighlight(active, todayLocal());
          p.catch(() => found.delete(key));
          found.set(key, p);
        }
        p.then((h) => live && setSt({ person: active, h })).catch((e) => console.warn('map highlight', e));
      };
      const id = setTimeout(read, 1500);
      const off = onDataChanged(() => {
        found.clear();
        read();
      });
      return () => {
        live = false;
        clearTimeout(id);
        off();
      };
    }, [active]),
  );
  // Records changed while another screen was open: work it out again next time.
  useEffect(() => onDataChanged(() => found.clear()), []);
  return st?.person === active ? st.h : null;
}
