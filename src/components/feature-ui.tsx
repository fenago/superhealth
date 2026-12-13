/**
 * Building blocks for the hubs, Home and the end of every tool:
 * an SF Symbol with an emoji fallback, a feature row and "What's next".
 */
import { router } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Platform, Text, View } from 'react-native';

import { GlassCard, PressableScale } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { translateOr, useT } from '@/i18n';
import { getFeature, type Feature } from '@/lib/features';
import { MATERIAL } from '@/lib/icons';
import { useLang, type Lang } from '@/lib/i18n';
import { mirrorIf } from '@/lib/rtl';

/** A tool's name and one-line tagline in `lang` (falls back to the English in features.ts). */
export const toolName = (f: Feature, lang: Lang) => translateOr(`tools.n_${f.id}`, lang, f.title);
export const toolTagline = (f: Feature, lang: Lang) => translateOr(`tools.g_${f.id}`, lang, f.tagline);

type SFName = Extract<SymbolViewProps['name'], string>;
type Tint = 'primary' | 'accent' | 'human' | 'danger';

/** A round, softly tinted badge holding an SF Symbol (iOS) or the emoji (elsewhere). */
export function IconBadge({ sf, emoji, tint = 'primary', size = 40 }: { sf?: string; emoji: string; tint?: Tint; size?: number }) {
  const c = useTheme();
  const fg = tint === 'danger' ? c.danger : tint === 'human' ? c.human : tint === 'accent' ? c.accent : c.primary;
  const bg = tint === 'danger' ? c.dangerSoft : tint === 'human' ? c.glassTintHuman : tint === 'accent' ? c.glassTintAccent : c.glassTintPrimary;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size / 2.6, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      {sf && (Platform.OS === 'ios' || MATERIAL[sf]) ? (
        <SymbolView
          name={{ ios: sf as SFName, android: MATERIAL[sf] as never }}
          size={size * 0.5}
          weight="semibold"
          tintColor={fg}
          style={mirrorIf(sf)}
          fallback={<Text style={{ fontSize: size * 0.5 }}>{emoji}</Text>}
        />
      ) : (
        <Text accessible={false} style={{ fontSize: size * 0.5 }}>
          {emoji}
        </Text>
      )}
    </View>
  );
}

/** One feature as a tappable row: icon, title, tagline, chevron. */
export function FeatureRow({ f, tint = 'primary', testID }: { f: Feature; tint?: Tint; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const name = toolName(f, lang);
  const tag = toolTagline(f, lang);
  return (
    <PressableScale
      testID={testID ?? `feature-${f.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${tag}`}
      accessibilityHint={t('tools.opens', { name })}
      haptic="selection"
      onPress={() => router.push(f.route as never)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 56 }}>
      <IconBadge sf={f.sf} emoji={f.icon} tint={tint} size={38} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[Type.headline, { color: c.text }]}>{name}</Text>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>{tag}</Text>
      </View>
      <Text accessible={false} style={{ color: c.textSecondary, fontSize: 22 }}>
        ›
      </Text>
    </PressableScale>
  );
}

/** A list of feature rows inside one glass card, with hairlines between rows. */
export function FeatureList({ ids, tint }: { ids: string[]; tint?: Tint }) {
  const c = useTheme();
  const items = ids.map(getFeature).filter((f): f is Feature => !!f);
  if (!items.length) return null;
  return (
    <GlassCard padding={14} gap={0}>
      {items.map((f, i) => (
        <View key={f.id} style={i ? { borderTopWidth: 0.5, borderTopColor: c.line } : null}>
          <FeatureRow f={f} tint={tint} />
        </View>
      ))}
    </GlassCard>
  );
}

/** "What's next": shown at the end of a tool, from that feature's `next` chain. */
export function NextSteps({ id }: { id: string }) {
  const c = useTheme();
  const t = useT();
  const f = getFeature(id);
  const next = (f?.next ?? []).slice(0, 3);
  if (!next.length) return null;
  return (
    <View style={{ gap: 8, marginTop: 8 }} testID="next-steps">
      <Text accessibilityRole="header" style={[Type.footnote, { color: c.textSecondary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }]}>
        {t('tools.whatsNext')}
      </Text>
      <FeatureList ids={next} />
    </View>
  );
}
