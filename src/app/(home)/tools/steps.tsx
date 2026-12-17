import { Pedometer } from 'expo-sensors';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { FlightsRow } from '@/components/flights-row';
import { Button, Card, Chip, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { success } from '@/lib/haptics';
import { healthTrends } from '@/lib/health';
import { HEALTH_LINKED_KEY } from '@/lib/memory';
import AsyncStorage from '@/lib/store';
import { fmtDate, fmtNumber } from '@/lib/format';
import { loadStepGoal, saveStepGoal } from '@/lib/step-goal';
import { useT } from '@/i18n';

const GOALS = [4000, 6000, 7000, 8000, 10000];
const DAY = 24 * 60 * 60 * 1000;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const fmt = (n: number) => fmtNumber(n);

type State = 'loading' | 'ready' | 'unavailable' | 'denied';

export default function Steps() {
  const c = useTheme();
  const tr = useT();
  const [state, setState] = useState<State>('loading');
  const [base, setBase] = useState(0); // steps from midnight to when the screen opened
  const [live, setLive] = useState(0); // steps since the screen opened
  const [week, setWeek] = useState<{ label: string; steps: number }[]>([]);
  const [goal, setGoal] = useState(7000);
  const celebrated = useRef(false);

  useEffect(() => {
    // A goal fact for "me" in the graph (web: a setting).
    loadStepGoal().then(setGoal);
  }, []);

  const load = useCallback(async () => {
    if (Platform.OS === 'web' || !(await Pedometer.isAvailableAsync())) return setState('unavailable');
    const perm = await Pedometer.requestPermissionsAsync();
    if (!perm.granted) return setState('denied');
    const now = new Date();
    const today = startOfDay(now);
    if (Platform.OS === 'android') {
      // Android's step chip keeps no history. Use Health Connect when it is linked; never show a week of zeros.
      const linked = (await AsyncStorage.getItem(HEALTH_LINKED_KEY).catch(() => null)) === '1';
      const past = linked ? ((await healthTrends().catch(() => null))?.stepsByDay ?? []) : [];
      const some = past.some((d) => d.steps > 0);
      setWeek(some ? past.map((d) => ({ label: d.day, steps: d.steps })) : []);
      setBase(some ? (past.at(-1)?.steps ?? 0) : 0);
      setLive(0);
      return setState('ready');
    }
    // iOS keeps the last 7 days of step history.
    const days = await Promise.all(
      Array.from({ length: 7 }, async (_, i) => {
        const start = new Date(today.getTime() - (6 - i) * DAY);
        const end = i === 6 ? now : new Date(start.getTime() + DAY);
        const r = await Pedometer.getStepCountAsync(start, end).catch(() => ({ steps: 0 }));
        return { label: fmtDate(start, undefined, { weekday: 'short' }), steps: r.steps };
      }),
    );
    setWeek(days);
    setBase(days[6]?.steps ?? 0);
    setLive(0);
    setState('ready');
  }, []);

  useEffect(() => {
    // Defer so the first render is not blocked by the permission prompt.
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    if (state !== 'ready') return;
    const sub = Pedometer.watchStepCount((r) => setLive(r.steps));
    return () => sub.remove();
  }, [state]);

  const today = base + live;
  const pct = Math.min(1, today / goal);

  useEffect(() => {
    if (state === 'ready' && today >= goal && !celebrated.current) {
      celebrated.current = true;
      success();
    }
  }, [today, goal, state]);

  const pickGoal = (g: number) => {
    setGoal(g);
    celebrated.current = false;
    saveStepGoal(g).catch((e) => console.warn('step goal → facts', e));
  };

  const max = Math.max(goal, ...week.map((d) => d.steps), 1);
  const avg = week.length ? Math.round(week.reduce((a, d) => a + d.steps, 0) / week.length) : 0;

  return (
    <Screen noTopInset>
      {state === 'unavailable' ? (
        <Card>
          <H level={3}>{tr('toolsc.stepsUnavailTitle')}</H>
          <Muted>{tr('toolsc.stepsUnavailBody')}</Muted>
        </Card>
      ) : state === 'denied' ? (
        <Card>
          <H level={3}>{tr('toolsc.stepsDeniedTitle')}</H>
          <Muted>{tr('toolsc.stepsDeniedBody')}</Muted>
          <Button title={tr('toolsc.stepsTryAgain')} variant="ghost" onPress={load} />
        </Card>
      ) : (
        <>
          <Card style={{ alignItems: 'center', gap: 10 }}>
            <Muted>{tr('toolsc.stepsToday')}</Muted>
            <Text testID="steps-today" style={{ color: c.text, fontSize: 48, fontWeight: '800', letterSpacing: -1 }}>
              {state === 'loading' ? '…' : fmt(today)}
            </Text>
            <View style={{ width: '100%', height: 14, borderRadius: Radius.pill, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
              <View style={{ width: `${pct * 100}%`, height: '100%', borderRadius: Radius.pill, backgroundColor: pct >= 1 ? c.strong : c.primary }} />
            </View>
            <Text style={{ color: c.textSecondary, fontSize: 14 }}>
              {today >= goal ? tr('toolsc.stepsGoalReached', { over: fmt(today - goal), goal: fmt(goal) }) : tr('toolsc.stepsToGo', { left: fmt(goal - today), goal: fmt(goal) })}
            </Text>
            <Muted>{tr('numbers.w_steps')}</Muted>
          </Card>

          {week.length ? (
            <Card>
              <H level={3}>{tr('toolsc.stepsLast7')}</H>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 130 }}>
                {week.map((d, i) => {
                  const steps = i === 6 ? today : d.steps;
                  return (
                    <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                      <Text style={{ color: c.textSecondary, fontSize: 10 }}>{steps >= 1000 ? tr('toolsc.stepsThousands', { n: fmtNumber(Math.round(steps / 100) / 10) }) : fmt(steps)}</Text>
                      <View
                        style={{
                          width: '100%',
                          height: Math.max(3, (steps / max) * 96),
                          borderRadius: 4,
                          backgroundColor: steps >= goal ? c.strong : i === 6 ? c.primary : c.accentSoft,
                        }}
                      />
                      <Text style={{ color: c.textSecondary, fontSize: 11, fontWeight: i === 6 ? '800' : '400' }}>{d.label}</Text>
                    </View>
                  );
                })}
              </View>
              <Muted style={{ fontSize: 13.5 }}>{tr('toolsc.stepsAvg', { count: avg, n: fmt(avg) })}</Muted>
            </Card>
          ) : null}
        </>
      )}

      <FlightsRow />

      <Card>
        <H level={3}>{tr('toolsc.stepsDailyGoal')}</H>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {GOALS.map((g) => (
            <Chip key={g} label={fmt(g)} selected={goal === g} onPress={() => pickGoal(g)} />
          ))}
        </View>
        <Muted style={{ fontSize: 13.5 }}>
          {tr('toolsc.stepsEvidence')}
        </Muted>
      </Card>

      <Button title={tr('toolsc.stepsSeeList')} variant="ghost" onPress={() => router.push({ pathname: '/guide/full-list', params: { q: 'walk' } })} />
      <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>{tr('toolsc.stepsPrivacy')}</Muted>
      <NextSteps id="steps" />
    </Screen>
  );
}
