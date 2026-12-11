import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pedometer } from 'expo-sensors';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Button, Card, Chip, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { success } from '@/lib/haptics';

const GOAL_KEY = 'hsl-step-goal';
const GOALS = [4000, 6000, 7000, 8000, 10000];
const DAY = 24 * 60 * 60 * 1000;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const fmt = (n: number) => n.toLocaleString('en-US');

type State = 'loading' | 'ready' | 'unavailable' | 'denied';

export default function Steps() {
  const c = useTheme();
  const [state, setState] = useState<State>('loading');
  const [base, setBase] = useState(0); // steps from midnight to when the screen opened
  const [live, setLive] = useState(0); // steps since the screen opened
  const [week, setWeek] = useState<{ label: string; steps: number }[]>([]);
  const [goal, setGoal] = useState(7000);
  const celebrated = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(GOAL_KEY).then((v) => v && setGoal(parseInt(v, 10) || 7000));
  }, []);

  const load = useCallback(async () => {
    if (Platform.OS === 'web' || !(await Pedometer.isAvailableAsync())) return setState('unavailable');
    const perm = await Pedometer.requestPermissionsAsync();
    if (!perm.granted) return setState('denied');
    const now = new Date();
    const today = startOfDay(now);
    // iOS keeps the last 7 days of step history.
    const days = await Promise.all(
      Array.from({ length: 7 }, async (_, i) => {
        const start = new Date(today.getTime() - (6 - i) * DAY);
        const end = i === 6 ? now : new Date(start.getTime() + DAY);
        const r = await Pedometer.getStepCountAsync(start, end).catch(() => ({ steps: 0 }));
        return { label: start.toLocaleDateString('en-US', { weekday: 'short' }), steps: r.steps };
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
    AsyncStorage.setItem(GOAL_KEY, String(g)).catch(() => {});
  };

  const max = Math.max(goal, ...week.map((d) => d.steps), 1);
  const avg = week.length ? Math.round(week.reduce((a, d) => a + d.steps, 0) / week.length) : 0;

  return (
    <Screen noTopInset>
      {state === 'unavailable' ? (
        <Card>
          <H level={3}>Step counting isn’t available here</H>
          <Muted>This needs a phone with a motion sensor. Simulators and computers don’t have one. Open the app on your iPhone to see your steps.</Muted>
        </Card>
      ) : state === 'denied' ? (
        <Card>
          <H level={3}>Motion access is off</H>
          <Muted>To count steps, allow Motion & Fitness for this app in your phone’s Settings, then come back.</Muted>
          <Button title="Try again" variant="ghost" onPress={load} />
        </Card>
      ) : (
        <>
          <Card style={{ alignItems: 'center', gap: 10 }}>
            <Muted>Steps today</Muted>
            <Text testID="steps-today" style={{ color: c.text, fontSize: 48, fontWeight: '800', letterSpacing: -1 }}>
              {state === 'loading' ? '…' : fmt(today)}
            </Text>
            <View style={{ width: '100%', height: 14, borderRadius: Radius.pill, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
              <View style={{ width: `${pct * 100}%`, height: '100%', borderRadius: Radius.pill, backgroundColor: pct >= 1 ? c.strong : c.primary }} />
            </View>
            <Text style={{ color: c.textSecondary, fontSize: 14 }}>
              {today >= goal ? `Goal reached. ${fmt(today - goal)} over your ${fmt(goal)} goal.` : `${fmt(goal - today)} to go to reach ${fmt(goal)}`}
            </Text>
          </Card>

          {week.length ? (
            <Card>
              <H level={3}>Last 7 days</H>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 130 }}>
                {week.map((d, i) => {
                  const steps = i === 6 ? today : d.steps;
                  return (
                    <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                      <Text style={{ color: c.textSecondary, fontSize: 10 }}>{steps >= 1000 ? `${Math.round(steps / 100) / 10}k` : steps}</Text>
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
              <Muted style={{ fontSize: 13.5 }}>Daily average: {fmt(avg)} steps.</Muted>
            </Card>
          ) : null}
        </>
      )}

      <Card>
        <H level={3}>Daily goal</H>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {GOALS.map((g) => (
            <Chip key={g} label={fmt(g)} selected={goal === g} onPress={() => pickGoal(g)} />
          ))}
        </View>
        <Muted style={{ fontSize: 13.5 }}>
          Large studies link more daily steps with fewer heart problems and lower death rates, with most of the benefit by about 7,000 to
          8,000 steps for adults. Start where you are and add a little each week. Check with your clinician if you have heart, lung or
          joint problems.
        </Muted>
      </Card>

      <Button title="See exercise in my list" variant="ghost" onPress={() => router.push({ pathname: '/guide/full-list', params: { q: 'walk' } })} />
      <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>Step counts come from your phone’s motion sensor and stay on this phone.</Muted>
      <NextSteps id="steps" />
    </Screen>
  );
}
