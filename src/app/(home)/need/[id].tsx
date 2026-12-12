import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';

import { Blocks } from '@/components/blocks';
import { FeatureList, IconBadge } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Disclosure, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { content, getSection, plain, type Block } from '@/lib/content';
import { getFeature } from '@/lib/features';
import { pickRuns, useLang } from '@/lib/i18n';
import { getNeed } from '@/lib/needs';

/** One hub per need: a calm intro, one big "Start here", then what else helps. */
export default function NeedHub() {
  const c = useTheme();
  const { lang } = useLang();
  const { id } = useLocalSearchParams<{ id: string }>();
  const need = getNeed(id ?? '');
  if (!need) {
    return (
      <Screen noTopInset>
        <Muted>That page was not found.</Muted>
      </Screen>
    );
  }
  const start = getFeature(need.start);
  const label = (text: string) => (
    <Text accessibilityRole="header" style={[Type.footnote, { color: c.textSecondary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }]}>
      {text}
    </Text>
  );

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: need.title }} />
      <FadeIn index={0}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge sf={need.sf} emoji={need.emoji} tint={need.tint} size={52} />
          <Text style={[Type.title2, { color: c.text, flex: 1 }]} accessibilityRole="header">
            {need.title}
          </Text>
        </View>
      </FadeIn>

      {need.id === 'sick' || need.id === 'doctor' ? (
        <FadeIn index={1}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <GlassButton title="Call 911" variant="danger" icon="phone.fill" onPress={() => openLink('tel:911')} style={{ flex: 1 }} />
            <GlassButton title="Crisis line 988" variant="glass" icon="heart.fill" onPress={() => openLink('tel:988')} style={{ flex: 1 }} />
          </View>
        </FadeIn>
      ) : null}

      <FadeIn index={2}>
        <Text style={[Type.body, { color: c.text }]}>{need.intro}</Text>
      </FadeIn>

      {start ? (
        <FadeIn index={3} style={{ gap: 8 }}>
          {label('Start here')}
          <GlassCard tint={need.tint} gap={10}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <IconBadge sf={start.sf} emoji={start.icon} tint={need.tint} size={44} />
              <View style={{ flex: 1 }}>
                <Text style={[Type.title3, { color: c.text }]}>{need.startLabel?.title ?? start.title}</Text>
                <Text style={[Type.subheadline, { color: c.textSecondary }]}>{need.startLabel?.sub ?? start.tagline}</Text>
              </View>
            </View>
            <GlassButton testID="hub-start" title="Start" size="lg" onPress={() => router.push(start.route as never)} />
          </GlassCard>
        </FadeIn>
      ) : null}

      {need.links?.length ? (
        <FadeIn index={4} style={{ gap: 8 }}>
          {label('Order your own test')}
          <GlassCard padding={14} gap={0}>
            {need.links.map((l, i) => (
              <Text
                key={l.url}
                accessibilityRole="link"
                accessibilityHint={l.sub}
                onPress={() => openLink(l.url)}
                style={{ paddingVertical: 12, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.line }}>
                <Text style={[Type.headline, { color: c.link }]}>{l.label} ›</Text>
                {'\n'}
                <Text style={[Type.subheadline, { color: c.textSecondary }]}>{l.sub}</Text>
              </Text>
            ))}
          </GlassCard>
        </FadeIn>
      ) : null}

      <FadeIn index={4} style={{ gap: 8 }}>
        {label('Also helps')}
        <FeatureList ids={need.also} tint={need.tint} />
      </FadeIn>

      {need.id === 'sick' || need.id === 'doctor' ? (
        <Disclosure title="When to call 911 or go to the ER">
          <Blocks blocks={content.home.help as Block[]} />
        </Disclosure>
      ) : null}

      {need.learn.length ? (
        <FadeIn index={5} style={{ gap: 8 }}>
          {label('Learn more')}
          <GlassCard padding={14} gap={0}>
            {need.learn.map((sid, i) => {
              const s = getSection(sid);
              if (!s) return null;
              return (
                <Text
                  key={sid}
                  accessibilityRole="link"
                  onPress={() => router.push(`/guide/${sid}`)}
                  style={[Type.headline, { color: c.link, paddingVertical: 12, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.line }]}>
                  {plain(pickRuns([{ t: s.title }], s.titleTr, lang))} ›
                </Text>
              );
            })}
          </GlassCard>
        </FadeIn>
      ) : null}
    </Screen>
  );
}
