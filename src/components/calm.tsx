import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { useEffect, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { GlassBackdrop, PressableScale, useReduceMotion } from '@/components/glass';
import { useTheme } from '@/hooks/use-theme';
import { MATERIAL } from '@/lib/icons';
import { useThemePref } from '@/lib/theme-pref';

/**
 * The calm look (inspired by TIDE): a soft pastel wash in the brand colors, frosted cards,
 * plenty of air. Plain gradients and translucent fills, no live blur, so it stays fast.
 */
export function useCalm() {
  const { scheme } = useThemePref();
  const dark = scheme === 'dark';
  return {
    dark,
    wash: dark ? (['#141A2E', '#1A184C', '#0D1117'] as const) : (['#F7F3EC', '#F5F2EC', '#F1EEE8'] as const),
    card: dark ? 'rgba(14,16,26,0.6)' : 'rgba(255,255,255,0.88)',
    edge: dark ? 'rgba(255,255,255,0.14)' : 'rgba(27,32,51,0.12)',
    ink: dark ? '#F2F4F8' : '#1B2033',
    // 4.5:1+ on its card in both looks (was 66% / 58%, too faint over the scene).
    soft: dark ? 'rgba(242,244,248,0.86)' : '#4A525C',
  };
}

/** One slow loop from 0 to 1 and back. Frozen at the middle when Reduce Motion is on. */
function useDrift(ms: number) {
  const reduce = useReduceMotion();
  const t = useSharedValue(0.5);
  useEffect(() => {
    if (reduce) {
      cancelAnimation(t);
      t.set(0.5);
      return;
    }
    t.set(withRepeat(withTiming(1, { duration: ms, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(t);
  }, [reduce, ms, t]);
  return t;
}

/** Same backdrop every screen uses. */
export const CalmBackdrop = GlassBackdrop;

/** A soft ring that breathes out from behind a round button, about every 3 seconds. */
export function Breathe({ size, color }: { size: number; color: string }) {
  const t = useDrift(1600);
  const ring = useAnimatedStyle(() => ({
    opacity: 0.35 * (1 - t.get()),
    transform: [{ scale: 1 + t.get() * 0.35 }],
  }));
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          pointerEvents: 'none',
        },
        ring,
      ]}
    />
  );
}

/** A frosted card. */
export function CalmCard({ children, gap = 12, padding = 20 }: { children: ReactNode; gap?: number; padding?: number }) {
  const k = useCalm();
  return (
    <View
      style={{
        backgroundColor: k.card,
        borderRadius: 28,
        padding,
        gap,
        borderWidth: 1,
        borderColor: k.edge,
      }}
    >
      {children}
    </View>
  );
}

export function Icon({ sf, size = 22, color }: { sf: string; size?: number; color: string }) {
  return (
    <SymbolView
      name={{
        ios: sf as never,
        android: MATERIAL[sf] as never,
        web: MATERIAL[sf] as never,
      }}
      size={size}
      tintColor={color}
    />
  );
}

/** A tall pastel tile, like TIDE's categories: icon top-left, title bottom-left. */
export function CalmTile({ title, sub, sf, colors, onPress }: { title: string; sub?: string; sf: string; colors: readonly [string, string]; onPress: () => void }) {
  const c = useTheme();
  const k = useCalm();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={title}
      haptic="selection"
      onPress={onPress}
      style={{
        flexGrow: 1,
        flexBasis: '45%',
        borderRadius: 28,
        overflow: 'hidden',
      }}
    >
      <LinearGradient
        colors={k.dark ? (['rgba(14,16,26,0.62)', 'rgba(14,16,26,0.52)'] as const) : colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{
          minHeight: 132,
          gap: 12,
          padding: 18,
          justifyContent: 'space-between',
          borderRadius: 28,
          borderWidth: 1,
          borderColor: k.edge,
        }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: k.dark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.8)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon sf={sf} size={20} color={c.accent} />
        </View>
        <View>
          <Text style={{ color: k.ink, fontSize: 17, fontWeight: '600' }}>{title}</Text>
          {sub ? <Text style={{ color: k.soft, fontSize: 13 }}>{sub}</Text> : null}
        </View>
      </LinearGradient>
    </PressableScale>
  );
}
