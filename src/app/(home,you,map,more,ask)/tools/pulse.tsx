import AsyncStorage from '@/lib/store';
import { Camera } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { CheckLogButton } from '@/components/check-log-button';
import { HeartbeatsLine } from '@/components/easter-eggs';
import { FingerGuide, FingerStatus } from '@/components/finger-guide';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { MovingNote } from '@/components/moving-note';
import { OddPulse, useOddPulse } from '@/components/odd-pulse';
import { SavedToRecord } from '@/components/saved-to-record';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useFingerPulse, type FingerWhy } from '@/hooks/use-finger-pulse';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { BP_ESTIMATE_VITAL, FINGER_ESTIMATES, HRV_VITAL, SPO2_ESTIMATE_VITAL } from '@/lib/camera-estimates';
import { dbAvailable } from '@/lib/db';
import { pulseHistory } from '@/lib/graph-gap-rows';
import { success } from '@/lib/haptics';
import { STEADY_NOTE } from '@/lib/number-meaning';
import { usePeople } from '@/lib/people';
import * as repo from '@/lib/repo';
import { phoneName, type RecordState } from '@/lib/readings';
import { track } from '@/lib/progress';
import { pulseStatus, pulseSupported, type Sample } from '@/lib/pulse';
import { RUN_USUAL } from '@/lib/pulse-run';
import { useCues } from '@/lib/voice-cues';
import { analyzePulse, bpWorrying, spo2Worrying, type Why } from '@/lib/pulse-math';

/** Web only (no database there): the screen's list. On phones the history is the person's vitals (graph-coverage.md G17). */
const KEY = 'hsl-pulse';
const FAIL: Record<FingerWhy, string> = {
  car: 'numbers.failCar',
  phone: 'numbers.failPhone',
  bright: 'numbers.failBright',
  picture: 'vitals.pulseNoPicture',
  finger: 'toolsb.pulseFailFinger',
  signal: 'toolsb.pulseFailBody',
};
type Saved = { t: number; bpm: number; id?: string };
const WHY_KEY: Record<Why, string> = {
  short: 'tools.pulseWhyShort',
  'few-beats': 'tools.pulseWhyBeats',
  irregular: 'tools.pulseWhyUneven',
  weak: 'tools.pulseWhyWeak',
  saturated: 'tools.pulseWhyLight',
  'out-of-range': 'tools.pulseWhyRange',
};

/** Heart rate with the camera and flashlight: a fingertip over the lens, 30 seconds, sitting still. */
export default function Pulse() {
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const [state, setState] = useState<'ready' | 'measuring' | 'done' | 'failed'>('ready');
  const [err, setErr] = useState('');
  const [result, setResult] = useState<{ bpm: number; quality: number } | null>(null);
  // From the same recording: heart rate variability, and (behind FINGER_ESTIMATES) the two camera estimates.
  const [extra, setExtra] = useState<ReturnType<typeof analyzePulse> | null>(null);
  const [saved, setSaved] = useState<RecordState>(null);
  const [history, setHistory] = useState<Saved[]>([]);
  const [reload, setReload] = useState(0);
  const { active } = usePeople();
  const [why, setWhy] = useState<FingerWhy>('signal');
  useEffect(() => {
    if (!dbAvailable) {
      AsyncStorage.getItem(KEY).then((s) => setHistory(s ? JSON.parse(s) : []));
      return;
    }
    // Each check is a Heart rate row in the selected person's record (source camera); the old phone-wide copy goes.
    AsyncStorage.removeItem(KEY).catch(() => {});
    repo.vitals
      .list(active)
      .then((rows) => setHistory(pulseHistory(rows).map((h) => ({ t: h.t, bpm: h.bpm, id: h.row.id }))))
      .catch(() => setHistory([]));
  }, [active, reload]);
  const cue = useCues();
  const { odd, check, clear } = useOddPulse(active);
  const later = useRef<(() => void) | null>(null);
  const keep = async (r: { bpm: number; quality: number }, samples: Sample[]) => {
    const x = analyzePulse(samples, r.bpm);
    setResult(r);
    setExtra(x);
    setState('done');
    success();
    const far = await check(r.bpm);
    if (far) {
      later.current = () => store(r, x);
      return void cue(t('numbers.oddSay', { n: far.bpm, usual: far.usual }), { now: true });
    }
    await store(r, x);
  };
  const store = async (r: { bpm: number; quality: number }, x: ReturnType<typeof analyzePulse>) => {
    clear();
    track('reading');
    cue(t('vitals.pulseDone', { n: r.bpm }), { now: true });
    const next = [...history, { t: Date.now(), bpm: r.bpm }].slice(-60);
    setHistory(next);
    if (!dbAvailable) await AsyncStorage.setItem(KEY, JSON.stringify(next));
    // Saved as a heart-rate reading in the person's record (My Care, Vitals), not only on this screen.
    const now = new Date();
    const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    let failed = false;
    const save = (name: string, value_text: string, unit: string, context: string) =>
      repo.vitals
        .add(active, { device: phoneName(), name, value_text, unit, measured_on: ymd, measured_at: now.getTime(), status: 'confirmed', source: 'other', source_detail: 'camera', context } as never)
        .catch((e) => {
          failed = true;
          console.warn(`pulse: save ${name} failed`, e);
        });
    await save('Heart rate', String(r.bpm), 'bpm', `resting, fingertip camera check, ${STEADY_NOTE} (signal quality ${Math.round(r.quality * 100)}%)`);
    if (x.hrv.ok) await save(HRV_VITAL, String(x.hrv.rmssd), 'ms', `resting, fingertip camera check, ${STEADY_NOTE} (RMSSD over ${x.hrv.used} beat pairs)`);
    // Their own names, so care rules, trends and alarms never read them as real readings (camera-estimates.ts).
    if (FINGER_ESTIMATES && x.spo2.ok) await save(SPO2_ESTIMATE_VITAL, String(x.spo2.pct), '%', `camera estimate, not reliable (color ratio ${x.spo2.ratio.toFixed(2)})`);
    if (FINGER_ESTIMATES && x.bp.ok) await save(BP_ESTIMATE_VITAL, `${x.bp.sys}/${x.bp.dia}`, 'mmHg', `camera estimate, not reliable (pulse rise ${Math.round(x.bp.rise * 1000)} ms)`);
    if (dbAvailable) {
      setSaved(failed ? 'failed' : 'saved');
      setReload((n) => n + 1);
    }
  };
  const pulse = useFingerPulse((r) => {
    if (r.ok) return void keep(r.look, r.samples);
    setWhy(r.why);
    setState('failed');
    cue(t('toolsb.pulseFailTitle'), { now: true });
  });

  const row = (h: Saved) => t('toolsb.pulseRow', { date: new Date(h.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), n: h.bpm });
  // A reading that looks wrong can go, with everything else measured in the same recording (variability, estimates).
  const remove = (h: Saved) =>
    Alert.alert(t('tools.fpRemoveAsk'), row(h), [
      { text: t('tools.fpKeep'), style: 'cancel' },
      {
        text: t('ai.remove'),
        style: 'destructive',
        onPress: async () => {
          try {
            const rows = await repo.vitals.list(active);
            for (const v of rows) if (v.id === h.id || (v.source_detail === 'camera' && Number(v.measured_at) === h.t)) await repo.vitals.remove(v.id);
            // The card above may be this very reading: it's no longer saved.
            setState('ready');
          } catch (e) {
            console.warn('pulse: remove failed', e);
            setErr(t('tools.fpRemoveFail'));
          }
          setReload((n) => n + 1);
        },
      },
    ]);

  const start = async () => {
    setErr('');
    const p = await Camera.requestCameraPermissionsAsync();
    if (!p.granted) {
      setErr(t('toolsb.pulseCamOff'));
      return;
    }
    setResult(null);
    setSaved(null);
    setExtra(null);
    clear();
    try {
      pulse.start();
      setState('measuring');
    } catch (e: any) {
      setErr(e?.message ?? t('toolsb.pulseCamFail'));
      setState('ready');
    }
  };

  const stop = () => {
    pulse.stop();
    setState('ready');
  };
  const { lens, rgb, line, elapsed, moving, signal, live: shown } = pulse;
  const status = pulseStatus(lens, pulse.since, pulse.frameAge, pulse.sure);
  const finger = lens === 'finger' && !status.noPicture;
  const max = Math.max(1e-6, ...line.map(Math.abs));
  const avg = history.length ? Math.round(history.slice(-7).reduce((a, h) => a + h.bpm, 0) / Math.min(7, history.length)) : null;

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('toolsb.pulseTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('toolsb.pulseIntro')}</Muted>
      </FadeIn>

      {!pulseSupported ? (
        <GlassCard tint="danger">
          <Muted>{t('toolsb.pulseNeedsApp')}</Muted>
        </GlassCard>
      ) : null}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
      <MovingNote moving={moving} />

      {state === 'measuring' ? (
        <GlassCard tint="accent" gap={12}>
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Text style={{ fontSize: 60, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] }}>{shown ?? '—'}</Text>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t(shown == null ? (pulse.sure && !pulse.settling ? (signal === 'faint' ? 'numbers.sigFaint' : 'numbers.sigNone') : 'numbers.liveYet') : 'numbers.beats')}</Text>
          </View>
          {/* What's happening right now, in words, with the color the camera sees. */}
          <FingerStatus lens={lens} sure={pulse.sure && !status.noPicture} rgb={rgb} text={finger && pulse.settling ? t('numbers.setting') : pulse.sure && pulse.left === 0 ? t('numbers.moreTime') : t(status.key, { n: String(pulse.left) })} />
          {!pulse.sure ? <FingerGuide /> : null}
          {status.stuck ? <Text testID="pulse-tips" style={[Type.body, { color: c.text }]}>{t(status.tip)}</Text> : null}
          <View style={{ height: 70 }} accessibilityLabel={t('toolsb.pulseWave')}>
            {line.map((v, i) => (
              <View key={i} style={{ position: 'absolute', left: `${(i / 90) * 100}%`, top: 33 - (v / max) * 30, width: 4, height: 4, borderRadius: 2, backgroundColor: c.danger }} />
            ))}
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, (elapsed / RUN_USUAL) * 100)}%`, height: '100%', backgroundColor: c.primary }} />
          </View>
          <GlassButton title={t('toolsb.hearStop')} variant="glass" onPress={stop} />
        </GlassCard>
      ) : null}

      {state === 'done' && result ? (
        <GlassCard tint="primary" gap={8}>
          <Text style={{ fontSize: 56, fontWeight: '800', color: c.text, textAlign: 'center' }}>{result.bpm}</Text>
          <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{t('toolsb.pulseBpm')}</Text>
          {saved !== 'saved' && !odd ? <Muted>{t(result.bpm < 60 ? 'toolsb.pulseLow' : result.bpm > 100 ? 'toolsb.pulseHigh' : 'toolsb.pulseNormal')}</Muted> : null}
          {extra && !(extra.hrv.ok && saved === 'saved') ? (
            <View style={{ gap: 2 }} accessible accessibilityLabel={`${extra.hrv.ok ? t('tools.pulseHrv', { n: extra.hrv.rmssd }) : t('tools.pulseHrvNo', { why: t(WHY_KEY[extra.hrv.why] as never) })}. ${t('tools.pulseHrvWhat')}`}>
              <Text style={[Type.headline, { color: c.text }]}>
                {extra.hrv.ok ? t('tools.pulseHrv', { n: extra.hrv.rmssd }) : t('tools.pulseHrvNo', { why: t(WHY_KEY[extra.hrv.why] as never) })}
              </Text>
              <Muted style={{ fontSize: 14 }}>{t('tools.pulseHrvWhat')}</Muted>
            </View>
          ) : null}
          <SavedToRecord state={saved} about={FINGER_ESTIMATES ? ['Heart rate', HRV_VITAL, SPO2_ESTIMATE_VITAL, BP_ESTIMATE_VITAL] : ['Heart rate', HRV_VITAL]} testID="pulse-saved" detail="camera" />
          {saved === 'saved' ? <HeartbeatsLine person={active} color={c.text} /> : null}
        </GlassCard>
      ) : null}
      {state === 'done' && odd ? <OddPulse odd={odd} onAgain={start} onKeep={() => later.current?.()} /> : null}

      {state === 'done' ? (
        <GlassCard gap={8} testID="pulse-bp">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>{t('tools.pulseBpTitle')}</Text>
          <Muted>{t('tools.pulseBpHow')}</Muted>
          <GlassButton testID="pulse-bp-cuff" title={t('tools.pulseBpGo')} icon="camera.fill" variant="glass" onPress={() => router.push('/tools/meter' as never)} />
        </GlassCard>
      ) : null}

      {state === 'done' && extra && FINGER_ESTIMATES ? (
        <GlassCard gap={4} testID="pulse-estimates">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.danger }]}>
            {t('tools.pulseEstTitle')}
          </Text>
          <Text style={[Type.body, { color: c.text }]}>{extra.spo2.ok ? t('tools.pulseEstO2', { n: extra.spo2.pct }) : t('tools.pulseEstO2None')}</Text>
          <Text style={[Type.body, { color: c.text }]}>{extra.bp.ok ? t('tools.pulseEstBp', { s: extra.bp.sys, d: extra.bp.dia }) : t('tools.pulseEstBpNone')}</Text>
          {(extra.spo2.ok && spo2Worrying(extra.spo2.pct)) || (extra.bp.ok && bpWorrying(extra.bp.sys, extra.bp.dia)) ? (
            <Text style={{ fontSize: 14, color: c.text, fontWeight: '600' }}>{t('tools.pulseEstCheck')}</Text>
          ) : null}
          <Muted style={{ fontSize: 13.5 }}>{t('tools.pulseEstCaveat')}</Muted>
        </GlassCard>
      ) : null}

      {state === 'failed' ? (
        <GlassCard tint="danger" gap={6}>
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsb.pulseFailTitle')}</Text>
          <Muted testID="pulse-why">{t(FAIL[why] as never)}</Muted>
          {why === 'car' ? null : <GlassButton testID="pulse-try-face" title={t('numbers.tryFace')} icon="face.smiling" variant="glass" onPress={() => router.push('/tools/face-pulse' as never)} />}
        </GlassCard>
      ) : null}

      {state === 'ready' || state === 'failed' ? <FingerGuide /> : null}
      {state === 'ready' || state === 'failed' ? <CheckGuide how={t('toolsb.pulseIntro')} /> : null}
      {state !== 'measuring' ? <CheckLogButton uri={pulse.log} /> : null}
      {state !== 'measuring' ? <GlassButton testID="pulse-start" title={state === 'ready' ? t('toolsb.pulseStart') : t('toolsb.pulseAgain')} icon="heart.fill" size="lg" onPress={start} disabled={!pulseSupported} /> : null}

      {history.length ? (
        <GlassCard gap={6}>
          <Text style={[Type.headline, { color: c.text }]}>{avg ? t('toolsb.pulseRecentAvg', { n: avg }) : t('toolsb.pulseRecent')}</Text>
          {history
            .slice(-5)
            .reverse()
            .map((h) => (
              <View key={h.id ?? h.t} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <Muted style={{ flex: 1 }}>{row(h)}</Muted>
                {h.id ? (
                  <Pressable testID={`pulse-remove-${h.id}`} accessibilityRole="button" accessibilityLabel={`${t('ai.remove')}: ${row(h)}`} onPress={() => remove(h)} style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }}>
                    <Text style={[Type.subheadline, { color: c.accent, fontWeight: '600' }]}>{t('ai.remove')}</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>{t('toolsb.pulseFooter')}</Muted>
    </Screen>
  );
}
