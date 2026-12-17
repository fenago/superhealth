import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { useAgeSex } from '@/components/motion-check-ui';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import { onDataChanged } from '@/lib/repo/base';
import { todayLocal } from '@/lib/use-care';
import { buildSteps } from './build';
import { loadStepFacts, type LoadedFacts } from './facts';
import { NO_FACTS, pickLinks, type Picked, type RowLink, type Subject } from './links';
import { loadLog, logStep } from './log';
import { dayNo } from './rank';
import type { LogEntry } from './types';

type Loaded = { key: string; facts: LoadedFacts; log: LogEntry[]; now: number };
let last: Loaded | null = null;
let loading: { key: string; p: Promise<Loaded> } | null = null;

/** One read of the record, shared by everything on the page that asks at the same time. */
function read(person: string, lang: ReturnType<typeof useLang>['lang']): Promise<Loaded> {
  const key = `${person}|${lang}`;
  if (loading?.key === key) return loading.p;
  const p = Promise.all([loadStepFacts(person, lang), loadLog(person)])
    .then(([facts, log]) => (last = { key, facts, log, now: Date.now() }))
    .finally(() => {
      if (loading?.p === p) loading = null;
    });
  loading = { key, p };
  return p;
}

/** The quiet links for the rows on this page (links.ts). Until the record is read, none. */
export function useRowLinks(subjects: (Subject | null)[]) {
  const { active } = usePeople();
  const { lang } = useLang();
  const { sex } = useAgeSex();
  const key = `${active}|${lang}`;
  const [state, setState] = useState<Loaded | null>(last);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const go = () => {
        read(active, lang)
          .catch((e): Loaded => {
            console.warn('row links', e);
            return { key, facts: { ...NO_FACTS, today: todayLocal(), urgentNow: false }, log: [], now: Date.now() };
          })
          .then((x) => live && setState(x));
      };
      go();
      const off = onDataChanged(go);
      return () => {
        live = false;
        off();
      };
    }, [active, lang, key]),
  );
  const st = state?.key === key ? state : null;
  const links = useMemo(
    () => (st ? pickLinks(subjects, { facts: st.facts, steps: buildSteps(st.facts), log: st.log, now: st.now, sex, urgent: st.facts.urgentNow }) : new Map<string, Picked>()),
    [st, subjects, sex],
  );
  /** Counted once a day. The page keeps what it shows now, so a link never vanishes while someone reads. */
  const seen = useCallback(
    (l: RowLink) => {
      const log = last?.key === key ? last.log : [];
      if (log.some((e) => e.stepId === l.id && e.event === 'shown' && dayNo(e.at) === dayNo(Date.now()))) return;
      logStep(active, l, 'shown', 'row').then((e) => last?.key === key && last.log.push(e)).catch(() => {});
    },
    [active, key],
  );
  /** Tapped, or "Don't suggest this": Home's card for the same thing hears it too. */
  const act = useCallback(
    async (l: RowLink, event: 'opened' | 'not_for_me') => {
      const es = [await logStep(active, l, event, 'row'), ...(l.step ? [await logStep(active, l.step, event, 'row')] : [])];
      if (last?.key === key) last.log.push(...es);
      if (event === 'not_for_me') setState((s) => (s?.key === key ? { ...s, log: [...s.log.filter((e) => !es.includes(e)), ...es] } : s));
    },
    [active, key],
  );
  return { links, seen, act };
}
export type RowLinks = ReturnType<typeof useRowLinks>;
