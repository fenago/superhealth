import { router } from 'expo-router';
import { PixelRatio, Text, View } from 'react-native';

import { NeedCard } from '@/components/feature-ui';
import { ForYou } from '@/components/for-you';
import { HeadsUp } from '@/components/heads-up';
import { ProgressStrip } from '@/components/progress-strip';
import { SimpleHome } from '@/components/simple-home';
import { NowCard, QuickTiles } from '@/components/now-card';
import { SetupChecklist, TalkCard, TodayBrief } from '@/components/today';
import { FadeIn, GlassButton } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { content } from '@/lib/content';
import { t, useLang } from '@/lib/i18n';
import { sortedNeeds, useNeeds } from '@/lib/needs';
import { useSimple } from '@/lib/simple-mode';

export default function Home() {
  const c = useTheme();
  const { lang } = useLang();
  const needs = useNeeds();
  const bigText = PixelRatio.getFontScale() >= 1.35;
  const simple = useSimple();

  if (simple) return <SimpleHome />;

  return (
    <Screen>
      <FadeIn index={0} style={{ gap: 14, marginTop: 8 }}>
        <View style={{ gap: 2 }}>
          <Text style={[Type.footnote, { color: c.textSecondary, textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: '600' }]}>
            {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          </Text>
          <Text accessibilityRole="header" style={[Type.largeTitle, { color: c.text }]}>
            Today
          </Text>
        </View>
        <TalkCard />
        <NowCard />
        <QuickTiles />
      </FadeIn>

      <HeadsUp />
      <TodayBrief />
      <ProgressStrip />
      <SetupChecklist />

      <ForYou needs={needs} />

      <FadeIn index={4} style={{ gap: 10 }}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          Browse by what you need
        </Text>
        <View style={{ flexDirection: bigText ? 'column' : 'row', flexWrap: 'wrap', gap: 10 }}>
          {sortedNeeds(needs).map((n) => (
            <NeedCard key={n.id} need={n} chosen={needs.includes(n.id)} />
          ))}
        </View>
      </FadeIn>

      <FadeIn index={5} style={{ gap: 10 }}>
        <GlassButton testID="tour" title="Everything Super Health can do" variant="glass" icon="square.grid.2x2" onPress={() => router.push('/tools')} />
        <GlassButton testID="cta-build" title="Make my health list" variant="glass" icon="checklist" onPress={() => router.push('/build')} />
      </FadeIn>

      <View testID="emergency" style={{ flexDirection: 'row', gap: 8 }}>
        <GlassButton title={t('call911', lang)} variant="danger" icon="phone.fill" onPress={() => openLink('tel:911')} style={{ flex: 1 }} />
        <GlassButton title="Crisis line 988" variant="glass" icon="heart.fill" onPress={() => openLink('tel:988')} style={{ flex: 1 }} />
      </View>

      <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>{content.home.stamp}</Muted>
    </Screen>
  );
}
