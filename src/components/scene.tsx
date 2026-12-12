/**
 * TIDE-style scenery: a full-screen, muted landscape (sky, glowing horizon, water) that changes with the
 * time of day, with slow swells and a shimmer on the horizon. White text and frosted glass sit on top.
 * Painted with gradients only (no video, no images), so it opens instantly.
 */
import { GlassView } from 'expo-glass-effect';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, type PropsWithChildren } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { NATIVE_GLASS, useReduceMotion, useReduceTransparency } from '@/components/glass';

type Palette = { sky: readonly [string, string, string]; glow: string; sea: readonly [string, string]; swell: string };

/** Muted, Tide-like palettes. Brand colors stay in the small accents, not the scenery. */
const PALETTES: Record<'dawn' | 'day' | 'dusk' | 'night', Palette> = {
  dawn: { sky: ['#9FAFC0', '#C9BFC0', '#E3C6B4'], glow: '#F4D3BC', sea: ['#7E8C9A', '#4C5866'], swell: '#E9D6CB' },
  day: { sky: ['#8796A6', '#AFA9AC', '#D2B19F'], glow: '#EBC3A8', sea: ['#6B7987', '#3B4552'], swell: '#E2CFC4' },
  dusk: { sky: ['#5F5266', '#8E6C73', '#B98A80'], glow: '#D9A08A', sea: ['#4A3D4A', '#2A2229'], swell: '#C99A8E' },
  night: { sky: ['#1C2235', '#2A2C4A', '#3B3456'], glow: '#6B5E9C', sea: ['#1A1F2D', '#0D1018'], swell: '#7D75F2' },
};

export function timeOfDay(h = new Date().getHours()): keyof typeof PALETTES {
  if (h >= 5 && h < 10) return 'dawn';
  if (h >= 10 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

function useLoop(ms: number) {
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

const fade = (hex: string) => `${hex}00`;

/** The scenery itself. Put it first, behind everything. Horizon sits at 58% of the height. */
export function Scene({ when = timeOfDay(), dim = false }: { when?: keyof typeof PALETTES; dim?: boolean }) {
  const p = PALETTES[when];
  const a = useLoop(9000);
  const b = useLoop(13000);
  const glow = useLoop(7000);

  const swell1 = useAnimatedStyle(() => ({ transform: [{ translateX: (a.get() - 0.5) * 70 }, { scaleY: 0.9 + a.get() * 0.2 }], opacity: 0.18 + a.get() * 0.1 }));
  const swell2 = useAnimatedStyle(() => ({ transform: [{ translateX: (0.5 - b.get()) * 90 }], opacity: 0.12 + b.get() * 0.1 }));
  const shimmer = useAnimatedStyle(() => ({ opacity: 0.45 + glow.get() * 0.35, transform: [{ scaleX: 0.9 + glow.get() * 0.2 }] }));

  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', overflow: 'hidden', backgroundColor: p.sea[1] }]}>
      {/* sky */}
      <LinearGradient colors={p.sky} locations={[0, 0.6, 1]} style={[styles.sky]} />
      {/* glow on the horizon */}
      <Animated.View style={[styles.glow, shimmer]}>
        <View style={[StyleSheet.absoluteFill, { backgroundImage: `radial-gradient(ellipse at 50% 100%, ${p.glow} 0%, ${fade(p.glow)} 70%)` }]} />
      </Animated.View>
      {/* water */}
      <LinearGradient colors={p.sea} style={styles.sea} />
      {/* horizon line */}
      <Animated.View style={[styles.line, { backgroundColor: p.swell }, shimmer]} />
      {/* slow swells */}
      <Animated.View style={[styles.swell, { top: '66%', backgroundImage: `radial-gradient(ellipse at 50% 50%, ${p.swell} 0%, ${fade(p.swell)} 65%)` }, swell1]} />
      <Animated.View style={[styles.swell, { top: '76%', height: 90, backgroundImage: `radial-gradient(ellipse at 40% 50%, ${p.swell} 0%, ${fade(p.swell)} 60%)` }, swell2]} />
      {/* soft vignette so white text always reads */}
      <LinearGradient colors={['rgba(0,0,0,0.18)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.28)']} locations={[0, 0.25, 0.6, 1]} style={StyleSheet.absoluteFill} />
      {/* screens full of text: a little darker, so every line reads */}
      {dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(16,14,22,0.34)' }]} /> : null}
    </View>
  );
}

/** Text and icon colors on the scene. */
export const OnScene = { text: '#FFFFFF', soft: 'rgba(255,255,255,0.72)', faint: 'rgba(255,255,255,0.45)' } as const;

/**
 * Frosted glass over the scene: real Liquid Glass on iOS 26, a see-through white elsewhere.
 * Reduce Transparency: a solid dark fill.
 */
export function Frost({ children, style, radius = 20 }: PropsWithChildren<{ style?: StyleProp<ViewStyle>; radius?: number }>) {
  const solid = useReduceTransparency();
  if (NATIVE_GLASS && !solid)
    return (
      <GlassView glassEffectStyle="clear" colorScheme="dark" style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
        {children}
      </GlassView>
    );
  return (
    <View
      style={[
        {
          borderRadius: radius,
          overflow: 'hidden',
          backgroundColor: solid ? 'rgba(30,32,40,0.92)' : 'rgba(255,255,255,0.16)',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.26)',
        },
        style,
      ]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  sky: { position: 'absolute', left: 0, right: 0, top: 0, height: '58%' },
  glow: { position: 'absolute', left: '-20%', right: '-20%', top: '38%', height: '22%' },
  sea: { position: 'absolute', left: 0, right: 0, top: '58%', bottom: 0 },
  line: { position: 'absolute', left: 0, right: 0, top: '58%', height: 1 },
  swell: { position: 'absolute', left: '-30%', right: '-30%', height: 70 },
});
