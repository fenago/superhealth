/**
 * Glass primitives for Super Health.
 * - Native Liquid Glass (expo-glass-effect GlassView) on iOS 26+ when the API is present.
 * - Translucent surface + hairline stroke everywhere else, and an opaque surface when
 *   Reduce Transparency is on.
 * - Every animation respects Reduce Motion (swaps movement for a short cross-fade or nothing).
 */
import { LinearGradient } from 'expo-linear-gradient';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable, type GlassStyle } from 'expo-glass-effect';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import {
  Children,
  isValidElement,
  useEffect,
  useSyncExternalStore,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn as RFadeIn,
  FadeInUp,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { Elevation, Motion, Radius, Spacing, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { press as hapticLight, tick as hapticSelection } from '@/lib/haptics';
import { useMotion } from '@/lib/motion-pref';
import { useThemePref } from '@/lib/theme-pref';

/* ------------------------------------------------------------------ */
/* Accessibility flags (one native listener each, shared by all users) */
/* ------------------------------------------------------------------ */

function makeFlag(start: (set: (v: boolean) => void, done: () => void) => void) {
  let value = false;
  let ready = false;
  let started = false;
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((f) => f());
  const set = (v: boolean) => {
    const changed = v !== value || !ready;
    value = v;
    ready = true;
    if (changed) notify();
  };
  const done = () => {
    if (ready) return;
    ready = true;
    notify();
  };
  const begin = () => {
    if (started) return;
    started = true;
    start(set, done);
  };
  return {
    subscribe(cb: () => void) {
      begin();
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    get: () => value,
    /** True once the phone has answered at least once. */
    ready: () => ready,
    begin,
  };
}

const reduceMotionFlag = makeFlag((set, done) => {
  AccessibilityInfo.isReduceMotionEnabled().then(set).catch(done);
  AccessibilityInfo.addEventListener('reduceMotionChanged', set);
});
// Ask right away at launch, so the answer is usually back before the first scene mounts.
reduceMotionFlag.begin();

const reduceTransparencyFlag = makeFlag((set) => {
  if (Platform.OS !== 'ios') return; // iOS-only setting
  AccessibilityInfo.isReduceTransparencyEnabled().then(set).catch(() => {});
  AccessibilityInfo.addEventListener('reduceTransparencyChanged', set);
});

/** True when Settings > Accessibility > Motion > Reduce Motion is on. Live-updates. */
export function useReduceMotion(): boolean {
  const system = useSyncExternalStore(reduceMotionFlag.subscribe, reduceMotionFlag.get, () => false);
  const motion = useMotion();
  return system || !motion;
}

/**
 * False until the phone has said whether Reduce Motion is on. Moving things (the scene video) wait for
 * this, so a person who turned on Reduce Motion never sees a flash of movement at launch.
 */
export function useMotionSettled(): boolean {
  return useSyncExternalStore(reduceMotionFlag.subscribe, reduceMotionFlag.ready, () => true);
}

/** True when Settings > Accessibility > Display & Text Size > Reduce Transparency is on (iOS). */
export function useReduceTransparency(): boolean {
  return useSyncExternalStore(reduceTransparencyFlag.subscribe, reduceTransparencyFlag.get, () => false);
}

/** Native Liquid Glass can be drawn on this device (iOS 26+, API present). Read once. */
export const NATIVE_GLASS = Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** 'native' = real Liquid Glass, 'translucent' = fallback glass, 'opaque' = Reduce Transparency. */
export type GlassMode = 'native' | 'translucent' | 'opaque';
export function useGlassMode(): GlassMode {
  const reduceTransparency = useReduceTransparency();
  if (reduceTransparency) return 'opaque';
  return NATIVE_GLASS ? 'native' : 'translucent';
}

/* ------------------------------------------------------------------ */
/* Backdrop: the soft mesh that glass sits on                          */
/* ------------------------------------------------------------------ */

const fade = (hex: string) => `${hex}00`; // same hue at 0 alpha (avoids grey banding)

/** One slow 0..1..0 loop. Frozen at the middle when Reduce Motion is on or animation is off. */
function useDrift(ms: number, on = true) {
  const reduceMotion = useReduceMotion();
  const t = useSharedValue(0.5);
  useEffect(() => {
    if (!on || reduceMotion) {
      cancelAnimation(t);
      t.set(0.5);
      return;
    }
    t.set(withRepeat(withTiming(1, { duration: ms, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(t);
  }, [on, reduceMotion, ms, t]);
  return t;
}

/**
 * The calm backdrop (inspired by TIDE): a soft pastel wash in the brand colors with two
 * glows that drift very slowly. Plain gradients, no live blur, so it stays fast.
 * Put it first inside a screen, behind the ScrollView.
 */
export function GlassBackdrop({ animated = true }: { animated?: boolean }) {
  const c = useTheme();
  const { scheme } = useThemePref();
  const dark = scheme === 'dark';
  const a = useDrift(16000, animated);
  const b = useDrift(22000, animated);
  const glowA = useAnimatedStyle(() => ({
    transform: [{ translateX: (a.get() - 0.5) * 90 }, { translateY: (b.get() - 0.5) * 60 }, { scale: 1 + a.get() * 0.12 }],
  }));
  const glowB = useAnimatedStyle(() => ({
    transform: [{ translateX: (0.5 - b.get()) * 80 }, { translateY: (a.get() - 0.5) * 70 }, { scale: 1.1 - b.get() * 0.1 }],
  }));
  const wash = dark ? (['#141A2E', '#1A184C', '#0D1117'] as const) : (['#F7F3EC', '#F5F2EC', '#F1EEE8'] as const);
  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', overflow: 'hidden', backgroundColor: c.meshBase }]}>
      <LinearGradient colors={wash} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <Animated.View style={[styles.glowA, { opacity: dark ? 0.35 : 0.25 }, glowA]}>
        <View style={[StyleSheet.absoluteFill, { backgroundImage: `radial-gradient(circle at 50% 50%, ${c.meshA} 0%, ${fade(c.meshA)} 70%)` }]} />
      </Animated.View>
      <Animated.View style={[styles.glowB, { opacity: dark ? 0.25 : 0.2 }, glowB]}>
        <View style={[StyleSheet.absoluteFill, { backgroundImage: `radial-gradient(circle at 50% 50%, ${c.meshC} 0%, ${fade(c.meshC)} 70%)` }]} />
      </Animated.View>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* GlassCard                                                           */
/* ------------------------------------------------------------------ */

export type GlassTint = 'none' | 'primary' | 'accent' | 'human' | 'danger';

export type GlassCardProps = PropsWithChildren<{
  /** 'regular' for content cards (default), 'clear' for chrome over imagery/hero. */
  glass?: Exclude<GlassStyle, 'none'>;
  tint?: GlassTint;
  /** Let the system glass react to touch (iOS 26). Use only on tappable cards. */
  interactive?: boolean;
  radius?: number;
  padding?: number;
  gap?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}>;

function useTintColor(tint: GlassTint): string | undefined {
  const c = useTheme();
  switch (tint) {
    case 'primary':
      return c.glassTintPrimary;
    case 'accent':
      return c.glassTintAccent;
    case 'human':
      return c.glassTintHuman;
    case 'danger':
      return c.glassTintDanger;
    default:
      return undefined;
  }
}

export function GlassCard({
  children,
  glass = 'regular',
  tint = 'none',
  interactive = false,
  radius = Radius.card,
  padding = Spacing.three,
  gap = Spacing.two + 4,
  style,
  testID,
}: GlassCardProps) {
  const c = useTheme();
  const { scheme } = useThemePref();
  const mode = useGlassMode();
  const tintColor = useTintColor(tint);
  const layout: ViewStyle = { borderRadius: radius, padding, gap };

  if (mode === 'native') {
    return (
      <GlassView
        testID={testID}
        glassEffectStyle={glass}
        tintColor={tintColor}
        isInteractive={interactive}
        colorScheme={scheme}
        style={[layout, style]}>
        {children}
      </GlassView>
    );
  }

  const opaque = mode === 'opaque';
  return (
    <View
      testID={testID}
      style={[
        layout,
        {
          backgroundColor: opaque ? c.glassFillOpaque : c.glassFill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: opaque ? c.line : c.glassStroke,
          boxShadow: opaque ? undefined : Elevation.card(c.shadow),
        },
        style,
      ]}>
      {tintColor ? (
        <View style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: tintColor, pointerEvents: 'none' }]} />
      ) : null}
      {/* Top-edge specular line: the cheap cue that sells "glass" off iOS 26. */}
      {!opaque ? (
        <View style={[styles.highlight, { borderTopLeftRadius: radius, borderTopRightRadius: radius, borderColor: c.glassHighlight }]} />
      ) : null}
      {children}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* PressableScale                                                      */
/* ------------------------------------------------------------------ */

export type Haptic = 'none' | 'selection' | 'light';

export type PressableScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Scale at full press. Default Motion.pressScale (0.97). */
  scaleTo?: number;
  /** Haptic fired on press (not press-in). */
  haptic?: Haptic;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Pressable that springs to 0.97 and back. Reduce Motion: a 100 ms dim instead of scaling. */
export function PressableScale({
  children,
  style,
  scaleTo = Motion.pressScale,
  haptic = 'none',
  onPressIn,
  onPressOut,
  onPress,
  disabled,
  ...rest
}: PressableScaleProps) {
  const reduceMotion = useReduceMotion();
  const scale = useSharedValue(1);
  const dim = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }], opacity: dim.get() }));

  const handleIn = (e: GestureResponderEvent) => {
    if (reduceMotion) dim.set(withTiming(0.7, { duration: 100 }));
    else scale.set(withSpring(scaleTo, Motion.pressSpring));
    onPressIn?.(e);
  };
  const handleOut = (e: GestureResponderEvent) => {
    if (reduceMotion) dim.set(withTiming(1, { duration: 140 }));
    else scale.set(withSpring(1, Motion.pressSpring));
    onPressOut?.(e);
  };
  const handlePress = (e: GestureResponderEvent) => {
    if (haptic === 'selection') hapticSelection();
    else if (haptic === 'light') hapticLight();
    onPress?.(e);
  };

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled, ...rest.accessibilityState }}
      onPressIn={handleIn}
      onPressOut={handleOut}
      onPress={handlePress}
      style={[style, animated, disabled ? { opacity: 0.45 } : null]}>
      {children}
    </AnimatedPressable>
  );
}

/* ------------------------------------------------------------------ */
/* GlassButton                                                         */
/* ------------------------------------------------------------------ */

export type GlassButtonProps = {
  title: string;
  onPress: () => void;
  /** primary = solid cyan pill (main action, max one per view); glass = secondary; danger/human = semantic solids. */
  variant?: 'primary' | 'glass' | 'danger' | 'human';
  size?: 'md' | 'lg';
  icon?: SymbolViewProps['name'];
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function GlassButton({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading,
  disabled,
  style,
  testID,
}: GlassButtonProps) {
  const c = useTheme();
  const { scheme } = useThemePref();
  const mode = useGlassMode();
  const height = size === 'lg' ? 54 : 46;
  const fg =
    variant === 'primary' ? c.onPrimary : variant === 'danger' ? c.onDanger : variant === 'human' ? '#2A0A1C' : c.textOnGlass;
  const solid = variant === 'primary' ? c.primary : variant === 'danger' ? c.danger : variant === 'human' ? c.human : null;

  const content = (
    <View style={[styles.btnInner, { minHeight: height, paddingHorizontal: size === 'lg' ? 24 : 18 }]}>
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : icon ? (
        <SymbolView name={icon} size={17} weight="semibold" tintColor={fg} />
      ) : null}
      {/* Wraps instead of cutting off with "…", so long titles and big text stay readable (WCAG 1.4.4). */}
      <Text style={[Type.headline, styles.btnText, { color: fg }]} dynamicTypeRamp="headline">
        {title}
      </Text>
    </View>
  );

  let surface: ReactNode;
  if (solid) {
    surface = (
      <View
        style={{
          borderRadius: Radius.pill,
          backgroundColor: solid,
          // inner top highlight keeps solids feeling like part of the glass family
          boxShadow: `inset 0px 1px 0px rgba(255,255,255,0.35), 0px 4px 12px ${c.shadow}`,
        }}>
        {content}
      </View>
    );
  } else if (mode === 'native') {
    surface = (
      <GlassView glassEffectStyle="regular" isInteractive colorScheme={scheme} style={{ borderRadius: Radius.pill }}>
        {content}
      </GlassView>
    );
  } else {
    surface = (
      <View
        style={{
          borderRadius: Radius.pill,
          backgroundColor: mode === 'opaque' ? c.glassFillOpaque : c.glassFill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: mode === 'opaque' ? c.line : c.glassStroke,
        }}>
        {content}
      </View>
    );
  }

  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ busy: !!loading }}
      haptic="light"
      disabled={disabled || loading}
      onPress={onPress}
      style={style}>
      {surface}
    </PressableScale>
  );
}

/* ------------------------------------------------------------------ */
/* FadeIn / Stagger                                                    */
/* ------------------------------------------------------------------ */

/**
 * Fade-up on mount. index 0..5 is staggered by 40 ms; anything later shares the last slot,
 * so a long list never waits. Reduce Motion: a plain 150 ms opacity fade, no movement.
 */
export function FadeIn({ index = 0, children, style }: PropsWithChildren<{ index?: number; style?: StyleProp<ViewStyle> }>) {
  const reduceMotion = useReduceMotion();
  const slot = Math.min(Math.max(index, 0), Motion.enter.maxItems - 1);
  const entering = reduceMotion
    ? RFadeIn.duration(150).reduceMotion(ReduceMotion.Never)
    : FadeInUp.duration(Motion.enter.duration)
        .delay(slot * Motion.enter.stagger)
        .easing(Easing.out(Easing.cubic))
        .withInitialValues({ opacity: 0, transform: [{ translateY: Motion.enter.offsetY }] });
  return (
    <Animated.View entering={entering} style={style}>
      {children}
    </Animated.View>
  );
}

/** Wraps each direct child in <FadeIn index={i}>. Use for the top-level blocks of a screen. */
export function Stagger({ children }: { children: ReactNode }) {
  return (
    <>
      {Children.toArray(children).map((child, i) => (
        <FadeIn key={isValidElement(child) && child.key != null ? child.key : i} index={i}>
          {child}
        </FadeIn>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  glowA: { position: 'absolute', top: -140, left: -120, width: 420, height: 420 },
  glowB: { position: 'absolute', top: 260, right: -160, width: 460, height: 460 },
  highlight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    pointerEvents: 'none',
  },
  btnInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 10 },
  btnText: { flexShrink: 1, textAlign: 'center' },
});
