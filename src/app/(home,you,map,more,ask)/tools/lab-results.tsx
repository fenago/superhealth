import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { QuietLinks } from '@/components/quiet-links';
import { outside, PrivateResult, QualBadge, ReportAnalysisCard, RowExtras, TestAbout } from '@/components/lab-report-ui';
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
import type { Subject } from '@/lib/next-steps/links';
import { useRowLinks } from '@/lib/next-steps/use-row-links';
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

  // One quiet link per result, in the order they are shown.
  const subjects = useMemo(
    () => groups.flatMap(([, list]) => list.map((s): Subject => ({ kind: 'lab', id: s.key, test: s.key, date: s.latest.date, sensitive: s.sensitive, off: outside(s), askDate: { route: `/tools/lab-history?key=${encodeURIComponent(s.key)}` } }))),
    [groups],
  );
  const links = useRowLinks(subjects);

  // "24 tests from 3 dates, Mar 2024 to Dec 2026": every saved date counts, earlier values printed on reports too.
  const spanLine = useMemo(() => {
    const dates = [...new Set((series ?? []).flatMap((x) => x.points.map((q) => q.date).filter(Boolean) as string[]))].sort();
    if (!dates.length) return '';
    return t('labres.resSpan', { tests: String(series?.length ?? 0), dates: String(dates.length), from: dateText(dates[0], lang, t), to: dateText(dates[dates.length - 1], lang, t) });
  }, [series, t, lang]);

  // Newest results that need a call to the doctor today (critical flag or value), from the last 30 days.
  const urgent = useMemo(() => (series ?? []).filter((s) => recentEnough(s.latest.date) && isUrgentPoint(s, s.latest)).map((s) => seriesName(s, t, lang)), [series, t, lang]);

  return (
    <Screen noTopInset>
      <UrgentLabCard personId={active} names={urgent} />
      {reports[0] ? <ReportAnalysisCard key={reports[0].id} personId={active} reportId={reports[0].id} testID="lab-results-analysis" /> : null}
      <Muted>{t('labres.resIntro')}</Muted>
      {series?.length ? <Text testID="lab-results-span" style={[Type.subheadline, { color: c.text }]}>{spanLine}</Text> : null}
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
                {s.points.length > 1 ? (
                  <Text selectable testID={`lab-earlier-${s.key}`} style={[Type.subheadline, { color: c.textSecondary }]}>
                    {t('labres.resEarlier', {
                      list: [...s.points]
                        .filter((x) => x !== p && x.date)
                        .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
                        .slice(0, 4)
                        .map((x) => `${valueText(x)} (${dateText(x.date, lang, t)})`)
                        .join(' · '),
                    })}
                  </Text>
                ) : null}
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
                <QuietLinks id={s.key} about={name} use={links} />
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
