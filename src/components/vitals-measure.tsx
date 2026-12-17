import { Camera } from 'expo-camera';
import { Accelerometer } from 'expo-sensors';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { CheckLogButton } from '@/components/check-log-button';
import { GlassButton } from '@/components/glass';
import { Field, Label } from '@/components/tool-ui';
import { Type } from '@/constants/theme';
import { MovingNote } from '@/components/moving-note';
import { useFingerPulse, type FingerWhy } from '@/hooks/use-finger-pulse';
import { useMoving } from '@/hooks/use-moving';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { breathingRate, type Accel } from '@/lib/breathing';
import { announce, success, tick } from '@/lib/haptics';
import { pulseStatus, pulseSupported } from '@/lib/pulse';
import { RUN_USUAL } from '@/lib/pulse-run';
import { clearEnough, SHAKE_LIMIT_HELD } from '@/lib/still';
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


/**
 * Pulse with the camera and flashlight (the same PulseSensor and signal steps as tools/pulse.tsx):
 * fingertip over the back camera, 30 seconds. Falls back to typing it.
 */
export function PulseMeasure({ onDone }: { onDone: (bpm: number | null) => void }) {
  const c = useTheme();
  const t = useT();
  const [state, setState] = useState<'ready' | 'measuring' | 'failed' | 'type'>(pulseSupported ? 'ready' : 'type');
  const [why, setWhy] = useState<FingerWhy>('signal');
  const [err, setErr] = useState('');
  const pulse = useFingerPulse((r) => {
    if (!r.ok) {
      setWhy(r.why);
      setState('failed');
      announce(t('vitals.pulseFailed'));
      return;
    }
    success();
    announce(t('vitals.pulseDone', { n: r.look.bpm }));
    onDone(r.look.bpm);
  });

  const start = async () => {
    setErr('');
    const p = await Camera.requestCameraPermissionsAsync();
    if (!p.granted) return setErr(t('vitals.camNeed'));
    try {
      pulse.start();
      setState('measuring');
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('vitals.camFailed'));
      setState('ready');
    }
  };

  if (state === 'type') return <TypeIt testID="kit-pulse-typed" label={t('vitals.pulseType')} lo={30} hi={220} onDone={onDone} />;
  // No picture for 3 seconds, finger not seen, or counting down: always say which.
  const { lens, rgb, line, moving } = pulse;
  const now = pulseStatus(lens, pulse.since, pulse.frameAge);
  const finger = lens === 'finger' && !now.noPicture;
  const status = finger && pulse.settling ? t('numbers.setting') : finger && pulse.left === 0 ? t('numbers.moreTime') : t(now.key, { n: pulse.left });
  // A few seconds without a finger seen: give the troubleshooting tips and a way out.
  const stuck = now.stuck;
  const max = Math.max(1e-6, ...line.map(Math.abs));
  return (
    <View style={{ gap: 12 }}>
      <MovingNote moving={moving} />
      {state === 'measuring' ? (
        <>
          <View style={{ alignItems: 'center', gap: 2 }}>
            <Text style={{ fontSize: 56, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] }}>{pulse.live ?? '—'}</Text>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{pulse.live == null && pulse.signal === 'faint' ? t('numbers.sigFaint') : t('vitals.bpm')}</Text>
          </View>
          {/* What's happening right now, in words, with the color the camera sees. */}
          <View testID="pulse-status" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: finger ? c.strong : c.line }}>
            <View
              accessible={false}
              style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: c.line, backgroundColor: rgb ? `rgb(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])})` : 'transparent' }}
            />
            <Text accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text, flex: 1 }]}>{status}</Text>
          </View>
          {finger ? (
            <View style={{ height: 60 }} accessible={false} importantForAccessibility="no-hide-descendants">
              {line.map((v, i) => (
                <View key={i} style={{ position: 'absolute', left: `${(i / 90) * 100}%`, top: 28 - (v / max) * 26, width: 4, height: 4, borderRadius: 2, backgroundColor: c.danger }} />
              ))}
            </View>
          ) : null}
          <Progress value={pulse.elapsed / RUN_USUAL} label={t('vitals.pulseProgress')} />
          {stuck ? <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('vitals.pulseLens')}</Text> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <GlassButton testID="kit-pulse-stop" title={t('vitals.stop')} icon="stop.fill" variant="glass" onPress={() => { pulse.stop(); setState('ready'); }} style={{ flexGrow: 1 }} />
            {stuck ? <GlassButton testID="kit-pulse-type" title={t('vitals.typeInstead')} variant="glass" onPress={() => { pulse.stop(); setState('type'); }} style={{ flexGrow: 1 }} /> : null}
          </View>
        </>
      ) : (
        <>
          {state === 'failed' ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t(why === 'car' ? 'numbers.failCar' : why === 'phone' ? 'numbers.failPhone' : why === 'bright' ? 'numbers.failBright' : 'vitals.pulseFailedTip')}</Text> : null}
          <GlassButton testID="kit-pulse-start" title={state === 'failed' ? t('vitals.tryAgain') : t('vitals.start')} icon="heart.fill" size="lg" onPress={start} />
          <GlassButton title={t('vitals.typeInstead')} variant="glass" onPress={() => setState('type')} />
          <CheckLogButton uri={pulse.log} />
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
  // The motion sensor is the check here: shaking is judged from its own samples, riding from the phone's speed.
  const { moving, mark, moved } = useMoving({ shake: false, limit: SHAKE_LIMIT_HELD });
  const [shook, setShook] = useState<'phone' | 'car' | null>(null);

  const stopAll = () => {
    subRef.current?.remove();
    subRef.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stopAll, []);

  const finish = () => {
    stopAll();
    const m = moved(data.current.map((d) => ({ ...d, t: d.t * 1000 })));
    const r = breathingRate(data.current);
    // A clear breathing rhythm counts even if the phone shook; in a car nothing does.
    if (!r || r.quality < 0.5 || !clearEnough(r.quality, m)) {
      setShook(m);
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
    setShook(null);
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
      mark();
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
      <MovingNote moving={moving} />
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
          {state === 'failed' ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{shook ? t(shook === 'car' ? 'numbers.failCar' : 'numbers.failPhone') : t('vitals.breathFailedTip')}</Text> : null}
          <GlassButton testID="kit-breath-start" title={state === 'failed' ? t('vitals.tryAgain') : t('vitals.start')} icon="lungs.fill" size="lg" onPress={start} />
          <GlassButton title={t('vitals.typeInstead')} variant="glass" onPress={() => setState('type')} />
        </>
      )}
      {err ? <Text style={{ color: c.textSecondary, fontSize: 15 }}>{err}</Text> : null}
    </View>
  );
}
