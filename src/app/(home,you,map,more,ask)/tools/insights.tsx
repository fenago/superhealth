import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { PersonSwitcher } from '@/components/person-switcher';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { buildInsights, KIND_INFO, KIND_ORDER, type Insight } from '@/lib/insights';
import { usePeople } from '@/lib/people';
import { loadForm } from '@/lib/profile';

export function InsightCard({ it }: { it: Insight }) {
  const c = useTheme();
  const t = useT();
  const toneColor = it.tone === 'high' ? c.danger : it.tone === 'watch' ? c.human : null;
  return (
    <GlassCard gap={8} testID={`insight-${it.id}`}>
      {toneColor ? (
        <Text style={[Type.caption1, { color: toneColor, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 }]}>
          {it.tone === 'high' ? t('toolsb.insHigh') : t('toolsb.insWatch')}
        </Text>
      ) : null}
      <Text style={[Type.headline, { color: c.text }]}>{it.title}</Text>
      <Text style={[Type.subheadline, { color: c.text }]}>{it.body}</Text>
      <Text style={[Type.footnote, { color: c.textSecondary, fontStyle: 'italic' }]}>{t('toolsb.insWhy', { why: it.why.replace(/^Because /, 'because ') })}</Text>
      {it.route ? (
        <GlassButton
          title={it.action ?? t('toolsb.insOpen')}
          variant="glass"
          onPress={() => router.push((it.params ? { pathname: it.route, params: it.params } : it.route) as never)}
        />
      ) : null}
    </GlassCard>
  );
}

/** Personal picks for the selected family member, built from their My list. */
export default function Insights() {
  const c = useTheme();
  const t = useT();
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;
  const [res, setRes] = useState<ReturnType<typeof buildInsights> | null>(null);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadForm(active).then((f) => live && setRes(buildInsights(f)));
      return () => {
        live = false;
      };
    }, [active]),
  );

  const who = person.id === 'me' ? 'you' : person.name;
  const items = res?.items ?? [];

  return (
    <Screen noTopInset>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {person.id === 'me' ? t('toolsb.insTitleMe') : t('toolsb.insTitleOther', { name: person.name })}
        </Text>
        <Muted>{t('toolsb.insIntro')}</Muted>
      </View>
      <PersonSwitcher />

      {res && !items.length ? (
        <GlassCard gap={10}>
          <Text style={[Type.title3, { color: c.text }]}>{t('toolsb.insEmpty')}</Text>
          <Muted>
            {who === 'you' ? t('toolsb.insTellMe') : t('toolsb.insTellOther', { name: who })}
          </Muted>
          <GlassButton testID="insights-start" title={t('toolsb.insFill')} onPress={() => router.push('/build')} />
        </GlassCard>
      ) : null}

      {KIND_ORDER.map((kind) => {
        const group = items.filter((x) => x.kind === kind);
        if (!group.length) return null;
        const k = KIND_INFO[kind];
        return (
          <View key={kind} style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 }}>
              <IconBadge sf={k.sf} emoji={k.emoji} tint={k.tint} size={36} />
              <View style={{ flex: 1 }}>
                <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                  {k.title}
                </Text>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>{k.blurb}</Text>
              </View>
            </View>
            {group.map((it) => (
              <InsightCard key={it.id} it={it} />
            ))}
          </View>
        );
      })}

      {items.length ? (
        <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>
          {t('toolsb.insFooter')}
        </Muted>
      ) : null}
    </Screen>
  );
}
