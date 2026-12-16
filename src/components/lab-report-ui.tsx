import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { dateText, MiniRange, seriesName, TrendChart, valueText } from '@/components/lab-ui';
import { MedlineExplain } from '@/components/lab-words-ui';
import { Markdown } from '@/components/markdown';
import { Button, Card, Disclosure, Muted } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { qualStatus, type LabTest } from '@/data/lab-catalog';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { aiReady, cloudOnceProviders, useAI } from '@/lib/ai';
import type { CloudProvider } from '@/lib/consent';
import { useLang } from '@/lib/i18n';
import { analyzeReport, deepProviderName, readAnalysis, type ReportAnalysis } from '@/lib/lab-analysis';
import type { PerformingLab, ReportDetails } from '@/lib/lab-import';
import { loadLabSeries, positionWord, trendOf, usualRange, type LabSeries } from '@/lib/lab-store';
import { labReports, type LabReportRow } from '@/lib/repo';
import { useSensitiveToCloud } from '@/lib/sensitive-cloud';
import { loincFor } from '@/lib/lab-words-core';
import { dataWords, hasDataWords } from '@/data/words';

/**
 * Shared pieces for a whole lab report: its printed details (IDs, times, doctor, performing lab)
 * and the AI's plain-words read with visuals (a range bar per test and the trend charts).
 * Used on the importer's review and saved screens, the report screen and a test's history.
 */

const json = <T,>(s: string | null | undefined, d: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : d;
  } catch {
    return d;
  }
};

/** A saved report row → the same details shape the review screen uses. */
export function detailsOf(r: LabReportRow): ReportDetails {
  return {
    labCompany: r.lab_company ?? r.lab_name ?? undefined,
    specimenId: r.specimen_id ?? undefined,
    controlId: r.control_id ?? undefined,
    altControlId: r.alt_control_id ?? undefined,
    accountNumber: r.account_number ?? undefined,
    labPatientId: r.lab_patient_id ?? undefined,
    collectedAt: r.collected_at ?? r.collected_on ?? undefined,
    receivedAt: r.received_at ?? undefined,
    enteredAt: r.entered_at ?? undefined,
    reportedAt: r.reported_at ?? undefined,
    fasting: r.fasting ?? undefined,
    orderedItems: json<string[]>(r.ordered_items, []),
    status: r.report_status ?? undefined,
    performingLabs: json<PerformingLab[]>(r.performing_labs, []),
    provider:
      r.ordering_provider_name || r.ordering_doctor
        ? {
            name: r.ordering_provider_name ?? r.ordering_doctor ?? '',
            practice: r.ordering_provider_practice ?? '',
            address: r.ordering_provider_address ?? '',
            phone: r.ordering_provider_phone ?? '',
            npi: r.ordering_provider_npi ?? '',
          }
        : undefined,
    sourcePages: r.source_pages ?? undefined,
    format: r.report_format ?? undefined,
    seller: r.seller ?? undefined,
    orderNumber: r.order_number ?? undefined,
    comments: r.comments ?? undefined,
  };
}

/** A label and its value, read together by VoiceOver. */
function Line({ label, value }: { label: string; value?: string | null }) {
  const c = useTheme();
  if (!value) return null;
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ gap: 1 }}>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{label}</Text>
      <Text selectable style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>
        {value}
      </Text>
    </View>
  );
}

/** Everything printed about the report itself. Hidden fields are simply left out. */
export function ReportDetailsCard({ d, title, testID }: { d: ReportDetails; title?: string; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const p = d.provider;
  const status = d.status ? t(`labres.st_${d.status}` as MessageKey) : null;
  return (
    <Card testID={testID}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {title ?? t('labres.revDetails')}
      </Text>
      <Line label={t('labres.revLab')} value={d.labCompany} />
      <Line label={t('labres.dSoldBy')} value={d.seller} />
      <Line label={t('labres.dOrder')} value={d.orderNumber} />
      <Line label={t('labres.dCollected')} value={d.collectedAt} />
      <Line label={t('labres.dReceived')} value={d.receivedAt} />
      <Line label={t('labres.dEntered')} value={d.enteredAt} />
      <Line label={t('labres.dReported')} value={d.reportedAt} />
      <Line label={t('labres.dStatus')} value={status} />
      <Line label={t('labres.dFasting')} value={d.fasting} />
      <Line label={t('labres.dComments')} value={d.comments} />
      {p?.name ? (
        <Line
          label={t('labres.dDoctor')}
          value={[p.name, p.practice, p.address, p.phone, p.npi ? `${t('labres.dNpi')} ${p.npi}` : ''].filter(Boolean).join('\n')}
        />
      ) : null}
      {(d.performingLabs ?? []).map((l) => (
        <Line
          key={l.code + l.name}
          label={t('labres.dPerforming')}
          value={[`${l.code ? `${l.code}: ` : ''}${l.name}`, l.address, l.director ? t('labres.dDirector', { name: l.director }) : '', l.phone].filter(Boolean).join('\n')}
        />
      ))}
      <Line label={t('labres.dSpecimen')} value={d.specimenId} />
      <Line label={t('labres.dControl')} value={d.controlId} />
      <Line label={t('labres.dAltControl')} value={d.altControlId} />
      <Line label={t('labres.dAccount')} value={d.accountNumber} />
      <Line label={t('labres.dPatientId')} value={d.labPatientId} />
      <Line label={t('labres.dOrdered')} value={d.orderedItems?.length ? d.orderedItems.join('\n') : null} />
      <Line label={t('labres.dPages')} value={d.sourcePages ? String(d.sourcePages) : null} />
      {d.specimenId || d.accountNumber || d.controlId ? <Muted style={{ fontSize: 13 }}>{t('labres.dPrivate')}</Muted> : null}
    </Card>
  );
}

/** Each test of one report, cut off at that report's date, so the bars and charts show the report as it was. */
async function reportSeries(personId: string, rep: LabReportRow): Promise<LabSeries[]> {
  const all = await loadLabSeries(personId);
  const out: LabSeries[] = [];
  for (const s of all) {
    const own = s.points.find((p) => p.reportId === rep.id && p.date === rep.collected_on && !p.previousCopy);
    if (!own) continue;
    const points = s.points.filter((p) => (p.date ?? '') <= (rep.collected_on ?? ''));
    out.push({ ...s, points, latest: own });
  }
  return out;
}

export const outside = (s: LabSeries) => {
  const r = usualRange(s.key, s.latest);
  return !!s.latest.flag || qualStatus(s.test, s.latest.text) === 'unexpected' || (!!r && s.latest.value != null && positionWord(s.latest.value, r) !== 'in');
};

/**
 * The AI's read of a whole report, saved with it, plus the visuals drawn by code. `auto` starts the
 * first read when there is none yet and the AI is ready (right after saving a report).
 */
export function ReportAnalysisCard({ personId, reportId, auto, testID }: { personId: string; reportId: string; auto?: boolean; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const ai = useAI();
  // "Let my own cloud AI see sensitive results" (sensitive-cloud.ts): the note under the deeper read says what really happens.
  const privateToCloud = useSensitiveToCloud();
  const ready = aiReady(ai);
  const [rep, setRep] = useState<LabReportRow | null>(null);
  const [series, setSeries] = useState<LabSeries[]>([]);
  const [an, setAn] = useState<ReportAnalysis>({});
  const [busy, setBusy] = useState<'basic' | CloudProvider | null>(null);
  const [err, setErr] = useState('');
  const started = useRef(false);

  const run = useCallback(
    async (deep?: CloudProvider) => {
      setBusy(deep ?? 'basic');
      setErr('');
      try {
        setAn(await analyzeReport(personId, reportId, lang, { deep }));
      } catch (e) {
        console.warn('lab analysis', e);
        setErr(t(String((e as Error)?.message) === 'cloud-not-allowed' ? 'labres.anDeepConsent' : 'labres.anFailed'));
      } finally {
        setBusy(null);
      }
    },
    [personId, reportId, lang, t],
  );

  useEffect(() => {
    let live = true;
    (async () => {
      const r = await labReports.get(reportId).catch(() => null);
      if (!live) return;
      setRep(r);
      setAn(readAnalysis(r));
      if (!r) return;
      const s = await reportSeries(personId, r).catch(() => []);
      if (!live) return;
      setSeries(s);
      // The first read starts by itself right after a report is saved, once per report.
      if (auto && ready && !readAnalysis(r).basic && !started.current) {
        started.current = true;
        run();
      }
    })();
    return () => {
      live = false;
    };
  }, [personId, reportId, auto, ready, run]);

  if (!rep) return null;
  const off = series.filter(outside);
  const trends = series.filter((s) => trendOf(s));
  const engineName = (e: string) => (e === 'device' ? t('labres.anOnPhone') : e);
  // Deeper analysis: Gemini and/or Claude, whichever keys the person saved and allowed health details for.
  const deepWith = cloudOnceProviders();
  const nameOf = (p: CloudProvider) => (p === 'anthropic' ? 'Claude' : p === 'ollama' ? 'Ollama' : 'Gemini');

  return (
    <View style={{ gap: 12 }} testID={testID}>
      <Card>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t('labres.anTitle')}
        </Text>
        {an.basic ? (
          <>
            <Markdown text={an.basic.text} />
            <Muted style={{ fontSize: 13 }}>{t('labres.anBy', { engine: engineName(an.basic.engine) })}</Muted>
          </>
        ) : busy === 'basic' ? (
          <Text accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text }]}>
            {t('labres.anRunning')}
          </Text>
        ) : ready ? (
          <Button testID="lab-analysis-run" title={t('labres.anRun')} onPress={() => run()} />
        ) : (
          <>
            <Muted>{t('labres.anWaitAI')}</Muted>
            <Button title={t('labres.anDeepSettings')} variant="ghost" onPress={() => router.push('/tools/ai-settings' as never)} />
          </>
        )}
        {err ? (
          <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 15 }}>
            {err}
          </Text>
        ) : null}
        <Muted style={{ fontSize: 13 }}>{t('labres.anNotAdvice')}</Muted>
      </Card>

      {off.length ? (
        <Card testID="lab-analysis-video">
          <Text style={[Type.subheadline, { color: c.text }]}>{t('labres.anVideo')}</Text>
          <Button title={t('labres.anVideoBtn')} variant="human" onPress={() => router.push('/doctor?tele=1' as never)} />
        </Card>
      ) : null}

      {series.length ? (
        <Card>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('labres.anRanges')}
          </Text>
          {[...off, ...series.filter((s) => !outside(s))].map((s) => (
            <PrivateResult key={s.key} test={s.test} sensitive={s.sensitive}>
              <View style={{ gap: 4, paddingVertical: 4 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700', flex: 1 }}>{seriesName(s, t, lang)}</Text>
                  <Text style={{ color: outside(s) ? c.modest : c.text, fontSize: 15.5, fontWeight: '800' }}>{valueText(s.latest)}</Text>
                </View>
                <MiniRange s={s} />
                <QualBadge test={s.test} value={s.latest.text} />
              </View>
            </PrivateResult>
          ))}
        </Card>
      ) : null}

      {trends.length ? (
        <View style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('labres.anTrends')}
          </Text>
          {trends.filter(outside).map((s) => (
            <View key={s.key} style={{ gap: 4 }}>
              <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>{seriesName(s, t, lang)}</Text>
              <TrendChart s={s} />
            </View>
          ))}
          {trends.some((s) => !outside(s)) ? (
            <Disclosure title={t('labres.anAllTrends')} count={trends.filter((s) => !outside(s)).length}>
              {trends
                .filter((s) => !outside(s))
                .map((s) => (
                  <View key={s.key} style={{ gap: 4, marginBottom: 8 }}>
                    <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>{seriesName(s, t, lang)}</Text>
                    <TrendChart s={s} />
                  </View>
                ))}
            </Disclosure>
          ) : null}
        </View>
      ) : null}

      <Card testID="lab-analysis-deep">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {an.deep
            ? t('labres.anDeepTitle', { name: deepProviderName(an.deep.engine) })
            : deepWith.length === 1
              ? t('labres.anDeepWith', { name: nameOf(deepWith[0]) })
              : t('labres.anDeep')}
        </Text>
        {an.deep ? (
          <>
            <Markdown text={an.deep.text} />
            <Muted style={{ fontSize: 13 }}>{t('labres.anBy', { engine: an.deep.engine })}</Muted>
          </>
        ) : (
          <>
            <Muted>{t(privateToCloud ? 'labres.anDeepSubShared' : 'labres.anDeepSub')}</Muted>
            {busy && busy !== 'basic' ? (
              <Text accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text }]}>
                {t('labres.anDeepRunning', { name: nameOf(busy) })}
              </Text>
            ) : deepWith.length ? (
              deepWith.map((p) => (
                <Button
                  key={p}
                  testID={`lab-analysis-deep-run-${p}`}
                  title={deepWith.length > 1 ? t('labres.anDeepWith', { name: nameOf(p) }) : t('labres.anDeepRun')}
                  variant="ghost"
                  onPress={() => run(p)}
                />
              ))
            ) : (
              <>
                <Muted>{t(ai.hasKey || ai.hasAnthropicKey || ai.hasOllamaKey ? 'labres.anDeepConsent' : 'labres.anDeepNoKey')}</Muted>
                <Button title={t('labres.anDeepSettings')} variant="ghost" onPress={() => router.push('/tools/ai-settings' as never)} />
              </>
            )}
          </>
        )}
      </Card>
    </View>
  );
}

/** One result's extra lines: previous value and date, the previous interval, calculated, and the lab's note. */
export function RowExtras({ prev, prevDate, prevRange, calculated, note }: { prev?: string; prevDate?: string; prevRange?: string; calculated?: boolean; note?: string | null }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  return (
    <>
      {prev && prevDate ? (
        <Text style={{ color: c.text, fontSize: 14.5 }}>{t('labres.revPrev', { value: prev, date: /^\d{4}-\d{2}-\d{2}$/.test(prevDate) ? dateText(prevDate, lang, t) : prevDate })}</Text>
      ) : null}
      {prevRange ? <Muted style={{ fontSize: 13 }}>{t('labres.revPrevStar', { range: prevRange })}</Muted> : null}
      {calculated ? <Muted style={{ fontSize: 13 }}>{t('labres.revCalc')}</Muted> : null}
      {note ? (
        <View
          accessible
          accessibilityLabel={`${t('labres.revNote')}: ${note}`}
          style={{ gap: 2, padding: 8, borderRadius: Radius.md, borderStartWidth: 3, borderStartColor: c.glassStroke }}>
          <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{t('labres.revNote')}</Text>
          <Text style={{ color: c.text, fontSize: 14, lineHeight: 20 }}>{note}</Text>
        </View>
      ) : null}
    </>
  );
}

/** "What is this test?": the catalog's plain words, framed as "it can mean", always with "ask a doctor". */
export function TestAbout({ test, testID }: { test: LabTest | null; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  if (!test) return null;
  const para = (label: string, text: string) =>
    text ? (
      <View accessible accessibilityLabel={`${label} ${text}`} style={{ gap: 2 }}>
        <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{label}</Text>
        <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{text}</Text>
      </View>
    ) : null;
  return (
    <Disclosure title={t('labres.catWhat')} testID={testID}>
      <View style={{ gap: 8 }}>
        {para(t('labres.catWhatIs'), dataWords('lab-catalog', lang, test.id, 'whatIs', test.whatIs))}
        {para(t('labres.catHigh'), dataWords('lab-catalog', lang, test.id, 'ifHigh', test.ifHigh))}
        {para(t('labres.catLow'), dataWords('lab-catalog', lang, test.id, 'ifLow', test.ifLow))}
        {test.range.text ? <Muted style={{ fontSize: 13 }}>{t('labres.catTypical', { range: `${test.range.text}${test.unit ? ` ${test.unit}` : ''}` })}</Muted> : null}
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{t('labres.catAsk')}</Text>
        {!hasDataWords('lab-catalog', lang) ? <Muted style={{ fontSize: 13 }}>{t('labres.catEnglish')}</Muted> : null}
        {/* MedlinePlus (NLM) in English or Spanish: only the test's LOINC code is sent. */}
        <MedlineExplain code={loincFor(test.id)} sensitive={test.sensitive} builtIn={test.whatIs} testID={testID ? `${testID}-medline` : undefined} />
      </View>
    </Disclosure>
  );
}

/** For a word result (Negative, Positive, Reactive): expected or not, in calm words. */
export function QualBadge({ test, value }: { test: LabTest | null; value: string }) {
  const c = useTheme();
  const t = useT();
  const q = qualStatus(test, value);
  if (!q || !test) return null;
  const expected = test.range.expected?.[0] ?? test.range.text;
  return (
    <Text style={{ color: q === 'expected' ? c.text : c.modest, fontSize: 14.5, fontWeight: '700' }}>
      {q === 'expected' ? `✓ ${t('labres.qualExpected', { expected })}` : t('labres.qualUnexpected', { expected })}
    </Text>
  );
}

/** Sensitive results (HIV, STD, pregnancy, drug screen) stay folded until the person chooses to look. */
export function PrivateResult({ test, sensitive, children }: { test: LabTest | null; sensitive?: boolean; children: ReactNode }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!(test?.sensitive || sensitive) || open) return <>{children}</>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t('labres.privTitle')}. ${t('labres.privShow')}`}
      accessibilityHint={t('labres.privSub')}
      onPress={() => setOpen(true)}
      style={{ gap: 4, padding: 14, minHeight: 44, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
      <Text style={[Type.headline, { color: c.text }]}>🔒 {t('labres.privTitle')}</Text>
      <Text style={{ color: c.link, fontSize: 15 }}>{t('labres.privShow')}</Text>
      <Muted style={{ fontSize: 13 }}>{t('labres.privSub')}</Muted>
    </Pressable>
  );
}
