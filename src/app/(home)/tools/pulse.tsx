import AsyncStorage from '@/lib/store';
import { Camera } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { success, tick } from '@/lib/haptics';
import { addFacts } from '@/lib/memory';
import { track } from '@/lib/progress';
import { bpm, fingerOn, pulseSupported, startPulse, wave, type Sample } from '@/lib/pulse';

const KEY = 'hsl-pulse';
const SECONDS = 30;
type Saved = { t: number; bpm: number };

/** Heart rate with the camera and flashlight: a fingertip over the lens, 30 seconds, sitting still. */
export default function Pulse() {
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const [state, setState] = useState<'ready' | 'measuring' | 'done' | 'failed'>('ready');
  const [err, setErr] = useState('');
  const [finger, setFinger] = useState(false);
  const [live, setLive] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [line, setLine] = useState<number[]>([]);
  const [result, setResult] = useState<{ bpm: number; quality: number } | null>(null);
  const [history, setHistory] = useState<Saved[]>([]);
  const samples = useRef<Sample[]>([]);
  const stopRef = useRef<(() => void) | null>(null);
  const onSince = useRef<number | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((s) => setHistory(s ? JSON.parse(s) : []));
    return () => stopRef.current?.();
  }, []);

  const finish = async (ok: boolean) => {
    stopRef.current?.();
    stopRef.current = null;
    if (!ok) {
      setState('failed');
      return;
    }
    const r = bpm(samples.current, 20);
    if (!r || r.quality < 0.5 || r.bpm < 40 || r.bpm > 180) {
      setState('failed');
      return;
    }
    setResult(r);
    setState('done');
    success();
    track('reading');
    const next = [...history, { t: Date.now(), bpm: r.bpm }].slice(-60);
    setHistory(next);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    await addFacts([{ kind: 'other', text: `Resting pulse ${r.bpm} bpm (fingertip camera check) on ${new Date().toDateString()}` }], 'you');
  };

  const start = async () => {
    setErr('');
    const p = await Camera.requestCameraPermissionsAsync();
    if (!p.granted) {
      setErr(t('toolsb.pulseCamOff'));
      return;
    }
    samples.current = [];
    onSince.current = null;
    setResult(null);
    setLive(null);
    setElapsed(0);
    setLine([]);
    setState('measuring');
    try {
      stopRef.current = startPulse((batch) => {
        const all = samples.current;
        all.push(...batch);
        if (all.length > 60 * 40) all.splice(0, all.length - 60 * 40);
        const last = batch.at(-1)!;
        const on = fingerOn(last);
        setFinger(on);
        if (!on) {
          // Finger moved: start counting again from when it's back.
          onSince.current = null;
          samples.current = [];
          setElapsed(0);
          setLive(null);
          setLine([]);
          return;
        }
        if (onSince.current == null) onSince.current = last.t;
        const el = last.t - onSince.current;
        setElapsed(el);
        const w = wave(all.slice(-150));
        setLine(w.slice(-90));
        const r = bpm(all, 10);
        if (r && r.quality >= 0.5) setLive(r.bpm);
        if (Math.floor(el) % 10 === 0 && el > 1) tick();
        if (el >= SECONDS) finish(true);
      });
    } catch (e: any) {
      setErr(e?.message ?? t('toolsb.pulseCamFail'));
      setState('ready');
    }
  };

  const stop = () => finish(false);
  const max = Math.max(0.001, ...line.map(Math.abs));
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

      {state === 'measuring' ? (
        <GlassCard tint="accent" gap={12}>
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Text style={{ fontSize: 60, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] }}>{live ?? '—'}</Text>
            <Text style={[Type.headline, { color: c.text }]}>{finger ? t('toolsb.pulseBpm') : t('toolsb.pulseCover')}</Text>
          </View>
          <View style={{ height: 70 }} accessibilityLabel={t('toolsb.pulseWave')}>
            {line.map((v, i) => (
              <View key={i} style={{ position: 'absolute', left: `${(i / 90) * 100}%`, top: 33 - (v / max) * 30, width: 4, height: 4, borderRadius: 2, backgroundColor: c.danger }} />
            ))}
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, (elapsed / SECONDS) * 100)}%`, height: '100%', backgroundColor: c.primary }} />
          </View>
          <GlassButton title={t('toolsb.hearStop')} variant="glass" onPress={stop} />
        </GlassCard>
      ) : null}

      {state === 'done' && result ? (
        <GlassCard tint="primary" gap={8}>
          <Text style={{ fontSize: 56, fontWeight: '800', color: c.text, textAlign: 'center' }}>{result.bpm}</Text>
          <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{t('toolsb.pulseBpm')}</Text>
          <Muted>
            {result.bpm < 50
              ? t('toolsb.pulseLow')
              : result.bpm > 100
                ? t('toolsb.pulseHigh')
                : t('toolsb.pulseNormal')}
          </Muted>
          <Muted>{t('toolsb.pulseSaved')}</Muted>
        </GlassCard>
      ) : null}

      {state === 'failed' ? (
        <GlassCard tint="danger" gap={6}>
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsb.pulseFailTitle')}</Text>
          <Muted>{t('toolsb.pulseFailBody')}</Muted>
        </GlassCard>
      ) : null}

      {state !== 'measuring' ? <GlassButton testID="pulse-start" title={state === 'ready' ? t('toolsb.pulseStart') : t('toolsb.pulseAgain')} icon="heart.fill" size="lg" onPress={start} disabled={!pulseSupported} /> : null}

      {history.length ? (
        <GlassCard gap={6}>
          <Text style={[Type.headline, { color: c.text }]}>{avg ? t('toolsb.pulseRecentAvg', { n: avg }) : t('toolsb.pulseRecent')}</Text>
          {history
            .slice(-5)
            .reverse()
            .map((h) => (
              <Muted key={h.t}>
                {t('toolsb.pulseRow', { date: new Date(h.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), n: h.bpm })}
              </Muted>
            ))}
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>{t('toolsb.pulseFooter')}</Muted>
    </Screen>
  );
}
