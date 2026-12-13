import { Camera } from 'expo-camera';
import { Accelerometer } from 'expo-sensors';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { GlassButton } from '@/components/glass';
import { Field, Label } from '@/components/tool-ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { breathingRate, type Accel } from '@/lib/breathing';
import { announce, success, tick } from '@/lib/haptics';
import { bpm, fingerOn, pulseSupported, startPulse, wave, type Sample } from '@/lib/pulse';
import { plainNumber } from '@/lib/vitals-kit';

/** A thin progress bar with a VoiceOver value. */
function Progress({ value, label }: { value: number; label: string }) {
  const c = useTheme();
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      style={{ height: 10, borderRadius: 5, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
      <View style={{ width: `${pct}%`, height: '100%', backgroundColor: c.primary }} />
    </View>
  );
}

/** Type a number instead of measuring it (no camera or motion sensor, or the person prefers to). */
function TypeIt({ label, lo, hi, onDone, testID }: { label: string; lo: number; hi: number; onDone: (n: number | null) => void; testID: string }) {
  const t = useT();
  const [text, setText] = useState('');
  const n = plainNumber(text, lo, hi);
  return (
    <View style={{ gap: 6 }}>
      <Label>{label}</Label>
      <Field testID={testID} value={text} onChangeText={setText} keyboardType="number-pad" accessibilityLabel={label} style={{ maxWidth: 160 }} />
      <GlassButton title={t('vitals.useNumber')} variant={n != null ? 'primary' : 'glass'} disabled={n == null} onPress={() => onDone(n)} />
    </View>
  );
}

const PULSE_SECONDS = 30;

/**
 * Pulse with the camera and flashlight (the same PulseSensor and signal steps as tools/pulse.tsx):
 * fingertip over the back camera, 30 seconds. Falls back to typing it.
 */
export function PulseMeasure({ onDone }: { onDone: (bpm: number | null) => void }) {
  const c = useTheme();
  const t = useT();
  const [state, setState] = useState<'ready' | 'measuring' | 'failed' | 'type'>(pulseSupported ? 'ready' : 'type');
  const [finger, setFinger] = useState(false);
  const [live, setLive] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [line, setLine] = useState<number[]>([]);
  const [err, setErr] = useState('');
  const samples = useRef<Sample[]>([]);
  const stopRef = useRef<(() => void) | null>(null);
  const onSince = useRef<number | null>(null);
  const finished = useRef(false);

  useEffect(() => () => stopRef.current?.(), []);

  const finish = (ok: boolean) => {
    if (finished.current) return;
    finished.current = true;
    stopRef.current?.();
    stopRef.current = null;
    const r = ok ? bpm(samples.current, 20) : null;
    if (!r || r.quality < 0.5 || r.bpm < 35 || r.bpm > 200) {
      setState('failed');
      announce(t('vitals.pulseFailed'));
      return;
    }
    success();
    announce(t('vitals.pulseDone', { n: r.bpm }));
    onDone(r.bpm);
  };

  const start = async () => {
    setErr('');
    const p = await Camera.requestCameraPermissionsAsync();
    if (!p.granted) return setErr(t('vitals.camNeed'));
    samples.current = [];
    onSince.current = null;
    finished.current = false;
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
        setLine(wave(all.slice(-150)).slice(-90));
        const r = bpm(all, 10);
        if (r && r.quality >= 0.5) setLive(r.bpm);
        if (Math.floor(el) % 10 === 0 && el > 1) tick();
        if (el >= PULSE_SECONDS) finish(true);
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('vitals.camFailed'));
      setState('ready');
    }
  };

  if (state === 'type') return <TypeIt testID="kit-pulse-typed" label={t('vitals.pulseType')} lo={30} hi={220} onDone={onDone} />;
  const max = Math.max(0.001, ...line.map(Math.abs));
  return (
    <View style={{ gap: 12 }}>
      {state === 'measuring' ? (
        <>
          <View style={{ alignItems: 'center', gap: 2 }}>
            <Text style={{ fontSize: 56, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] }}>{live ?? '—'}</Text>
            <Text accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text, textAlign: 'center' }]}>
              {finger ? t('vitals.bpm') : t('vitals.pulseCover')}
            </Text>
          </View>
          <View style={{ height: 60 }} accessible={false} importantForAccessibility="no-hide-descendants">
            {line.map((v, i) => (
              <View key={i} style={{ position: 'absolute', left: `${(i / 90) * 100}%`, top: 28 - (v / max) * 26, width: 4, height: 4, borderRadius: 2, backgroundColor: c.danger }} />
            ))}
          </View>
          <Progress value={elapsed / PULSE_SECONDS} label={t('vitals.pulseProgress')} />
          <GlassButton title={t('vitals.stop')} variant="glass" onPress={() => finish(false)} />
        </>
      ) : (
        <>
          {state === 'failed' ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('vitals.pulseFailedTip')}</Text> : null}
          <GlassButton testID="kit-pulse-start" title={state === 'failed' ? t('vitals.tryAgain') : t('vitals.start')} icon="heart.fill" size="lg" onPress={start} />
          <GlassButton title={t('vitals.typeInstead')} variant="glass" onPress={() => setState('type')} />
        </>
      )}
      {err ? <Text style={{ color: c.danger, fontSize: 15 }}>{err}</Text> : null}
    </View>
  );
}

const BREATH_SECONDS = 30;
const SETTLE = 3;

/**
 * Breathing rate with the phone resting on the chest for 30 seconds: accelerometer at 20 times a
 * second, counted by lib/breathing.ts (band-pass and peak count). A buzz when it's done, since the
 * screen is face up on the chest. Falls back to counting and typing.
 */
export function BreathMeasure({ onDone }: { onDone: (rate: number | null) => void }) {
  const c = useTheme();
  const t = useT();
  const [state, setState] = useState<'ready' | 'settle' | 'measuring' | 'failed' | 'type'>('ready');
  const [left, setLeft] = useState(BREATH_SECONDS);
  const [err, setErr] = useState('');
  const subRef = useRef<{ remove(): void } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const data = useRef<Accel[]>([]);

  const stopAll = () => {
    subRef.current?.remove();
    subRef.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stopAll, []);

  const finish = () => {
    stopAll();
    const r = breathingRate(data.current);
    if (!r || r.quality < 0.5) {
      setState('failed');
      announce(t('vitals.breathFailed'));
      success();
      return;
    }
    success();
    announce(t('vitals.breathDone', { n: r.rate }));
    onDone(r.rate);
  };

  const start = async () => {
    setErr('');
    try {
      if (!(await Accelerometer.isAvailableAsync())) {
        setErr(t('vitals.noMotion'));
        return setState('type');
      }
    } catch {
      setErr(t('vitals.noMotion'));
      return setState('type');
    }
    data.current = [];
    setState('settle');
    setLeft(SETTLE);
    announce(t('vitals.breathPlace'));
    let n = SETTLE;
    timer.current = setInterval(() => {
      n -= 1;
      setLeft(n);
      if (n > 0) return;
      if (timer.current) clearInterval(timer.current);
      // Now measure.
      tick();
      setState('measuring');
      setLeft(BREATH_SECONDS);
      Accelerometer.setUpdateInterval(50);
      subRef.current = Accelerometer.addListener((m) => {
        data.current.push({ t: Date.now() / 1000, x: m.x, y: m.y, z: m.z });
      });
      const t0 = Date.now();
      timer.current = setInterval(() => {
        const l = Math.max(0, BREATH_SECONDS - Math.round((Date.now() - t0) / 1000));
        setLeft(l);
        if (l <= 0) finish();
      }, 500);
    }, 1000);
  };

  if (state === 'type') return <TypeIt testID="kit-breath-typed" label={t('vitals.breathType')} lo={4} hi={60} onDone={onDone} />;
  return (
    <View style={{ gap: 12 }}>
      {state === 'settle' || state === 'measuring' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 56, fontWeight: '800', color: c.text, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
            {left}
          </Text>
          <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{state === 'settle' ? t('vitals.breathSettle') : t('vitals.breathHold')}</Text>
          {state === 'measuring' ? <Progress value={1 - left / BREATH_SECONDS} label={t('vitals.breathProgress')} /> : null}
          <GlassButton
            title={t('vitals.stop')}
            variant="glass"
            onPress={() => {
              stopAll();
              setState('ready');
            }}
          />
        </>
      ) : (
        <>
          {state === 'failed' ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('vitals.breathFailedTip')}</Text> : null}
          <GlassButton testID="kit-breath-start" title={state === 'failed' ? t('vitals.tryAgain') : t('vitals.start')} icon="lungs.fill" size="lg" onPress={start} />
          <GlassButton title={t('vitals.typeInstead')} variant="glass" onPress={() => setState('type')} />
        </>
      )}
      {err ? <Text style={{ color: c.textSecondary, fontSize: 15 }}>{err}</Text> : null}
    </View>
  );
}
