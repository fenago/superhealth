import { router } from 'expo-router';
import { PixelRatio, Text, View } from 'react-native';

import { NeedCard } from '@/components/feature-ui';
import { ForYou } from '@/components/for-you';
import { FadeIn, GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { content } from '@/lib/content';
import { t, useLang } from '@/lib/i18n';
import { sortedNeeds, useNeeds } from '@/lib/needs';

const EXAMPLES = ['I can’t pay my bill', 'Clinic with no insurance', 'Cheaper insulin', 'What does A1c mean?'];

export default function Home() {
  const c = useTheme();
  const { lang } = useLang();
  const needs = useNeeds();
  const bigText = PixelRatio.getFontScale() >= 1.35;
  const ask = (q?: string) => router.push({ pathname: '/guide/search', params: q ? { q } : {} });

  return (
    <Screen>
      <FadeIn index={0} style={{ gap: 6, marginTop: 8 }}>
        <Text style={[Type.caption1, { color: c.accent, textTransform: 'uppercase', letterSpacing: 1.2, fontWeight: '800' }]}>
          Super Health · by Dr. Lee
        </Text>
        <Text accessibilityRole="header" style={[Type.largeTitle, { color: c.text }]}>
          Health care help, in your pocket.
        </Text>
        <Text style={[Type.callout, { color: c.textSecondary }]}>
          Pay less, find care, understand your health. Free, private, no insurance needed.
        </Text>
      </FadeIn>

      <FadeIn index={1}>
        <View testID="emergency" style={{ flexDirection: 'row', gap: 8 }}>
          <GlassButton title={t('call911', lang)} variant="danger" icon="phone.fill" onPress={() => openLink('tel:911')} style={{ flex: 1 }} />
          <GlassButton title="Crisis line 988" variant="glass" icon="heart.fill" onPress={() => openLink('tel:988')} style={{ flex: 1 }} />
        </View>
      </FadeIn>

      <FadeIn index={2} style={{ gap: 10 }}>
        <PressableScale testID="home-search" accessibilityRole="search" accessibilityLabel="Ask anything" haptic="selection" onPress={() => ask()}>
          <GlassCard radius={999} padding={14} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18 }}>
            <Text accessible={false} style={{ fontSize: 17 }}>
              🔎
            </Text>
            <Text style={[Type.callout, { color: c.textSecondary, flex: 1 }]} numberOfLines={1}>
              Ask anything, like “Is this bill right?”
            </Text>
          </GlassCard>
        </PressableScale>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {EXAMPLES.map((e) => (
            <Chip key={e} label={e} onPress={() => ask(e)} />
          ))}
        </View>
      </FadeIn>

      <FadeIn index={3}>
        <ForYou needs={needs} />
      </FadeIn>

      <FadeIn index={4} style={{ gap: 10 }}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          What do you need help with?
        </Text>
        <View style={{ flexDirection: bigText ? 'column' : 'row', flexWrap: 'wrap', gap: 10 }}>
          {sortedNeeds(needs).map((n) => (
            <NeedCard key={n.id} need={n} chosen={needs.includes(n.id)} />
          ))}
        </View>
      </FadeIn>

      <FadeIn index={5} style={{ gap: 10 }}>
        <GlassButton testID="tour" title="See everything Super Health can do" variant="glass" icon="sparkles" onPress={() => router.push('/tools')} />
        <GlassButton testID="cta-build" title="Make my health list" variant="glass" icon="checklist" onPress={() => router.push('/build')} />
      </FadeIn>

      <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>{content.home.stamp}</Muted>
    </Screen>
  );
}
