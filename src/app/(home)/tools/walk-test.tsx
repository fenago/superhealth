import { useKeepAwake } from 'expo-keep-awake';
import { Pedometer } from 'expo-sensors';
import { router, useFocusEffect } from 'expo-router';
import * as Speech from 'expo-speech';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { RunningScene, SetupSheet } from '@/components/session';
import { Field } from '@/components/tool-ui';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { tick } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { startSession, stopSession } from '@/lib/session-store';
import { track } from '@/lib/progress';
import { addWin } from '@/lib/wins';
import { endWalk, startWalk, updateWalk } from '@/widgets/widgets';
import { fmtNumber } from '@/lib/format';
import { dbAvailable } from '@/lib/db';
import { heartRateRecovery, type Recovery } from '@/lib/motion-math';
import { useT, type MessageKey } from '@/i18n';

const SECONDS = 6 * 60;

/** Heart rate rows saved since `since` (the camera pulse check saves one each time), oldest first. */
async function pulsesSince(personId: string, since: number): Promise<number[]> {
  if (!dbAvailable) return [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    const rows = await repo.vitals.list(personId);
    return rows
      .filter((v) => v.name === 'Heart rate' && Number(v.measured_at) >= since)
      .sort((a, b) => Number(a.measured_at) - Number(b.measured_at))
      .map((v) => Math.round(Number(v.value_num ?? parseFloat(v.value_text))))
      .filter((n) => n > 0);
  } catch {
    return [];
  }
}
const KEY_PHRASES: Record<number, MessageKey> = {
  0: 'toolsc.walkSay0',
  60: 'toolsc.walkSay60',
  120: 'toolsc.walkSay120',
  180: 'toolsc.walkSay180',
  240: 'toolsc.walkSay240',
  300: 'toolsc.walkSay300',
  345: 'toolsc.walkSay345',
  360: 'toolsc.walkSay360',
};

/** Guided 6-minute walk test with a voice coach. Counts steps with the phone's motion chip. */
export default function WalkTest() {
  // Six minutes without a touch: a locked phone stops the coach and the clock.
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const [state, setState] = useState<'ready' | 'walking' | 'done'>('ready');
  const [left, setLeft] = useState(SECONDS);
  const [steps, setSteps] = useState(0);
  const [height, setHeight] = useState('66');
  const [avail, setAvail] = useState<boolean | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
  const [denied, setDenied] = useState(false);
  /** Not a 6-minute walk: stopped in the first minute, or the phone was away past the end. */
  const [unsaved, setUnsaved] = useState(false);
  const startedAt = useRef(0);
  const asking = useRef(false);
  // Heart rate recovery: pulse right after, and 1 minute after the walk ended.
  const [endAt, setEndAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [hrr, setHrr] = useState<Recovery | null>(null);
  const [hrrRec, setHrrRec] = useState<RecordState>(null);
  const [fromCam, setFromCam] = useState(false);
  const sub = useRef<{ remove: () => void } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    (Platform.OS === 'web' ? Promise.resolve(false) : Pedometer.isAvailableAsync()).then(setAvail).catch(() => setAvail(false));
    return () => {
      sub.current?.remove();
      if (timer.current) clearInterval(timer.current);
      Speech.stop();
      endWalk();
      stopSession('walk');
    };
  }, []);

  // Back from the camera pulse check: fill the boxes from the pulses it saved after the walk.
  useFocusEffect(
    useCallback(() => {
      if (!endAt) return;
      pulsesSince(activeId(), endAt).then((ps) => {
        if (!ps.length) return;
        setP1((v) => v || String(ps[0]));
        if (ps.length > 1) setP2((v) => v || String(ps[ps.length - 1]));
        setFromCam(true);
      });
    }, [endAt]),
  );

  // The 1-minute countdown to the second pulse.
  useEffect(() => {
    if (!endAt || Date.now() - endAt > 70_000) return;
    const id = setInterval(() => {
      setNow(Date.now());
      if (Date.now() - endAt > 61_000) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [endAt]);

  const saveHrr = async () => {
    const a = parseInt(p1, 10);
    const b = parseInt(p2, 10);
    const r = heartRateRecovery(a, b);
    setHrr(r);
    setHrrRec(null);
    if (!r.ok) return;
    const row = await saveReading(activeId(), {
      name: 'Heart rate recovery',
      value: String(r.drop),
      unit: 'bpm',
      context: `drop in 1 minute after the 6-minute walk: ${a} → ${b} bpm${fromCam ? ', camera pulse check' : ', typed'}`,
      tool: 'walk-test',
    }).catch(() => undefined);
    setHrrRec(row === undefined ? 'failed' : row ? 'saved' : null);
  };

  // Stride ≈ 41% of height for walking.
  const strideFt = ((parseFloat(height) || 66) * 0.413) / 12;
  const feet = Math.round(steps * strideFt);
  const meters = Math.round(feet * 0.3048);

  const finish = async (seen: number) => {
    const t0 = startedAt.current;
    if (!t0) return; // already ending
    startedAt.current = 0;
    const el = Math.min(SECONDS, Math.round((Date.now() - t0) / 1000));
    const late = Date.now() - t0 > (SECONDS + 10) * 1000;
    sub.current?.remove();
    if (timer.current) clearInterval(timer.current);
    // The live count runs a few seconds behind, and keeps counting if the app was away. The iPhone can say exactly
    // how many steps fell inside the walk; Android can't.
    const exact = Platform.OS === 'ios' ? await Pedometer.getStepCountAsync(new Date(t0), new Date(t0 + el * 1000)).then((r) => r.steps).catch(() => null) : null;
    const n = late ? (exact ?? 0) : Math.max(seen, exact ?? 0);
    const tooShort = el < 60 || (late && exact == null);
    setSteps(n);
    setUnsaved(tooShort);
    stopSession('walk');
    endWalk({ endsAt: Date.now(), steps: n, meters: Math.round(n * strideFt * 0.3048), label: t('toolsc.walkWidgetDone') });
    if (!tooShort) setEndAt(Date.now());
    setNow(Date.now());
    setState('done');
    track('walktest');
    const ft = Math.round(n * strideFt);
    if (n > 0 && !tooShort) {
      // Saved as a reading in the person's health record (My Care, Readings).
      const row = await saveReading(activeId(), { name: '6-minute walk distance', value: String(ft), unit: 'ft', context: `about ${Math.round(ft * 0.3048)} m, ${n} steps, phone step count${el < SECONDS ? `, stopped early after ${Math.floor(el / 60)}:${String(el % 60).padStart(2, '0')}` : ''}`, tool: 'walk-test' }).catch(() => undefined);
      setRec(row === undefined ? 'failed' : row ? 'saved' : null);
      if (el >= SECONDS) await addWin(`Finished a 6-minute walk: ${ft.toLocaleString('en-US')} feet`, { emoji: '🚶' });
    }
  };

  const start = async () => {
    // Ask before the walk. Without this, Android counts nothing and the person learns it 6 minutes later.
    if (asking.current) return;
    asking.current = true;
    const p = await Pedometer.requestPermissionsAsync().catch(() => null);
    asking.current = false;
    setDenied(p?.granted === false);
    if (p?.granted === false) return;
    setUnsaved(false);
    setRec(null);
    setEndAt(null);
    setP1('');
    setP2('');
    setHrr(null);
    setHrrRec(null);
    setFromCam(false);
    setSteps(0);
    setLeft(SECONDS);
    setState('walking');
    Speech.speak(t(KEY_PHRASES[0]), { rate: 0.95 });
    let n = 0;
    sub.current = Pedometer.watchStepCount((r) => {
      n = r.steps;
      setSteps(r.steps);
    });
    const t0 = Date.now();
    startedAt.current = t0;
    startSession({ kind: 'walk', label: t('toolsc.walkSession'), since: t0, route: '/tools/walk-test' });
    const live = (k: number) => ({ endsAt: t0 + SECONDS * 1000, steps: k, meters: Math.round(k * strideFt * 0.3048), label: t('toolsc.walkTitlePlain') });
    startWalk(live(0));
    timer.current = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      setLeft(Math.max(0, SECONDS - el));
      if (el % 5 === 0) updateWalk(live(n));
      if (KEY_PHRASES[el] && el > 0) {
        Speech.speak(t(KEY_PHRASES[el]), { rate: 0.95 });
        tick();
      }
      if (el >= SECONDS) finish(n);
    }, 1000);
  };

  const stop = () => {
    Speech.stop();
    finish(steps);
  };

  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, '0');
  return (
    <Screen noTopInset>
      <RideNote />
      {state !== 'walking' ? (
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('toolsc.walkTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          {t('toolsc.walkIntro')}
        </Muted>
      </FadeIn>
      ) : null}

      {avail === false ? (
        <GlassCard tint="danger">
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsc.walkUnavailTitle')}</Text>
          <Muted>{t('toolsc.walkUnavailBody')}</Muted>
        </GlassCard>
      ) : null}

      {denied && state !== 'walking' ? (
        <GlassCard tint="danger" testID="walk-denied">
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsc.stepsDeniedTitle')}</Text>
          <Muted>{t('toolsc.stepsDeniedBody')}</Muted>
        </GlassCard>
      ) : null}

      {state === 'ready' ? (
        <SetupSheet
          sf="figure.walk"
          title={t('toolsc.walkSetupTitle')}
          benefit={t('toolsc.walkSetupBenefit')}
          value={t('toolsc.walkSetupValue')}
          options={[
            { label: t('toolsc.walkOptCoach'), value: t('toolsc.walkOptVoiceOn') },
            { label: t('toolsc.walkOptCounts'), value: avail === false ? t('toolsc.walkOptNA') : t('toolsc.walkOptSteps') },
          ]}
          startLabel={t('toolsc.walkStart')}
          onStart={start}
          disabled={avail === false}
          testID="walk-start">
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('toolsc.walkHeight')}</Text>
          <Field testID="walk-height" value={height} onChangeText={setHeight} keyboardType="number-pad" placeholder="66" />
          <Muted>{t('toolsc.walkSafety')}</Muted>
        </SetupSheet>
      ) : null}

      {state === 'walking' ? (
        <RunningScene
          label={t('toolsc.walkTitlePlain')}
          big={`${mm}:${ss}`}
          line={t('toolsc.walkLive', { feet: fmtNumber(feet), steps: t('toolsc.walkSteps', { count: steps, n: fmtNumber(steps) }) })}
          progress={(SECONDS - left) / SECONDS}
          onStop={stop}
          stopLabel={t('toolsc.walkStopEarly')}
          testID="walk-stop"
        />
      ) : null}

      {state === 'done' ? (
        <GlassCard tint="primary" gap={10}>
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Text style={{ fontSize: 64, fontWeight: '800', color: c.text }}>🎉</Text>
            <Text style={[Type.title2, { color: c.text }]}>
              {t('toolsc.walkResult', { feet: fmtNumber(feet), meters: fmtNumber(meters) })}
            </Text>
            <Muted>{t('toolsc.walkSteps', { count: steps, n: fmtNumber(steps) })}</Muted>
          </View>
          {unsaved ? (
            <Text accessibilityRole="alert" style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
              {t('tools.gaitStopped')}
            </Text>
          ) : steps > 0 ? (
            <Muted>
              {t('toolsc.walkDoneBody')}
            </Muted>
          ) : (
            <Text accessibilityRole="alert" style={{ color: c.danger, fontSize: 15, lineHeight: 21 }}>
              {t('toolsb.walkNoSteps')}
            </Text>
          )}
          <SavedToRecord state={rec} about={['6-minute walk distance']} testID="walk-saved" />
          <GlassButton title={t('toolsc.walkAgain')} variant="glass" onPress={() => setState('ready')} />
        </GlassCard>
      ) : null}

      {state === 'done' && endAt ? (
        <GlassCard gap={8} testID="hrr-card">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.hrrH')}
          </Text>
          <Muted>{t('tools.hrrHow')}</Muted>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('tools.hrrFirst')}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Field testID="hrr-first" value={p1} onChangeText={setP1} keyboardType="number-pad" placeholder="110" accessibilityLabel={`${t('tools.hrrFirst')}, ${t('tools.hrrBpm')}`} />
            </View>
            <Muted>{t('tools.hrrBpm')}</Muted>
          </View>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15, fontWeight: '600' }} testID="hrr-countdown">
            {now - endAt < 60_000 ? t('tools.hrrWait', { s: Math.max(1, Math.ceil((60_000 - (now - endAt)) / 1000)) }) : t('tools.hrrNow')}
          </Text>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('tools.hrrSecond')}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Field testID="hrr-second" value={p2} onChangeText={setP2} keyboardType="number-pad" placeholder="95" accessibilityLabel={`${t('tools.hrrSecond')}, ${t('tools.hrrBpm')}`} />
            </View>
            <Muted>{t('tools.hrrBpm')}</Muted>
          </View>
          {fromCam ? <Muted style={{ fontSize: 13 }}>{t('tools.hrrFromCamera')}</Muted> : null}
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Button title={t('tools.hrrCamera')} variant="ghost" onPress={() => router.push('/tools/pulse' as never)} testID="hrr-camera" />
            <Button title={t('tools.hrrSave')} onPress={saveHrr} testID="hrr-save" />
          </View>
          {hrr?.ok ? (
            <View style={{ gap: 4 }} testID="hrr-result">
              <Text accessibilityLiveRegion="polite" style={[Type.title3, { color: c.text }]}>
                {t('tools.hrrResult', { n: hrr.drop })}
              </Text>
              <Muted>{t(hrr.low ? 'tools.hrrLow' : 'tools.hrrGood')}</Muted>
            </View>
          ) : hrr ? (
            <Text accessibilityRole="alert" style={{ color: c.danger, fontSize: 15, lineHeight: 21 }}>
              {t(hrr.problem === 'rose' ? 'tools.hrrRose' : 'tools.hrrRange')}
            </Text>
          ) : null}
          <SavedToRecord state={hrrRec} about={['Heart rate recovery']} testID="hrr-saved" />
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>{t('toolsc.walkNote')}</Muted>
    </Screen>
  );
}
