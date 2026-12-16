import { requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import { requireOptionalNativeModule } from 'expo';
import * as Device from 'expo-device';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { loadBody } from '@/lib/body-basics';
import { analyzeEffort, bestOf, peakZone, predictedLung, type Effort, type LungResult, type Predicted } from '@/lib/breath-math';
import { dbAvailable } from '@/lib/db';
import { announce, press, success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';

/**
 * Lung function estimate (SpiroSmart-style): three hard blows at the phone, held at arm's length.
 * The microphone sound is measured in memory and thrown away (no file, nothing sent); only the numbers
 * go into the person's health record. Estimates, compared mostly with the person's own best.
 */
const V_PEF = 'Peak flow (phone estimate)';
const V_FEV1 = 'FEV1 (phone estimate)';
const V_FVC = 'FVC (phone estimate)';
const QUIET_S = 1;
const BLOW_S = 5;
const RATE = 16000;

const supported = (() => {
  try {
    // A real phone only: on a simulator with no microphone input, starting the stream aborts the app.
    return Device.isDevice && !!(requireOptionalNativeModule('ExpoAudio') as any)?.AudioStream;
  } catch {
    return false;
  }
})();

const QUALITY: Record<Effort['quality'], MessageKey> = {
  good: 'tools.lungQ_good',
  none: 'tools.lungQ_none',
  clipped: 'tools.lungQ_clipped',
  slowStart: 'tools.lungQ_slowStart',
  cough: 'tools.lungQ_cough',
  short: 'tools.lungQ_short',
};

type Past = { at: number; pef: number };
type Who = { age?: number; sex?: string | null; heightCm?: number };

async function loadPast(pid: string): Promise<Past[]> {
  if (!dbAvailable) return [];
  try {
    const repo = await import('@/lib/repo');
    const rows = await repo.vitals.list(pid);
    return rows
      .filter((v) => v.name === V_PEF)
      .map((v) => ({ at: Number(v.measured_at ?? v.created_at), pef: Number(v.value_num ?? parseFloat(v.value_text)) }))
      .filter((p) => p.pef > 0)
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

async function loadWho(pid: string): Promise<Who> {
  const out: Who = {};
  try {
    const b = await loadBody(pid);
    if (b.heightIn) out.heightCm = b.heightIn * 2.54;
  } catch {}
  if (!dbAvailable) return out;
  try {
    const repo = await import('@/lib/repo');
    const p = await repo.people.get(pid);
    const year = p?.birth_date ? Number(String(p.birth_date).slice(0, 4)) : p?.birth_year;
    if (year && year > 1900) {
      const born = p?.birth_date && /^\d{4}-\d{2}-\d{2}/.test(p.birth_date) ? new Date(p.birth_date) : null;
      out.age = born ? Math.floor((Date.now() - born.getTime()) / (365.25 * 86_400_000)) : new Date().getFullYear() - year;
    }
    out.sex = p?.sex ?? null;
  } catch {}
  return out;
}

/** Records one blow: 1 s of quiet room, then the blow. Samples stay in memory only. */
async function captureBlow(onPhase: (p: 'ready' | 'blow') => void, blowWord: string): Promise<{ samples: Float32Array; fs: number }> {
  const M = requireOptionalNativeModule('ExpoAudio') as any;
  const stream = new M.AudioStream({ sampleRate: RATE, channels: 1, encoding: 'float32' });
  const chunks: Float32Array[] = [];
  let fs = RATE;
  const sub = stream.addListener('audioStreamBuffer', (b: { data: ArrayBuffer; sampleRate: number }) => {
    fs = b.sampleRate || fs;
    chunks.push(new Float32Array(b.data.slice(0)));
  });
  try {
    onPhase('ready');
    await stream.start();
    await new Promise((r) => setTimeout(r, QUIET_S * 1000));
    onPhase('blow');
    press();
    announce(blowWord);
    await new Promise((r) => setTimeout(r, BLOW_S * 1000));
  } finally {
    sub.remove();
    try {
      stream.stop();
      stream.release?.();
    } catch {}
  }
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const samples = new Float32Array(n);
  let o = 0;
  for (const c of chunks) {
    samples.set(c, o);
    o += c.length;
  }
  chunks.length = 0;
  return { samples, fs };
}

/** The setup shows everywhere; starting a blow needs the full app on a real phone. */
export default function LungScreen() {
  return <LungCheck />;
}

function LungCheck() {
  const c = useTheme();
  const t = useT();
  const [phase, setPhase] = useState<'idle' | 'ready' | 'blow' | 'between' | 'done'>('idle');
  const [efforts, setEfforts] = useState<Effort[]>([]);
  const [result, setResult] = useState<LungResult | null>(null);
  const [past, setPast] = useState<Past[]>([]);
  const [who, setWho] = useState<Who>({});
  const [rec, setRec] = useState<RecordState>(null);
  const [err, setErr] = useState('');
  const [pid] = useState(activeId);

  useEffect(() => {
    loadPast(pid).then(setPast);
    loadWho(pid).then(setWho);
  }, [pid]);

  const finish = useCallback(
    async (list: Effort[]) => {
      const r = bestOf(list);
      setResult(r);
      setPhase('done');
      if (!r) return;
      success();
      const ctx = `best of ${list.length} blows, ${r.good} passed the checks${r.repeatable ? ', repeatable' : ''}; phone microphone at arm's length, uncalibrated estimate`;
      try {
        const a = await saveReading(pid, { name: V_PEF, value: String(r.pef), unit: 'L/min', context: ctx, tool: 'lung' });
        await saveReading(pid, { name: V_FEV1, value: r.fev1.toFixed(2), unit: 'L', context: ctx, tool: 'lung' });
        await saveReading(pid, { name: V_FVC, value: r.fvc.toFixed(2), unit: 'L', context: ctx, tool: 'lung' });
        setRec(a ? 'saved' : null);
      } catch {
        setRec('failed');
      }
    },
    [pid],
  );

  const blow = async () => {
    setErr('');
    setRec(null);
    if (!supported) return setErr(t('tools.lungNeedsApp'));
    const p = await requestRecordingPermissionsAsync();
    if (!p.granted) return setErr(t('tools.lungMicOff'));
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    try {
      const { samples, fs } = await captureBlow(setPhase, t('tools.lungBlow'));
      const e = analyzeEffort(samples, fs, { quietS: QUIET_S * 0.8 });
      const list = [...efforts, e];
      setEfforts(list);
      if (list.length >= 3) await finish(list);
      else setPhase('between');
    } catch (e: any) {
      setErr(e?.message ?? t('tools.lungMicOff'));
      setPhase(efforts.length ? 'between' : 'idle');
    } finally {
      setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    }
  };

  const reset = () => {
    setEfforts([]);
    setResult(null);
    setRec(null);
    setPhase('idle');
    loadPast(pid).then(setPast);
  };

  const last = efforts[efforts.length - 1];

  return (
    <Screen noTopInset>
      <RideNote />
      {phase === 'ready' || phase === 'blow' ? (
        <Card>
          <Muted>{t('tools.lungEffort', { n: efforts.length + 1 })}</Muted>
          <Text
            accessibilityRole="header"
            accessibilityLiveRegion="assertive"
            testID="lung-running"
            style={{ color: phase === 'blow' ? c.accent : c.text, fontSize: 40, fontWeight: '700', textAlign: 'center', paddingVertical: 24 }}>
            {phase === 'ready' ? t('tools.lungReady') : t('tools.lungBlow')}
          </Text>
          <Muted style={{ textAlign: 'center' }}>{t('tools.lungListening')}</Muted>
        </Card>
      ) : phase === 'idle' ? (
        <SetupSheet sf="lungs.fill" title={t('tools.lungTitle')} benefit={t('tools.lungBenefit')} startLabel={t('tools.lungStart')} onStart={blow} testID="lung-start">
          <Muted>{t('tools.lungStep1')}</Muted>
          <Muted>{t('tools.lungStep2')}</Muted>
          <Muted>{t('tools.lungStep3')}</Muted>
        </SetupSheet>
      ) : null}

      {phase === 'between' && last ? (
        <Card>
          <H level={3}>{t('tools.lungEffortDone', { n: efforts.length })}</H>
          <Text accessibilityLiveRegion="polite" style={{ color: last.quality === 'good' ? c.text : c.danger, fontSize: 16 }}>
            {t(QUALITY[last.quality])}
          </Text>
          {last.quality !== 'none' ? <Muted>{t('tools.lungEffortLine', { pef: last.pef })}</Muted> : null}
          <Button title={t('tools.lungNext', { n: efforts.length + 1 })} onPress={blow} testID="lung-next" />
          {efforts.some((e) => e.quality !== 'none') ? <Button title={t('tools.lungDone')} variant="ghost" onPress={() => finish(efforts)} testID="lung-finish" /> : null}
        </Card>
      ) : null}

      {phase === 'done' ? <LungResultCard result={result} past={past} who={who} onAgain={reset} /> : null}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
      {phase === 'done' ? <SavedToRecord state={rec} about={[V_PEF, V_FEV1, V_FVC]} testID="lung-saved" /> : null}

      {phase === 'idle' && past.length ? (
        <Card>
          <H level={3}>{t('tools.lungHistory')}</H>
          {past.slice(0, 5).map((p) => (
            <Text key={p.at} style={{ color: c.text, fontSize: 15 }}>
              {new Date(p.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}: {p.pef} L/min
            </Text>
          ))}
        </Card>
      ) : null}

      <Card>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{t('tools.lungEstimate')}</Text>
        <Muted>{t('tools.lungAskDoctor')}</Muted>
        <Muted>{t('tools.lungPrivacy')}</Muted>
        <Text style={{ color: c.danger, fontSize: 15, fontWeight: '600' }}>{t('tools.lungSevere')}</Text>
        <Button title={t('safety.call911')} variant="danger" onPress={() => openLink('tel:911')} testID="lung-911" />
      </Card>
      <NextSteps id="lung" />
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const c = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ color: c.textSecondary, fontSize: 15, flex: 1 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}

function LungResultCard({ result: r, past, who, onAgain }: { result: LungResult | null; past: Past[]; who: Who; onAgain: () => void }) {
  const c = useTheme();
  const t = useT();
  if (!r) {
    return (
      <Card>
        <Muted>{t('tools.lungQ_none')}</Muted>
        <Button title={t('tools.lungAgain')} onPress={onAgain} />
      </Card>
    );
  }
  const before = past.length ? Math.max(...past.map((p) => p.pef)) : 0;
  const best = Math.max(before, r.pef);
  const zone = before > 0 ? peakZone(r.pef, best) : null;
  const pred: Predicted | null = predictedLung(who);
  const zoneKey: Record<string, MessageKey> = { green: 'tools.lungZoneGreen', yellow: 'tools.lungZoneYellow', red: 'tools.lungZoneRed' };
  const zoneColor = zone === 'red' ? c.danger : c.text;
  return (
    <Card>
      <H level={3}>{t('tools.lungResult')}</H>
      <Text accessibilityLabel={`${t('tools.lungPef')}: ${r.pef} L/min`} style={{ color: c.text, fontSize: 40, fontWeight: '300', fontVariant: ['tabular-nums'] }}>
        {r.pef} <Text style={{ fontSize: 17 }}>L/min</Text>
      </Text>
      <Muted>{t('tools.lungPef')}</Muted>
      <Stat label={t('tools.lungFev1')} value={`${r.fev1.toFixed(2)} L`} />
      <Stat label={t('tools.lungFvc')} value={`${r.fvc.toFixed(2)} L`} />
      <Stat label={t('tools.lungRatio')} value={`${Math.round(r.ratio * 100)}%`} />
      {before > 0 ? <Muted>{t('tools.lungBest', { pct: Math.round((r.pef / best) * 100), best })}</Muted> : <Muted>{t('tools.lungFirstBest')}</Muted>}
      {zone ? <Text style={{ color: zoneColor, fontSize: 15, fontWeight: '600' }}>{t(zoneKey[zone])}</Text> : null}
      {zone ? <Muted>{t('tools.lungZoneNote')}</Muted> : null}
      {pred ? <Muted>{t('tools.lungTypical', { pef: pred.pef, pct: Math.round((r.pef / pred.pef) * 100) })}</Muted> : <Muted>{t('tools.lungNoTypical')}</Muted>}
      {r.good === 0 ? <Muted style={{ color: c.danger }}>{t('tools.lungLowQuality')}</Muted> : !r.repeatable ? <Muted>{t('tools.lungNotRepeat')}</Muted> : null}
      <Button title={t('tools.lungAgain')} variant="ghost" onPress={onAgain} testID="lung-again" />
    </Card>
  );
}
