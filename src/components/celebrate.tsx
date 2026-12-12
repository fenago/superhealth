import { useEffect, useState } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { useReduceMotion } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { success } from '@/lib/haptics';
import { money, onCelebrate, type Win } from '@/lib/wins';

const BITS = ['🎉', '✨', '💚', '⭐', '🎊', '💪', '🌟', '❤️'];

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

/** Confetti and a banner for real wins. Mounted once at the app root. */
export function Celebrations() {
  const c = useTheme();
  const reduce = useReduceMotion();
  const [win, setWin] = useState<(Win & { key: number }) | null>(null);
  useEffect(() => {
    onCelebrate((w) => {
      success();
      const key = Date.now();
      setWin({ ...w, key });
      setTimeout(() => setWin((cur) => (cur && cur.key === key ? null : cur)), 3400);
    });
  }, []);
  if (!win) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {!reduce ? Array.from({ length: 28 }).map((_, i) => <Piece key={`${win.key}-${i}`} i={i} emoji={BITS[(i + 3) % BITS.length]} />) : null}
      <View style={{ position: 'absolute', top: 64, left: 20, right: 20, alignItems: 'center' }}>
        <View accessibilityLiveRegion="polite" style={{ backgroundColor: c.primary, borderRadius: Radius.card, paddingVertical: 12, paddingHorizontal: 18, maxWidth: 440 }}>
          <Text style={[Type.headline, { color: c.onPrimary, textAlign: 'center' }]}>
            {win.emoji ?? '🎉'} {win.text}
            {win.saved ? ` · ${money(win.saved)} saved` : ''}
          </Text>
        </View>
      </View>
    </View>
  );
}
