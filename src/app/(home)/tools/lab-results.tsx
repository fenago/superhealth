import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { PrivateResult, QualBadge, RowExtras, TestAbout } from '@/components/lab-report-ui';
import { categoryOf, dateText, MiniRange, seriesName, TrendBadge, TrendChart, trendWords, valueText } from '@/components/lab-ui';
import { ShareButton } from '@/components/share-button';
import { UrgentLabCard } from '@/components/urgent-lab-card';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { isUrgentPoint, recentEnough } from '@/lib/lab-analysis';
import { loadLabSeries, type LabSeries } from '@/lib/lab-store';
import { usePeople } from '@/lib/people';
import { labReports, type LabReportRow } from '@/lib/repo';
import { fwd } from '@/lib/rtl';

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
  const [reports, setReports] = useState<LabReportRow[]>([]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      labReports
        .list(active)
        .then((r) => live && setReports(r))
        .catch(() => {});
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
    // Grouped by the catalog's category (blood counts, heart, urine…), in the catalog's order.
    const m = new Map<string, { order: number; list: LabSeries[] }>();
    for (const s of series ?? []) {
      const g = categoryOf(s, t, lang);
      const cur = m.get(g.label) ?? { order: g.order, list: [] };
      cur.list.push(s);
      m.set(g.label, cur);
    }
    return [...m.entries()].sort((a, b) => a[1].order - b[1].order).map(([label, g]) => [label, g.list] as const);
  }, [series, t, lang]);

  // Newest results that need a call to the doctor today (critical flag or value), from the last 30 days.
  const urgent = useMemo(() => (series ?? []).filter((s) => recentEnough(s.latest.date) && isUrgentPoint(s, s.latest)).map((s) => seriesName(s, t, lang)), [series, t, lang]);

  return (
    <Screen noTopInset>
      <UrgentLabCard personId={active} names={urgent} />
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
              <PrivateResult key={s.key} test={s.test} sensitive={s.sensitive}>
              <View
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
                    <Text style={{ color: c.textSecondary, fontSize: 22 }}>{fwd()}</Text>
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
                <QualBadge test={s.test} value={p.text} />
                <RowExtras calculated={p.calculated} note={p.note} />
                <TestAbout test={s.test} />
              </View>
              </PrivateResult>
            );
          })}
        </View>
      ))}
      {reports.length ? (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('labres.histDetails')}
          </Text>
          {reports.map((r) => (
            <Button
              key={r.id}
              testID={`lab-report-${r.id}`}
              variant="ghost"
              title={[r.lab_company ?? r.lab_name, dateText(r.collected_on, lang, t)].filter(Boolean).join(' · ')}
              onPress={() => router.push({ pathname: '/tools/lab-report', params: { id: r.id } } as never)}
            />
          ))}
        </View>
      ) : null}
      {/* Newest report when there is one, else the newest result of every test. */}
      {series?.length ? <ShareButton kind="labs" reportId={reports[0]?.id} personId={active} testID="lab-results-share" /> : null}
      {series?.length ? <Muted>{t('labres.resOneResult')}</Muted> : null}
      <NextSteps id="labresults" />
    </Screen>
  );
}
