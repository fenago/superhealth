/**
 * One way to celebrate (imagineer.md, "The Path"):
 * - Relief glow, for every win: a calm card whose accent edge brightens once, a success haptic,
 *   and a warm line. The accent is the promise's color (doctor teal, medicine green, labs violet).
 * - Confetti only for money milestones the person chose to log (each $100 saved this year).
 * - Everything is spoken to VoiceOver with announce(), stays up longer when a screen reader is on,
 *   and holds still with Reduce Motion.
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Dimensions, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';

import { useReduceMotion } from '@/components/glass';
import { BottomTabInset, Radius, Type, type ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { announce, success } from '@/lib/haptics';
import { PROMISE_IDS, PROMISES } from '@/lib/promises';
import { money, onCelebrate, startOfYear, totalSaved, useWins, type Win } from '@/lib/wins';

const BITS = ['✨', '💚', '⭐', '🌟', '💰'];
const MILESTONE = 100;

function Piece({ i, emoji }: { i: number; emoji: string }) {
  const { width, height } = Dimensions.get('window');
  const y = useSharedValue(-40);
  const r = useSharedValue(0);
  const x = ((i * 37) % 100) / 100;
  useEffect(() => {
    y.value = withDelay((i % 8) * 70, withTiming(height + 60, { duration: 1700 + (i % 5) * 260, easing: Easing.in(Easing.quad) }));
    r.value = withTiming((i % 2 ? 1 : -1) * 360, { duration: 2300 });
  }, [height, i, r, y]);
  const st = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }, { rotate: `${r.value}deg` }] }));
  return <Animated.Text style={[{ position: 'absolute', top: 0, left: x * (width - 34), fontSize: 22 + (i % 3) * 6 }, st]}>{emoji}</Animated.Text>;
}

/** The promise a win belongs to, from its icon (🩺 doctor, 💊 medicine, 🧪 labs). */
function accentFor(w: Win): ThemeColor {
  const id = PROMISE_IDS.find((p) => PROMISES[p].emoji === w.emoji);
  return id ? PROMISES[id].color : 'primary';
}

/**
 * The relief glow: an accent edge that brightens once, then settles. Put it inside any card with
 * `position: 'relative'` and `overflow: 'hidden'` (e.g. the Answer Card) and change `trigger` to glow
 * again. Reduce Motion: shows the settled edge with no animation.
 */
export function ReliefEdge({ color, trigger = 0, width = 5 }: { color: string; trigger?: number | string; width?: number }) {
  const reduce = useReduceMotion();
  const glow = useSharedValue(reduce ? 1 : 0.35);
  useEffect(() => {
    if (reduce) {
      glow.set(1);
      return;
    }
    glow.set(0.35);
    glow.set(withSequence(withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }), withTiming(0.8, { duration: 900 })));
  }, [trigger, reduce, glow]);
  const edge = useAnimatedStyle(() => ({ opacity: glow.get() }));
  const halo = useAnimatedStyle(() => ({ opacity: reduce ? 0 : Math.max(0, (glow.get() - 0.8) / 0.2) * 0.35 }));
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { flexDirection: 'row', pointerEvents: 'none' }]}>
      <Animated.View style={[{ width, backgroundColor: color }, edge]} />
      <Animated.View style={[{ width: 28, backgroundImage: `linear-gradient(to right, ${color}, transparent)` }, halo]} />
    </View>
  );
}

type Shown = Win & { key: number; accent: ThemeColor; warm: string; milestone?: number };

/** The relief glow banner, and confetti for money milestones. Mounted once at the app root. */
export function Celebrations() {
  const c = useTheme();
  const t = useT();
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();
  const wins = useWins();
  const winsRef = useRef(wins);
  const tRef = useRef(t);
  useEffect(() => {
    winsRef.current = wins;
    tRef.current = t;
  }, [wins, t]);
  const [win, setWin] = useState<Shown | null>(null);

  useEffect(() => {
    onCelebrate((w) => {
      success();
      const tr = tRef.current;
      const key = Date.now();
      const warm = tr((['celebrate.warm1', 'celebrate.warm2', 'celebrate.warm3'] as const)[key % 3]);
      // Confetti only when a logged saving crosses the next $100 this year.
      let milestone: number | undefined;
      if (w.saved) {
        const before = totalSaved(
          winsRef.current.filter((x) => x.t !== w.t),
          startOfYear(),
        );
        const after = before + w.saved;
        if (Math.floor(after / MILESTONE) > Math.floor(before / MILESTONE)) milestone = after;
      }
      setWin({ ...w, key, accent: accentFor(w), warm, milestone });
      const spoken = [
        w.text,
        w.saved ? tr('celebrate.saved', { amount: money(w.saved) }) : '',
        milestone ? tr('celebrate.milestone', { amount: money(milestone) }) : warm,
      ]
        .filter(Boolean)
        .join('. ');
      announce(spoken);
      const hide = (ms: number) => setTimeout(() => setWin((cur) => (cur && cur.key === key ? null : cur)), ms);
      // Longer when a screen reader is on, so there is time to hear it and find it (WCAG 2.2.1).
      AccessibilityInfo.isScreenReaderEnabled()
        .then((sr) => hide(sr ? 9000 : 4200))
        .catch(() => hide(4200));
    });
  }, []);

  if (!win) return null;
  const accent = c[win.accent];
  // Promise colors are text-safe in both looks; the cyan primary is only a fill, so its text is plain ink.
  const accentText = win.accent === 'primary' ? c.text : accent;
  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }]}>
      {win.milestone && !reduce ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
          {Array.from({ length: 24 }).map((_, i) => (
            <Piece key={`${win.key}-${i}`} i={i} emoji={BITS[i % BITS.length]} />
          ))}
        </View>
      ) : null}
      <View style={[styles.wrap, win.low ? { top: undefined, bottom: insets.bottom + BottomTabInset + 16 } : null]}>
        <View
          accessibilityLiveRegion="polite"
          style={[styles.card, { backgroundColor: c.glassFillOpaque, borderColor: c.line, boxShadow: `0px 10px 30px ${c.shadow}` }]}>
          <ReliefEdge color={accent} trigger={win.key} />
          <Text style={[Type.headline, { color: c.text }]}>{win.text}</Text>
          {win.saved ? <Text style={[Type.subheadline, { color: accentText, fontWeight: '700' }]}>{t('celebrate.saved', { amount: money(win.saved) })}</Text> : null}
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>
            {win.milestone ? t('celebrate.milestone', { amount: money(win.milestone) }) : win.warm}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 64, left: 16, right: 16, alignItems: 'center' },
  card: {
    width: '100%',
    maxWidth: 440,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingVertical: 14,
    paddingStart: 22,
    paddingEnd: 18,
    gap: 4,
  },
});
