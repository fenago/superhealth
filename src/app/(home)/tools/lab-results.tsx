import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { dateText, MiniRange, panelOf, seriesName, TrendBadge, TrendChart, trendWords, valueText } from '@/components/lab-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { loadLabSeries, type LabSeries } from '@/lib/lab-store';
import { usePeople } from '@/lib/people';

/**
 * "Your lab results" (Labs promise): every saved result for the chosen person, grouped by panel.
 * Each test shows its newest value and where it sits against the usual range; tests with two or more
 * dates add a trend line and plain words (rising, falling, steady). Tap a test for its history.
 * Usual-range wording only: no diagnoses, no treatment advice.
 */
export default function LabResults() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const [series, setSeries] = useState<LabSeries[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadLabSeries(active)
        .then((s) => live && setSeries(s))
        .catch((e) => {
          console.warn('lab results', e);
          if (live) setSeries([]);
        });
      return () => {
        live = false;
      };
    }, [active]),
  );

  const groups = useMemo(() => {
    const m = new Map<string, LabSeries[]>();
    for (const s of series ?? []) {
      const p = panelOf(s, t);
      m.set(p, [...(m.get(p) ?? []), s]);
    }
    return [...m.entries()];
  }, [series, t]);

  return (
    <Screen noTopInset>
      <Muted>{t('labres.resIntro')}</Muted>
      <Button testID="lab-results-add" title={t('labres.resAdd')} onPress={() => router.push('/tools/lab-photo' as never)} />
      {series && !series.length ? (
        <Card testID="lab-results-empty">
          <Text style={[Type.subheadline, { color: c.text }]}>{t('labres.resEmpty')}</Text>
        </Card>
      ) : null}
      {groups.map(([panel, list]) => (
        <View key={panel} style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {panel}
          </Text>
          {list.map((s) => {
            const name = seriesName(s, t, lang);
            const words = trendWords(s, t, lang);
            const p = s.latest;
            return (
              <View
                key={s.key}
                testID={`lab-series-${s.key}`}
                style={{ gap: 8, padding: 14, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
                {/* The header row opens the test's history; the chart below stays its own accessible element. */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${name}. ${t('labres.resLatest', { value: valueText(p), date: dateText(p.date, lang, t) })}`}
                  accessibilityHint={t('labres.histAll')}
                  onPress={() => router.push({ pathname: '/tools/lab-history', params: { key: s.key } } as never)}
                  style={({ pressed }) => [{ gap: 4, minHeight: 44 }, pressed && { opacity: 0.7 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={[Type.headline, { color: c.text, flex: 1 }]}>{name}</Text>
                    <TrendBadge s={s} />
                    <Text style={{ color: c.textSecondary, fontSize: 22 }}>›</Text>
                  </View>
                  <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>
                    {t('labres.resLatest', { value: valueText(p), date: dateText(p.date, lang, t) })}
                  </Text>
                </Pressable>
                {p.flag ? <Text style={{ color: c.modest, fontSize: 14, fontWeight: '700' }}>{t('labres.resFlagged', { flag: p.flag })}</Text> : null}
                <MiniRange s={s} />
                {p.refText ? <Muted style={{ fontSize: 13 }}>{t('labres.resRange', { range: p.refText })}</Muted> : null}
                <TrendChart s={s} />
                {words.map((w) => (
                  <Text key={w} style={[Type.subheadline, { color: c.text }]}>
                    {w}
                  </Text>
                ))}
              </View>
            );
          })}
        </View>
      ))}
      {series?.length ? <Muted>{t('labres.resOneResult')}</Muted> : null}
      <NextSteps id="labresults" />
    </Screen>
  );
}
