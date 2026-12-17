import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { announce, success } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { MAX_REACTION_MS, reactionDelay, REACTION_TRIALS, summarizeReaction, type ReactionSummary } from '@/lib/motion-math';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';

type Phase = 'idle' | 'wait' | 'go' | 'soon' | 'between' | 'done';

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/** Reaction time: tap when the box turns green, 8 tries with random waits; the median of the taps that count. */
export default function Reaction() {
  const c = useTheme();
  const t = useT();
  const [phase, setPhase] = useState<Phase>('idle');
  const [times, setTimes] = useState<number[]>([]);
  const [last, setLast] = useState<number | null>(null);
  const [sum, setSum] = useState<ReactionSummary | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
  const [sr, setSr] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownAt = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  const timesRef = useRef<number[]>([]);

  useEffect(() => {
    AccessibilityInfo.isScreenReaderEnabled().then(setSr).catch(() => {});
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const go = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  /** Wait a random 1.5–4 s, then turn green. The time starts at the frame the green is drawn. */
  const arm = () => {
    go('wait');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      go('go');
      shownAt.current = now();
      requestAnimationFrame(() => {
        shownAt.current = now();
      });
      if (sr) announce(t('tools.reactGo'));
      // Looked away: count it as a lapse and move on.
      timer.current = setTimeout(() => {
        if (phaseRef.current === 'go') record(MAX_REACTION_MS + 1);
      }, 3000);
    }, reactionDelay());
  };

  const finish = async (all: number[]) => {
    const s = summarizeReaction(all);
    setSum(s);
    go('done');
    if (!s.ok) {
      cue(t('tools.reactRetry'));
      return;
    }
    success();
    cue(t('tools.reactMedianA11y', { ms: s.medianMs }));
    const row = await saveReading(activeId(), {
      name: 'Reaction time',
      value: String(s.medianMs),
      unit: 'ms',
      context: `middle of ${s.kept.length} of ${all.length} taps on the phone screen (guesses and lapses left out)`,
      tool: 'reaction',
    }).catch(() => undefined);
    setRec(row === undefined ? 'failed' : row ? 'saved' : null);
  };

  const record = (ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    const all = [...timesRef.current, Math.round(ms)];
    timesRef.current = all;
    setTimes(all);
    setLast(Math.round(ms));
    if (all.length >= REACTION_TRIALS) return finish(all);
    go('between');
    timer.current = setTimeout(arm, 900);
  };

  const begin = () => {
    timesRef.current = [];
    setTimes([]);
    setLast(null);
    setSum(null);
    setRec(null);
    arm();
  };

  const onPadIn = () => {
    const p = phaseRef.current;
    if (p === 'go') return record(now() - shownAt.current);
    if (p === 'wait') {
      // Tapped before green: not counted; this try starts over.
      if (timer.current) clearTimeout(timer.current);
      go('soon');
      timer.current = setTimeout(arm, 1200);
    }
  };

  const testing = phase === 'wait' || phase === 'go' || phase === 'soon' || phase === 'between';
  const green = phase === 'go';
  const padText =
    phase === 'go'
      ? t('tools.reactGo')
      : phase === 'soon'
        ? t('tools.reactTooSoon')
        : phase === 'between' && last !== null
          ? last > MAX_REACTION_MS
            ? t('tools.reactMissed')
            : t('tools.reactLast', { ms: last })
          : t('tools.reactWait');

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.reactTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.reactSub')}</Muted>
        {sr ? <Muted>{t('tools.reactVoiceOver')}</Muted> : null}
      </View>

      {testing ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: c.textSecondary, fontSize: 14 }} accessibilityLiveRegion="polite">
            {t('tools.reactTrial', { n: Math.min(times.length + 1, REACTION_TRIALS), total: REACTION_TRIALS })}
          </Text>
          <Pressable
            testID="reaction-pad"
            onPressIn={onPadIn}
            accessibilityRole="button"
            accessibilityLabel={green ? t('tools.reactGo') : t('tools.reactPadA11y')}
            style={{
              minHeight: 200,
              borderRadius: 24,
              alignItems: 'center',
              justifyContent: 'center',
              padding: 20,
              backgroundColor: green ? c.strong : c.backgroundElement,
              borderWidth: 1,
              borderColor: c.line,
            }}>
            <Text style={{ color: green ? '#FFFFFF' : c.text, fontSize: green ? 34 : 20, fontWeight: green ? '800' : '600', textAlign: 'center' }}>{padText}</Text>
          </Pressable>
          <Button
            title={t('tools.gaitStop')}
            variant="ghost"
            onPress={() => {
              if (timer.current) clearTimeout(timer.current);
              go('idle');
            }}
            testID="reaction-stop"
          />
        </View>
      ) : (
        <Button title={t(phase === 'done' ? 'tools.reactAgain' : 'tools.reactStart')} variant={phase === 'done' ? 'ghost' : 'primary'} onPress={begin} testID="reaction-start" />
      )}

      {phase === 'done' && sum ? (
        <GlassCard tint="primary" gap={6} testID="reaction-result">
          {sum.ok ? (
            <>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {t('tools.reactResultH')}
              </Text>
              <Text accessible accessibilityLabel={t('tools.reactMedianA11y', { ms: sum.medianMs })} style={[Type.title2, { color: c.text }]}>
                {t('tools.reactMedian', { ms: sum.medianMs })}
              </Text>
              <Muted>{t('tools.reactKept', { n: sum.kept.length })}</Muted>
              <Muted>{t('tools.reactHelp')}</Muted>
              <SavedToRecord state={rec} about={['Reaction time']} testID="reaction-saved" />
            </>
          ) : (
            <Text accessibilityRole="alert" style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>
              {t('tools.reactRetry')}
            </Text>
          )}
        </GlassCard>
      ) : null}

      <Muted style={{ fontSize: 12.5 }}>{t('tools.reactNote')}</Muted>
      <NextSteps id="reaction" />
    </Screen>
  );
}
