import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Modal, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CostBars } from '@/components/charts';
import { GlassCard } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { intlLocale } from '@/lib/languages';
import { useLang } from '@/lib/i18n';
import type { Point } from '@/lib/screen-tests';
import { DROP_MARGIN, trendVsPast } from '@/lib/screen-tests-math';

/** Shared pieces for the tapping, spiral, thinking and color-vision screens. */

/** True while VoiceOver or TalkBack is on (those checks that need sight say so and offer what works). */
export function useScreenReader() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    // react-native-web always answers yes; on the web there's nothing to warn about.
    if (Platform.OS === 'web') return;
    AccessibilityInfo.isScreenReaderEnabled()
      .then(setOn)
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => sub.remove();
  }, []);
  return on;
}

/** A full-screen, plain white test surface (no scrolling, no scenery) with a title, help and Cancel. */
export function TestSheet({
  visible,
  title,
  help,
  onCancel,
  children,
  testID,
}: {
  visible: boolean;
  title: string;
  help?: string;
  onCancel: () => void;
  children: ReactNode;
  testID?: string;
}) {
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="none" onRequestClose={onCancel} presentationStyle="fullScreen">
      <View testID={testID} style={{ flex: 1, backgroundColor: '#FFFFFF', paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8, paddingHorizontal: 16, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text accessibilityRole="header" style={{ flex: 1, color: '#111', fontSize: 20, fontWeight: '700' }}>
            {title}
          </Text>
          <Pressable onPress={onCancel} accessibilityRole="button" hitSlop={12} style={{ minHeight: 44, justifyContent: 'center' }} testID={testID ? `${testID}-cancel` : undefined}>
            <Text style={{ color: '#333', fontSize: 17 }}>{t('tools.stCancel')}</Text>
          </Pressable>
        </View>
        {help ? <Text style={{ color: '#333', fontSize: 16, lineHeight: 22 }}>{help}</Text> : null}
        {children}
      </View>
    </Modal>
  );
}

type Kind = keyof typeof DROP_MARGIN;

/**
 * This result against the person's own past results, in plain words, with a bar chart of the last few.
 * A clear drop says it's worth mentioning to the doctor. Never names a condition.
 */
export function TrendNote({
  title,
  past,
  now,
  kind,
  lowerIsBetter,
  unit,
  testID,
}: {
  title: string;
  /** Past results, oldest first, not including `now`. */
  past: Point[];
  now: number | null;
  kind: Kind;
  lowerIsBetter: boolean;
  unit?: string;
  testID?: string;
}) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  if (now == null) return null;
  const vals = past.map((p) => p.value);
  const usualGuess = vals.length ? vals[vals.length - 1] : now;
  const { trend, usual } = trendVsPast(vals, now, lowerIsBetter, DROP_MARGIN[kind](usualGuess));
  const fmt = (n: number) => `${Math.round(n * 100) / 100}${unit ? ` ${unit}` : ''}`;
  const line =
    trend === 'first' ? t('tools.stFirst') : trend === 'drop' ? t('tools.stDrop', { usual: fmt(usual ?? 0) }) : trend === 'better' ? t('tools.stBetter', { usual: fmt(usual ?? 0) }) : t('tools.stSame', { usual: fmt(usual ?? 0) });
  const day = (at: number) => new Date(at).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric' });
  const bars = [...past.slice(-5).map((p) => ({ label: day(p.at), value: Math.round(p.value * 100) / 100 })), { label: t('tools.stToday'), value: Math.round(now * 100) / 100 }];
  return (
    <View style={{ gap: 8 }} testID={testID}>
      <Text accessibilityLiveRegion="polite" style={{ color: trend === 'drop' ? c.danger : c.text, fontSize: 15.5, lineHeight: 21, fontWeight: trend === 'drop' ? '600' : '400' }}>
        {line}
      </Text>
      {past.length ? <CostBars title={title} unit={unit} bars={bars} /> : null}
    </View>
  );
}

/** "Not a medical test" footer with what to do instead. */
export function ScreenNote({ text }: { text: string }) {
  const c = useTheme();
  return <Text style={{ color: c.textSecondary, fontSize: 12.5, lineHeight: 17 }}>{text}</Text>;
}

/** A card that says a check needs sight, and what works instead. */
export function NeedsSight({ text }: { text: string }) {
  const c = useTheme();
  return (
    <GlassCard tint="accent" gap={6}>
      <Text style={[Type.headline, { color: c.text }]}>{text}</Text>
    </GlassCard>
  );
}

