import { LinearGradient } from 'expo-linear-gradient';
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

import { GlassBackdrop, GlassButton, GlassCard, PressableScale, useGlassMode } from '@/components/glass';

import { BottomTabInset, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { LANGS, useLang } from '@/lib/i18n';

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
  return (
    <View style={{ flex: 1, backgroundColor: c.meshBase }}>
    {backdrop ? <GlassBackdrop /> : null}
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1, backgroundColor: 'transparent' }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingTop: noTopInset ? Spacing.three : insets.top + Spacing.two,
        paddingBottom: insets.bottom + BottomTabInset + Spacing.five,
        paddingHorizontal: Spacing.three,
        width: '100%',
        maxWidth: MaxContentWidth,
        alignSelf: 'center',
        gap: Spacing.three,
      }}
      {...rest}>
      {children}
    </ScrollView>
    </View>
  );
}

/** Plum-to-indigo brand band used at the top of each tab. */
export function Hero({ title, subtitle, children }: PropsWithChildren<{ title: string; subtitle?: string }>) {
  const c = useTheme();
  return (
    <LinearGradient
      colors={[c.hero, c.heroEnd, '#544AE9']}
      locations={[0, 0.6, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.hero}>
      <View style={[styles.heroGlow, { backgroundColor: c.human }]} />
      <Text style={[styles.heroTitle, { color: c.onHero }]} accessibilityRole="header">
        {title}
      </Text>
      {subtitle ? <Text style={[styles.heroSub, { color: '#D9DDFB' }]}>{subtitle}</Text> : null}
      {children}
    </LinearGradient>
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
        { color: level === 4 ? c.textSecondary : c.text, fontSize: size, fontWeight: '700', lineHeight: size * 1.3 },
        level === 4 && { textTransform: 'uppercase', letterSpacing: 0.5 },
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
          backgroundColor: selected ? c.primary : mode === 'opaque' ? c.glassFillOpaque : c.glassFill,
          borderColor: selected ? c.primary : mode === 'opaque' ? c.line : c.glassStroke,
        },
      ]}>
      <Text style={{ color: selected ? c.onPrimary : c.text, fontSize: 14, fontWeight: '600' }}>
        {selected ? '✓ ' : ''}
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
        edge && { borderLeftWidth: 4, borderLeftColor: edge },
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
        <Text style={{ color: c.textSecondary, fontSize: 18, transform: [{ rotate: open ? '90deg' : '0deg' }] }}>›</Text>
      </Pressable>
      {open ? <View style={styles.discBody}>{children}</View> : null}
    </View>
  );
}

export function LanguagePicker() {
  const { lang, setLang } = useLang();
  return (
    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
      {LANGS.map((l) => (
        <Chip key={l.id} label={l.label} selected={lang === l.id} onPress={() => setLang(l.id)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: Radius.card, padding: Spacing.four, gap: Spacing.two, overflow: 'hidden' },
  heroGlow: { position: 'absolute', width: 220, height: 220, borderRadius: 110, right: -80, bottom: -110, opacity: 0.35 },
  heroTitle: { fontSize: 30, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5 },
  heroSub: { fontSize: 15, lineHeight: 21 },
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
  chip: { borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.pill, paddingVertical: 8, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center' },
  pill: { borderRadius: Radius.pill, paddingVertical: 2, paddingHorizontal: 9, alignSelf: 'flex-start' },
  disc: { borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.tile, overflow: 'hidden' },
  discHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, minHeight: 52 },
  discBody: { paddingHorizontal: 14, paddingBottom: 14, gap: 10 },
  count: { borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: 8, paddingVertical: 1 },
});
