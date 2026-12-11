import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { Blocks } from '@/components/blocks';
import { openLink, RichText } from '@/components/rich-text';
import { Button, Card, Disclosure, H, Hero, LanguagePicker, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { content, GUIDE_IDS, getSection, plain, type Block } from '@/lib/content';
import { FEATURES, GROUPS } from '@/lib/features';
import { pickRuns, t, useLang } from '@/lib/i18n';

const PLACEHOLDER = 'Search everything: diabetes, cheap MRI, Plan B...';

export default function Home() {
  const c = useTheme();
  const { lang } = useLang();
  const [q, setQ] = useState('');
  const home = content.home;
  const ph = (content.ui.placeholders as Record<string, Record<string, string>>)[PLACEHOLDER]?.[lang] ?? PLACEHOLDER;

  // The emergency box: first two paragraphs stay visible, the rest folds away.
  const help = home.help as Block[];
  const howto = (home.howto[0] as Extract<Block, { k: 'details' }>) ?? null;

  const search = () => {
    if (q.trim()) router.push({ pathname: '/guide/search', params: { q: q.trim() } });
  };

  return (
    <Screen>
      <Hero title={home.title} subtitle={plain(pickRuns(home.lede.runs, home.lede.tr, lang))}>
        <View style={{ marginTop: 6 }}>
          <LanguagePicker />
        </View>
      </Hero>

      <View
        testID="emergency"
        style={{ borderWidth: 2, borderColor: c.danger, backgroundColor: c.dangerSoft, borderRadius: Radius.md, padding: 14, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button title={t('call911', lang)} variant="danger" onPress={() => openLink('tel:911')} style={{ flexGrow: 1 }} />
          <Button title={t('call988', lang)} variant="ghost" onPress={() => openLink('tel:988')} style={{ flexGrow: 1, backgroundColor: c.surface }} />
        </View>
        <Blocks blocks={help} />
      </View>

      <Card style={{ gap: 12 }}>
        <H level={3}>{t('buildMyList', lang)}</H>
        <Muted>
          {lang === 'en'
            ? 'Tick what applies to you and get a personal list of tests, habits and options to talk over with a doctor or pharmacist.'
            : lang === 'es'
              ? 'Marque lo que le aplica y reciba una lista personal de pruebas, hábitos y opciones para hablar con un médico o farmacéutico.'
              : 'Make sa ki aplike pou ou epi jwenn yon lis pèsonèl tès, abitid ak opsyon pou pale ak yon doktè oswa yon famasyen.'}
        </Muted>
        <Button testID="cta-build" title={t('buildMyList', lang)} onPress={() => router.push('/build')} />
      </Card>

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <H>Features</H>
          <Pressable accessibilityRole="button" onPress={() => router.push('/tools')} hitSlop={8}>
            <Text style={{ color: c.link, fontWeight: '700', fontSize: 14.5 }}>How they work ›</Text>
          </Pressable>
        </View>
        {GROUPS.filter((g) => g.id !== 'app').map((g) => (
          <View key={g.id} style={{ gap: 8 }}>
            <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 6 }}>{g.title}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {FEATURES.filter((f) => (f.group ?? 'app') === g.id).map((f) => (
                <Pressable
                  key={f.id}
                  testID={`tool-${f.id}`}
                  accessibilityRole="button"
                  onPress={() => router.push(f.route as never)}
                  style={({ pressed }) => ({
                    flexBasis: '47%',
                    flexGrow: 1,
                    backgroundColor: c.surface,
                    borderColor: c.line,
                    borderWidth: 1,
                    borderRadius: Radius.md,
                    padding: 14,
                    gap: 4,
                    opacity: pressed ? 0.75 : 1,
                  })}>
                  <Text style={{ fontSize: 26 }}>{f.icon}</Text>
                  <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>{f.title}</Text>
                  <Text style={{ color: c.textSecondary, fontSize: 13 }}>{f.tagline}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ))}
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          testID="home-search"
          value={q}
          onChangeText={setQ}
          onSubmitEditing={search}
          returnKeyType="search"
          placeholder={ph}
          placeholderTextColor={c.textSecondary}
          style={{
            flex: 1,
            backgroundColor: c.surface,
            borderColor: c.line,
            borderWidth: 1,
            borderRadius: Radius.pill,
            paddingHorizontal: 16,
            paddingVertical: 12,
            fontSize: 15,
            color: c.text,
          }}
        />
        <Button title={t('search', lang)} onPress={search} />
      </View>

      {howto ? (
        <Disclosure title={<RichText runs={howto.title} tr={howto.tr} style={{ fontSize: 16, fontWeight: '700' }} />}>
          <Blocks blocks={howto.children} />
        </Disclosure>
      ) : null}

      <RichText runs={home.note.runs} tr={home.note.tr} style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }} />

      <H>{t('browse', lang)}</H>
      <View style={{ gap: 8 }}>
        {GUIDE_IDS.map((id) => {
          const s = getSection(id)!;
          return (
            <Pressable
              key={id}
              testID={`topic-${id}`}
              accessibilityRole="button"
              onPress={() => router.push(`/guide/${id}`)}
              style={({ pressed }) => ({
                backgroundColor: c.surface,
                borderColor: c.line,
                borderWidth: 1,
                borderRadius: Radius.md,
                padding: 14,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                opacity: pressed ? 0.75 : 1,
              })}>
              <View style={{ width: 6, alignSelf: 'stretch', borderRadius: 3, backgroundColor: c.primary }} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
                  {plain(pickRuns([{ t: s.title }], s.titleTr, lang))}
                </Text>
                <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{plain(pickRuns([{ t: s.sub }], s.subTr, lang))}</Text>
              </View>
              <Text style={{ color: c.textSecondary, fontSize: 20 }}>›</Text>
            </Pressable>
          );
        })}
      </View>

      <Muted style={{ fontSize: 12.5 }}>{home.stamp}</Muted>
    </Screen>
  );
}
