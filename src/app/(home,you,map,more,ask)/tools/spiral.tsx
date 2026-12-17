import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';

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
import { scoreSpiral, spiralFor, spiralPoints, type DrawPoint, type SpiralResult } from '@/lib/screen-tests-math';

type Hand = 'right' | 'left';

/** Spiral drawing: trace a spiral with each hand; shake and drawing speed from how far the line strays. */
export default function SpiralScreen() {
  const c = useTheme();
  const t = useT();
  const sr = useScreenReader();
  const [hand, setHand] = useState<Hand | null>(null);
  const [res, setRes] = useState<Partial<Record<Hand, SpiralResult>>>({});
  const [past, setPast] = useState<Point[]>([]);
  const [rec, setRec] = useState<RecordState>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    pastResults(activeId(), [VITAL.spiral]).then((p) => setPast(p[VITAL.spiral]));
  }, []);

  const done = (h: Hand, r: SpiralResult | null) => {
    const next = r ? { ...res, [h]: r } : res;
    setRes(next);
    if (r) cue(t('tools.spA11yDone', { score: r.score }));
    if (h === 'right') return setHand('left');
    setHand(null);
    save(next);
  };

  const scoreNow = (r: Partial<Record<Hand, SpiralResult>>) => {
    const xs = [r.right?.score, r.left?.score].filter((x): x is number => x != null);
    return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;
  };

  const save = async (r: Partial<Record<Hand, SpiralResult>>) => {
    const s = scoreNow(r);
    if (s == null) return;
    const part = (h: Hand, x?: SpiralResult) =>
      x ? `${h} hand ${x.score} (off the line ${x.meanDevMm} mm, shake ${x.tremorMm} mm${x.tremorHz ? ` at about ${x.tremorHz} a second` : ''}, ${x.speedMm} mm/s, ${x.seconds} s)` : '';
    const context = `spiral traced on the phone screen; ${[part('right', r.right), part('left', r.left)].filter(Boolean).join('; ')}`;
    setRec(await saveResults(activeId(), 'spiral', [{ name: VITAL.spiral, value: s.toFixed(1), unit: 'score', context }]));
    setSaved(true);
    success();
  };

  const start = () => {
    setRes({});
    setRec(null);
    setSaved(false);
    pastResults(activeId(), [VITAL.spiral]).then((p) => setPast(p[VITAL.spiral]));
    setHand('right');
  };

  const now = scoreNow(res);

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.spTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.spSub')}</Muted>
      </View>

      {sr ? <NeedsSight text={t('tools.spSR')} /> : null}

      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>{t('tools.tapHowH')}</Text>
        <CheckGuide pose="tap" how={t('tools.spHow')} />
        <Muted>{t('tools.spHow')}</Muted>
        <Button title={saved ? t('tools.stAgain') : t('tools.spStart')} onPress={start} testID="spiral-start" />
      </GlassCard>

      {saved && now != null ? (
        <GlassCard tint="primary" gap={10} testID="spiral-result">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.stResultH')}
          </Text>
          <Text style={[Type.title2, { color: c.text }]}>{t('tools.spScore', { score: now })}</Text>
          {(['right', 'left'] as Hand[]).map((h) => {
            const x = res[h];
            if (!x) return null;
            return (
              <Muted key={h}>
                {t('tools.spHandLine', { hand: t(h === 'right' ? 'tools.stRight' : 'tools.stLeft'), score: x.score, dev: x.meanDevMm, shake: x.tremorMm, speed: x.speedMm })}
                {x.tremorHz ? ` ${t('tools.spHz', { hz: x.tremorHz })}` : ''}
              </Muted>
            );
          })}
          <Muted style={{ fontSize: 13 }}>{t('tools.spHelp')}</Muted>
          <TrendNote title={t('tools.spChart')} past={past} now={now} kind="spiral" lowerIsBetter testID="spiral-trend" />
          <SavedToRecord state={rec} about={[VITAL.spiral]} testID="spiral-saved" />
        </GlassCard>
      ) : null}

      <GlassCard gap={8}>
        <Muted>{t('tools.spSteady')}</Muted>
        <Button title={t('tools.spToSteady')} variant="ghost" onPress={() => router.push('/tools/steady' as never)} testID="spiral-to-steady" />
      </GlassCard>

      <ScreenNote text={t('tools.spNote')} />
      <NextSteps id="spiral" />

      <TestSheet visible={hand !== null} title={hand === 'left' ? t('tools.spLeftH') : t('tools.spRightH')} help={t('tools.spSheetHelp')} onCancel={() => setHand(null)} testID="spiral-sheet">
        {hand ? <Canvas key={hand} onDone={(r) => done(hand, r)} /> : null}
      </TestSheet>
    </Screen>
  );
}

/** The guide spiral and the person's line, drawn as dots (no graphics library needed). */
function Canvas({ onDone }: { onDone: (r: SpiralResult | null) => void }) {
  const t = useT();
  const { width, height } = useWindowDimensions();
  const size = Math.min(width - 32, height - 300, 460);
  const s = useMemo(() => spiralFor(size), [size]);
  const guide = useMemo(() => spiralPoints(s, 5), [s]);
  const pts = useRef<DrawPoint[]>([]);
  const [shown, setShown] = useState<{ x: number; y: number }[]>([]);
  const [problem, setProblem] = useState<'' | 'short' | 'partial'>('');
  const frame = useRef<number | null>(null);

  useEffect(() => () => {
    if (frame.current != null) cancelAnimationFrame(frame.current);
  }, []);

  const add = (e: GestureResponderEvent) => {
    const { locationX: x, locationY: y } = e.nativeEvent;
    pts.current.push({ x, y, t: e.nativeEvent.timestamp || Date.now() });
    if (frame.current == null)
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        // Draw a dot every ~2.5 points of line: smooth enough, few enough views.
        const out: { x: number; y: number }[] = [];
        for (const p of pts.current) {
          const l = out[out.length - 1];
          if (!l || Math.hypot(p.x - l.x, p.y - l.y) >= 2.5) out.push({ x: p.x, y: p.y });
        }
        setShown(out);
      });
  };

  const clear = () => {
    pts.current = [];
    setShown([]);
    setProblem('');
  };

  const finish = () => {
    const r = scoreSpiral(s, pts.current);
    if (!r.ok) {
      setProblem(r.problem ?? 'short');
      cue(t(r.problem === 'partial' ? 'tools.spPartial' : 'tools.spShort'));
      return;
    }
    onDone(r);
  };

  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 12 }}>
      <View
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={add}
        onResponderMove={add}
        accessibilityLabel={t('tools.spCanvas')}
        style={{ width: size, height: size, backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#D1D1D6' }}
        testID="spiral-canvas">
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: size, height: size }}>
          {guide.map((p, i) => (
            <View key={`g${i}`} style={{ position: 'absolute', left: p.x - 2, top: p.y - 2, width: 4, height: 4, borderRadius: 2, backgroundColor: '#8E8E93' }} />
          ))}
          <View style={{ position: 'absolute', left: s.cx - 7, top: s.cy - 7, width: 14, height: 14, borderRadius: 7, backgroundColor: '#34C759' }} />
          {shown.map((p, i) => (
            <View key={`d${i}`} style={{ position: 'absolute', left: p.x - 2.5, top: p.y - 2.5, width: 5, height: 5, borderRadius: 2.5, backgroundColor: '#0A60FF' }} />
          ))}
        </View>
      </View>
      {problem ? (
        <Text accessibilityLiveRegion="polite" style={{ color: '#B00020', fontSize: 16, textAlign: 'center' }}>
          {t(problem === 'partial' ? 'tools.spPartial' : 'tools.spShort')}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Pressable onPress={clear} accessibilityRole="button" style={{ paddingHorizontal: 22, paddingVertical: 14, borderRadius: 999, backgroundColor: '#E5E5EA' }} testID="spiral-clear">
          <Text style={{ color: '#111', fontSize: 17, fontWeight: '600' }}>{t('tools.spClear')}</Text>
        </Pressable>
        <Pressable onPress={finish} accessibilityRole="button" style={{ paddingHorizontal: 28, paddingVertical: 14, borderRadius: 999, backgroundColor: '#111' }} testID="spiral-done">
          <Text style={{ color: '#FFF', fontSize: 17, fontWeight: '600' }}>{t('tools.spDone')}</Text>
        </Pressable>
      </View>
      {!shown.length ? (
        <Text onPress={() => onDone(null)} accessibilityRole="button" style={{ color: '#333', fontSize: 16, paddingVertical: 8 }}>
          {t('tools.tapSkipHand')}
        </Text>
      ) : null}
    </View>
  );
}
