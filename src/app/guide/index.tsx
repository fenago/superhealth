import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { DailyTip } from '@/components/daily-tip';
import { Hero, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { GlassButton } from '@/components/glass';
import { useTheme } from '@/hooks/use-theme';
import { GUIDE_IDS, getSection, plain } from '@/lib/content';
import { pickRuns, t, useLang } from '@/lib/i18n';

export default function GuideIndex() {
  const c = useTheme();
  const { lang } = useLang();
  const [q, setQ] = useState('');
  const go = () => q.trim() && router.push({ pathname: '/guide/search', params: { q: q.trim() } });
  return (
    <Screen>
      <DailyTip />
      <Hero
        title={t('guide', lang)}
        subtitle={
          lang === 'es'
            ? 'Dónde ir, cómo pagar, chequeos y cada tema de la lista.'
            : lang === 'ht'
              ? 'Ki kote pou ale, kijan pou peye, egzamen ak chak sijè nan lis la.'
              : 'Where to go, how to pay, checkups and every topic on the list.'
        }
      />
      <GlassButton testID="open-full-list" title="The full list: every item with its evidence" variant="glass" icon="list.bullet.rectangle" onPress={() => router.push('/guide/full-list' as never)} />
      <TextInput
        testID="guide-search"
        value={q}
        onChangeText={setQ}
        onSubmitEditing={go}
        returnKeyType="search"
        placeholder={t('search', lang) + '…'}
        placeholderTextColor={c.textSecondary}
        style={{ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: 16, paddingVertical: 12, fontSize: 15, color: c.text }}
      />
      <View style={{ gap: 8 }}>
        {GUIDE_IDS.map((id, i) => {
          const s = getSection(id)!;
          return (
            <Pressable
              key={id}
              testID={`guide-${id}`}
              onPress={() => router.push(`/guide/${id}`)}
              style={({ pressed }) => ({ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, padding: 14, flexDirection: 'row', gap: 12, alignItems: 'center', opacity: pressed ? 0.75 : 1 })}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: i % 3 === 0 ? c.primarySoft : i % 3 === 1 ? c.accentSoft : c.humanSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: c.text, fontWeight: '800', fontSize: 13 }}>{i + 1}</Text>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{plain(pickRuns([{ t: s.title }], s.titleTr, lang))}</Text>
                <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{plain(pickRuns([{ t: s.sub }], s.subTr, lang))}</Text>
              </View>
              <Text style={{ color: c.textSecondary, fontSize: 20 }}>›</Text>
            </Pressable>
          );
        })}
      </View>
    </Screen>
  );
}
