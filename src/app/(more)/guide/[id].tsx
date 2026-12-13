import { Stack, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { BodySystems } from '@/components/body-systems';
import { Blocks } from '@/components/blocks';
import { Muted, Screen } from '@/components/ui';
import { getSection, plain } from '@/lib/content';
import { pickRuns, t, useLang } from '@/lib/i18n';
import { useT } from '@/i18n';

export default function SectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { lang } = useLang();
  const tr = useT();
  const s = getSection(id);
  if (!s) return <Screen noTopInset><Muted>{tr('toolsc.guideNotFound')}</Muted></Screen>;
  const title = plain(pickRuns([{ t: s.title }], s.titleTr, lang));
  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title }} />
      <View style={{ gap: 4 }}>
        <Muted style={{ fontSize: 15 }}>{plain(pickRuns([{ t: s.sub }], s.subTr, lang))}</Muted>
        {lang !== 'en' && !s.translated ? <Muted style={{ fontStyle: 'italic' }}>{t('notTranslated', lang)}</Muted> : null}
      </View>
      <Blocks blocks={s.id === 'systems' ? s.blocks.slice(0, 1) : s.blocks} />
      {s.id === 'systems' ? <BodySystems /> : null}
    </Screen>
  );
}
