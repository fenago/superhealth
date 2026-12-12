import { Pedometer } from 'expo-sensors';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { RunningScene, SetupSheet } from '@/components/session';
import { Field } from '@/components/tool-ui';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { tick } from '@/lib/haptics';
import { addFacts } from '@/lib/memory';
import { startSession, stopSession } from '@/lib/session-store';
import { track } from '@/lib/progress';
import { addWin } from '@/lib/wins';
import { endWalk, startWalk, updateWalk } from '@/widgets/widgets';

const SECONDS = 6 * 60;
const KEY_PHRASES: Record<number, string> = {
  0: 'Walk as far as you can in six minutes, back and forth along a flat hallway or path. Go at your own pace. You can slow down or rest if you need to. Starting now.',
  60: 'You are doing well. Five minutes to go.',
  120: 'Keep up the good work. Four minutes to go.',
  180: 'You are doing well. You are halfway done.',
  240: 'Keep up the good work. Only two minutes left.',
  300: 'You are doing well. Only one minute left.',
  345: 'In a moment, I will say stop. When I do, just stop where you are.',
  360: 'Stop. Great job. You finished the six minute walk.',
};

/** Guided 6-minute walk test with a voice coach. Counts steps with the phone's motion chip. */
export default function WalkTest() {
  const c = useTheme();
  const [state, setState] = useState<'ready' | 'walking' | 'done'>('ready');
  const [left, setLeft] = useState(SECONDS);
  const [steps, setSteps] = useState(0);
  const [height, setHeight] = useState('66');
  const [avail, setAvail] = useState<boolean | null>(null);
  const sub = useRef<{ remove: () => void } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    (Platform.OS === 'web' ? Promise.resolve(false) : Pedometer.isAvailableAsync()).then(setAvail).catch(() => setAvail(false));
    return () => {
      sub.current?.remove();
      if (timer.current) clearInterval(timer.current);
      Speech.stop();
      endWalk();
      stopSession('walk');
    };
  }, []);

  // Stride ≈ 41% of height for walking.
  const strideFt = ((parseFloat(height) || 66) * 0.413) / 12;
  const feet = Math.round(steps * strideFt);
  const meters = Math.round(feet * 0.3048);

  const finish = async (n: number) => {
    sub.current?.remove();
    if (timer.current) clearInterval(timer.current);
    stopSession('walk');
    endWalk({ endsAt: Date.now(), steps: n, meters: Math.round(n * strideFt * 0.3048), label: 'Walk test done' });
    setState('done');
    track('walktest');
    const ft = Math.round(n * strideFt);
    if (n > 0) {
      await addFacts([{ kind: 'other', text: `6-minute walk test: about ${ft.toLocaleString('en-US')} feet (${Math.round(ft * 0.3048)} m), ${n} steps` }], 'you');
      await addWin(`Finished a 6-minute walk: ${ft.toLocaleString('en-US')} feet`, { emoji: '🚶' });
    }
  };

  const start = () => {
    setSteps(0);
    setLeft(SECONDS);
    setState('walking');
    Speech.speak(KEY_PHRASES[0], { rate: 0.95 });
    let n = 0;
    sub.current = Pedometer.watchStepCount((r) => {
      n = r.steps;
      setSteps(r.steps);
    });
    const t0 = Date.now();
    startSession({ kind: 'walk', label: 'Walk test', since: t0, route: '/tools/walk-test' });
    const live = (k: number) => ({ endsAt: t0 + SECONDS * 1000, steps: k, meters: Math.round(k * strideFt * 0.3048), label: '6-minute walk test' });
    startWalk(live(0));
    timer.current = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      setLeft(Math.max(0, SECONDS - el));
      if (el % 5 === 0) updateWalk(live(n));
      if (KEY_PHRASES[el] && el > 0) {
        Speech.speak(KEY_PHRASES[el], { rate: 0.95 });
        tick();
      }
      if (el >= SECONDS) finish(n);
    }, 1000);
  };

  const stop = () => {
    Speech.stop();
    finish(steps);
  };

  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, '0');
  return (
    <Screen noTopInset>
      {state !== 'walking' ? (
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          🚶 6-minute walk test
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          The walk test doctors use to see how your heart and lungs handle everyday activity. A voice coach talks you through it and your phone counts the distance. Do it every few weeks to see your progress.
        </Muted>
      </FadeIn>
      ) : null}

      {avail === false ? (
        <GlassCard tint="danger">
          <Text style={[Type.headline, { color: c.text }]}>Step counting isn’t available here</Text>
          <Muted>Open the walk test on an iPhone and allow Motion & Fitness.</Muted>
        </GlassCard>
      ) : null}

      {state === 'ready' ? (
        <SetupSheet
          sf="figure.walk"
          title="6-minute walk"
          benefit="Find a flat, safe hallway or path, about 100 feet long. Hold your phone or put it in your pocket. A voice coach talks you through it."
          value="6 min"
          options={[
            { label: 'Coach', value: 'Voice on' },
            { label: 'Counts', value: avail === false ? 'Not available' : 'Steps and distance' },
          ]}
          startLabel="Start the walk"
          onStart={start}
          disabled={avail === false}
          testID="walk-start">
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>Your height in inches (for distance)</Text>
          <Field testID="walk-height" value={height} onChangeText={setHeight} keyboardType="number-pad" placeholder="66" />
          <Muted>Stop right away if you feel chest pain, very short of breath, dizzy or faint, and call 911 if it doesn’t pass.</Muted>
        </SetupSheet>
      ) : null}

      {state === 'walking' ? (
        <RunningScene
          label="6-minute walk test"
          big={`${mm}:${ss}`}
          line={`${feet.toLocaleString('en-US')} feet · ${steps} steps`}
          progress={(SECONDS - left) / SECONDS}
          onStop={stop}
          stopLabel="Stop early"
          testID="walk-stop"
        />
      ) : null}

      {state === 'done' ? (
        <GlassCard tint="primary" gap={10}>
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Text style={{ fontSize: 64, fontWeight: '800', color: c.text }}>🎉</Text>
            <Text style={[Type.title2, { color: c.text }]}>
              {feet.toLocaleString('en-US')} feet · {meters} m
            </Text>
            <Muted>{steps} steps</Muted>
          </View>
          <Muted>
            Saved to your health memory. Healthy adults often walk 1,300–2,300 feet (400–700 m) in 6 minutes; it depends on age, height and health. What matters most is your own trend over time. Share the result with your doctor.
          </Muted>
          <GlassButton title="Do it again" variant="glass" onPress={() => setState('ready')} />
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>Education, not a medical test. Distance from your phone is an estimate.</Muted>
    </Screen>
  );
}
