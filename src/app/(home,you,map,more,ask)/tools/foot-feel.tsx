import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { NextSteps } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { BigTap } from '@/components/motion-check-ui';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useT } from '@/i18n';
import { useTheme } from '@/hooks/use-theme';
import { cue } from '@/lib/voice-cues';
import { FOOT_CATCH, FOOT_WINDOW_MS, footFlag, footPlan, footScore, type FootAnswer, type FootScore } from '@/lib/motion-checks-math';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';

type Foot = 'left' | 'right';
/** Strongest to faintest. */
const STYLES = [Haptics.ImpactFeedbackStyle.Heavy, Haptics.ImpactFeedbackStyle.Medium, Haptics.ImpactFeedbackStyle.Light, Haptics.ImpactFeedbackStyle.Soft];
const LEVEL_WORDS = ['strong', 'medium', 'light', 'faint'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One buzz: three taps of the vibration motor, 70 ms apart, at one strength. */
async function buzz(level: number) {
  for (let i = 0; i < 3; i++) {
    Haptics.impactAsync(STYLES[level]).catch(() => {});
    await sleep(70);
  }
}

/** Foot vibration feel: the phone's edge on the big toe buzzes from strong to faint, with silent turns; the person taps when they feel it. */
export default function FootFeel() {
  // Someone who feels few buzzes rarely touches the screen: keep the phone from locking.
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const [running, setRunning] = useState<Foot | null>(null);
  const [turn, setTurn] = useState({ i: 0, n: 0 });
  const [scores, setScores] = useState<Partial<Record<Foot, FootScore>>>({});
  const [rec, setRec] = useState<RecordState>(null);
  // Each run has its own number, so one that was stopped can't wake up inside the next.
  const runRef = useRef(0);
  const tapRef = useRef<number>(0);

  useEffect(
    () => () => {
      runRef.current += 1;
    },
    [],
  );

  const run = async (foot: Foot) => {
    const id = ++runRef.current;
    setRec(null);
    setRunning(foot);
    const plan = footPlan();
    const answers: FootAnswer[] = [];
    for (let k = 0; k < plan.length; k++) {
      setTurn({ i: k + 1, n: plan.length });
      await sleep(plan[k].waitMs);
      if (runRef.current !== id) return;
      const onset = Date.now();
      tapRef.current = 0;
      if (plan[k].level >= 0) buzz(plan[k].level);
      await sleep(FOOT_WINDOW_MS);
      if (runRef.current !== id) return;
      answers.push({ ...plan[k], felt: tapRef.current >= onset });
    }
    const s = footScore(answers);
    setRunning(null);
    setScores((x) => ({ ...x, [foot]: s }));
    const footName = t(foot === 'left' ? 'tools.ffLeft' : 'tools.ffRight');
    cue(t('tools.ffScore', { foot: footName, n: s.score, max: s.max }));
    if (!s.reliable) return;
    // Nothing felt on this foot, and no buzz felt on the other yet: the phone may not be buzzing at all, so wait.
    // Once one foot feels a buzz, a zero on the other is real, and both are saved.
    const otherFoot: Foot = foot === 'left' ? 'right' : 'left';
    const other = scores[otherFoot];
    if (s.score === 0 && !other?.score) return;
    const toSave: [Foot, FootScore][] = [[foot, s]];
    if (s.score > 0 && other?.reliable && other.score === 0) toSave.push([otherFoot, other]);
    const rows = await Promise.all(
      toSave.map(([f, x]) =>
        saveReading(activeId(), {
          name: f === 'left' ? 'Foot vibration feel (left)' : 'Foot vibration feel (right)',
          value: String(x.score),
          unit: `of ${x.max}`,
          context: `Phone buzz on the big toe, ${x.max} buzzes from strong to faint and ${FOOT_CATCH} silent turns; faintest felt both times: ${x.weakestFelt >= 0 ? LEVEL_WORDS[x.weakestFelt] : 'none'}`,
          tool: 'footfeel',
        }),
      ),
    ).catch(() => undefined);
    const row = rows?.[0];
    setRec(rows === undefined ? 'failed' : row ? 'saved' : null);
  };

  const cancel = () => {
    runRef.current += 1;
    setRunning(null);
  };

  const flag = footFlag(scores.left ?? null, scores.right ?? null);
  // Low Power Mode or vibration switched off gives the same zero as a numb toe: say so instead of judging.
  const tried = [scores.left, scores.right].filter((s) => !!s);
  const noBuzz = tried.length > 0 && tried.every((s) => s.reliable && s.score === 0);
  const scoreLine = (foot: Foot) => {
    const s = scores[foot];
    if (!s) return null;
    const label = t('tools.ffScore', { foot: t(foot === 'left' ? 'tools.ffLeft' : 'tools.ffRight'), n: s.score, max: s.max });
    return (
      <View key={foot} style={{ gap: 2 }}>
        <Text accessibilityLabel={label} style={[Type.title3, { color: c.text }]}>
          {label}
        </Text>
        {!s.reliable ? <Text style={{ color: c.text, fontSize: 15 }}>{t('tools.ffUnreliable')}</Text> : null}
      </View>
    );
  };

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.n_footfeel')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.ffSub')}</Muted>
      </View>

      {Platform.OS === 'web' ? <Muted>{t('tools.ffNoBuzz')}</Muted> : null}

      {running ? (
        <GlassCard tint="primary" gap={12} testID="footfeel-running">
          <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>
            {t(running === 'left' ? 'tools.ffLeft' : 'tools.ffRight')} · {t('tools.ffTurn', { i: turn.i, n: turn.n })}
          </Text>
          <BigTap
            label={t('tools.ffFelt')}
            onPress={() => {
              tapRef.current = Date.now();
            }}
            testID="footfeel-felt"
          />
          <Button title={t('tools.mcStop')} variant="ghost" onPress={cancel} testID="footfeel-stop" />
        </GlassCard>
      ) : (
        <GlassCard gap={8}>
          <CheckGuide pose="toe" how={t('tools.ffHow')} />
          <Muted>{t('tools.ffHow')}</Muted>
          <Button title={t('tools.ffStartLeft')} variant={scores.left ? 'ghost' : 'primary'} onPress={() => run('left')} testID="footfeel-left" />
          <Button title={t('tools.ffStartRight')} variant={scores.left && !scores.right ? 'primary' : 'ghost'} onPress={() => run('right')} testID="footfeel-right" />
        </GlassCard>
      )}

      {scores.left || scores.right ? (
        <GlassCard tint={flag ? 'danger' : 'primary'} gap={10} testID="footfeel-result">
          {scoreLine('left')}
          {scoreLine('right')}
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>
            {noBuzz ? t('tools.ffNoneFelt') : flag ? t('tools.ffFlag') : t('tools.ffOk')}
          </Text>
          <SavedToRecord state={rec} about={['Foot vibration feel (left)', 'Foot vibration feel (right)']} testID="footfeel-saved" />
        </GlassCard>
      ) : null}

      <Muted style={{ fontSize: 12.5 }}>{t('tools.mcNote')}</Muted>
      <NextSteps id="footfeel" />
    </Screen>
  );
}
