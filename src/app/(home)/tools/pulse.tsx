import AsyncStorage from '@react-native-async-storage/async-storage';
import { Camera } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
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
      setErr('Camera is off for Super Health. Turn it on in Settings to check your pulse.');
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
      setErr(e?.message ?? 'The camera could not start.');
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
          Check my pulse
        </Text>
        <Muted style={{ fontSize: 15.5 }}>Rest your fingertip gently over the back camera and flashlight. Sit still and breathe normally for 30 seconds. The light will turn on.</Muted>
      </FadeIn>

      {!pulseSupported ? (
        <GlassCard tint="danger">
          <Muted>This needs the full Super Health app on an iPhone or Android phone.</Muted>
        </GlassCard>
      ) : null}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

      {state === 'measuring' ? (
        <GlassCard tint="accent" gap={12}>
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Text style={{ fontSize: 60, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] }}>{live ?? '—'}</Text>
            <Text style={[Type.headline, { color: c.text }]}>{finger ? 'beats per minute' : 'Cover the camera and light with your fingertip'}</Text>
          </View>
          <View style={{ height: 70 }} accessibilityLabel="Pulse wave">
            {line.map((v, i) => (
              <View key={i} style={{ position: 'absolute', left: `${(i / 90) * 100}%`, top: 33 - (v / max) * 30, width: 4, height: 4, borderRadius: 2, backgroundColor: c.danger }} />
            ))}
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, (elapsed / SECONDS) * 100)}%`, height: '100%', backgroundColor: c.primary }} />
          </View>
          <GlassButton title="Stop" variant="glass" onPress={stop} />
        </GlassCard>
      ) : null}

      {state === 'done' && result ? (
        <GlassCard tint="primary" gap={8}>
          <Text style={{ fontSize: 56, fontWeight: '800', color: c.text, textAlign: 'center' }}>{result.bpm}</Text>
          <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>beats per minute</Text>
          <Muted>
            {result.bpm < 50
              ? 'That’s on the low side. It can be normal for very fit people or with some heart medicines. If you feel dizzy, weak or faint, call your doctor.'
              : result.bpm > 100
                ? 'That’s above the usual resting range (60–100). Rest for 5 minutes and check again. If it stays high, or you have chest pain or trouble breathing, get care now.'
                : 'That’s in the usual resting range for adults (60–100).'}
          </Muted>
          <Muted>Saved to your health memory.</Muted>
        </GlassCard>
      ) : null}

      {state === 'failed' ? (
        <GlassCard tint="danger" gap={6}>
          <Text style={[Type.headline, { color: c.text }]}>Couldn’t get a steady reading</Text>
          <Muted>Cover both the camera and the light, press very lightly, keep your hand still and rest it on a table. Warm hands work best.</Muted>
        </GlassCard>
      ) : null}

      {state !== 'measuring' ? <GlassButton testID="pulse-start" title={state === 'ready' ? 'Start' : 'Check again'} icon="heart.fill" size="lg" onPress={start} disabled={!pulseSupported} /> : null}

      {history.length ? (
        <GlassCard gap={6}>
          <Text style={[Type.headline, { color: c.text }]}>Your recent checks{avg ? ` · average ${avg}` : ''}</Text>
          {history
            .slice(-5)
            .reverse()
            .map((h) => (
              <Muted key={h.t}>
                {new Date(h.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}: {h.bpm} bpm
              </Muted>
            ))}
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>A wellness check, not a medical device. It can’t detect heart rhythm problems. Call 911 for chest pain, fainting or trouble breathing.</Muted>
    </Screen>
  );
}
