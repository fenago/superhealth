# Super Health UI spec: Liquid Glass

Status: proposal. Scope: visual system, components, motion. Applies to Expo SDK 58 / RN 0.88.2 / React 19.3, React Compiler on, `ios.deploymentTarget` 16.4.

## 0. What is installed (verified in `node_modules`, Dec 2026)

| Package | Installed | Use |
|---|---|---|
| `expo-glass-effect` | 58.0.6 | `GlassView`, `GlassContainer`, `isLiquidGlassAvailable()`, `isGlassEffectAPIAvailable()` |
| `react-native-reanimated` | 4.7.1 (+ `react-native-worklets` 0.13.0) | all motion |
| `react-native-gesture-handler` | 3.3.0 | not needed for this spec |
| `expo-linear-gradient` | 58.0.4 | existing Hero only; the mesh uses RN `backgroundImage` |
| `expo-symbols` | 58.0.5 | `SymbolView` (names typed by `sf-symbols-typescript`) |
| `expo-haptics` | 58.0.8 | wrapped by `src/lib/haptics.ts` (`tick`, `press`, `success`) |
| `react-native-svg` | **not installed**; SDK version **15.16.0** | checkmark draw, progress ring |
| `expo-blur` | not installed; SDK version ~58.0.6 | **not needed** (see fallback) |

Facts the code relies on:
- `GlassView` props: `glassEffectStyle: 'regular' | 'clear' | 'none' | { style, animate?, animationDuration? }`, `tintColor`, `isInteractive`, `colorScheme: 'auto' | 'light' | 'dark'`, plus `ViewProps`. `GlassContainer` adds `spacing` (merge distance). Corner radius is read from `style.borderRadius` (and per-corner radii).
- Android and web: `GlassView`/`GlassContainer` are a plain `View`; both availability functions return `false`.
- iOS < 26 (our min is 16.4): the native view mounts but installs no effect, so you get a **transparent** box. That is why every glass surface needs our own fallback.
- `isLiquidGlassAvailable()` stays `true` when the user turned on Reduce Transparency; check `AccessibilityInfo.isReduceTransparencyEnabled()` + `'reduceTransparencyChanged'` yourself.
- 58.0.2 fixed glass not drawing when it fades in from low opacity, so fade-in entrances on glass are safe.
- RN 0.88 supports `backgroundImage` with `radial-gradient(...)`, `boxShadow` (incl. `inset`) and `Text.dynamicTypeRamp`.
- `AccessibilityInfo`: `isReduceMotionEnabled()`, `isReduceTransparencyEnabled()` (iOS), events `reduceMotionChanged`, `reduceTransparencyChanged`. Reanimated exports `ReduceMotion` (`System` default on every animation) and `useReducedMotion()` (read once, not live; we use our own live hook).
- NativeTabs on iOS 26: the system draws the glass bar; `backgroundColor`, `blurEffect`, `shadowColor`, `disableTransparentOnScrollEdge` are ignored. `minimizeBehavior: 'automatic' | 'never' | 'onScrollDown' | 'onScrollUp'` is iOS 26 only.

## 1. Visual principles

- **Content first, glass is chrome.** Glass carries navigation, controls and grouped cards; long reading text sits on the most opaque layer available.
- **One light source, one mesh.** A single pale cyan/indigo/pink mesh sits behind every screen; glass reveals it, nothing else adds colour noise.
- **Cyan means act.** `#61D8FE` fills only the one primary action per view, selections and progress. Indigo carries links. Pink is a rare warm accent.
- **Motion confirms, never performs.** Under 420 ms, no loops on content, nothing moves unless the user caused it or something finished.
- **Degrade gracefully.** iOS 26 gets real Liquid Glass; older iOS, Android and web get a translucent card with a hairline; Reduce Transparency gets solid surfaces; Reduce Motion gets cross-fades.

## 2. Tokens

### Colour (add to `light` and `dark` in `theme.ts`; see code in section 5)

| Token | Light | Dark | Use |
|---|---|---|---|
| `glassFill` | `rgba(255,255,255,.72)` | `rgba(22,27,34,.62)` | fallback glass |
| `glassFillOpaque` | `#FFFFFF` | `#161B22` | Reduce Transparency |
| `glassStroke` | `rgba(13,17,23,.08)` | `rgba(255,255,255,.10)` | hairline border |
| `glassHighlight` | `rgba(255,255,255,.85)` | `rgba(255,255,255,.14)` | top specular line |
| `glassTintPrimary/Accent/Human/Danger` | cyan .22 / indigo .14 / pink .14 / red .12 | cyan .20 / indigo2 .22 / pink .18 / red .18 | `tintColor` on GlassView or overlay in fallback |
| `textOnGlass` | `#0D1117` | `#E6EDF3` | primary text |
| `textOnGlassSecondary` | `#4B535C` | `#AEB6BF` | secondary text on glass (darker/lighter than `textSecondary`) |
| `meshBase / meshA / meshB / meshC` | `#F4F6FB / #C9F1FF / #D9D6FB / #FFD3E9` | `#0D1117 / #10303D / #2B2477 / #3A1428` | backdrop |
| `shadow` | `rgba(26,24,76,.10)` | `rgba(0,0,0,.45)` | fallback elevation |
| `skeleton / skeletonHi` | `#E6EAF0 / #F3F5F8` | `#1C2330 / #262F3D` | loaders |

Contrast on fallback glass composited over the mesh (computed, WCAG 2.x):

| Text | Light, worst mesh stop | Dark, worst mesh stop |
|---|---|---|
| `textOnGlass` | 16.4:1 (over cyan `#61D8FE`) | 13.4:1 (over plum `#2B2477`) |
| `textOnGlassSecondary` | 6.7:1 | 7.7:1 |
| link (`#544AE9` light / cyan dark) | 5.1:1 | 9.6:1 |
| current `textSecondary` | 5.5:1 (4.6 over saturated indigo, hence the new token) | 6.6:1 |
| `onPrimary` on cyan fill | 11.5:1 | 11.5:1 |

Rule: mesh stops stay pale in light mode (never place saturated `#7D75F2` behind glass text; it drops links to 4.3:1). Native `clear` glass is only for chrome over the mesh, never for paragraphs.

### Background
`GlassBackdrop`: `meshBase` fill + two fixed radial gradients (cyan at 12%/4%, indigo at 92%/18%) + one 420 pt pink blob bottom-left drifting ±24 pt x / ±16 pt y over 18 s (`withRepeat`, sine in-out, UI thread). Reduce Motion or `animated={false}`: static. Hero keeps its indigo/violet gradient as the one saturated block per screen.

### Radii
`sm 8` (pills, skeleton bars) · `md 12` (inputs, inline boxes) · `control 14` (icon tiles) · `lg 16` (legacy) · `tile 20` (hub tiles) · `card 22` (GlassCard) · `sheet 28` · `pill 999`. Nested radius = outer − padding.

### Spacing
Keep `Spacing` (2, 4, 8, 16, 24, 32, 64) and use 12 for intra-card gaps. Screen gutter 16; card padding 16; section gap 24; tile grid gap 12.

### Elevation
Native glass: none (system depth). Fallback: `Elevation.card` = `0 8 24 shadow`, `Elevation.raised` = `0 14 36 shadow` (sheets, toasts). Opaque mode: border only.

### Typography (SF Pro via system font; set `dynamicTypeRamp` so Dynamic Type follows Apple's curves; don't set `letterSpacing`, SF tracks itself)

| Ramp | Size/Line | Weight | Use | `maxFontSizeMultiplier` |
|---|---|---|---|---|
| largeTitle | 34/41 | 700 | Hero title | 1.3 |
| title1 | 28/34 | 700 | screen title (no Hero) | 1.4 |
| title2 | 22/28 | 700 | big numbers | 1.4 |
| title3 | 20/25 | 600 | section headers | 1.5 |
| headline | 17/22 | 600 | card titles, buttons | 1.4 (buttons) |
| body | 17/22 | 400 | reading text | none |
| callout | 16/21 | 400 | card body | none |
| subheadline | 15/20 | 400 | secondary lines | none |
| footnote | 13/18 | 400 | taglines, metadata | none |
| caption1 | 12/16 | 500 | pills | 1.6 |
| caption2 | 11/13 | 600 | tab labels, counters | 1.6 |

Numbers: `fontVariant: ['tabular-nums']`.

### Icons (`SymbolView`, all names verified against `sf-symbols-typescript`)
Default `type="hierarchical"`, `weight="semibold"`, size 22 in a 40 pt `control`-radius tile tinted `glassTint*`; 17 in buttons; 13 for chevrons.

| Area | Symbol |
|---|---|
| Money, bills, coverage | `dollarsign.circle` (bill `doc.text.magnifyingglass`, cheaper `tag`, aid `banknote`, coverage `checkmark.shield`, appeal `hand.raised`, card `creditcard`) |
| Getting care | `stethoscope` (triage `cross.case`, nearby `mappin.and.ellipse`, visit `list.clipboard`, call `phone.arrow.up.right`, doctor report `doc.richtext`) |
| Medicines | `pills` (scan `barcode.viewfinder`, label `text.viewfinder`, interactions `exclamationmark.triangle`, refills `arrow.triangle.2.circlepath`, reminders `alarm`, alerts `bell.badge`) |
| AI helpers | `sparkles` (ask `bubble.left.and.text.bubble.right`, explain `text.bubble`, lab photo `doc.text.viewfinder`, plate `fork.knife`) |
| Your body | `heart.text.square` (steps `figure.walk`, health `heart.fill`, meter `gauge.with.dots.needle.33percent`) |
| Privacy, settings | `lock.shield` (Face ID `faceid`, voice `speaker.wave.2`) |
| Utility | search `magnifyingglass`, ask-search `sparkle.magnifyingglass`, mic `mic.fill`, emergency `phone.fill`, download `arrow.down.circle`, success `checkmark.circle.fill`, clear `xmark.circle.fill`, empty `tray`, row `chevron.right` |

Replace the emoji `icon` in `src/lib/features.ts` with a `symbol: SFSymbol` field.

## 3. Components

All live in `src/components/glass.tsx` (code in section 5) or are built from it.

**GlassCard** `{ glass?: 'regular'|'clear' = 'regular'; tint?: 'none'|'primary'|'accent'|'human'|'danger'; interactive?: boolean; radius = 22; padding = 16; gap = 12; style; testID }`. Native: `GlassView` with `colorScheme` = app scheme (the app has its own theme toggle). Fallback: `glassFill`, hairline `glassStroke`, `Elevation.card`, tint overlay, 1 px `glassHighlight` top edge. Reduce Transparency: `glassFillOpaque` + `line` border, no shadow. Group adjacent glass chips/buttons in `GlassContainer spacing={8}` so they merge on iOS 26.

**GlassButton** `{ title; onPress; variant?: 'primary'|'glass'|'danger'|'human'; size?: 'md'(46)|'lg'(54); icon?: SFSymbol; loading?; disabled?; style; testID }`. Primary/danger/human are solid pills with `inset 0 1 0 rgba(255,255,255,.35)` highlight; `glass` is an interactive GlassView pill. Label headline, icon 17 semibold, gap 8, padding 18/24. Wrapped in PressableScale, light haptic. One primary per view.

**Chip** `{ label; selected; onPress; symbol? }`: height 34, padding 12, radius pill, caption1→subheadline 600. Unselected: glass (or fallback). Selected: solid `primary` with `onPrimary` text and a 13 pt `checkmark` leading. Selection haptic. Row in `GlassContainer spacing={6}`.

**ListRow** `{ title; subtitle?; symbol?; tint?; trailing?: ReactNode; onPress }`: min height 52, padding 12/16, 28 pt icon tile radius 8, title body, subtitle footnote `textOnGlassSecondary`, `chevron.right` 13. Rows sit inside one GlassCard with `padding={0}`, hairline separators inset 56. PressableScale with `scaleTo={0.99}` and a `backgroundSelected` press tint.

**Hub tile** `{ title; tagline; symbol; tint; onPress }`: 2-column grid (`width: '48%'`, gap 12), GlassCard `interactive radius={20}`, min height 116. Icon tile top-left, title headline (2 lines), tagline footnote (2 lines). Light haptic.

**Section header** `{ title; actionLabel?; onAction? }`: row, title3 header role, optional action callout 600 in `link`, `marginTop: 8`. Sentence case, no uppercase eyebrow.

**Search / Ask bar** `{ value; onChangeText; onSubmit; placeholder; onMic? }`: 48 pt GlassView capsule (`isInteractive`), `magnifyingglass` 17 leading, TextInput body, trailing `mic.fill` 36 pt glass circle. Focus: 1.5 pt `primary` ring (fallback) and spring the bar width; submit uses `returnKeyType="search"`. On the AI screen, placeholder "Ask anything" and icon `sparkle.magnifyingglass`.

**Sheet**: Expo Router stack screen with `presentation: 'formSheet'`, `sheetAllowedDetents: [0.5, 1]`, `sheetGrabberVisible: true`, `sheetCornerRadius: 28`. On iOS 26 UIKit draws glass for the sheet; set `contentStyle: { backgroundColor: 'transparent' }` there and `glassFillOpaque` elsewhere.

**Toast / success**: top-centred capsule GlassCard (`radius pill`, padding 10/16, `Elevation.raised`), `checkmark.circle.fill` 20 in `strong` colour + callout text. Enter FadeInUp 240 ms, auto-dismiss 2.4 s, exit FadeOutUp 180 ms. Fire `success()` haptic and `AccessibilityInfo.announceForAccessibility(text)`.

**Skeleton** `{ lines = 3; avatar? }`: bars `skeleton` colour, height 12, radius 8, widths 100/92/64%; opacity pulse 0.55↔1 over 1000 ms sine (`withRepeat`). Reduce Motion: static at 0.75. Show only after 150 ms to avoid flashing.

**Empty state** `{ symbol = 'tray'; title; body; action? }`: centred in GlassCard, symbol 44 hierarchical `textSecondary`, title3, subheadline body max 2 sentences, optional `GlassButton variant="glass"`.

## 4. Micro-interactions (all Reanimated 4.7, all honour Reduce Motion)

| Interaction | Spec | Reduce Motion |
|---|---|---|
| Press scale | `withSpring(0.97, {damping 18, stiffness 420, mass 0.6})` in, same spring out (≈180 ms) | opacity 0.7 over 100 ms, back over 140 ms |
| Haptics | selection = `tick()` (chips, toggles, segmented, tab-like controls); light = `press()` (buttons, tiles, rows that navigate); success = `success()` (saved, step goal, download done, copied). Never on scroll or on entrance animations. | unchanged (haptics are not motion) |
| Screen enter | `FadeInUp.duration(320).delay(min(i,5)*40).easing(Easing.out(cubic))`, from translateY 12; first 6 blocks only, later ones share the last slot; mount only, not on tab refocus | `FadeIn.duration(150)` |
| Number count-up | 0 → value over 600 ms `Easing.out(cubic)`; `useDerivedValue` + Animated `TextInput` (`editable={false}`) `animatedProps.text`, tabular nums; only for steps / savings / counts on first show | show final value |
| Chip selection morph | `interpolateColor` surface→`primary` over 180 ms `Easing.out(quad)`; leading checkmark `ZoomIn.springify().damping(20)`; row reflow `layout={LinearTransition.springify().damping(20).stiffness(220)}` | instant colour, no layout animation |
| Success checkmark | circle scale 0.8→1 `settleSpring {damping 20, stiffness 220}`; SVG path `strokeDashoffset` len→0 over 360 ms `Easing.out(cubic)` starting at 80 ms; success haptic at 0 ms; optional `SymbolView animationSpec={{ effect: { type: 'bounce' } }}` | static check, 150 ms fade |
| Pull to refresh | native `RefreshControl` (`tintColor={c.accent}`); `tick()` on trigger, `success()` only if new data arrived; Steps, Health, Refills, Alerts only | native (system handles) |
| Model download ring (2.6 GB) | `react-native-svg` ring 72 pt, stroke 6, round caps, track `backgroundElement`, arc `primary`; progress → `withTiming(p, {duration 300, easing linear})` per update; centre title2 tabular "42%" + footnote "1.1 of 2.6 GB"; at 100%: ring → success checkmark, success haptic. `accessibilityRole="progressbar"` + `accessibilityValue={{ min 0, max 100, now }}`, announce every 25% | set arc directly, no tween |
| Backdrop drift | 18 s sine loop, ±24/±16 pt, UI thread | static |

Rules: max one moving thing per view at rest (the backdrop); nothing loops on content except skeletons; all springs come from `Motion`.

## 5. Code

### 5a. `src/constants/theme.ts` additions

Append to `light` (before `};`):

```ts
  // ...existing keys...
  // Glass (fallback surfaces and tints; native Liquid Glass draws its own material)
  glassFill: 'rgba(255,255,255,0.72)',
  glassFillOpaque: '#FFFFFF',
  glassStroke: 'rgba(13,17,23,0.08)',
  glassHighlight: 'rgba(255,255,255,0.85)',
  glassTintPrimary: 'rgba(97,216,254,0.22)',
  glassTintAccent: 'rgba(84,74,233,0.14)',
  glassTintHuman: 'rgba(255,92,173,0.14)',
  glassTintDanger: 'rgba(180,35,24,0.12)',
  textOnGlass: Brand.void,
  textOnGlassSecondary: '#4B535C',
  // Background mesh (kept pale so text on clear glass stays above 4.5:1)
  meshBase: '#F4F6FB',
  meshA: '#C9F1FF',
  meshB: '#D9D6FB',
  meshC: '#FFD3E9',
  shadow: 'rgba(26,24,76,0.10)',
  skeleton: '#E6EAF0',
  skeletonHi: '#F3F5F8',
};
```

Append to `dark` (`Record<keyof typeof light, string>` makes this required):

```ts
  // ...existing keys...
  glassFill: 'rgba(22,27,34,0.62)',
  glassFillOpaque: Brand.night,
  glassStroke: 'rgba(255,255,255,0.10)',
  glassHighlight: 'rgba(255,255,255,0.14)',
  glassTintPrimary: 'rgba(97,216,254,0.20)',
  glassTintAccent: 'rgba(125,117,242,0.22)',
  glassTintHuman: 'rgba(255,92,173,0.18)',
  glassTintDanger: 'rgba(255,123,114,0.18)',
  textOnGlass: Brand.text,
  textOnGlassSecondary: '#AEB6BF',
  meshBase: Brand.void,
  meshA: '#10303D',
  meshB: Brand.plum2,
  meshC: '#3A1428',
  shadow: 'rgba(0,0,0,0.45)',
  skeleton: Brand.night2,
  skeletonHi: '#262F3D',
};
```

Replace `Radius` and add the new exports:

```ts
export const Radius = { sm: 8, md: 12, lg: 16, control: 14, tile: 20, card: 22, sheet: 28, pill: 999 } as const;

/** Typography mapped to iOS text styles (Large size). Pair with <Text dynamicTypeRamp="..."> so Dynamic Type scales each on Apple's curve. */
export const Type = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700' },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: '600' },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: '400' },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption1: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  caption2: { fontSize: 11, lineHeight: 13, fontWeight: '600' },
} as const satisfies Record<string, { fontSize: number; lineHeight: number; fontWeight: '400' | '500' | '600' | '700' }>;
export type TypeRamp = keyof typeof Type;

/** Motion: one press spring, one settle spring, one entrance. Everything else derives from these. */
export const Motion = {
  pressScale: 0.97,
  pressSpring: { damping: 18, stiffness: 420, mass: 0.6 },
  settleSpring: { damping: 20, stiffness: 220, mass: 1 },
  enter: { duration: 320, stagger: 40, maxItems: 6, offsetY: 12 },
  fast: 160,
  base: 240,
  slow: 420,
} as const;

/** Fallback card elevation; native Liquid Glass draws its own depth, so this is only used off-glass. */
export const Elevation = {
  card: (shadow: string) => `0px 8px 24px ${shadow}`,
  raised: (shadow: string) => `0px 14px 36px ${shadow}`,
} as const;
```

### 5b. `src/components/glass.tsx`

Typechecked under `strict` against the installed `expo-glass-effect` 58.0.6, `expo-symbols` 58.0.5, `react-native-reanimated` 4.7.1 and RN 0.88.2 types, with the 5a tokens in place. No new packages needed. Uses `.get()/.set()` on shared values (React Compiler-safe).

```tsx
/**
 * Glass primitives for Super Health.
 * - Native Liquid Glass (expo-glass-effect GlassView) on iOS 26+ when the API is present.
 * - Translucent surface + hairline stroke everywhere else, and an opaque surface when
 *   Reduce Transparency is on.
 * - Every animation respects Reduce Motion (swaps movement for a short cross-fade or nothing).
 */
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
import { useThemePref } from '@/lib/theme-pref';

/* ------------------------------------------------------------------ */
/* Accessibility flags (one native listener each, shared by all users) */
/* ------------------------------------------------------------------ */

function makeFlag(start: (set: (v: boolean) => void) => void) {
  let value = false;
  let started = false;
  const subs = new Set<() => void>();
  const set = (v: boolean) => {
    if (v === value) return;
    value = v;
    subs.forEach((f) => f());
  };
  return {
    subscribe(cb: () => void) {
      if (!started) {
        started = true;
        start(set);
      }
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    get: () => value,
  };
}

const reduceMotionFlag = makeFlag((set) => {
  AccessibilityInfo.isReduceMotionEnabled().then(set).catch(() => {});
  AccessibilityInfo.addEventListener('reduceMotionChanged', set);
});

const reduceTransparencyFlag = makeFlag((set) => {
  if (Platform.OS !== 'ios') return; // iOS-only setting
  AccessibilityInfo.isReduceTransparencyEnabled().then(set).catch(() => {});
  AccessibilityInfo.addEventListener('reduceTransparencyChanged', set);
});

/** True when Settings > Accessibility > Motion > Reduce Motion is on. Live-updates. */
export function useReduceMotion(): boolean {
  return useSyncExternalStore(reduceMotionFlag.subscribe, reduceMotionFlag.get, () => false);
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

/** Full-bleed gradient mesh. Put it first inside a screen, behind the ScrollView. */
export function GlassBackdrop({ animated = true }: { animated?: boolean }) {
  const c = useTheme();
  const reduceMotion = useReduceMotion();
  const t = useSharedValue(0);

  useEffect(() => {
    if (!animated || reduceMotion) {
      cancelAnimation(t);
      t.set(0.5);
      return;
    }
    t.set(withRepeat(withTiming(1, { duration: 18000, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(t);
  }, [animated, reduceMotion, t]);

  const drift = useAnimatedStyle(() => ({
    transform: [{ translateX: (t.get() - 0.5) * 48 }, { translateY: (0.5 - t.get()) * 32 }],
  }));

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        {
          pointerEvents: 'none',
          backgroundColor: c.meshBase,
          backgroundImage: [
            `radial-gradient(circle at 12% 4%, ${c.meshA} 0%, ${fade(c.meshA)} 55%)`,
            `radial-gradient(circle at 92% 18%, ${c.meshB} 0%, ${fade(c.meshB)} 50%)`,
          ].join(', '),
        },
      ]}>
      <Animated.View
        style={[
          styles.blob,
          { backgroundImage: `radial-gradient(circle at 50% 50%, ${c.meshC} 0%, ${fade(c.meshC)} 70%)` },
          drift,
        ]}
      />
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
      <Text style={[Type.headline, { color: fg }]} dynamicTypeRamp="headline" maxFontSizeMultiplier={1.4} numberOfLines={1}>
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
          boxShadow: `inset 0px 1px 0px rgba(255,255,255,0.35), 0px 6px 16px ${c.shadow}`,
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
  blob: { position: 'absolute', width: 420, height: 420, left: -60, bottom: -120 },
  highlight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    pointerEvents: 'none',
  },
  btnInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
```

Screen wiring (in `ui.tsx`): give `Screen` a `backdrop` prop that renders `<GlassBackdrop />` in a `flex:1` wrapper and sets the ScrollView `backgroundColor: 'transparent'`; make `Card` delegate to `GlassCard`; make `Button` delegate to `GlassButton` (map `ghost` → `glass`).

## 6. Before / after

**Home** (`src/app/(home)/index.tsx`). Before: flat white cards on `#F6F8FA`, an emoji-led feature list, the search field as the 5th block, 2 pt red emergency box. After: `GlassBackdrop` behind; Hero stays (largeTitle, Dynamic Type, language chips moved into a glass `GlassContainer` row); **Ask bar directly under Hero**; emergency becomes a `GlassCard tint="danger"` with two solid pills (`danger` 911, `glass` 988) and the folded text; "Build my list" is the single primary `GlassButton size="lg"`; Features becomes six Hub tiles (group symbols) in a 2-column grid; Browse uses one GlassCard of ListRows. Top 6 blocks stagger in.

**Hub screen** (`src/app/(home)/tools/index.tsx`). Before: one long column of tall cards, each with four text rows and an "Open" button. After: Section header per group (title3 + blurb in footnote), then ListRows (symbol tile, title, tagline, chevron) inside one GlassCard per group; tapping opens the tool; the "What it does / source / privacy / needs" copy moves into a `formSheet` from an `info.circle` trailing button. About a third of the scroll length.

**Tool screen** (e.g. `tools/bill.tsx` with `tool-ui.tsx`, `ai-ui.tsx`). Before: `Field` boxes with radius 8 on flat cards, a 12 pt linear bar for the 2.6 GB download, results in plain cards. After: inputs as 48 pt glass fields (radius 14), one primary pill at the bottom of the form, Skeleton while AI runs, results in `GlassCard` with tint by verdict (`primary` good, `danger` risk), Toast + success haptic on copy/save/PDF; AIGate shows the progress ring and morphs to the success check.

**Tab bar** (`src/components/app-tabs.tsx`). Before: `backgroundColor={c.surface}` and `indicatorColor` on every platform. After: iOS 26 lets the system draw Liquid Glass (pass `backgroundColor` only when `!NATIVE_GLASS`, it is ignored on 26 anyway), add `minimizeBehavior="onScrollDown"`, keep `tintColor={c.accent}`; keep `indicatorColor` for Android; keep SF Symbol pairs but use `checklist` → `checklist.checked` style filled variants where they exist. Screens must let content scroll under the bar (no opaque footer views).

## 7. Install

```bash
npx expo install react-native-svg   # resolves 15.16.0 for SDK 58; needs a new dev build
```

`expo-blur` (~58.0.6) is optional and not used: the translucent fallback plus hairline reads as glass without real blur and costs nothing on old devices.
