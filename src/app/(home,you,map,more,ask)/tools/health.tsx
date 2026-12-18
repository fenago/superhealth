import { router } from 'expo-router';
import { intlLocale } from '@/lib/languages';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { CheckLogButton } from '@/components/check-log-button';
import { NextSteps } from '@/components/feature-ui';
import { RecordsCard } from '@/components/records-card';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { importHealth, type ImportReport } from '@/lib/health-import';
import {
  healthName,
  isAndroid,
  isAvailable,
  lastSync,
  openHealthSettings,
  openHealthStore,
  readSummary,
  requestAccess,
  takeHealthProblems,
  type AccessResult,
  type HealthSummary,
} from '@/lib/health-source';
import { success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { fullAppNote, inExpoGo } from '@/lib/native';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';

/** Always with the year (owner: "Weight 198 lb, January 3" didn't say which January), and who wrote it. */
const OLD_DAYS = 30;
const isOld = (d?: Date) => !!d && Date.now() - d.getTime() > OLD_DAYS * 86_400_000;

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const c = useTheme();
  return (
    <View style={{ flexBasis: '47%', flexGrow: 1, backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, padding: 14, gap: 2 }}>
      <Text style={{ color: c.textSecondary, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 24, fontWeight: '800' }}>{value}</Text>
      {sub ? <Text style={{ color: c.textSecondary, fontSize: 12 }}>{sub}</Text> : null}
    </View>
  );
}

type Fix = Exclude<AccessResult, { ok: true }>['reason'];

/** What to do when access didn't work: install or update Health Connect, or allow it in settings. */
function FixCard({ fix, name }: { fix: Fix; name: string }) {
  const t = useT();
  const store = fix === 'not_installed' || fix === 'update_required';
  return (
    <Card>
      <Muted>{t(fix === 'not_installed' ? 'steps.hFixInstall' : fix === 'update_required' ? 'steps.hFixUpdate' : 'steps.hFixDenied')}</Muted>
      {store ? (
        <Button testID="health-store" title={t('steps.hGetApp')} onPress={openHealthStore} />
      ) : (
        <Button testID="health-settings" title={t('steps.hOpenSettings', { name })} variant="ghost" onPress={openHealthSettings} />
      )}
    </Card>
  );
}

/** Reads a few numbers from Apple Health or Health Connect and can copy them into My list. */
export default function Health() {
  const t = useT();
  const { lang } = useLang();
  const when = (r: { date: Date; source?: string }) =>
    [r.date.toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric', year: 'numeric' }), r.source ? t('steps.hFrom', { source: r.source }) : '', isOld(r.date) ? t('steps.hOld') : '']
      .filter(Boolean)
      .join(' · ');
  const name = healthName(lang);
  const [h, setH] = useState<HealthSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fix, setFix] = useState<Fix | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [failed, setFailed] = useState('');
  const extras = report?.extras ?? null;
  const imported = report?.added ?? 0;
  const [synced, setSynced] = useState<Date | null>(null);
  const available = isAvailable();

  const load = async () => {
    setBusy(true);
    try {
      const r = await requestAccess();
      setFix(r.ok || r.reason === 'error' ? null : r.reason);
      setFailed(!r.ok && r.reason === 'error' ? (takeHealthProblems().join(' ') || '?') : '');
      setH(await readSummary());
      // Copy recent readings into the health record; duplicates are skipped by their store id.
      // Flights, daylight, wrist temperature, breathing, notifications, ECG, hearing tests and headphone heart rate too.
      if (r.ok) setReport(await importHealth(true));
      setSynced(await lastSync());
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    // Apple doesn't say whether read access was granted, so just try once on open.
    if (available) readSummary().then((r) => Object.keys(r).length && setH(r)).catch(() => {});
    lastSync().then(setSynced).catch(() => {});
  }, [available]);

  const useInList = async () => {
    if (!h) return;
    const f = (await loadForm()) ?? EMPTY_FORM;
    const labs = { ...f.labs };
    if (h.bloodPressure) {
      labs.lab_sbp = String(h.bloodPressure.sys);
      labs.lab_dbp = String(h.bloodPressure.dia);
    }
    await saveForm({ ...f, labs });
    success();
    setCopied(true);
  };

  if (!available) {
    return (
      <Screen noTopInset>
        <Card>
          <H level={3}>{name}</H>
          <Muted>{inExpoGo ? fullAppNote : `${name} isn’t available on this device.`}</Muted>
        </Card>
        <RecordsCard />
      </Screen>
    );
  }

  const has = h && Object.keys(h).length > 0;
  const got = Object.entries(report?.found ?? {}).filter(([, n]) => n > 0);
  const nothing = !!report && !busy && !has && !got.length;
  return (
    <Screen noTopInset>
      <Card>
        <H level={3}>{`Your numbers from ${name}`}</H>
        <Muted>{t('steps.hAbout')}</Muted>
        {!isAndroid && !has && !got.length ? <Muted testID="health-how">{t('steps.hHow')}</Muted> : null}
        <Button testID="health-connect" title={busy ? 'Reading…' : has ? 'Refresh' : t('steps.hConnect')} onPress={load} />
        {synced ? <Muted style={{ fontSize: 12.5 }}>{t('steps.hLastSync', { when: synced.toLocaleString(intlLocale(lang), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}</Muted> : null}
        {busy ? <Muted testID="health-reading">{t('steps.hReading', { name })}</Muted> : null}
        {failed ? <Muted testID="health-error">{t('steps.hError', { name, why: failed })}</Muted> : null}
        {report && !busy ? (
          <>
            {got.length ? <Muted testID="health-found">{t('steps.hFound', { list: got.map(([what, n]) => t('steps.hFoundOne', { what, n })).join(', ') })}</Muted> : null}
            {got.length && !imported && !extras?.added ? <Muted>{t('steps.hUpToDate')}</Muted> : null}
            {report.problems.length ? <Muted testID="health-problem">{t('steps.hProblem', { why: report.problems[0] })}</Muted> : null}
          </>
        ) : null}
        {imported > 0 ? <Muted>{t('steps.hImported', { n: imported })}</Muted> : null}
        {extras && extras.added > 0 ? <Muted>{t('tools.amb_extras', { n: extras.added })}</Muted> : null}
      </Card>
      {extras?.ecgFlagged || extras?.apnea || extras?.bpEvent ? (
        <Card tint="danger">
          {extras.ecgFlagged ? <Muted testID="health-ecg-flag" style={{ fontSize: 16, fontWeight: '700' }}>{t('tools.amb_ecgFlag')}</Muted> : null}
          {extras.apnea ? <Muted>{t('tools.amb_apnea')}</Muted> : null}
          {extras.bpEvent ? <Muted>{t('tools.amb_bpEvent')}</Muted> : null}
        </Card>
      ) : null}
      {nothing ? (
        <Card tint="danger">
          <Muted testID="health-nothing">{t(isAndroid ? 'steps.hGaveNothing_android' : 'steps.hGaveNothing', { name })}</Muted>
          <Muted>{t(isAndroid ? 'steps.hFixDenied_android' : 'steps.hFixDenied')}</Muted>
          <Button title={t('steps.hOpenSettings', { name })} onPress={openHealthSettings} />
        </Card>
      ) : null}
      {report && !busy && (report.problems.length || nothing) ? <CheckLogButton uri={report.log} data /> : null}
      {fix && fix !== 'unsupported' ? <FixCard fix={fix} name={name} /> : null}

      {has ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {h!.stepsToday != null ? <Tile label="Steps today" value={h!.stepsToday.toLocaleString('en-US')} /> : null}
            {h!.bloodPressure ? <Tile label="Blood pressure" value={`${h!.bloodPressure.sys}/${h!.bloodPressure.dia}`} sub={when(h!.bloodPressure)} /> : null}
            {h!.restingHeartRate ? <Tile label="Resting heart rate" value={`${Math.round(h!.restingHeartRate.value)} bpm`} sub={when(h!.restingHeartRate)} /> : null}
            {h!.heartRate ? <Tile label="Latest heart rate" value={`${Math.round(h!.heartRate.value)} bpm`} sub={when(h!.heartRate)} /> : null}
            {h!.sleepHours != null ? <Tile label="Sleep last night" value={`${h!.sleepHours} h`} /> : null}
            {h!.weight ? <Tile label="Weight" value={`${Math.round(h!.weight.value)} lb`} sub={when(h!.weight)} /> : null}
            {h!.glucose ? <Tile label="Blood sugar" value={`${Math.round(h!.glucose.value)} mg/dL`} sub={when(h!.glucose)} /> : null}
            {h!.oxygen ? <Tile label="Oxygen level" value={`${Math.round(h!.oxygen.value)}%`} sub={when(h!.oxygen)} /> : null}
          </View>
          {[h!.restingHeartRate, h!.heartRate, h!.weight, h!.bloodPressure, h!.glucose, h!.oxygen].some((r) => r && isOld(r.date)) ? (
            <Card testID="health-old">
              <H level={3}>{t('steps.hOldH')}</H>
              <Muted>{t(isAndroid ? 'steps.hOldWhy_android' : 'steps.hOldWhy', { name })}</Muted>
              {h!.restingHeartRate && isOld(h!.restingHeartRate.date) ? <Muted>{t('steps.hOldRhr')}</Muted> : null}
              {h!.weight && isOld(h!.weight.date) ? <Muted>{t(isAndroid ? 'steps.hOldWeight_android' : 'steps.hOldWeight')}</Muted> : null}
              <Button title={t('steps.hOpenSettings', { name })} variant="ghost" onPress={openHealthSettings} />
            </Card>
          ) : null}
          {h!.bloodPressure ? (
            <Card>
              <H level={3}>Use in My list</H>
              <Muted>Copy your latest blood pressure into My list so your list and the explanations account for it.</Muted>
              <Button testID="health-use" title={copied ? 'Copied to My list ✓' : 'Copy blood pressure to My list'} onPress={useInList} />
              {copied ? <Button title="Open My list" variant="ghost" onPress={() => router.push('/build')} /> : null}
            </Card>
          ) : null}
        </>
      ) : null}
      <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>
        {isAndroid
          ? 'You can change what Super Health can read any time in Health Connect: App permissions › Super Health.'
          : 'You can change what Super Health can read any time in the Health app: Sharing › Apps › Super Health.'}
      </Muted>
      <RecordsCard />
      <NextSteps id="health" />
    </Screen>
  );
}
