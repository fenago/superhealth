import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';

import { GlassCard } from '@/components/glass';
import { NextSteps } from '@/components/feature-ui';
import { SavedToRecord } from '@/components/saved-to-record';
import { NeedsSight, ScreenNote, TestSheet, TrendNote, useScreenReader } from '@/components/screen-test-ui';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { announce, success, tick } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import type { RecordState } from '@/lib/readings';
import { VITAL, pastResults, saveResults, type Point } from '@/lib/screen-tests';
import {
  CONTRAST_LEVELS,
  CONTRAST_LOW,
  PLATE_PLAN,
  SLOAN,
  contrastShouldStop,
  contrastTriplets,
  grayFor,
  lettersRight,
  makePlate,
  plateDigits,
  scoreColor,
  scoreContrast,
  type ColorResult,
} from '@/lib/screen-tests-math';

type Part = 'color' | 'contrast';
const NAMES = [VITAL.color, VITAL.contrast];

/** Color vision (generated dot plates) and contrast vision (fading letters). A screen, not an eye exam. */
export default function ColorVision() {
  const c = useTheme();
  const t = useT();
  const sr = useScreenReader();
  const [part, setPart] = useState<Part | null>(null);
  const [color, setColor] = useState<ColorResult | null>(null);
  const [cs, setCs] = useState<number | null>(null);
  const [past, setPast] = useState<Record<string, Point[]>>({});
  const [rec, setRec] = useState<RecordState>(null);

  useEffect(() => {
    pastResults(activeId(), NAMES).then(setPast);
  }, []);

  const open = (p: Part) => {
    setRec(null);
    pastResults(activeId(), NAMES).then(setPast);
    setPart(p);
  };

  const colorDone = async (r: ColorResult) => {
    setColor(r);
    setPart(null);
    announce(t('tools.cvColorLine', { n: r.correct, total: r.total }));
    setRec(
      await saveResults(activeId(), 'colorvision', [
        { name: VITAL.color, value: String(r.correct), unit: `of ${r.total} plates`, context: `generated dot plates on the phone screen; red-green ${r.redGreen.correct} of ${r.redGreen.total}, blue-yellow ${r.blueYellow.correct} of ${r.blueYellow.total}` },
      ]),
    );
    success();
  };

  const contrastDone = async (score: number) => {
    setCs(score);
    setPart(null);
    announce(t('tools.cvCsLine', { cs: score.toFixed(2) }));
    setRec(await saveResults(activeId(), 'colorvision', [{ name: VITAL.contrast, value: score.toFixed(2), unit: 'logCS', context: 'fading letters on a white phone screen at arm’s length (Pelli-Robson style); a phone can show up to 1.95' }]));
    success();
  };

  const flagText =
    color?.flag === 'redGreen' ? t('tools.cvFlagRG') : color?.flag === 'blueYellow' ? t('tools.cvFlagBY') : color?.flag === 'both' ? t('tools.cvFlagBoth') : t('tools.cvFlagNone');

  return (
    <Screen noTopInset>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.cvTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.cvSub')}</Muted>
      </View>

      {sr ? <NeedsSight text={t('tools.cvSR')} /> : null}

      <GlassCard gap={6}>
        <Text style={[Type.headline, { color: c.text }]}>{t('tools.cvBeforeH')}</Text>
        <Muted>{t('tools.cvBefore1')}</Muted>
        <Muted>{t('tools.cvBefore2')}</Muted>
        <Muted>{t('tools.cvBefore3')}</Muted>
      </GlassCard>

      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>{t('tools.cvColorH')}</Text>
        <Muted>{t('tools.cvColorHow')}</Muted>
        <Button title={color ? t('tools.stAgain') : t('tools.cvColorStart')} onPress={() => open('color')} testID="cv-color-start" />
      </GlassCard>

      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>{t('tools.cvCsH')}</Text>
        <Muted>{t('tools.cvCsHow')}</Muted>
        <Button title={cs != null ? t('tools.stAgain') : t('tools.cvCsStart')} variant={color && cs == null ? 'primary' : 'ghost'} onPress={() => open('contrast')} testID="cv-contrast-start" />
      </GlassCard>

      {color || cs != null ? (
        <GlassCard tint="primary" gap={10} testID="cv-result">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.stResultH')}
          </Text>
          {color ? (
            <View style={{ gap: 4 }}>
              <Text style={[Type.title3, { color: c.text }]}>{t('tools.cvColorLine', { n: color.correct, total: color.total })}</Text>
              <Muted>{t('tools.cvAxes', { rg: color.redGreen.correct, rgN: color.redGreen.total, by: color.blueYellow.correct, byN: color.blueYellow.total })}</Muted>
              <Text style={{ color: color.flag === 'none' ? c.text : c.danger, fontSize: 15.5, lineHeight: 21, fontWeight: color.flag === 'none' ? '400' : '600' }}>{flagText}</Text>
              <TrendNote title={t('tools.cvChartColor')} past={past[VITAL.color] ?? []} now={color.correct} kind="plates" lowerIsBetter={false} testID="cv-trend-color" />
            </View>
          ) : null}
          {cs != null ? (
            <View style={{ gap: 4 }}>
              <Text style={[Type.title3, { color: c.text }]}>{t('tools.cvCsLine', { cs: cs.toFixed(2) })}</Text>
              <Text style={{ color: cs < CONTRAST_LOW ? c.danger : c.text, fontSize: 15.5, lineHeight: 21, fontWeight: cs < CONTRAST_LOW ? '600' : '400' }}>{cs < CONTRAST_LOW ? t('tools.cvCsLow') : t('tools.cvCsOk')}</Text>
              <TrendNote title={t('tools.cvChartCs')} past={past[VITAL.contrast] ?? []} now={cs} kind="contrast" lowerIsBetter={false} testID="cv-trend-contrast" />
            </View>
          ) : null}
          <SavedToRecord state={rec} about={[VITAL.color, VITAL.contrast]} testID="cv-saved" />
        </GlassCard>
      ) : null}

      <GlassCard gap={8}>
        <Muted>{t('tools.cvAmsler')}</Muted>
        <Button title={t('tools.cvToVision')} variant="ghost" onPress={() => router.push('/tools/vision' as never)} testID="cv-to-vision" />
      </GlassCard>

      <ScreenNote text={t('tools.cvNote')} />
      <NextSteps id="colorvision" />

      <TestSheet visible={part === 'color'} title={t('tools.cvColorH')} help={t('tools.cvPlateHelp')} onCancel={() => setPart(null)} testID="cv-color-sheet">
        {part === 'color' ? <Plates onDone={colorDone} /> : null}
      </TestSheet>
      <TestSheet visible={part === 'contrast'} title={t('tools.cvCsH')} help={t('tools.cvLetterHelp')} onCancel={() => setPart(null)} testID="cv-contrast-sheet">
        {part === 'contrast' ? <Letters onDone={contrastDone} /> : null}
      </TestSheet>
    </Screen>
  );
}

const key = { minWidth: 52, minHeight: 52, borderRadius: 14, backgroundColor: '#E5E5EA', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 } as const;
const keyText = { color: '#111', fontSize: 22, fontWeight: '700' } as const;

/** One practice plate everyone can read, then 9 scored plates; answer with the number or "No number". */
function Plates({ onDone }: { onDone: (r: ColorResult) => void }) {
  const t = useT();
  const { width, height } = useWindowDimensions();
  const size = Math.min(width - 32, height - 380, 360);
  const [seed] = useState(() => Math.floor(Math.random() * 1e9));
  const digits = useMemo(() => plateDigits(seed), [seed]);
  const [i, setI] = useState(0); // 0 = practice
  const answers = useRef<(number | null)[]>([]);
  const plate = useMemo(() => makePlate(i === 0 ? 'demo' : PLATE_PLAN[i - 1], digits[i], size, seed + i * 7919), [i, digits, size, seed]);

  const pick = (n: number | null) => {
    tick();
    if (i > 0) answers.current[i - 1] = n;
    if (i >= PLATE_PLAN.length) return onDone(scoreColor(PLATE_PLAN, digits.slice(1), answers.current));
    setI(i + 1);
  };

  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 10 }}>
      <Text style={{ color: '#333', fontSize: 15 }}>{i === 0 ? t('tools.cvPractice') : t('tools.cvPlateN', { n: i, total: PLATE_PLAN.length })}</Text>
      <View accessible accessibilityLabel={t('tools.cvPlateA11y')} style={{ width: size, height: size }} testID="cv-plate">
        {plate.dots.map((d, k) => (
          <View key={k} style={{ position: 'absolute', left: d.x - d.r, top: d.y - d.r, width: d.r * 2, height: d.r * 2, borderRadius: d.r, backgroundColor: d.color }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, maxWidth: 360 }}>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
          <Pressable key={n} onPress={() => pick(n)} accessibilityRole="button" accessibilityLabel={String(n)} style={key} testID={`cv-num-${n}`}>
            <Text style={keyText}>{n}</Text>
          </Pressable>
        ))}
        <Pressable onPress={() => pick(null)} accessibilityRole="button" style={key} testID="cv-num-none">
          <Text style={[keyText, { fontSize: 16 }]}>{t('tools.cvNoNumber')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Three letters at a time, each set fainter; tap the letters you see. Stops when fewer than 2 are right. */
function Letters({ onDone }: { onDone: (score: number) => void }) {
  const t = useT();
  const [seed] = useState(() => Math.floor(Math.random() * 1e9));
  const trips = useMemo(() => contrastTriplets(seed), [seed]);
  const [lvl, setLvl] = useState(0);
  const [said, setSaid] = useState<string[]>([]);
  const right = useRef<number[]>([]);
  const gray = grayFor(CONTRAST_LEVELS[lvl]).gray;

  const next = (letters: string[]) => {
    const n = lettersRight(trips[lvl], letters);
    right.current[lvl] = n;
    setSaid([]);
    if (contrastShouldStop(n) || lvl >= CONTRAST_LEVELS.length - 1) return onDone(scoreContrast(right.current));
    setLvl(lvl + 1);
  };

  const add = (l: string) => {
    tick();
    const s = [...said, l];
    if (s.length >= 3) return next(s);
    setSaid(s);
  };

  return (
    <View style={{ flex: 1, gap: 12 }}>
      <Text style={{ color: '#333', fontSize: 15, textAlign: 'center' }}>{t('tools.cvSetN', { n: lvl + 1, total: CONTRAST_LEVELS.length })}</Text>
      <View accessible accessibilityLabel={t('tools.cvLettersA11y')} style={{ flex: 1, minHeight: 140, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 28, backgroundColor: '#FFFFFF' }} testID="cv-letters">
        {trips[lvl].map((l, k) => (
          <Text key={k} allowFontScaling={false} style={{ color: `rgb(${gray},${gray},${gray})`, fontSize: 76, fontWeight: '700' }}>
            {l}
          </Text>
        ))}
      </View>
      <Text style={{ color: '#111', fontSize: 18, textAlign: 'center', minHeight: 26 }} accessibilityLiveRegion="polite">
        {said.join('  ')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
        {SLOAN.map((l) => (
          <Pressable key={l} onPress={() => add(l)} accessibilityRole="button" accessibilityLabel={l} style={key} testID={`cv-letter-${l}`}>
            <Text style={keyText}>{l}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable onPress={() => next(said)} accessibilityRole="button" style={[key, { alignSelf: 'center', paddingHorizontal: 20 }]} testID="cv-letters-none">
        <Text style={[keyText, { fontSize: 16 }]}>{said.length ? t('tools.cvNoMore') : t('tools.cvCantSee')}</Text>
      </Pressable>
    </View>
  );
}
