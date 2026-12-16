import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { RangeGauge } from '@/components/charts';
import { FactEditor } from '@/components/fact-editor';
import { GlassCard } from '@/components/glass';
import { PrivateResult, QualBadge, RowExtras, TestAbout } from '@/components/lab-report-ui';
import { dateText, seriesName, TrendChart, trendWords, valueText } from '@/components/lab-ui';
import { A1cForecast, TooSoonNote } from '@/components/model-notes';
import { Button, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { RANGES, type RangeKey } from '@/data/ranges';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { documentUri, loadLabSeries, loadReport, usualRange, type LabSeries } from '@/lib/lab-store';
import { openDocument } from '@/lib/open-document';
import { usePeople } from '@/lib/people';
import type { FactValue } from '@/lib/fact-edit';
import { noticedValue, saveFactEdit } from '@/lib/noticed';
import { labResults, type DocumentRow, type LabReportRow } from '@/lib/repo';

type Rep = { report: LabReportRow; docs: DocumentRow[] };

/** One test over time: where the newest value sits, the trend line, and every dated result with its source. */
export default function LabHistory() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const { key } = useLocalSearchParams<{ key?: string }>();
  const [s, setS] = useState<LabSeries | null | undefined>(undefined);
  const [reports, setReports] = useState<Record<string, Rep>>({});
  const [editing, setEditing] = useState<{ id: string; value: FactValue; quote: string } | null>(null);
  const [undo, setUndo] = useState<{ id: string; label: string } | null>(null);

  const load = useCallback(async () => {
    const all = await loadLabSeries(active).catch(() => []);
    const one = all.find((x) => x.key === key) ?? null;
    setS(one);
    const ids = [...new Set((one?.points ?? []).map((p) => p.reportId).filter((x): x is string => !!x))];
    const reps = await Promise.all(ids.map((id) => loadReport(id).catch(() => null)));
    setReports(Object.fromEntries(reps.filter((r): r is Rep => !!r).map((r) => [r.report.id, r])));
  }, [active, key]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const name = s ? seriesName(s, t, lang) : '';
  const range = s ? usualRange(s.key, s.latest) : null;
  const known = s && s.key in RANGES ? RANGES[s.key as RangeKey] : null;

  // In the app, never the share sheet (the viewer has its own Share button).
  const openDoc = (d: DocumentRow) => openDocument({ id: d.id });

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: name || t('labres.youLink') }} />
      {undo ? (
        <GlassCard padding={12} testID="lab-history-undo">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text, flex: 1 }]}>
              {t('learn.deleted', { name: undo.label })}
            </Text>
            <Text
              accessibilityRole="button"
              onPress={async () => {
                await labResults.restore(undo.id);
                setUndo(null);
                load();
              }}
              style={[Type.headline, { color: c.link, paddingVertical: 8, paddingHorizontal: 4 }]}>
              {t('learn.undo')}
            </Text>
          </View>
        </GlassCard>
      ) : null}
      {s === null ? <Muted>{t('labres.histGone')}</Muted> : null}
      {s ? (
        <PrivateResult test={s.test} sensitive={s.sensitive}>
          {range && s.latest.value != null ? (
            <RangeGauge
              title={name}
              value={s.latest.value}
              unit={s.latest.unit ?? undefined}
              usual={range}
              min={known && !(s.latest.low != null && s.latest.high != null) ? known.min : undefined}
              max={known && !(s.latest.low != null && s.latest.high != null) ? known.max : undefined}
              source={s.latest.low != null && s.latest.high != null ? (reports[s.latest.reportId ?? '']?.report.lab_name ?? undefined) : known?.source}
              testID="lab-history-gauge"
            />
          ) : (
            <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{valueText(s.latest)}</Text>
          )}
          <TrendChart s={s} testID="lab-history-chart" />
          {trendWords(s, t, lang).map((w) => (
            <Text key={w} style={[Type.subheadline, { color: c.text }]}>
              {w}
            </Text>
          ))}
          {s.key === 'a1c' ? <A1cForecast /> : null}
          <TooSoonNote test={s.key} />
          <QualBadge test={s.test} value={s.latest.text} />
          <TestAbout test={s.test} testID="lab-history-about" />

          <Text accessibilityRole="header" style={[Type.headline, { color: c.text, marginTop: 8 }]}>
            {t('labres.histAll')}
          </Text>
          {[...s.points].reverse().map((p) => {
            const rep = p.reportId ? reports[p.reportId] : undefined;
            const photo = rep?.docs.find((d) => d.mime?.startsWith('image/'));
            const photoUri = photo ? documentUri(photo) : null;
            const file = rep?.docs[0];
            return (
              <View
                key={p.id}
                style={{ gap: 6, padding: 12, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[Type.footnote, { color: c.textSecondary }]}>{dateText(p.date, lang, t)}</Text>
                    <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{valueText(p)}</Text>
                  </View>
                  <Pressable
                    testID={`lab-history-edit-${p.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('learn.edit')}: ${name} ${valueText(p)}, ${dateText(p.date, lang, t)}`}
                    hitSlop={6}
                    onPress={() =>
                      noticedValue({ table: 'lab_results', id: p.id, kind: 'lab', text: name }).then((value) =>
                        setEditing({ id: p.id, value, quote: `${name} ${valueText(p)}` }),
                      )
                    }
                    style={{ minHeight: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={[Type.subheadline, { color: c.link, fontWeight: '700' }]} importantForAccessibility="no">
                      {t('learn.edit')}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('labres.histDelete', { date: dateText(p.date, lang, t) })}
                    hitSlop={6}
                    onPress={async () => {
                      tick();
                      // Soft delete (kept 7 days), with Undo at the top.
                      await labResults.remove(p.id);
                      setUndo({ id: p.id, label: `${name} ${valueText(p)}` });
                      load();
                    }}
                    style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: c.danger, fontSize: 20, fontWeight: '700' }} importantForAccessibility="no">
                      ✕
                    </Text>
                  </Pressable>
                </View>
                {p.flag ? <Text style={{ color: c.modest, fontSize: 14, fontWeight: '700' }}>{t('labres.resFlagged', { flag: p.flag })}</Text> : null}
                {p.refText ? <Muted style={{ fontSize: 13 }}>{t('labres.resRange', { range: p.refText })}</Muted> : null}
                {p.printed ? <Muted style={{ fontSize: 13 }}>{t('labres.histPrinted', { value: p.printed })}</Muted> : null}
                <RowExtras calculated={p.calculated} note={p.note} />
                {p.previousCopy ? (
                  <Muted style={{ fontSize: 13 }}>{t('labres.histPrevCopy')}</Muted>
                ) : rep ? (
                  <Muted style={{ fontSize: 13 }}>{rep.report.lab_name ? t('labres.histFrom', { lab: rep.report.lab_name }) : t('labres.histFromReport')}</Muted>
                ) : null}
                {rep ? (
                  <Button
                    title={t('labres.histDetails')}
                    variant="ghost"
                    onPress={() => router.push({ pathname: '/tools/lab-report', params: { id: rep.report.id } } as never)}
                  />
                ) : null}
                {photoUri && photo ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={t('share.docOpen')} accessibilityHint={t('share.docOpenHint')} onPress={() => openDoc(photo)} style={{ alignSelf: 'flex-start' }}>
                  <Image
                    source={{ uri: photoUri }}
                    style={{ width: 72, height: 96, borderRadius: Radius.md }}
                    resizeMode="cover"
                    accessible
                    accessibilityLabel={t('labres.histFromReport')}
                    accessibilityIgnoresInvertColors
                  />
                  </Pressable>
                ) : null}
                {file ? <Button title={t('labres.histOpen')} variant="ghost" onPress={() => openDoc(file)} /> : null}
              </View>
            );
          })}
          <Muted>{t('labres.resOneResult')}</Muted>
        </PrivateResult>
      ) : null}
      {editing ? (
        <FactEditor
          kind="lab"
          value={editing.value}
          quote={editing.quote}
          onCancel={() => setEditing(null)}
          onSave={async (v) => {
            await saveFactEdit({ table: 'lab_results', id: editing.id, kind: 'lab' }, v, { quote: editing.quote });
            setEditing(null);
            load();
          }}
        />
      ) : null}
    </Screen>
  );
}
