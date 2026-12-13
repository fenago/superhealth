/* eslint-disable @typescript-eslint/no-require-imports */
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { detailsOf, PrivateResult, QualBadge, ReportAnalysisCard, ReportDetailsCard, RowExtras } from '@/components/lab-report-ui';
import { dateText, seriesName, valueText } from '@/components/lab-ui';
import { ShareButton } from '@/components/share-button';
import { UrgentLabCard } from '@/components/urgent-lab-card';
import { Button, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { isUrgentPoint, recentEnough } from '@/lib/lab-analysis';
import { documentUri, loadLabSeries, loadReport, type LabPoint, type LabSeries } from '@/lib/lab-store';
import { usePeople } from '@/lib/people';
import type { DocumentRow, LabReportRow } from '@/lib/repo';

type Item = { s: LabSeries; own: LabPoint; before: LabPoint | null };

/**
 * One saved lab report (Labs promise): the AI's plain-words read with range bars and trends, every
 * result with the previous value and the lab's notes, and everything printed about the report
 * (IDs, times, ordering doctor and NPI, the lab that ran the tests). Opened from "Your lab results"
 * and a test's history.
 */
export default function LabReport() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [rep, setRep] = useState<{ report: LabReportRow; docs: DocumentRow[] } | null | undefined>(undefined);
  const [items, setItems] = useState<Item[]>([]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      (async () => {
        const r = id ? await loadReport(String(id)).catch(() => null) : null;
        if (!live) return;
        setRep(r);
        if (!r) return;
        const all = await loadLabSeries(active).catch(() => []);
        const out: Item[] = [];
        for (const s of all) {
          const own = s.points.find((p) => p.reportId === r.report.id && p.date === r.report.collected_on && !p.previousCopy);
          if (!own) continue;
          const before = [...s.points].reverse().find((p) => p.date && own.date && p.date < own.date) ?? null;
          out.push({ s, own, before });
        }
        if (live) setItems(out);
      })();
      return () => {
        live = false;
      };
    }, [id, active]),
  );

  const groups = useMemo(() => {
    const g: { panel: string; list: Item[] }[] = [];
    for (const it of items) {
      const panel = it.s.panel ?? '';
      const last = g.find((x) => x.panel === panel);
      if (last) last.list.push(it);
      else g.push({ panel, list: [it] });
    }
    return g;
  }, [items]);

  const openDoc = async (d: DocumentRow) => {
    const uri = documentUri(d);
    if (!uri) return;
    try {
      const Sharing = require('expo-sharing') as typeof import('expo-sharing');
      await Sharing.shareAsync(uri, { mimeType: d.mime ?? undefined, dialogTitle: t('labres.histOpen') });
    } catch (e) {
      console.warn('open report', e);
    }
  };

  const title = rep ? [rep.report.lab_company ?? rep.report.lab_name, dateText(rep.report.collected_on, lang, t)].filter(Boolean).join(' · ') : t('labres.histDetails');

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title }} />
      {rep === null ? <Muted>{t('labres.histGone')}</Muted> : null}
      {rep ? (
        <>
          <UrgentLabCard personId={active} names={items.filter((it) => recentEnough(it.own.date) && isUrgentPoint(it.s, it.own)).map((it) => seriesName(it.s, t, lang))} />
          <ReportAnalysisCard personId={active} reportId={rep.report.id} testID="lab-report-analysis" />
          {groups.map((g) => (
            <View key={g.panel} style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {g.panel || t('labres.revOther')}
              </Text>
              {g.list.map(({ s, own, before }) => (
                <PrivateResult key={s.key} test={s.test} sensitive={s.sensitive}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${seriesName(s, t, lang)}: ${valueText(own)}`}
                    accessibilityHint={t('labres.histAll')}
                    onPress={() => router.push({ pathname: '/tools/lab-history', params: { key: s.key } } as never)}
                    style={({ pressed }) => [
                      { gap: 4, padding: 12, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke },
                      pressed && { opacity: 0.7 },
                    ]}>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Text style={{ color: c.text, fontSize: 16, fontWeight: '700', flex: 1 }}>{seriesName(s, t, lang)}</Text>
                      <Text style={{ color: own.flag ? c.modest : c.text, fontSize: 16, fontWeight: '800' }}>{valueText(own)}</Text>
                    </View>
                    {own.flag ? <Text style={{ color: c.modest, fontSize: 14, fontWeight: '700' }}>{t('labres.resFlagged', { flag: own.flag })}</Text> : null}
                    {own.refText ? <Muted style={{ fontSize: 13 }}>{t('labres.resRange', { range: own.refText })}</Muted> : null}
                    <QualBadge test={s.test} value={own.text} />
                    <RowExtras
                      prev={before ? valueText(before) : undefined}
                      prevDate={before?.date ?? undefined}
                      prevRange={own.prevRef ?? undefined}
                      calculated={own.calculated}
                      note={own.note}
                    />
                  </Pressable>
                </PrivateResult>
              ))}
            </View>
          ))}
          <ReportDetailsCard d={detailsOf(rep.report)} testID="lab-report-details" />
          <ShareButton kind="labs" reportId={rep.report.id} personId={active} testID="lab-report-share" />
          {rep.docs[0] ? <Button title={t('labres.histOpen')} variant="ghost" onPress={() => openDoc(rep.docs[0])} /> : null}
          <Muted>{t('labres.resOneResult')}</Muted>
        </>
      ) : null}
    </Screen>
  );
}
