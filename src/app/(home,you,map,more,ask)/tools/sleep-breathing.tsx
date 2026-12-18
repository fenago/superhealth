import { useEffect, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { SavedToRecord } from '@/components/saved-to-record';
import { RunningScene, SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { dbAvailable } from '@/lib/db';
import { success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import type { RecordState } from '@/lib/readings';
import {
  VITAL_PAUSES,
  VITAL_RATE,
  startSleepBreathing,
  stopSleepBreathing,
  useSleepBreathingLive,
  type NightResult,
} from '@/lib/sleep-breathing-run';

/** Pauses an hour at or over this get the "worth asking about a sleep test" line (the usual sleep-study cut-off for a mild level). */
const MANY_PER_HOUR = 5;

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDay = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

type PastNight = { at: number; rate?: number; perHour?: number };

async function loadPast(pid: string): Promise<PastNight[]> {
  if (!dbAvailable) return [];
  try {
    const repo = await import('@/lib/repo');
    const rows = await repo.vitals.list(pid);
    const byDay = new Map<string, PastNight>();
    for (const v of rows) {
      if (v.name !== VITAL_RATE && v.name !== VITAL_PAUSES) continue;
      const at = Number(v.measured_at ?? v.created_at);
      const day = v.measured_on ?? new Date(at).toDateString();
      const n = byDay.get(day) ?? { at };
      const num = Number(v.value_num ?? parseFloat(v.value_text));
      if (v.name === VITAL_RATE) n.rate = num;
      else n.perHour = num;
      n.at = Math.max(n.at, at);
      byDay.set(day, n);
    }
    return [...byDay.values()].sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

/** Breathing during sleep with no wearable: a silent tone from the speaker and its echo off the chest. */
/** The setup shows everywhere; starting needs the full app on a real phone (startSleepBreathing says so). */
export default function SleepBreathingScreen() {
  return <SleepBreathing />;
}

function SleepBreathing() {
  const c = useTheme();
  const t = useT();
  const live = useSleepBreathingLive();
  const [dark, setDark] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<NightResult | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
  const [past, setPast] = useState<PastNight[]>([]);

  useEffect(() => {
    loadPast(activeId()).then(setPast);
  }, []);

  const start = async () => {
    setErr('');
    setRec(null);
    setResult(null);
    const problem = await startSleepBreathing();
    if (problem === 'mic') return setErr(t('tools.lungMicOff'));
    if (problem === 'app') return setErr(t('tools.sbNeedsApp'));
    if (problem) return setErr(t('tools.vcMicFail'));
    setDark(false);
  };

  const stop = async () => {
    setDark(false);
    const r = await stopSleepBreathing().catch(() => null);
    if (!r) return setErr(t('tools.sbTooShort'));
    setResult(r);
    if (!r.toneOk) return setErr(t('tools.sbNoTone'));
    if (r.perHour === null) return setErr(t('tools.sbNotEnough'));
    setRec(r.saved);
    if (r.saved === 'saved') success();
    loadPast(activeId()).then(setPast);
  };

  return (
    <Screen noTopInset>
      {live.running ? (
        <RunningScene
          label={t('tools.sbSince', { time: clock(live.since) })}
          big={live.rate !== null ? String(Math.round(live.rate)) : '–'}
          line={live.toneOk === false ? t('tools.sbNoTone') : live.rate !== null ? `${t('tools.sbLiveRate')} · ${t('tools.sbLive', { pauses: live.pauses })}` : t('tools.sbLiveWait')}
          extra={<Button title={t('tools.sbDim')} variant="ghost" onPress={() => setDark(true)} />}
          onStop={stop}
          stopLabel={t('tools.sbStop')}
          testID="sb-stop"
        />
      ) : (
        <SetupSheet sf="bed.double" title={t('tools.sbTitle')} benefit={t('tools.sbBenefit')} startLabel={t('tools.sbStart')} onStart={start} testID="sb-start">
          <Muted>{t('tools.sbHow')}</Muted>
          <Muted style={{ fontWeight: '700' }}>{t('tools.sbPlug')}</Muted>
          <Muted>{t('tools.sbHear')}</Muted>
          <Muted>{t('tools.sbAlone')}</Muted>
        </SetupSheet>
      )}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

      {result && result.toneOk && result.perHour !== null ? (
        <Card>
          <H level={3}>{t('tools.sbResult')}</H>
          <View accessible accessibilityLabel={`${t('tools.sbRate')}: ${result.rate !== null ? Math.round(result.rate) : '–'} /min`} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: c.textSecondary, fontSize: 15 }}>{t('tools.sbRate')}</Text>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>{result.rate !== null ? `${Math.round(result.rate)} /min` : '–'}</Text>
          </View>
          <View accessible accessibilityLabel={`${t('tools.sbPerHour')}: ${result.perHour}`} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: c.textSecondary, fontSize: 15 }}>{t('tools.sbPerHour')}</Text>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>{result.perHour}</Text>
          </View>
          <Muted>{t('tools.sbPauses', { n: result.pauses, h: result.validHours.toFixed(1) })}</Muted>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>{result.perHour >= MANY_PER_HOUR ? t('tools.sbManyPauses') : t('tools.sbFewPauses')}</Text>
        </Card>
      ) : null}
      {!live.running ? <SavedToRecord state={rec} about={[VITAL_RATE, VITAL_PAUSES]} testID="sb-saved" /> : null}

      {!live.running && past.length ? (
        <Card>
          <H level={3}>{t('tools.sbHistory')}</H>
          {past.slice(0, 7).map((n) => (
            <Text key={n.at} style={{ color: c.text, fontSize: 15 }}>
              {fmtDay(n.at)}: {t('tools.sbRow', { rate: n.rate !== undefined ? Math.round(n.rate) : '–', ph: n.perHour ?? '–' })}
            </Text>
          ))}
        </Card>
      ) : null}

      <Card>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{t('tools.sbEstimate')}</Text>
        <Muted>{t('tools.sbPrivacy')}</Muted>
        <Text style={{ color: c.danger, fontSize: 15, fontWeight: '600' }}>{t('tools.sbSevere')}</Text>
        <Button title={t('safety.call911')} variant="danger" onPress={() => openLink('tel:911')} testID="sb-911" />
      </Card>
      <NextSteps id="sleepbreath" />

      <Modal visible={dark} animationType="none" statusBarTranslucent onRequestClose={() => setDark(false)}>
        <Pressable
          onPress={() => setDark(false)}
          accessibilityRole="button"
          accessibilityLabel={t('tools.sbDark')}
          style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}
          testID="sb-dark">
          <Text style={{ color: '#3A3A3A', fontSize: 14 }}>{t('tools.sbDark')}</Text>
        </Pressable>
      </Modal>
    </Screen>
  );
}
