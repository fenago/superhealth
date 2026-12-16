import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NextSteps } from '@/components/feature-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { BreathTracker, feedbackFor, type BreathResult, type TrackerState } from '@/lib/breath-audio';
import { press, success, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { saveReading, type RecordState } from '@/lib/readings';
import { activeId } from '@/lib/people';
import { SavedToRecord } from '@/components/saved-to-record';
import { DEVICE_ORDER, DEVICES, isDevice, type Art, type DeviceId, type Step } from '@/lib/technique';
import { sayOut, stopSaying, useScreenReader } from '@/lib/voice-mode';

/**
 * Inhaler, insulin pen, eye drop, nasal spray and auto-injector coach. Pick a device, then go step
 * by step with a big drawing, spoken steps, haptics and timers (hold your breath, hold the needle,
 * press the tear duct). Inhalers with a press (metered-dose) get an optional breath check by sound.
 * An optional front-camera mirror lets the person watch themselves: nothing is recorded or saved.
 * Ends with a "common mistakes" checklist and a nudge to ask the pharmacist to watch once.
 * NEEDS CLINICIAN REVIEW (steps, timers and mistakes: lib/technique.ts and i18n/coach.ts).
 */
export default function TechniqueScreen() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const params = useLocalSearchParams<{ device?: string }>();
  const [device, setDevice] = useState<DeviceId | null>(isDevice(params.device) ? params.device : null);
  const [step, setStep] = useState(0);
  const [speak, setSpeak] = useState(true);
  const [done, setDone] = useState(false);
  const insets = useSafeAreaInsets();

  const steps = device ? DEVICES[device].steps : [];
  const cur: Step | undefined = steps[step];

  // Read the step out loud when it changes (or the screen reader reads it, never both).
  useEffect(() => {
    if (!device || done || !cur || !speak) return;
    sayOut(`${t('coach.stepOf', { n: step + 1, total: steps.length })}. ${t(`coach.${cur.key}` as MessageKey)}`, lang);
  }, [device, step, done, speak, cur, lang, steps.length, t]);

  useFocusEffect(useCallback(() => () => stopSaying(), []));

  const pick = (d: DeviceId) => {
    tick();
    setDevice(d);
    setStep(0);
    setDone(false);
  };
  const go = (n: number) => {
    press();
    if (n >= steps.length) {
      stopSaying();
      success();
      setDone(true);
    } else setStep(Math.max(0, n));
  };

  if (!device) return <Picker onPick={pick} />;
  // An auto-injector means a severe allergic reaction: a big "Call 911" stays on screen on every step.
  const epi = device === 'autoInjector';

  return (
    <View style={{ flex: 1 }}>
      <Screen noTopInset>
        {!done && cur ? (
          <StepView
            key={`${device}-${step}`}
            device={device}
            step={cur}
            index={step}
            total={steps.length}
            speak={speak}
            onNext={() => go(step + 1)}
            onBack={() => go(step - 1)}
            onAgain={() => sayOut(t(`coach.${cur.key}` as MessageKey), lang)}
          />
        ) : (
          <Mistakes device={device} onAgain={() => pick(device)} />
        )}
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Text style={[Type.headline, { color: c.text, flex: 1 }]}>{t('coach.speakOn')}</Text>
            <Switch testID="technique-speak" accessibilityLabel={t('coach.speakOn')} value={speak} onValueChange={(v) => (v ? setSpeak(true) : (stopSaying(), setSpeak(false)))} />
          </View>
        </Card>
        <Mirror />
        <Button title={t('coach.changeDevice')} variant="ghost" onPress={() => (stopSaying(), setDevice(null))} />
        <Muted style={{ fontSize: 13 }}>{t('coach.followLeaflet')}</Muted>
        <NextSteps id="technique" />
        {epi ? <View style={{ height: 90 }} /> : null}
      </Screen>
      {epi ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: Math.max(insets.bottom, 12) }}>
          <Pressable
            testID="technique-911"
            accessibilityRole="button"
            accessibilityLabel={t('safety.call911Now')}
            accessibilityHint={t('safety.hint911')}
            onPress={() => {
              press();
              Linking.openURL('tel:911').catch(() => {});
            }}
            style={({ pressed }) => ({ minHeight: 64, borderRadius: Radius.control, backgroundColor: c.danger, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
            <Text style={{ color: c.onDanger, fontSize: 22, fontWeight: '900' }}>{t('safety.call911Now')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function Picker({ onPick }: { onPick: (d: DeviceId) => void }) {
  const c = useTheme();
  const t = useT();
  return (
    <Screen noTopInset>
      <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
        {t('coach.pickTitle')}
      </Text>
      <Muted>{t('coach.pickSub')}</Muted>
      <View style={{ gap: 10 }}>
        {DEVICE_ORDER.map((d) => (
          <Pressable
            key={d}
            testID={`technique-pick-${d}`}
            accessibilityRole="button"
            accessibilityLabel={`${t(`coach.d_${d}` as MessageKey)}. ${t(`coach.s_${d}` as MessageKey)}`}
            onPress={() => onPick(d)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 14,
              minHeight: 72,
              padding: 14,
              borderRadius: Radius.card,
              backgroundColor: c.glassFill,
              borderWidth: 1,
              borderColor: c.line,
              opacity: pressed ? 0.8 : 1,
            })}>
            <Text accessible={false} style={{ fontSize: 34 }}>
              {DEVICES[d].icon}
            </Text>
            <View style={{ flex: 1 }}>
              <Text style={[Type.headline, { color: c.text }]}>{t(`coach.d_${d}` as MessageKey)}</Text>
              <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t(`coach.s_${d}` as MessageKey)}</Text>
            </View>
          </Pressable>
        ))}
      </View>
      <Muted style={{ fontSize: 13 }}>{t('coach.followLeaflet')}</Muted>
    </Screen>
  );
}

function StepView({
  device,
  step,
  index,
  total,
  speak,
  onNext,
  onBack,
  onAgain,
}: {
  device: DeviceId;
  step: Step;
  index: number;
  total: number;
  speak: boolean;
  onNext: () => void;
  onBack: () => void;
  onAgain: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const text = t(`coach.${step.key}` as MessageKey);
  return (
    <Card testID="technique-step">
      <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: '700' }]}>{t('coach.stepOf', { n: index + 1, total })}</Text>
      <StepArt device={device} art={step.art} label={t('coach.artLabel', { device: t(`coach.d_${device}` as MessageKey), step: text })} />
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 24, lineHeight: 32, fontWeight: '600' }}>
        {text}
      </Text>
      {step.timer ? <Timer seconds={step.timer} kind={step.timerKind ?? 'hold'} speak={speak} /> : null}
      {step.breath ? <BreathCheck /> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {index > 0 ? <Button title={t('coach.back')} variant="ghost" onPress={onBack} style={{ flex: 1 }} /> : null}
        <Button title={index + 1 >= total ? t('coach.finish') : t('coach.next')} onPress={onNext} style={{ flex: 2 }} />
      </View>
      <Button title={t('coach.again')} variant="ghost" onPress={onAgain} />
    </Card>
  );
}

/* --------------------------------- drawing --------------------------------- */

const SIGN: Record<Art, string> = {
  hands: '🧼',
  shake: '🔄',
  cap: '🔓',
  breatheOut: '💨',
  seal: '👄',
  press: '👇',
  inhale: '🫁',
  hold: '⏱️',
  wait: '⏳',
  rinse: '🚰',
  load: '🌀',
  check: '🔍',
  needle: '🪡',
  prime: '💧',
  dial: '🔢',
  site: '🎯',
  inject: '💉',
  sharps: '🗑️',
  tilt: '↩️',
  drop: '💧',
  duct: '👆',
  nose: '👃',
  call: '📞',
};

/** A big, simple drawing: the device in plain shapes, plus one sign for what to do now. */
function StepArt({ device, art, label }: { device: DeviceId; art: Art; label: string }) {
  const c = useTheme();
  const ink = c.text;
  const body = c.primary;
  const soft = c.primarySoft;
  const box = (s: object) => <View style={[{ position: 'absolute' }, s]} />;
  const shapes: Record<DeviceId, React.ReactNode> = {
    mdi: (
      <>
        {box({ left: 92, top: 20, width: 44, height: 96, borderRadius: 14, backgroundColor: body })}
        {box({ left: 82, top: 104, width: 64, height: 54, borderRadius: 12, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
        {box({ left: 140, top: 118, width: 56, height: 32, borderRadius: 8, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
      </>
    ),
    mdiSpacer: (
      <>
        {box({ left: 24, top: 30, width: 34, height: 80, borderRadius: 12, backgroundColor: body })}
        {box({ left: 16, top: 100, width: 50, height: 44, borderRadius: 10, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
        {box({ left: 66, top: 92, width: 150, height: 60, borderRadius: 30, backgroundColor: 'transparent', borderWidth: 3, borderColor: ink })}
        {box({ left: 214, top: 108, width: 30, height: 28, borderRadius: 6, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
      </>
    ),
    dpi: (
      <>
        {box({ left: 70, top: 30, width: 120, height: 120, borderRadius: 60, backgroundColor: body, borderWidth: 3, borderColor: ink })}
        {box({ left: 112, top: 72, width: 36, height: 36, borderRadius: 18, backgroundColor: soft })}
        {box({ left: 184, top: 76, width: 46, height: 28, borderRadius: 8, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
      </>
    ),
    insulinPen: (
      <>
        {box({ left: 30, top: 74, width: 190, height: 34, borderRadius: 17, backgroundColor: body, borderWidth: 3, borderColor: ink })}
        {box({ left: 150, top: 80, width: 34, height: 22, borderRadius: 4, backgroundColor: soft, borderWidth: 2, borderColor: ink })}
        {box({ left: 218, top: 87, width: 26, height: 8, borderRadius: 2, backgroundColor: ink })}
        {box({ left: 14, top: 80, width: 20, height: 22, borderRadius: 6, backgroundColor: ink })}
      </>
    ),
    eyeDrops: (
      <>
        {box({ left: 100, top: 54, width: 56, height: 96, borderRadius: 14, backgroundColor: body, borderWidth: 3, borderColor: ink })}
        {box({ left: 116, top: 26, width: 24, height: 32, borderRadius: 8, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
        {box({ left: 168, top: 120, width: 20, height: 20, borderRadius: 10, borderTopLeftRadius: 0, backgroundColor: '#4AA3FF', transform: [{ rotate: '45deg' }] })}
      </>
    ),
    nasalSpray: (
      <>
        {box({ left: 96, top: 74, width: 64, height: 84, borderRadius: 14, backgroundColor: body, borderWidth: 3, borderColor: ink })}
        {box({ left: 84, top: 62, width: 88, height: 16, borderRadius: 8, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
        {box({ left: 116, top: 18, width: 24, height: 48, borderRadius: 10, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
      </>
    ),
    autoInjector: (
      <>
        {box({ left: 40, top: 72, width: 170, height: 40, borderRadius: 14, backgroundColor: soft, borderWidth: 3, borderColor: ink })}
        {box({ left: 22, top: 76, width: 26, height: 32, borderRadius: 8, backgroundColor: '#2F6FD6' })}
        {box({ left: 202, top: 76, width: 28, height: 32, borderRadius: 8, backgroundColor: '#F28C28' })}
      </>
    ),
  };
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ height: 180, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      <View style={{ width: 260, height: 170 }}>{shapes[device]}</View>
      <View
        style={{
          position: 'absolute',
          right: 14,
          top: 14,
          width: 64,
          height: 64,
          borderRadius: 32,
          backgroundColor: c.background,
          borderWidth: 2,
          borderColor: c.line,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text style={{ fontSize: 34 }}>{SIGN[art]}</Text>
      </View>
    </View>
  );
}

/* ---------------------------------- timer ---------------------------------- */

function Timer({ seconds, kind, speak }: { seconds: number; kind: NonNullable<Step['timerKind']>; speak: boolean }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const reader = useScreenReader();
  const [left, setLeft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  const start = () => {
    press();
    if (timer.current) clearInterval(timer.current);
    setLeft(seconds);
    if (speak) sayOut(t(`coach.t_${kind}` as MessageKey), lang);
    const end = Date.now() + seconds * 1000;
    timer.current = setInterval(() => {
      const n = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(n);
      // Count out loud for the short ones (hold the needle, hold your breath), unless a screen reader is on.
      if (speak && !reader && seconds <= 10 && n > 0) sayOut(String(seconds - n + 1), lang);
      if (n === 0) {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        success();
        if (speak) sayOut(t('coach.timerDone'), lang);
      }
    }, 1000);
  };
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setLeft(null);
    stopSaying();
  };

  const running = left != null && left > 0;
  const mm = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : String(n));
  return (
    <View testID="technique-timer" style={{ gap: 8, alignItems: 'center', padding: 12, borderRadius: Radius.card, backgroundColor: c.primarySoft }}>
      {left != null ? (
        <Text accessibilityLabel={left === 0 ? t('coach.timerDone') : t('coach.timerLeft', { n: left })} style={{ color: c.text, fontSize: 64, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
          {left === 0 ? '✓' : mm(left)}
        </Text>
      ) : null}
      <Button title={running ? t('coach.timerStop') : t('coach.timerStart', { n: seconds })} variant={running ? 'ghost' : 'primary'} onPress={running ? stop : start} />
    </View>
  );
}

/* ------------------------------- breath check ------------------------------- */

/**
 * Listens to how loud the breath through the inhaler is (expo-audio metering, about 10 times a
 * second) and gives "slower" or "good". The recording is never kept: it's deleted when the check ends.
 */
function BreathCheck() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const recorder = useAudioRecorder({ ...RecordingPresets.LOW_QUALITY, isMeteringEnabled: true });
  const [state, setState] = useState<TrackerState | null>(null);
  const [result, setResult] = useState<BreathResult | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
  const [problem, setProblem] = useState<'' | 'mic' | 'app'>('');
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const running = useRef(false);

  const finish = useCallback(
    async (r: BreathResult | null) => {
      if (!running.current) return;
      running.current = false;
      if (poll.current) clearInterval(poll.current);
      poll.current = null;
      try {
        await recorder.stop();
      } catch {}
      // Throw the sound away: only the loudness numbers were used.
      try {
        if (recorder.uri) new File(recorder.uri).delete();
      } catch {}
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      setState(null);
      if (r) {
        setResult(r);
        const fb = feedbackFor(r.verdict);
        const words = t(r.verdict === 'whistle' ? 'coach.resWhistle' : fb === 'slower' ? 'coach.resSlower' : fb === 'longer' ? 'coach.resLonger' : fb === 'good' ? 'coach.resGood' : 'coach.resNone');
        if (fb === 'good') success();
        else press();
        sayOut(words, lang);
        // The numbers only, never the sound. Nothing heard is not a reading.
        if (r.verdict !== 'none') {
          const how = { tooFast: 'too fast', tooShort: 'too short', whistle: 'whistle heard (too fast)', good: 'good' }[r.verdict];
          const row = await saveReading(activeId(), { name: 'Inhaler breath length', value: (r.durationMs / 1000).toFixed(1), unit: 's', context: `inhaler practice, heard by the phone microphone, a rough check; result: ${how}`, tool: 'technique' }).catch(() => undefined);
          setRec(row === undefined ? 'failed' : row ? 'saved' : null);
        }
      }
    },
    [recorder, t, lang],
  );

  useEffect(
    () => () => {
      if (running.current) finish(null);
    },
    [finish],
  );

  const start = async () => {
    setProblem('');
    setResult(null);
    setRec(null);
    stopSaying();
    const p = await requestRecordingPermissionsAsync().catch(() => ({ granted: false }));
    if (!p.granted) return setProblem('mic');
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      return setProblem('app');
    }
    running.current = true;
    press();
    const tracker = new BreathTracker(1000);
    const t0 = Date.now();
    let heard = 0;
    poll.current = setInterval(() => {
      const st = recorder.getStatus();
      const ms = Date.now() - t0;
      if (typeof st.metering === 'number') {
        heard++;
        const s = tracker.push({ t: ms, db: st.metering });
        setState(s);
        if (s.phase === 'done') finish(s.result);
      }
      if (ms > 2500 && !heard) {
        setProblem('app');
        finish(null);
      } else if (ms > 12000) finish({ verdict: 'none', durationMs: 0, peakOver: 0, baseDb: -160, whistle: false });
    }, 100);
  };

  const live =
    state?.phase === 'calibrating' ? t('coach.breathCal') : state?.phase === 'waiting' ? t('coach.breathGo') : state?.phase === 'breathing' ? (state.live === 'slower' ? t('coach.breathSlower') : t('coach.breathOk')) : '';
  const fb = result ? feedbackFor(result.verdict) : null;
  const resText = result
    ? t(result.verdict === 'whistle' ? 'coach.resWhistle' : fb === 'slower' ? 'coach.resSlower' : fb === 'longer' ? 'coach.resLonger' : fb === 'good' ? 'coach.resGood' : 'coach.resNone')
    : '';
  const listening = !!state;

  return (
    <View testID="technique-breath" style={{ gap: 8, padding: 14, borderRadius: Radius.card, borderWidth: 1, borderColor: c.line, backgroundColor: c.glassFill }}>
      <Text style={[Type.headline, { color: c.text }]}>🎙️ {t('coach.breathTitle')}</Text>
      <Text style={[Type.subheadline, { color: c.text }]}>{t('coach.breathSub')}</Text>
      {listening ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: state?.phase === 'breathing' && state.live === 'slower' ? c.danger : c.text, fontSize: 28, fontWeight: '800', textAlign: 'center' }}>
          {live}
        </Text>
      ) : null}
      {resText ? (
        <Text testID="technique-breath-result" style={{ color: fb === 'good' ? c.text : c.danger, fontSize: 20, fontWeight: '700' }}>
          {fb === 'good' ? '✓ ' : ''}
          {resText}
        </Text>
      ) : null}
      <SavedToRecord state={rec} testID="technique-saved" />
      {problem === 'mic' ? (
        <>
          <Text style={[Type.subheadline, { color: c.danger }]}>{t('coach.micOff')}</Text>
          <Button title={t('coach.openSettings')} variant="ghost" onPress={() => Linking.openSettings().catch(() => {})} />
        </>
      ) : problem === 'app' ? (
        <Text style={[Type.subheadline, { color: c.danger }]}>{t('coach.breathNeedsApp')}</Text>
      ) : null}
      <Button title={listening ? t('coach.breathStop') : t('coach.breathStart')} variant={listening ? 'ghost' : 'primary'} onPress={listening ? () => finish(null) : start} />
      <Muted style={{ fontSize: 12.5 }}>{t('coach.breathNote')}</Muted>
    </View>
  );
}

/* --------------------------------- mirror --------------------------------- */

/** Front camera as a mirror. Preview only: no photo, no video, nothing saved or sent. */
function Mirror() {
  const c = useTheme();
  const t = useT();
  const [perm, ask] = useCameraPermissions();
  const [on, setOn] = useState(false);
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (Platform.OS === 'web') return null;
  const toggle = async () => {
    tick();
    if (on) return setOn(false);
    if (!perm?.granted) {
      const p = await ask();
      if (!p.granted) return;
    }
    setOn(true);
  };
  return (
    <Card>
      <Text style={[Type.headline, { color: c.text }]}>🪞 {t('coach.mirrorTitle')}</Text>
      <Muted>{t('coach.mirrorSub')}</Muted>
      {on && focused ? (
        <View style={{ height: 300, borderRadius: Radius.card, overflow: 'hidden', backgroundColor: '#000' }}>
          <CameraView testID="technique-mirror" style={{ flex: 1 }} facing="front" mirror active={focused} accessibilityLabel={t('coach.mirrorTitle')} />
        </View>
      ) : null}
      {perm && !perm.granted && !perm.canAskAgain ? (
        <>
          <Text style={[Type.subheadline, { color: c.danger }]}>{t('coach.camOff')}</Text>
          <Button title={t('coach.openSettings')} variant="ghost" onPress={() => Linking.openSettings().catch(() => {})} />
        </>
      ) : (
        <Button testID="technique-mirror-toggle" title={on ? t('coach.mirrorOff') : t('coach.mirrorOn')} variant="ghost" onPress={toggle} />
      )}
    </Card>
  );
}

/* --------------------------------- mistakes -------------------------------- */

function Mistakes({ device, onAgain }: { device: DeviceId; onAgain: () => void }) {
  const c = useTheme();
  const t = useT();
  const [ok, setOk] = useState<string[]>([]);
  return (
    <Card testID="technique-mistakes">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('coach.mistakesTitle')}
      </Text>
      <Muted>{t('coach.mistakesSub')}</Muted>
      {DEVICES[device].mistakes.map((m) => {
        const on = ok.includes(m);
        return (
          <Pressable
            key={m}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            onPress={() => {
              tick();
              setOk((x) => (on ? x.filter((y) => y !== m) : [...x, m]));
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 6 }}>
            <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: on ? c.primary : c.textSecondary, backgroundColor: on ? c.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {on ? <Text style={{ color: c.onPrimary, fontWeight: '900' }}>✓</Text> : null}
            </View>
            <Text style={[Type.body, { color: c.text, flex: 1 }]}>{t(`coach.${m}` as MessageKey)}</Text>
          </Pressable>
        );
      })}
      <View style={{ padding: 14, borderRadius: Radius.card, backgroundColor: c.primarySoft }}>
        <Text style={[Type.headline, { color: c.text }]}>💊 {t('coach.pharmacist')}</Text>
      </View>
      <Button title={t('coach.startOver')} variant="ghost" onPress={onAgain} />
    </Card>
  );
}
