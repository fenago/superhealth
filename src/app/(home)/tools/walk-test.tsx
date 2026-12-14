import { Pedometer } from 'expo-sensors';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { SavedToRecord } from '@/components/saved-to-record';
import { RunningScene, SetupSheet } from '@/components/session';
import { Field } from '@/components/tool-ui';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { tick } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { startSession, stopSession } from '@/lib/session-store';
import { track } from '@/lib/progress';
import { addWin } from '@/lib/wins';
import { endWalk, startWalk, updateWalk } from '@/widgets/widgets';
import { fmtNumber } from '@/lib/format';
import { useT, type MessageKey } from '@/i18n';

const SECONDS = 6 * 60;
const KEY_PHRASES: Record<number, MessageKey> = {
  0: 'toolsc.walkSay0',
  60: 'toolsc.walkSay60',
  120: 'toolsc.walkSay120',
  180: 'toolsc.walkSay180',
  240: 'toolsc.walkSay240',
  300: 'toolsc.walkSay300',
  345: 'toolsc.walkSay345',
  360: 'toolsc.walkSay360',
};

/** Guided 6-minute walk test with a voice coach. Counts steps with the phone's motion chip. */
export default function WalkTest() {
  const c = useTheme();
  const t = useT();
  const [state, setState] = useState<'ready' | 'walking' | 'done'>('ready');
  const [left, setLeft] = useState(SECONDS);
  const [steps, setSteps] = useState(0);
  const [height, setHeight] = useState('66');
  const [avail, setAvail] = useState<boolean | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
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
    endWalk({ endsAt: Date.now(), steps: n, meters: Math.round(n * strideFt * 0.3048), label: t('toolsc.walkWidgetDone') });
    setState('done');
    track('walktest');
    const ft = Math.round(n * strideFt);
    if (n > 0) {
      // Saved as a reading in the person's health record (My Care, Readings).
      const row = await saveReading(activeId(), { name: '6-minute walk distance', value: String(ft), unit: 'ft', context: `about ${Math.round(ft * 0.3048)} m, ${n} steps, phone step count`, tool: 'walk-test' }).catch(() => undefined);
      setRec(row === undefined ? 'failed' : row ? 'saved' : null);
      await addWin(`Finished a 6-minute walk: ${ft.toLocaleString('en-US')} feet`, { emoji: '🚶' });
    }
  };

  const start = () => {
    setRec(null);
    setSteps(0);
    setLeft(SECONDS);
    setState('walking');
    Speech.speak(t(KEY_PHRASES[0]), { rate: 0.95 });
    let n = 0;
    sub.current = Pedometer.watchStepCount((r) => {
      n = r.steps;
      setSteps(r.steps);
    });
    const t0 = Date.now();
    startSession({ kind: 'walk', label: t('toolsc.walkSession'), since: t0, route: '/tools/walk-test' });
    const live = (k: number) => ({ endsAt: t0 + SECONDS * 1000, steps: k, meters: Math.round(k * strideFt * 0.3048), label: t('toolsc.walkTitlePlain') });
    startWalk(live(0));
    timer.current = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      setLeft(Math.max(0, SECONDS - el));
      if (el % 5 === 0) updateWalk(live(n));
      if (KEY_PHRASES[el] && el > 0) {
        Speech.speak(t(KEY_PHRASES[el]), { rate: 0.95 });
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
          {t('toolsc.walkTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          {t('toolsc.walkIntro')}
        </Muted>
      </FadeIn>
      ) : null}

      {avail === false ? (
        <GlassCard tint="danger">
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsc.walkUnavailTitle')}</Text>
          <Muted>{t('toolsc.walkUnavailBody')}</Muted>
        </GlassCard>
      ) : null}

      {state === 'ready' ? (
        <SetupSheet
          sf="figure.walk"
          title={t('toolsc.walkSetupTitle')}
          benefit={t('toolsc.walkSetupBenefit')}
          value={t('toolsc.walkSetupValue')}
          options={[
            { label: t('toolsc.walkOptCoach'), value: t('toolsc.walkOptVoiceOn') },
            { label: t('toolsc.walkOptCounts'), value: avail === false ? t('toolsc.walkOptNA') : t('toolsc.walkOptSteps') },
          ]}
          startLabel={t('toolsc.walkStart')}
          onStart={start}
          disabled={avail === false}
          testID="walk-start">
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('toolsc.walkHeight')}</Text>
          <Field testID="walk-height" value={height} onChangeText={setHeight} keyboardType="number-pad" placeholder="66" />
          <Muted>{t('toolsc.walkSafety')}</Muted>
        </SetupSheet>
      ) : null}

      {state === 'walking' ? (
        <RunningScene
          label={t('toolsc.walkTitlePlain')}
          big={`${mm}:${ss}`}
          line={t('toolsc.walkLive', { feet: fmtNumber(feet), steps: t('toolsc.walkSteps', { count: steps, n: fmtNumber(steps) }) })}
          progress={(SECONDS - left) / SECONDS}
          onStop={stop}
          stopLabel={t('toolsc.walkStopEarly')}
          testID="walk-stop"
        />
      ) : null}

      {state === 'done' ? (
        <GlassCard tint="primary" gap={10}>
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Text style={{ fontSize: 64, fontWeight: '800', color: c.text }}>🎉</Text>
            <Text style={[Type.title2, { color: c.text }]}>
              {t('toolsc.walkResult', { feet: fmtNumber(feet), meters: fmtNumber(meters) })}
            </Text>
            <Muted>{t('toolsc.walkSteps', { count: steps, n: fmtNumber(steps) })}</Muted>
          </View>
          {steps > 0 ? (
            <Muted>
              {t('toolsc.walkDoneBody')}
            </Muted>
          ) : (
            <Text accessibilityRole="alert" style={{ color: c.danger, fontSize: 15, lineHeight: 21 }}>
              {t('toolsb.walkNoSteps')}
            </Text>
          )}
          <SavedToRecord state={rec} testID="walk-saved" />
          <GlassButton title={t('toolsc.walkAgain')} variant="glass" onPress={() => setState('ready')} />
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>{t('toolsc.walkNote')}</Muted>
    </Screen>
  );
}
