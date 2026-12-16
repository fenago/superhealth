import * as Speech from 'expo-speech';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { GlassCard } from '@/components/glass';
import { NextSteps } from '@/components/feature-ui';
import { SavedToRecord } from '@/components/saved-to-record';
import { NeedsSight, ScreenNote, TestSheet, TrendNote, useScreenReader } from '@/components/screen-test-ui';
import { Field } from '@/components/tool-ui';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { announce, success, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { ttsLocale } from '@/lib/languages';
import { activeId } from '@/lib/people';
import type { RecordState } from '@/lib/readings';
import { VITAL, pastResults, saveResults, type Point } from '@/lib/screen-tests';
import { TRAIL_DOTS, recallWaitLeft, scoreRecall, scoreTrail, trailLabels, trailLayout, wordList, type TrailKind, type TrailResult, type TrailTap } from '@/lib/screen-tests-math';

type Mode = 'full' | 'trails' | 'words';
type Step = 'intro' | 'learn' | 'A' | 'B' | 'wait' | 'recall' | 'done';
const NAMES = [VITAL.trailA, VITAL.trailB, VITAL.words];
/** One clock for the start and every tap (event timestamps use different clocks on web and iOS). */
const clock = () => Date.now();
/** The dot under a touch (closest centre within reach), or -1. */
function hitDot(dots: { x: number; y: number }[], x: number, y: number, reach: number): number {
  let best = -1;
  let bestD = reach * reach;
  dots.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/**
 * Memory and thinking: connect-the-dots (numbers, then numbers and letters in turn) and five words to
 * remember, asked again after at least 3 minutes. Compared only with the person's own past results.
 */
export default function Thinking() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const sr = useScreenReader();
  const [mode, setMode] = useState<Mode>('full');
  const [step, setStep] = useState<Step>('intro');
  const [past, setPast] = useState<Record<string, Point[]>>({});
  const [trail, setTrail] = useState<Partial<Record<TrailKind, TrailResult>>>({});
  const [shownAt, setShownAt] = useState(0);
  const [wait, setWait] = useState(0);
  const [answer, setAnswer] = useState('');
  const [recall, setRecall] = useState<{ count: number; found: string[] } | null>(null);
  const [rec, setRec] = useState<RecordState>(null);

  useEffect(() => {
    pastResults(activeId(), NAMES).then(setPast);
    return () => {
      Speech.stop();
    };
  }, []);

  // Picked when a check starts (a new list each time), so the words never change mid-check.
  const [words, setWords] = useState<string[]>([]);

  // The in-app wait before recall (no notification): counts down from when the words were shown.
  useEffect(() => {
    if (step !== 'wait') return;
    const tickWait = () => setWait(recallWaitLeft(shownAt, Date.now()));
    tickWait();
    const id = setInterval(tickWait, 1000);
    return () => clearInterval(id);
  }, [step, shownAt]);
  useEffect(() => {
    if (step === 'wait' && wait === 0) announce(t('tools.thWaitDone'));
  }, [step, wait, t]);

  const begin = async (m: Mode) => {
    setMode(m);
    setTrail({});
    setRecall(null);
    setAnswer('');
    setRec(null);
    const p = await pastResults(activeId(), NAMES);
    setPast(p);
    setWords(wordList(lang, p[VITAL.words].length));
    setStep(m === 'trails' ? 'A' : 'learn');
  };

  const learned = () => {
    Speech.stop();
    setShownAt(Date.now());
    setStep(mode === 'full' ? 'A' : 'wait');
  };

  const trailDone = (k: TrailKind, r: TrailResult | null) => {
    const next = r ? { ...trail, [k]: r } : trail;
    setTrail(next);
    if (k === 'A') return setStep('B');
    if (mode === 'full') return setStep('wait');
    finish(next, null);
  };

  const finish = async (tr: Partial<Record<TrailKind, TrailResult>>, rc: { count: number; found: string[] } | null) => {
    setStep('done');
    const rows: { name: string; value: string; unit: string; context: string }[] = [];
    const ctx = (k: TrailKind, r: TrailResult) => `connect-the-dots ${k === 'A' ? '1 to 15' : '1-A-2-B to 8'} on the phone screen, ${r.errors} wrong taps`;
    if (tr.A?.done && tr.A.seconds > 0) rows.push({ name: VITAL.trailA, value: String(tr.A.seconds), unit: 's', context: ctx('A', tr.A) });
    if (tr.B?.done && tr.B.seconds > 0) rows.push({ name: VITAL.trailB, value: String(tr.B.seconds), unit: 's', context: ctx('B', tr.B) });
    if (rc) rows.push({ name: VITAL.words, value: String(rc.count), unit: 'of 5', context: `5 words, asked again after about ${Math.round((Date.now() - shownAt) / 60000)} minutes` });
    if (!rows.length) return;
    setRec(await saveResults(activeId(), 'thinking', rows));
    success();
  };

  const submitRecall = () => {
    const r = scoreRecall(answer, words);
    setRecall(r);
    announce(t('tools.thWordsA11y', { n: r.count }));
    finish(trail, r);
  };

  const say = () => Speech.speak(words.join(', '), { language: ttsLocale(lang), rate: 0.8 });

  return (
    <Screen noTopInset>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.thTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.thSub')}</Muted>
      </View>

      {sr ? <NeedsSight text={t('tools.thSR')} /> : null}

      {step === 'intro' || step === 'done' ? (
        <GlassCard gap={8}>
          <Text style={[Type.headline, { color: c.text }]}>{t('tools.thFullH')}</Text>
          <Muted>{t('tools.thFullHow')}</Muted>
          <Button title={step === 'done' ? t('tools.stAgain') : t('tools.thStartFull')} variant={sr ? 'ghost' : 'primary'} onPress={() => begin('full')} testID="thinking-full" />
          <Button title={t('tools.thStartTrails')} variant="ghost" onPress={() => begin('trails')} testID="thinking-trails" />
          <Button title={t('tools.thStartWords')} variant={sr ? 'primary' : 'ghost'} onPress={() => begin('words')} testID="thinking-words" />
        </GlassCard>
      ) : null}

      {step === 'learn' ? (
        <GlassCard tint="primary" gap={10} testID="thinking-learn">
          <Text style={[Type.headline, { color: c.text }]}>{t('tools.thLearnH')}</Text>
          <Muted>{t('tools.thLearnHow')}</Muted>
          <View accessible accessibilityLabel={words.join(', ')} style={{ gap: 4, paddingVertical: 6 }}>
            {words.map((w) => (
              <Text key={w} style={{ color: c.text, fontSize: 30, fontWeight: '700', textAlign: 'center' }}>
                {w}
              </Text>
            ))}
          </View>
          <Button title={t('tools.thSay')} variant="ghost" onPress={say} testID="thinking-say" />
          <Button title={t('tools.thLearned')} onPress={learned} testID="thinking-learned" />
        </GlassCard>
      ) : null}

      {step === 'wait' ? (
        <GlassCard tint="primary" gap={10} testID="thinking-wait">
          <Text style={[Type.headline, { color: c.text }]}>{wait > 0 ? t('tools.thWaitH') : t('tools.thWaitDone')}</Text>
          {wait > 0 ? (
            <>
              <Text accessibilityRole="timer" accessibilityLabel={t('tools.thWaitA11y', { m: Math.floor(wait / 60), s: wait % 60 })} style={{ color: c.text, fontSize: 52, fontWeight: '800', textAlign: 'center' }}>
                {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
              </Text>
              <Muted>{t('tools.thFiller')}</Muted>
            </>
          ) : null}
          <Button title={t('tools.thRecallNow')} variant={wait > 0 ? 'ghost' : 'primary'} onPress={() => wait === 0 && setStep('recall')} testID="thinking-recall-now" />
        </GlassCard>
      ) : null}

      {step === 'recall' ? (
        <GlassCard tint="primary" gap={10} testID="thinking-recall">
          <Text style={[Type.headline, { color: c.text }]}>{t('tools.thRecallH')}</Text>
          <Muted>{t('tools.thRecallHow')}</Muted>
          <Field value={answer} onChangeText={setAnswer} multiline autoCorrect={false} autoCapitalize="none" accessibilityLabel={t('tools.thRecallH')} placeholder={t('tools.thRecallPh')} testID="thinking-answer" />
          <Button title={t('tools.thRecallDone')} onPress={submitRecall} testID="thinking-recall-done" />
        </GlassCard>
      ) : null}

      {step === 'done' ? (
        <GlassCard tint="primary" gap={10} testID="thinking-result">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.stResultH')}
          </Text>
          {(['A', 'B'] as TrailKind[]).map((k) => {
            const r = trail[k];
            if (!r?.done) return null;
            return (
              <View key={k} style={{ gap: 4 }}>
                <Text style={[Type.title3, { color: c.text }]}>{t(k === 'A' ? 'tools.thTrailALine' : 'tools.thTrailBLine', { s: r.seconds, n: r.errors })}</Text>
                <TrendNote title={t(k === 'A' ? 'tools.thChartA' : 'tools.thChartB')} past={past[k === 'A' ? VITAL.trailA : VITAL.trailB] ?? []} now={r.seconds} kind="trail" lowerIsBetter unit="s" testID={`thinking-trend-${k}`} />
              </View>
            );
          })}
          {recall ? (
            <View style={{ gap: 4 }}>
              <Text style={[Type.title3, { color: c.text }]}>{t('tools.thWordsLine', { n: recall.count })}</Text>
              <Muted>{t('tools.thWordsWere', { words: words.join(', ') })}</Muted>
              <TrendNote title={t('tools.thChartW')} past={past[VITAL.words] ?? []} now={recall.count} kind="words" lowerIsBetter={false} testID="thinking-trend-words" />
            </View>
          ) : null}
          <Muted style={{ fontSize: 13 }}>{t('tools.thHelp')}</Muted>
          <SavedToRecord state={rec} about={[VITAL.words, VITAL.trailA, VITAL.trailB]} testID="thinking-saved" />
        </GlassCard>
      ) : null}

      <ScreenNote text={t('tools.thNote')} />
      <NextSteps id="thinking" />

      <TestSheet
        visible={step === 'A' || step === 'B'}
        title={step === 'B' ? t('tools.thTrailBH') : t('tools.thTrailAH')}
        help={step === 'B' ? t('tools.thTrailBHow') : t('tools.thTrailAHow')}
        onCancel={() => setStep(mode === 'full' && shownAt ? 'wait' : 'intro')}
        testID="thinking-sheet">
        {step === 'A' || step === 'B' ? <Board key={step} kind={step} onDone={(r) => trailDone(step, r)} /> : null}
      </TestSheet>
    </Screen>
  );
}

/** The dots. The clock starts with Start; a wrong dot flashes red and counts as an error. */
function Board({ kind, onDone }: { kind: TrailKind; onDone: (r: TrailResult | null) => void }) {
  const t = useT();
  const labels = useMemo(() => trailLabels(kind), [kind]);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [seed] = useState(() => Math.floor(Math.random() * 1e9));
  const R = 25;
  const dots = useMemo(() => (box ? trailLayout(TRAIL_DOTS, box.w, box.h, R, seed) : []), [box, seed]);
  const [t0, setT0] = useState<number | null>(null);
  const taps = useRef<TrailTap[]>([]);
  const [next, setNext] = useState(0);
  const [wrong, setWrong] = useState<number | null>(null);

  const tap = (i: number, at: number) => {
    if (t0 == null) return;
    taps.current.push({ t: at, index: i });
    const r = scoreTrail(taps.current, t0);
    if (i !== next && i !== next - 1) {
      setWrong(i);
      tick();
      setTimeout(() => setWrong((w) => (w === i ? null : w)), 450);
    }
    setNext(r.next);
    if (r.done) onDone(r);
  };

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View
        onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        // The board itself takes the touch and finds the dot under the finger: a Pressable per dot
        // dropped quick taps, which is exactly how people tap in a timed test.
        onStartShouldSetResponder={() => t0 != null}
        onResponderGrant={(e) => {
          const { locationX: x, locationY: y } = e.nativeEvent;
          const i = hitDot(dots, x, y, R + 8);
          if (i >= 0) tap(i, clock());
        }}
        style={{ flex: 1, backgroundColor: '#F2F2F7', borderRadius: 20 }}
        testID="thinking-board">
        {t0 != null
          ? dots.map((p, i) => {
              const done = i < next;
              const bad = wrong === i;
              return (
                <View
                  key={i}
                  pointerEvents="none"
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={labels[i]}
                  onAccessibilityTap={() => tap(i, clock())}
                  testID={`trail-dot-${labels[i]}`}
                  style={{ position: 'absolute', left: p.x - R, top: p.y - R, width: 2 * R, height: 2 * R, borderRadius: R, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#111', backgroundColor: bad ? '#FF3B30' : done ? '#34C759' : '#FFFFFF' }}>
                  <Text allowFontScaling={false} style={{ color: '#111', fontSize: 19, fontWeight: '700' }}>
                    {labels[i]}
                  </Text>
                </View>
              );
            })
          : null}
        {t0 == null ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 }}>
            <Text style={{ color: '#111', fontSize: 18, textAlign: 'center' }}>{kind === 'A' ? t('tools.thTrailAHow') : t('tools.thTrailBHow')}</Text>
            <Pressable onPress={() => setT0(clock())} accessibilityRole="button" style={{ backgroundColor: '#111', paddingHorizontal: 32, paddingVertical: 16, borderRadius: 999 }} testID="thinking-go">
              <Text style={{ color: '#FFF', fontSize: 18, fontWeight: '700' }}>{t('tools.thGo')}</Text>
            </Pressable>
            <Text onPress={() => onDone(null)} accessibilityRole="button" style={{ color: '#333', fontSize: 16, paddingVertical: 8 }}>
              {t('tools.thSkipTrail')}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}
