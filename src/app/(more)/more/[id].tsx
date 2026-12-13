import { Stack, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';

import { Blocks } from '@/components/blocks';
import { H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { PRIVACY, PRIVACY_UPDATED } from '@/lib/privacy';
import { getSection, type Block } from '@/lib/content';
import { useT } from '@/i18n';

function findDetails(blocks: Block[], id: string): Extract<Block, { k: 'details' }> | undefined {
  for (const b of blocks) {
    if (b.k === 'details' && b.id === id) return b;
    if ('children' in b && b.children) {
      const f = findDetails(b.children, id);
      if (f) return f;
    }
  }
}

/** About, Sources and Terms (Terms lives inside About in the artifact). */
export default function MoreSection() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const t = useT();
  if (id === 'privacy') {
    return (
      <Screen noTopInset>
        <Stack.Screen options={{ title: t('toolsc.morePrivacy') }} />
        {PRIVACY.map((s) => (
          <View key={s.h} style={{ gap: 4 }}>
            <H level={3}>{s.h}</H>
            <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 23 }}>{s.p}</Text>
          </View>
        ))}
        <Muted>{t('toolsc.moreUpdated', { date: PRIVACY_UPDATED })}</Muted>
      </Screen>
    );
  }
  if (id === 'terms') {
    const d = findDetails(getSection('about')!.blocks, 'terms');
    return (
      <Screen noTopInset>
        <Stack.Screen options={{ title: t('toolsc.moreTerms') }} />
        {d ? <Blocks blocks={d.children} /> : null}
      </Screen>
    );
  }
  const s = getSection(id);
  if (!s) return <Screen noTopInset><Muted>{t('toolsc.guideNotFound')}</Muted></Screen>;
  const blocks = id === 'about' ? s.blocks.filter((b) => b.k !== 'details') : s.blocks;
  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: s.title }} />
      <Muted style={{ fontSize: 15 }}>{s.sub}</Muted>
      <Blocks blocks={blocks} />
    </Screen>
  );
}
