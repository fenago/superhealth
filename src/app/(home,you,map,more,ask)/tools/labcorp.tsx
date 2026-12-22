import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { fmt } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Field } from '@/components/tool-ui';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { useLang, type Lang } from '@/lib/i18n';
import { localeOf } from '@/lib/format';
import { labcorpFile, labcorpRange, labcorpSections, testUrl, type LabcorpTest } from '@/lib/labcorp-ondemand';
import { usePromise } from '@/lib/promises';

/**
 * Labs promise: Labcorp OnDemand's whole catalog (lib/labcorp-ondemand.ts), refreshed weekly.
 * The Advanced Health Panel and the Genetic Health Panel come first with their why, then every other
 * test by topic, each with its price, why, and a button to that test's own page on Labcorp.
 * Jason Health stays the first pick for Quest tests: a button goes to the price comparison.
 * Nothing about the person is sent anywhere; the buttons only open Labcorp's public pages.
 */

const CAT_KEY: Record<string, string> = {
  'General Health': 'general',
  'Annual Wellness': 'wellness',
  'Heart Health': 'heart',
  Hormones: 'hormones',
  "Women's Health": 'women',
  "Men's Health": 'men',
  'Nutrition & Vitamin Health': 'nutrition',
  Fertility: 'fertility',
  'Sexual Health': 'sexual',
  'Immunity & Infectious Disease': 'immunity',
  Allergy: 'allergy',
  'COVID-19': 'covid',
  'Custom Tests': 'custom',
};
const catName = (t: TFn, c: string) => t(`labcorp.cat_${CAT_KEY[c] ?? 'other'}` as MessageKey);
const dateText = (iso: string, lang: Lang) => new Date(`${iso}T12:00:00`).toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric' });
const priceText = (t: TFn, x: LabcorpTest) => (x.upTo ? t('labcorp.from', { price: fmt(x.price, '$') }) : fmt(x.price, '$'));

function SectionLabel({ text }: { text: string }) {
  const c = useTheme();
  return (
    <Text accessibilityRole="header" style={[Type.footnote, { color: c.textSecondary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }]}>
      {text}
    </Text>
  );
}

/** Sample · results time · fasting · HSA/FSA, in one short line. */
function facts(t: TFn, x: LabcorpTest) {
  return [
    x.sample ? t('labcorp.sample', { sample: x.sample }) : '',
    x.results ? t('labcorp.results', { time: x.results }) : '',
    x.fasting === true && x.fastHours ? t('labcorp.fast', { hours: x.fastHours }) : x.fasting === false ? t('labcorp.noFast') : '',
    x.hsa ? t('labcorp.hsa') : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function TestCard({ x, featured }: { x: LabcorpTest; featured?: boolean }) {
  const c = useTheme();
  const t = useT();
  const labs = usePromise('labs');
  return (
    <GlassCard tint={featured ? 'accent' : undefined} gap={featured ? 10 : 8} testID={`labcorp-${x.slug}`}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <Text accessibilityRole="header" style={[featured ? Type.title3 : Type.headline, { color: c.text, flex: 1 }]}>
          {x.name}
        </Text>
        <Text style={[featured ? Type.title3 : Type.headline, { color: labs.accent, fontWeight: '800' }]}>{priceText(t, x)}</Text>
      </View>
      {x.upTo ? <Muted>{t('labcorp.fromTo', { low: fmt(x.price, '$'), high: fmt(x.upTo, '$') })}</Muted> : null}
      {x.why ? (
        <View style={{ gap: 2 }}>
          {featured ? <Text style={{ color: labs.accent, fontWeight: '700', fontSize: 14 }}>{t('labcorp.whyH')}</Text> : null}
          <Text style={[Type.body, { color: c.text }]}>{x.why}</Text>
        </View>
      ) : null}
      {x.checks ? (
        <View style={{ gap: 2 }}>
          <Text style={{ color: c.textSecondary, fontWeight: '700', fontSize: 14 }}>{t('labcorp.checksH')}</Text>
          <Muted>{x.checks}</Muted>
        </View>
      ) : null}
      {facts(t, x) ? <Muted>{facts(t, x)}</Muted> : null}
      <GlassButton
        title={featured ? t('labcorp.open', { price: priceText(t, x) }) : t('labcorp.openShort')}
        variant={featured ? 'primary' : 'glass'}
        icon="arrow.up.right.square"
        onPress={() => openLink(testUrl(x.slug, x.kit))}
        testID={`labcorp-open-${x.slug}`}
      />
    </GlassCard>
  );
}

export default function LabcorpTests() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const params = useLocalSearchParams<{ topic?: string }>();
  const file = labcorpFile();
  const { featured, groups } = useMemo(() => labcorpSections(file.tests), [file]);
  const [low, high] = useMemo(() => labcorpRange(file.tests), [file]);
  const [topic, setTopic] = useState(groups.find((g) => g.category === params.topic)?.category ?? groups[0]?.category ?? '');
  const [q, setQ] = useState('');

  // Search looks at every test (name, what it checks, why); otherwise one topic at a time keeps the list short.
  const query = q.trim().toLowerCase();
  const found = query ? file.tests.filter((x) => `${x.name} ${x.checks ?? ''} ${x.why ?? ''} ${(x.parts ?? []).join(' ')}`.toLowerCase().includes(query)) : null;
  const shown = found ?? groups.find((g) => g.category === topic)?.tests ?? [];

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: t('labcorp.title') }} />
      <Text style={[Type.body, { color: c.text }]}>{t('labcorp.intro', { count: file.tests.length, low: fmt(low, '$'), high: fmt(high, '$') })}</Text>
      <Muted>{t('labcorp.checked', { date: dateText(file.checked, lang) })}</Muted>

      {/* ------------------------------ featured ------------------------------ */}
      <View style={{ gap: 10 }} testID="labcorp-featured">
        <SectionLabel text={t('labcorp.featuredH')} />
        {featured.map((x) => (
          <TestCard key={x.slug} x={x} featured />
        ))}
      </View>

      {/* Jason Health stays the first pick for Quest tests. */}
      <GlassCard gap={8}>
        <Muted>{t('labcorp.jasonFirst')}</Muted>
        <GlassButton title={t('labcorp.compareBtn')} variant="glass" icon="testtube.2" onPress={() => router.push('/tools/lab-tests')} testID="labcorp-compare" />
      </GlassCard>

      {/* ------------------------------ every other test ------------------------------ */}
      <View style={{ gap: 8 }}>
        <SectionLabel text={t('labcorp.topics')} />
        <Field value={q} onChangeText={setQ} placeholder={t('labcorp.search')} accessibilityLabel={t('labcorp.search')} returnKeyType="search" autoCorrect={false} testID="labcorp-search" />
        {!query ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} testID="labcorp-topics">
            {groups.map((g) => (
              <Chip key={g.category} label={`${catName(t, g.category)} · ${g.tests.length}`} selected={g.category === topic} onPress={() => setTopic(g.category)} />
            ))}
          </View>
        ) : null}
      </View>

      <View style={{ gap: 10 }} testID="labcorp-list">
        <Muted>{query ? t('labcorp.count', { count: shown.length }) : `${catName(t, topic)} · ${t('labcorp.count', { count: shown.length })}`}</Muted>
        {shown.length ? shown.map((x) => <TestCard key={x.slug} x={x} />) : <Muted>{t('labcorp.noMatch')}</Muted>}
      </View>

      <Muted>{t('labcorp.notEveryState')}</Muted>
      <Muted>{t('labcorp.notDiagnosis')}</Muted>
    </Screen>
  );
}
