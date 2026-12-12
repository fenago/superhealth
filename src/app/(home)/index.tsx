import { router } from 'expo-router';
import { PixelRatio, Text, View } from 'react-native';

import { NeedCard } from '@/components/feature-ui';
import { ForYou } from '@/components/for-you';
import { HeadsUp } from '@/components/heads-up';
import { ProgressStrip } from '@/components/progress-strip';
import { SetupChecklist, TalkCard, TodayBrief } from '@/components/today';
import { FadeIn, GlassButton } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { content } from '@/lib/content';
import { t, useLang } from '@/lib/i18n';
import { sortedNeeds, useNeeds } from '@/lib/needs';

const WOW: [string, string][] = [
  ['🗣️ Talk with my doctor', '/tools/translate'],
  ['📝 Visit notes', '/tools/visit'],
  ['🌟 My week', '/tools/week'],
  ['💰 Money saved', '/tools/wins'],
  ['🚶 Walk test', '/tools/walk-test'],
  ['📸 Skin journal', '/tools/journal'],
];
const EXAMPLES = ['Should I go for a walk today?', 'I can’t pay my bill', 'Clinic with no insurance', 'Cheaper insulin', 'What does A1c mean?'];

export default function Home() {
  const c = useTheme();
  const { lang } = useLang();
  const needs = useNeeds();
  const bigText = PixelRatio.getFontScale() >= 1.35;
  const ask = (q?: string) => router.push({ pathname: '/tools/chat', params: q ? { q } : {} });

  return (
    <Screen>
      <FadeIn index={0} style={{ gap: 10, marginTop: 8 }}>
        <Text style={[Type.caption1, { color: c.accent, textTransform: 'uppercase', letterSpacing: 1.2, fontWeight: '800' }]}>
          Super Health
        </Text>
        <TalkCard />
        <GlassButton testID="home-snap" title="✨ Magic Snap: point your camera at anything" size="lg" onPress={() => router.push('/tools/snap' as never)} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {WOW.map(([label, route]) => (
            <Chip key={label} label={label} onPress={() => router.push(route as never)} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {EXAMPLES.map((e) => (
            <Chip key={e} label={e} onPress={() => ask(e)} />
          ))}
        </View>
      </FadeIn>

      <ProgressStrip />
      <HeadsUp />
      <TodayBrief />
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
