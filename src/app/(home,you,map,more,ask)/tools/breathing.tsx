import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { CallRow, DepthCamera, NoDepth, SaveLine, TrendBars, useDepthCaps } from '@/components/depth-ui';
import { ChoiceChip } from '@/components/care-ui';
import { NextSteps } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { MovingNote } from '@/components/moving-note';
import { NumberMeaning } from '@/components/number-meaning';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useMoving } from '@/hooks/use-moving';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { saveCheck, useChecks } from '@/lib/depth-checks';
import { breathingRate, DEPTH_VITALS, tapRate, type BreathResult, type Sample } from '@/lib/depth-math';
import { success, tick } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { usePeople } from '@/lib/people';
import { clearEnough } from '@/lib/still';
import AsyncStorage from '@/lib/store';

/**
 * Breathing rate without touching (Doctor promise). The phone is propped up facing the chest for 60 seconds. With
 * LiDAR it follows the chest's distance; on other iPhones it follows how the picture moves up and down. The rate is
 * the strongest rhythm between 6 and 60 a minute (depth-math.ts breathingRate). Without a camera stream (Android for
 * now, the simulator, the web) the person taps each breath instead. Saved as the vital 'Breathing rate' (/min) with
 * source detail depth_camera, camera_motion or tap_count.
 */
const SECONDS = 60;
/** Which camera they picked last (a setting, not health data). */
const FACING_KEY = 'hsl-breathing-camera';

export default function Breathing() {
  // A minute without a touch: keep the phone from locking.
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const caps = useDepthCaps();
  const { rows, reload } = useChecks(active, [DEPTH_VITALS.breathing]);
  const [saved, setSaved] = useState<'saved' | 'failed' | null | undefined>(undefined);

  const save = async (bpm: number, tool: string, front = false) => {
    const st = await saveCheck(active, { name: DEPTH_VITALS.breathing, value: bpm, unit: '/min', tool, context: front ? 'resting, front camera' : 'resting' });
    setSaved(st);
    if (st === 'saved') {
      success();
      cue(t('depth.saved'));
    }
    reload();
  };

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('depth.brTitle')}
        </Text>
        <Muted style={{ fontSize: 16 }}>{t('depth.brIntro')}</Muted>
      </FadeIn>
      {caps.motion ? (
        <CameraCount depth={caps.depth} canFront={!!caps.front} onSave={save} />
      ) : (
        <NoDepth need="depth">
          <TapCount onSave={(n) => save(n, 'tap_count')} />
        </NoDepth>
      )}
      <SaveLine state={saved} />
      {saved === 'saved' ? <NumberMeaning card names={[DEPTH_VITALS.breathing]} refresh={rows} /> : null}
      {rows?.length ? (
        <GlassCard gap={6} testID="breathing-history">
          <TrendBars title={t('depth.brTrend')} points={rows.map((r) => ({ at: r.at, value: r.value }))} show={(v) => `${Math.round(v)}`} />
        </GlassCard>
      ) : null}
      <GlassCard gap={8}>
        <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('depth.brSafety')}</Text>
        <CallRow />
      </GlassCard>
      <NextSteps id="breathing" />
    </Screen>
  );
}

function useCountdown(running: boolean, onEnd: () => void) {
  const [left, setLeft] = useState(SECONDS);
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });
  useEffect(() => {
    if (!running) return;
    const t0 = Date.now();
    const id = setInterval(() => {
      const l = SECONDS - Math.floor((Date.now() - t0) / 1000);
      setLeft(Math.max(0, l));
      if (l <= 0) {
        clearInterval(id);
        end.current();
      }
    }, 250);
    return () => clearInterval(id);
  }, [running]);
  const reset = useCallback(() => setLeft(SECONDS), []);
  return { left, reset };
}

/** The camera way: 60 seconds of chest movement, then the rate (shown before it is saved). */
function CameraCount({ depth, canFront, onSave }: { depth: boolean; canFront: boolean; onSave: (bpm: number, tool: string, front: boolean) => void }) {
  const c = useTheme();
  const t = useT();
  const samples = useRef<Sample[]>([]);
  const kind = useRef<'depth' | 'motion'>(depth ? 'depth' : 'motion');
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const front = canFront && facing === 'front';
  // The last choice is kept for next time.
  useEffect(() => {
    AsyncStorage.getItem(FACING_KEY)
      .then((v) => v === 'front' && setFacing('front'))
      .catch(() => {});
  }, []);
  const choose = (f: 'back' | 'front') => {
    setFacing(f);
    setRes(null);
    AsyncStorage.setItem(FACING_KEY, f).catch(() => {});
  };
  const [running, setRunning] = useState(false);
  const [res, setRes] = useState<BreathResult | null>(null);
  const finish = () => {
    setRunning(false);
    const m = moved();
    const r = breathingRate(samples.current);
    // A clear breathing rhythm counts even if the phone shook; in a car nothing does.
    if (m && !(r.ok && clearEnough(r.quality, m))) {
      setShook(m);
      cue(t(m === 'car' ? 'numbers.failCar' : 'numbers.failPhone'));
      return;
    }
    setRes(r);
    cue(r.ok ? t('depth.brResult', { n: r.bpm }) : t('depth.brUnclear'));
  };
  const { moving, mark, moved } = useMoving();
  const [shook, setShook] = useState<'phone' | 'car' | null>(null);
  const { left, reset } = useCountdown(running, finish);
  useEffect(() => {
    if (running && (left === 30 || left === 10)) cue(t('tools.scgLeftSay', { n: left }));
  }, [running, left, t]);
  // While the breathing itself is coming in clearly, don't scold about movement.
  const [clear, setClear] = useState(false);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const r = breathingRate(samples.current);
      setClear(r.ok && clearEnough(r.quality, 'phone'));
    }, 3000);
    return () => clearInterval(id);
  }, [running]);
  const start = () => {
    reset();
    mark();
    setShook(null);
    setClear(false);
    samples.current = [];
    setRes(null);
    setRunning(true);
    tick();
    cue(t('depth.brStarted'));
  };
  return (
    <GlassCard gap={10} testID="breathing-camera">
      <MovingNote moving={moving === 'phone' && (clear || !running) ? 'still' : moving} />
      {running ? null : <CheckGuide pose="breathe" how={t('depth.brHow')} />}
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('depth.brHow')}</Text>
      {canFront && !running ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={t('depth.brWhich')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <ChoiceChip testID="breathing-back" label={t('depth.brBack')} selected={!front} onPress={() => choose('back')} />
          <ChoiceChip testID="breathing-front" label={t('depth.brFront')} selected={front} onPress={() => choose('front')} />
        </View>
      ) : null}
      <Muted>{t(front ? 'depth.brFrontHow' : depth ? 'depth.brDepth' : 'depth.brMotion')}</Muted>
      <DepthCamera
        mode="breath"
        facing={front ? 'front' : 'back'}
        height={260}
        label={t('depth.cameraA11y')}
        onSample={(e) => {
          if (!running) return;
          // Distance and picture movement are different numbers: never mix them in one reading.
          if (samples.current.length && kind.current !== e.nativeEvent.kind) samples.current = [];
          kind.current = e.nativeEvent.kind;
          for (const [tm, v] of e.nativeEvent.samples) samples.current.push({ t: tm, v });
        }}
      />
      {running ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 22, fontWeight: '800', textAlign: 'center' }}>
            {t('depth.secondsLeft', { n: left })}
          </Text>
          <GlassButton title={t('depth.stop')} variant="glass" onPress={() => setRunning(false)} />
        </>
      ) : (
        <GlassButton testID="breathing-start" title={t(res ? 'depth.again' : 'depth.brStart')} icon="lungs.fill" size="lg" onPress={start} />
      )}
      {shook ? <Text style={{ color: c.danger, fontSize: 16 }}>{t(shook === 'car' ? 'numbers.failCar' : 'numbers.failPhone')}</Text> : null}
      {res ? (
        res.ok ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{t('depth.brResult', { n: res.bpm })}</Text>
            <GlassButton testID="breathing-save" title={t('depth.save')} onPress={() => onSave(res.bpm, kind.current === 'depth' ? 'depth_camera' : 'camera_motion', front)} />
          </View>
        ) : (
          <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 16 }}>
            {t('depth.brUnclear')}
          </Text>
        )
      ) : null}
    </GlassCard>
  );
}

/** The no-camera way: tap each time the chest rises, for 60 seconds. */
function TapCount({ onSave }: { onSave: (bpm: number) => void }) {
  const c = useTheme();
  const t = useT();
  const taps = useRef<number[]>([]);
  const [n, setN] = useState(0);
  const [running, setRunning] = useState(false);
  const [bpm, setBpm] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const { left, reset } = useCountdown(running, () => {
    setRunning(false);
    const n60 = tapRate(taps.current);
    // Four quick taps by accident are not 200 breaths a minute.
    const r = n60 != null && n60 >= 4 && n60 <= 80 ? n60 : null;
    setBpm(r);
    setFailed(r == null);
    cue(r != null ? t('depth.brResult', { n: r }) : t('vitals.breathFailed'));
  });
  return (
    <View style={{ gap: 10 }} testID="breathing-tap">
      <Muted>{t('depth.tapHow')}</Muted>
      {running ? (
        <>
          <Pressable
            testID="breathing-tap-pad"
            accessibilityRole="button"
            accessibilityLabel={t('depth.tapPad', { n })}
            onPress={() => {
              tick();
              taps.current.push(Date.now());
              setN((x) => x + 1);
            }}
            style={({ pressed }) => ({ height: 140, borderRadius: Radius.card, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? c.primary : c.backgroundElement })}>
            <Text style={{ color: c.text, fontSize: 28, fontWeight: '800' }}>{n}</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>{t('depth.tapPadHint')}</Text>
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>
            {t('depth.secondsLeft', { n: left })}
          </Text>
          <GlassButton title={t('depth.stop')} variant="glass" onPress={() => setRunning(false)} />
        </>
      ) : (
        <GlassButton
          testID="breathing-tap-start"
          title={t(bpm != null ? 'depth.again' : 'depth.tapStart')}
          icon="hand.tap.fill"
          size="lg"
          onPress={() => {
            reset();
            taps.current = [];
            setN(0);
            setBpm(null);
            setFailed(false);
            setRunning(true);
          }}
        />
      )}
      {failed && !running ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 16 }}>
          {t('vitals.breathFailed')}
        </Text>
      ) : null}
      {bpm != null && !running ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{t('depth.brResult', { n: bpm })}</Text>
          <GlassButton testID="breathing-tap-save" title={t('depth.save')} onPress={() => onSave(bpm)} />
        </View>
      ) : null}
    </View>
  );
}
