import { PropsWithChildren, ReactNode, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Scene, sceneShadow } from '@/components/scene';
import { GlassButton, GlassCard, PressableScale, Stagger, useGlassMode } from '@/components/glass';

import { BottomTabInset, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { LanguageRow } from '@/components/language-picker';
import { fwd, rtl } from '@/lib/rtl';
import { onFloatScroll, useFloatSpace } from '@/lib/float-buttons';

export function Screen({
  children,
  noTopInset,
  scrollRef,
  backdrop = true,
  ...rest
}: PropsWithChildren &
  ScrollViewProps & { noTopInset?: boolean; backdrop?: boolean; scrollRef?: React.Ref<React.ComponentRef<typeof ScrollView>> }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const fab = useFloatSpace();
  return (
    <View style={{ flex: 1, backgroundColor: c.meshBase }}>
    {backdrop ? <Scene dim /> : null}
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1, backgroundColor: 'transparent' }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      // iPhone: the field being typed in scrolls above the keyboard (Android resizes the window itself).
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{
        paddingTop: noTopInset ? Spacing.three : insets.top + Spacing.two,
        // Room for the tab bar and the floating chat button, so the last card is never under it.
        paddingBottom: insets.bottom + BottomTabInset + Spacing.five + fab,
        paddingHorizontal: Spacing.three,
        width: '100%',
        maxWidth: MaxContentWidth,
        alignSelf: 'center',
        gap: Spacing.three,
      }}
      {...rest}
      scrollEventThrottle={rest.scrollEventThrottle ?? 32}
      onScroll={(e) => {
        onFloatScroll(e);
        rest.onScroll?.(e);
      }}>
      <Stagger>{children}</Stagger>
    </ScrollView>
    {noTopInset ? null : <StatusBarBackdrop />}
    </View>
  );
}

/**
 * A band behind the status bar (time, battery) on screens without a header. Android draws apps
 * edge to edge, so without it the content scrolls under the clock with nothing behind it.
 */
export function StatusBarBackdrop({ color }: { color?: string }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  if (!insets.top) return null;
  return <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: color ?? c.meshBase, opacity: 0.92 }} />;
}

/** Page title in the calm style: large, quiet, no colored band. */
export function Hero({ title, subtitle, children }: PropsWithChildren<{ title: string; subtitle?: string }>) {
  const c = useTheme();
  return (
    <View style={styles.hero}>
      <Text style={[styles.heroTitle, { color: c.text }, sceneShadow]} accessibilityRole="header" maxFontSizeMultiplier={1.6}>
        {title}
      </Text>
      {subtitle ? <Text style={[styles.heroSub, { color: c.textSecondary }, sceneShadow]}>{subtitle}</Text> : null}
      {children}
    </View>
  );
}

/** Content card: Liquid Glass on iOS 26, translucent glass elsewhere, solid with Reduce Transparency. */
export function Card({
  children,
  style,
  testID,
  tint,
}: PropsWithChildren<{ style?: StyleProp<ViewStyle>; testID?: string; tint?: 'none' | 'primary' | 'accent' | 'human' | 'danger' }>) {
  return (
    <GlassCard testID={testID} tint={tint} style={style}>
      {children}
    </GlassCard>
  );
}

export function H({ children, level = 2, style }: PropsWithChildren<{ level?: number; style?: StyleProp<TextStyle> }>) {
  const c = useTheme();
  const size = level <= 2 ? 20 : level === 3 ? 17 : 13;
  return (
    <Text
      accessibilityRole="header"
      style={[
        { color: level === 4 ? c.textSecondary : c.text, fontSize: size, fontWeight: level === 4 ? '600' : '600', lineHeight: size * 1.3 },
        level <= 2 && { letterSpacing: -0.3 },
        style,
      ]}>
      {children}
    </Text>
  );
}

export function Muted({ children, style, testID }: PropsWithChildren<{ style?: StyleProp<TextStyle>; testID?: string }>) {
  const c = useTheme();
  return (
    <Text testID={testID} style={[{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }, style]}>
      {children}
    </Text>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  style,
  testID,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'ghost' | 'danger' | 'human';
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return <GlassButton title={title} onPress={onPress} variant={variant === 'ghost' ? 'glass' : variant} style={style} testID={testID} />;
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  const c = useTheme();
  const mode = useGlassMode();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ selected }}
      haptic="selection"
      hitSlop={6}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? c.text : mode === 'opaque' ? c.glassFillOpaque : c.glassFill,
          borderColor: selected ? c.text : mode === 'opaque' ? c.line : c.glassStroke,
        },
      ]}>
      <Text style={{ color: selected ? c.background : c.text, fontSize: 14, fontWeight: '600' }}>
        {label}
      </Text>
    </PressableScale>
  );
}

const PILL_COLORS: Record<string, [keyof ReturnType<typeof useTheme>, keyof ReturnType<typeof useTheme>]> = {
  'r-Strong': ['strong', 'strongBg'],
  'r-Good': ['good', 'goodBg'],
  'r-Modest': ['modest', 'modestBg'],
  'r-Weak': ['weak', 'weakBg'],
  'r-Skip': ['skip', 'skipBg'],
  's-ok': ['strong', 'strongBg'],
  's-watch': ['modest', 'modestBg'],
  's-high': ['skip', 'skipBg'],
  'i-decides': ['onPrimary', 'primary'],
  'i-useful': ['good', 'goodBg'],
  'i-rarely': ['weak', 'weakBg'],
  'i-skip': ['skip', 'skipBg'],
};

export function Pill({ kind, label }: { kind: string; label: string }) {
  const c = useTheme();
  const [fg, bg] = PILL_COLORS[kind] ?? ['text', 'backgroundSelected'];
  return (
    <View style={[styles.pill, { backgroundColor: c[bg] as string }]}>
      <Text style={{ color: c[fg] as string, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

/** A tappable header that shows/hides its children (the artifact's <details>). */
export function Disclosure({
  title,
  sub,
  count,
  initiallyOpen,
  children,
  tone = 'plain',
  testID,
}: PropsWithChildren<{
  title: ReactNode;
  sub?: ReactNode;
  count?: number;
  initiallyOpen?: boolean;
  tone?: 'plain' | 'card' | 'careful' | 'accent';
  testID?: string;
}>) {
  const c = useTheme();
  const [open, setOpen] = useState(!!initiallyOpen);
  const edge = tone === 'careful' ? c.danger : tone === 'accent' ? c.primary : undefined;
  return (
    <View
      style={[
        styles.disc,
        { borderColor: c.glassStroke, backgroundColor: c.glassFill },
        edge && { borderStartWidth: 4, borderStartColor: edge },
      ]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={({ pressed }) => [styles.discHead, pressed && { opacity: 0.7 }]}>
        <View style={{ flex: 1, gap: 2 }}>
          {typeof title === 'string' ? (
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{title}</Text>
          ) : (
            title
          )}
          {sub}
        </View>
        {count != null ? (
          <View style={[styles.count, { borderColor: c.line }]}>
            <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: '700' }}>{count}</Text>
          </View>
        ) : null}
        <Text style={{ color: c.textSecondary, fontSize: 18, transform: [{ rotate: open ? (rtl() ? '-90deg' : '90deg') : '0deg' }] }}>{fwd()}</Text>
      </Pressable>
      {open ? <View style={styles.discBody}>{children}</View> : null}
    </View>
  );
}

/** The language setting: the current language as a row that opens the full picker (any language, src/app/(more)/more/language.tsx). */
export function LanguagePicker() {
  return <LanguageRow />;
}

const styles = StyleSheet.create({
  hero: { paddingTop: Spacing.three, paddingBottom: Spacing.two, paddingHorizontal: 4, gap: 6 },
  heroTitle: { fontSize: 34, lineHeight: 40, fontWeight: '600', letterSpacing: -0.8 },
  heroSub: { fontSize: 16, lineHeight: 22 },
  card: { borderWidth: 1, borderRadius: Radius.md, padding: Spacing.three, gap: Spacing.two },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: Radius.pill,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderWidth: 1,
    minHeight: 46,
  },
  btnText: { fontSize: 15, fontWeight: '700' },
  chip: { borderWidth: 1, borderRadius: Radius.pill, paddingVertical: 9, paddingHorizontal: 16, minHeight: 38, justifyContent: 'center' },
  pill: { borderRadius: Radius.pill, paddingVertical: 2, paddingHorizontal: 9, alignSelf: 'flex-start' },
  disc: { borderWidth: 1, borderRadius: Radius.tile, overflow: 'hidden' },
  discHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 18, minHeight: 56 },
  discBody: { paddingHorizontal: 18, paddingBottom: 18, gap: 10 },
  count: { borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: 8, paddingVertical: 1 },
});
