import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { GlassCard } from '@/components/glass';
import { NextSteps } from '@/components/feature-ui';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { NeedsSight, ScreenNote, TestSheet, TrendNote, useScreenReader } from '@/components/screen-test-ui';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { success } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { activeId } from '@/lib/people';
import type { RecordState } from '@/lib/readings';
import { VITAL, pastResults, saveResults, type Point } from '@/lib/screen-tests';
import { TAP_SECONDS, handGap, scoreTapping, type Tap, type TapResult } from '@/lib/screen-tests-math';

type Hand = 'right' | 'left';
const NAMES = [VITAL.tapRight, VITAL.tapLeft, VITAL.tapRhythm];

/** Finger tapping speed: tap two targets in turn with one index finger for 10 seconds, each hand. */
export default function Tapping() {
  const c = useTheme();
  const t = useT();
  const sr = useScreenReader();
  const [hand, setHand] = useState<Hand | null>(null);
  const [res, setRes] = useState<Partial<Record<Hand, TapResult>>>({});
  const [past, setPast] = useState<Record<string, Point[]>>({});
  const [rec, setRec] = useState<RecordState>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    pastResults(activeId(), NAMES).then(setPast);
  }, []);

  const finishHand = (h: Hand, r: TapResult | null) => {
    const next = r ? { ...res, [h]: r } : res;
    setRes(next);
    if (r) cue(t('tools.tapA11yDone', { n: r.taps }));
    if (h === 'right') setHand('left');
    else {
      setHand(null);
      save(next);
    }
  };

  const save = async (r: Partial<Record<Hand, TapResult>>) => {
    const rows: { name: string; value: string; unit: string; context: string }[] = [];
    const ctx = (x: TapResult) => `10-second alternate tapping on the phone screen, ${x.accuracy}% accurate${x.rhythmCv != null ? `, rhythm variation ${x.rhythmCv}%` : ''}`;
    if (r.right) rows.push({ name: VITAL.tapRight, value: String(r.right.taps), unit: 'taps', context: ctx(r.right) });
    if (r.left) rows.push({ name: VITAL.tapLeft, value: String(r.left.taps), unit: 'taps', context: ctx(r.left) });
    const cvs = [r.right?.rhythmCv, r.left?.rhythmCv].filter((x): x is number => x != null);
    if (cvs.length) rows.push({ name: VITAL.tapRhythm, value: (cvs.reduce((a, b) => a + b, 0) / cvs.length).toFixed(1), unit: '%', context: 'how uneven the time between taps was, both hands averaged' });
    if (!rows.length) return;
    setRec(await saveResults(activeId(), 'tapping', rows));
    setSaved(true);
    success();
  };

  const start = () => {
    setRes({});
    setRec(null);
    setSaved(false);
    pastResults(activeId(), NAMES).then(setPast);
    setHand('right');
  };

  const rhythm = [res.right?.rhythmCv, res.left?.rhythmCv].filter((x): x is number => x != null);
  const rhythmNow = rhythm.length ? Math.round((rhythm.reduce((a, b) => a + b, 0) / rhythm.length) * 10) / 10 : null;

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.tapTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.tapSub')}</Muted>
      </View>

      {sr ? <NeedsSight text={t('tools.tapSR')} /> : null}

      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>{t('tools.tapHowH')}</Text>
        <CheckGuide pose="tap" how={t('tools.tapHow')} />
        <Muted>{t('tools.tapHow')}</Muted>
        <Button title={saved ? t('tools.stAgain') : t('tools.tapStart')} onPress={start} testID="tapping-start" />
      </GlassCard>

      {saved ? (
        <GlassCard tint="primary" gap={10} testID="tapping-result">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.stResultH')}
          </Text>
          {(['right', 'left'] as Hand[]).map((h) =>
            res[h] ? (
              <View key={h} accessible accessibilityLabel={t('tools.tapA11yHand', { hand: t(h === 'right' ? 'tools.stRight' : 'tools.stLeft'), n: res[h]!.taps, acc: res[h]!.accuracy })} style={{ gap: 2 }}>
                <Text style={[Type.title2, { color: c.text }]}>{t('tools.tapHandLine', { hand: t(h === 'right' ? 'tools.stRight' : 'tools.stLeft'), n: res[h]!.taps })}</Text>
                <Muted>{t('tools.tapAcc', { acc: res[h]!.accuracy })}</Muted>
              </View>
            ) : null,
          )}
          {rhythmNow != null ? <Muted>{t('tools.tapRhythm', { cv: rhythmNow })}</Muted> : null}
          {res.right && res.left && handGap(res.right.taps, res.left.taps) >= 25 ? <Muted>{t('tools.tapGap', { pct: handGap(res.right.taps, res.left.taps) })}</Muted> : null}
          <Muted style={{ fontSize: 13 }}>{t('tools.tapHelp')}</Muted>
          {res.right ? <TrendNote title={t('tools.tapChartR')} past={past[VITAL.tapRight] ?? []} now={res.right.taps} kind="taps" lowerIsBetter={false} testID="tapping-trend-right" /> : null}
          {res.left ? <TrendNote title={t('tools.tapChartL')} past={past[VITAL.tapLeft] ?? []} now={res.left.taps} kind="taps" lowerIsBetter={false} testID="tapping-trend-left" /> : null}
          <SavedToRecord state={rec} about={[VITAL.tapRight, VITAL.tapLeft, VITAL.tapRhythm]} testID="tapping-saved" />
          <Button title={t('tools.tapSpiral')} variant="ghost" onPress={() => router.push('/tools/spiral' as never)} testID="tapping-to-spiral" />
        </GlassCard>
      ) : null}

      <ScreenNote text={t('tools.tapNote')} />
      <NextSteps id="tapping" />

      <TestSheet visible={hand !== null} title={hand === 'left' ? t('tools.tapLeftH') : t('tools.tapRightH')} help={t('tools.tapSheetHelp')} onCancel={() => setHand(null)} testID="tapping-sheet">
        {hand ? <Pad key={hand} hand={hand} onDone={(r) => finishHand(hand, r)} /> : null}
      </TestSheet>
    </Screen>
  );
}

/**
 * Two targets. Each hand waits behind its own Start button (away from the circles), so taps from the hand before
 * can't start it; then the 10 seconds start with the first tap on a target. When time is up, touches are ignored
 * until the person moves on.
 */
function Pad({ hand, onDone }: { hand: Hand; onDone: (r: TapResult | null) => void }) {
  const t = useT();
  const { width } = useWindowDimensions();
  const size = Math.min(130, (width - 64) / 2.4);
  const taps = useRef<Tap[]>([]);
  const t0 = useRef<number | null>(null);
  const boxes = useRef<({ x: number; y: number; w: number; h: number } | null)[]>([null, null]);
  const refs = [useRef<React.ComponentRef<typeof View>>(null), useRef<React.ComponentRef<typeof View>>(null)];
  const [left, setLeft] = useState(TAP_SECONDS);
  const [lit, setLit] = useState<0 | 1 | -1 | null>(null);
  const [running, setRunning] = useState(false);
  const [armed, setArmed] = useState(false);
  const [over, setOver] = useState<TapResult | null | undefined>(undefined);
  const closed = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  const measure = useCallback((i: 0 | 1) => {
    refs[i].current?.measureInWindow((x, y, w, h) => {
      boxes.current[i] = { x, y, w, h };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onTouch = (e: GestureResponderEvent) => {
    if (!armed || closed.current) return; // not started yet, or time is up
    const now = Date.now();
    const touches = e.nativeEvent.changedTouches?.length ? e.nativeEvent.changedTouches : [e.nativeEvent];
    for (const tc of touches) {
      const hit = boxes.current.findIndex((b) => b && tc.pageX >= b.x - 8 && tc.pageX <= b.x + b.w + 8 && tc.pageY >= b.y - 8 && tc.pageY <= b.y + b.h + 8);
      const target = (hit === 0 || hit === 1 ? hit : -1) as 0 | 1 | -1;
      if (t0.current == null) {
        if (target === -1) continue; // the clock starts on the first tap on a target
        t0.current = now;
        setRunning(true);
        timer.current = setInterval(() => {
          const el = (Date.now() - (t0.current ?? Date.now())) / 1000;
          setLeft(Math.max(0, Math.ceil(TAP_SECONDS - el)));
          if (el >= TAP_SECONDS) {
            if (timer.current) clearInterval(timer.current);
            timer.current = null;
            closed.current = true;
            setRunning(false);
            setOver(scoreTapping(taps.current, t0.current ?? 0));
            success();
          }
        }, 200);
      }
      taps.current.push({ t: now, target });
      setLit(target);
    }
  };

  const target = (i: 0 | 1) => (
    <View
      ref={refs[i]}
      onLayout={() => measure(i)}
      accessibilityLabel={t(i === 0 ? 'tools.tapTargetL' : 'tools.tapTargetR')}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: lit === i ? '#0A84FF' : '#1C1C1E', opacity: armed && over === undefined ? 1 : 0.35, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#FFF', fontSize: 22, fontWeight: '700' }}>{i === 0 ? '1' : '2'}</Text>
    </View>
  );

  return (
    <View style={{ flex: 1, gap: 16 }}>
      {over !== undefined ? (
        <View style={{ gap: 10, alignItems: 'center' }} testID="tapping-hand-over">
          <Text accessibilityRole="header" style={{ color: '#111', fontSize: 22, fontWeight: '800', textAlign: 'center' }}>
            {t('tools.tapHandOver', { n: over?.taps ?? 0 })}
          </Text>
          <Button title={hand === 'right' ? t('tools.tapNextLeft') : t('tools.tapSeeResult')} onPress={() => onDone(over)} testID="tapping-next" />
        </View>
      ) : !armed ? (
        <Button
          title={t('tools.tapStartHand', { hand: t(hand === 'right' ? 'tools.tapRightH' : 'tools.tapLeftH') })}
          onPress={() => setArmed(true)}
          testID="tapping-arm"
        />
      ) : (
        <Text accessibilityRole="timer" accessibilityLabel={running ? t('tools.stSecondsLeft', { n: left }) : t('tools.tapArmed')} style={{ color: '#111', fontSize: running ? 56 : 20, fontWeight: '800', textAlign: 'center', height: 68, lineHeight: 68 }}>
          {running ? left : t('tools.tapArmed')}
        </Text>
      )}
      <View onTouchStart={onTouch} onLayout={() => { measure(0); measure(1); }} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', backgroundColor: '#F2F2F7', borderRadius: 24 }} testID="tapping-pad">
        {target(0)}
        {target(1)}
      </View>
      {/* Hidden, not removed, while running, so the circles never move under the finger. */}
      <Text
        onPress={running || over !== undefined ? undefined : () => onDone(null)}
        accessibilityRole="button"
        accessibilityElementsHidden={running}
        importantForAccessibility={running ? 'no-hide-descendants' : 'auto'}
        style={{ color: '#333', fontSize: 16, textAlign: 'center', paddingVertical: 10, opacity: running || over !== undefined ? 0 : 1 }}>
        {t('tools.tapSkipHand')}
      </Text>
    </View>
  );
}
