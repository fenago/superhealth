/**
 * Pulse from the face (remote photoplethysmography): the front camera watches the forehead and cheeks for
 * 30 seconds; each heartbeat makes the skin a tiny bit less green. Saved as a 'Heart rate' reading with
 * source detail face_camera. The math is in lib/face-math.ts; the camera in modules/face-sensor.
 */
import { Camera } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { CheckLogButton } from '@/components/check-log-button';
import { HeartbeatsLine } from '@/components/easter-eggs';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { MovingNote } from '@/components/moving-note';
import { CheckGuide } from '@/components/check-guide';
import { NumberMeaning } from '@/components/number-meaning';
import { OddPulse, useOddPulse } from '@/components/odd-pulse';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useMoving } from '@/hooks/use-moving';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { faceCheckBlocker, faceHistory, removeFaceVital, saveFaceVital, startFaceFrames, type SavedReading } from '@/lib/face-checks';
import { faceGuide, faceLine, rppgFacts, rppgLive, rppgRead, type FaceGuide, type FaceWhy, type RgbSample } from '@/lib/face-math';
import { saveCheckLog, short } from '@/lib/check-log';
import { success, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';
import { STEADY_NOTE } from '@/lib/number-meaning';
import { usePeople } from '@/lib/people';
import { track } from '@/lib/progress';
import { afterLook, FACE_MAX, lookDue, newRun, RUN_USUAL, RUN_WINDOW } from '@/lib/pulse-run';
import { useCues } from '@/lib/voice-cues';
import { clearEnough, SHAKE_LIMIT_HELD } from '@/lib/still';

import { FacePreview, FaceSensor } from '../../../../modules/face-sensor';

const DETAIL = 'face_camera';
/** Seconds skipped once the face is found: the camera is still setting its brightness (then it holds it). */
const SETTLE = 1.5;
const WHY = { short: 'tools.fpFailBody', dark: 'tools.fpWhyDark', moving: 'tools.fpWhyMoving', weak: 'tools.fpFailBody', car: 'numbers.failCar', phone: 'numbers.failPhone' } as const satisfies Record<FaceWhy | 'phone' | 'car', string>;

const SAY = { far: 'tools.fpCloser', close: 'tools.fpBack', center: 'tools.fpCenter' } as const;

export default function FacePulse() {
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const blocker = faceCheckBlocker();
  const [state, setState] = useState<'ready' | 'measuring' | 'done' | 'failed'>('ready');
  const [err, setErr] = useState('');
  const [found, setFound] = useState(false);
  const [seen, setSeen] = useState(false);
  const [box, setBox] = useState<[number, number, number, number] | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [live, setLive] = useState<number | null>(null);
  const [result, setResult] = useState<{ bpm: number; quality: number } | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [history, setHistory] = useState<SavedReading[]>([]);
  const [why, setWhy] = useState<FaceWhy | 'phone' | 'car'>('weak');
  const { moving, mark, moved, shaking } = useMoving({ limit: SHAKE_LIMIT_HELD });
  const [removed, setRemoved] = useState(0);
  const cue = useCues();
  const { odd, check, clear } = useOddPulse(active);
  const samples = useRef<RgbSample[]>([]);
  /** Every frame of this check and every look at them, for the log. */
  const raw = useRef<number[][]>([]);
  const looks = useRef<Record<string, unknown>[]>([]);
  const run = useRef(newRun());
  const [log, setLog] = useState<string | null>(null);
  /** What the person is being told about distance, and when "just right" was last said. */
  const [place, setPlace] = useState<FaceGuide | null>(null);
  const placeNow = useRef<FaceGuide | null>(null);
  const rightAt = useRef(0);
  const toldAt = useRef(0);
  const saidHalf = useRef(false);
  const liveAt = useRef(-1);
  const boxes = useRef<{ x: number; y: number; w: number }[]>([]);
  const faceAt = useRef<number | null>(null);
  const since = useRef<number | null>(null);
  const lost = useRef<number | null>(null);
  const done = useRef(false);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    faceHistory(active, 'Heart rate', DETAIL).then(setHistory);
  }, [active, saved, removed]);
  useEffect(() => () => stopRef.current?.(), []);

  const finish = async (r: { bpm: number; quality: number } | FaceWhy | 'phone' | 'car' | 'stopped') => {
    if (done.current) return;
    done.current = true;
    let camera: Record<string, unknown> = {};
    try {
      camera = FaceSensor?.describe?.() ?? {};
    } catch {}
    stopRef.current?.();
    stopRef.current = null;
    if (r !== 'stopped' || raw.current.length > 150)
      setLog(
        saveCheckLog('face', {
          camera,
          moved: moved(),
          shaking: shaking(),
          looks: looks.current,
          result: r,
          columns: ['t', 'found', 'r', 'g', 'b', 'x', 'y', 'w', 'h', 'width', 'height', 'tilt', 'held'],
          frames: raw.current.map((f) => [short(f[0] - raw.current[0][0]), ...[...f.slice(1, 9), ...f.slice(13)].map((v) => short(v))]),
        }),
      );
    if (r === 'stopped') return setState('ready');
    if (typeof r === 'string') {
      setWhy(r);
      setState('failed');
      cue(`${t('tools.fpFailTitle')} ${t(WHY[r])}`, { now: true });
      return;
    }
    setResult(r);
    setState('done');
    success();
    track('reading');
    const far = await check(r.bpm);
    if (far) return void cue(t('numbers.oddSay', { n: far.bpm, usual: far.usual }), { now: true });
    await keep(r);
  };

  const keep = async (r: { bpm: number; quality: number }) => {
    clear();
    const ok = await saveFaceVital({ name: 'Heart rate', value: r.bpm, unit: 'bpm', detail: DETAIL, context: `resting, face camera check, ${STEADY_NOTE} (signal ${Math.round(r.quality * 100)}%)` });
    setSaved(ok);
    cue(`${t('tools.fpResultA11y', { n: r.bpm })} ${t(ok ? 'tools.fcSaved' : 'tools.fcNotSaved')}`, { now: true });
  };

  const start = async () => {
    setErr('');
    const p = await Camera.requestCameraPermissionsAsync();
    if (!p.granted) return setErr(t('tools.fcCamOff'));
    samples.current = [];
    boxes.current = [];
    raw.current = [];
    looks.current = [];
    run.current = newRun();
    setLog(null);
    faceAt.current = null;
    since.current = null;
    lost.current = null;
    done.current = false;
    setResult(null);
    setSaved(null);
    liveAt.current = -1;
    setLive(null);
    setElapsed(0);
    setFound(false);
    setSeen(false);
    setBox(null);
    setPlace(null);
    placeNow.current = null;
    rightAt.current = 0;
    toldAt.current = 0;
    saidHalf.current = false;
    clear();
    setState('measuring');
    try {
      stopRef.current = startFaceFrames('front', false, (frames) => {
        if (done.current) return;
        const last = frames.at(-1)!;
        raw.current.push(...frames.map((f) => f.raw));
        setFound(last.found);
        setBox(last.found ? last.box : null);
        const before = placeNow.current;
        const at = last.found ? faceGuide(last.box, before) : null;
        placeNow.current = at;
        setPlace(at);
        // A small buzz the moment the distance is right; a spoken line for people who use VoiceOver.
        if (at && at !== before) {
          // Out loud, but not over and over while they find the spot.
          if (at !== 'ok') {
            if (Date.now() - toldAt.current > 2500) {
              toldAt.current = Date.now();
              cue(t(SAY[at]), { now: true });
            }
          }
          else if (Date.now() - rightAt.current > 5000) {
            rightAt.current = Date.now();
            tick();
            cue(t('tools.fpRight'), { now: true });
          }
        }
        if (!last.found) {
          // A short loss (under 4 seconds) is skipped; longer, and the count starts over when the face is back.
          if (lost.current == null) lost.current = last.t;
          if (last.t - lost.current > 4) {
            samples.current = [];
            boxes.current = [];
            run.current = newRun();
            faceAt.current = null;
            since.current = null;
            setElapsed(0);
            setLive(null);
          }
          return;
        }
        lost.current = null;
        // Too far or half out of the picture: say so, and don't start the count until the face is placed well.
        if (since.current == null && (at === 'far' || at === 'center')) {
          faceAt.current = null;
          return;
        }
        if (faceAt.current == null) faceAt.current = last.t;
        setSeen(true);
        // Wait until the camera holds its brightness still (older builds can't say: a moment after the face is found).
        if (since.current == null && (last.held == null ? last.t - faceAt.current < SETTLE : !last.held && last.t - faceAt.current < 4)) return;
        boxes.current.push({ x: last.box[0], y: last.box[1], w: last.box[2] });
        samples.current.push(...frames.filter((f) => f.found).map((f) => f.rgb));
        if (since.current == null) {
          since.current = last.t;
          mark();
        }
        const el = last.t - since.current;
        setElapsed(el);
        if (!saidHalf.current && el >= RUN_USUAL - 10) {
          saidHalf.current = true;
          cue(t('tools.scgLeftSay', { n: 10 }));
        }
        // The number shows live once there are 10 seconds of face (owner: "show the score while measuring"),
        // updated every second; a moment with no clear beat keeps the last number instead of blanking it.
        if (el > 10 && Math.floor(el) !== liveAt.current) {
          liveAt.current = Math.floor(el);
          const now = rppgLive(samples.current.filter((s) => s.t >= last.t - 12));
          if (now != null) setLive(now);
        }
        if (!lookDue(run.current, el)) return;
        // Look again every 2 seconds and stop as soon as two looks agree; a faint signal gets more time.
        const win = samples.current.filter((s) => s.t >= last.t - RUN_WINDOW);
        const r = rppgRead(win, boxes.current);
        const shook = moved();
        looks.current.push({ at: short(el, 1), moved: shook, ok: r.ok, why: r.ok ? null : r.why, facts: rppgFacts(win) });
        const said = afterLook(run.current, el, r.ok && clearEnough(r.quality, shook) ? { bpm: r.bpm, quality: r.quality } : null, FACE_MAX);
        if (said === 'more') return;
        finish(said !== 'stop' ? said : (shook ?? (r.ok ? 'weak' : r.why)));
      });
    } catch {
      setErr(t('tools.fcCamFail'));
      setState('ready');
    }
  };

  const q = result ? (result.quality >= 0.7 ? 'tools.fpQClear' : result.quality >= 0.45 ? 'tools.fpQFair' : 'tools.fpQWeak') : null;
  // A reading that looks wrong can go, from here and from the health record.
  const remove = (h: SavedReading) =>
    Alert.alert(t('tools.fpRemoveAsk'), t('tools.fpRow', { date: when(h.t), n: Math.round(h.value) }), [
      { text: t('tools.fpKeep'), style: 'cancel' },
      {
        text: t('ai.remove'),
        style: 'destructive',
        onPress: async () => {
          if (await removeFaceVital(h.id)) {
            setRemoved((n) => n + 1);
            // The card above may be this very reading: it's no longer saved.
            setState('ready');
          } else setErr(t('tools.fpRemoveFail'));
        },
      },
    ]);
  const when = (ms: number) => new Date(ms).toLocaleString(intlLocale(lang), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  const placed = found && place === 'ok';

  // No number in a moving car: the road has a rhythm of its own.
  const shown = moving === 'car' ? null : live;

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.fpTitle')}
        </Text>
        {/* While it runs, the picture takes this room so everything fits on the screen. */}
        {state !== 'measuring' ? <Muted style={{ fontSize: 15.5 }}>{t('tools.fpIntro')}</Muted> : null}
      </FadeIn>

      {blocker ? (
        <GlassCard tint="danger" testID="facepulse-blocked">
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t(blocker === 'build' ? 'tools.fcNeedsBuild' : 'tools.fcNeedsPhone')}</Text>
        </GlassCard>
      ) : null}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
      <MovingNote moving={moving === 'phone' && live != null ? 'still' : moving} />

      {state === 'measuring' ? (
        <GlassCard tint="accent" gap={12}>
          <Text style={[Type.title3, { color: placed ? c.text : c.danger, textAlign: 'center' }]} accessibilityLiveRegion="polite" testID="facepulse-status">
            {!found ? t(seen ? 'tools.fpNoFace' : 'tools.fpLooking') : place && place !== 'ok' ? t(SAY[place]) : !seen || elapsed === 0 ? t('numbers.setting') : elapsed >= RUN_USUAL ? t('numbers.moreTime') : t('tools.fpHold', { n: String(Math.ceil(RUN_USUAL - elapsed)) })}
          </Text>
          <DistanceLine width={found && box ? box[2] : null} right={placed} />
          {/* The live picture, like a mirror, with a ring where the face goes. The camera's own 3:4 shape, so the ring lines up. */}
          <View
            accessible
            accessibilityLabel={t('tools.fcFaceSeen')}
            testID="facepulse-mirror"
            style={{ alignSelf: 'center', width: '78%', maxWidth: 300, aspectRatio: 3 / 4, borderRadius: 22, borderWidth: 3, borderColor: placed ? c.strong : c.danger, overflow: 'hidden', backgroundColor: '#000' }}>
            {FacePreview ? <FacePreview style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }} /> : null}
            {box ? (
              <View
                style={{
                  position: 'absolute',
                  // The numbers are for the picture before it's mirrored: flip them so the ring follows the face.
                  left: `${(1 - box[0] - box[2]) * 100}%`,
                  top: `${box[1] * 100}%`,
                  width: `${box[2] * 100}%`,
                  height: `${box[3] * 100}%`,
                  borderRadius: 999,
                  borderWidth: 3,
                  borderColor: placed ? c.strong : c.danger,
                }}
              />
            ) : null}
          </View>
          <Muted style={{ textAlign: 'center', fontSize: 13 }}>{t('tools.fpNotSaved')}</Muted>
          <View accessible style={{ alignItems: 'center' }}>
            <Text style={{ fontSize: shown == null ? 20 : 48, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] }}>{shown ?? (placed ? t(elapsed > 15 ? 'tools.fpFaint' : elapsed > 0 ? 'numbers.liveYet' : 'numbers.sigNone') : ' ')}</Text>
            {shown != null ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('numbers.beats')}</Text> : null}
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, (elapsed / RUN_USUAL) * 100)}%`, height: '100%', backgroundColor: c.primary }} />
          </View>
          <GlassButton testID="facepulse-stop" title={t('tools.fcStop')} variant="glass" onPress={() => finish('stopped')} />
        </GlassCard>
      ) : null}

      {state === 'done' && result ? (
        <GlassCard tint="primary" gap={8} testID="facepulse-result">
          <View accessible accessibilityLabel={t('tools.fpResultA11y', { n: result.bpm })}>
            <Text style={{ fontSize: 56, fontWeight: '800', color: c.text, textAlign: 'center' }}>{result.bpm}</Text>
            <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{t('tools.fpBpm')}</Text>
          </View>
          {q ? <Muted style={{ textAlign: 'center' }}>{t('tools.fpSignal', { q: t(q as 'tools.fpQClear') })}</Muted> : null}
          {!saved && !odd ? <Muted>{result.bpm < 60 ? t('toolsb.pulseLow') : result.bpm > 100 ? t('toolsb.pulseHigh') : t('toolsb.pulseNormal')}</Muted> : null}
          {saved != null ? <Muted>{t(saved ? 'tools.fcSaved' : 'tools.fcNotSaved')}</Muted> : null}
          {saved ? <NumberMeaning names={['Heart rate']} detail={DETAIL} refresh={saved} /> : null}
          {saved ? <HeartbeatsLine person={active} color={c.text} /> : null}
        </GlassCard>
      ) : null}
      {state === 'done' && odd && result ? <OddPulse odd={odd} onAgain={start} onKeep={() => keep(result)} /> : null}

      {state === 'failed' ? (
        <GlassCard tint="danger" gap={8} testID="facepulse-failed">
          <Text style={[Type.headline, { color: c.text }]}>{t('tools.fpFailTitle')}</Text>
          <Muted testID="facepulse-why">{t(WHY[why])}</Muted>
          <GlassButton title={t('tools.fpFinger')} variant="glass" onPress={() => router.push('/tools/pulse' as never)} />
        </GlassCard>
      ) : null}

      {state === 'ready' || state === 'failed' ? <CheckGuide pose="face" how={t('tools.fpIntro')} /> : null}
      {state !== 'measuring' ? <CheckLogButton uri={log} /> : null}
      {state !== 'measuring' ? (
        <GlassButton testID="facepulse-start" title={state === 'ready' ? t('tools.fpStart') : t('tools.fpAgain')} icon="face.smiling" size="lg" onPress={start} disabled={!!blocker} />
      ) : null}

      {history.length ? (
        <GlassCard gap={6}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.fpRecent')}
          </Text>
          {history
            .slice(-5)
            .reverse()
            .map((h) => (
              <View key={h.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <Muted style={{ flex: 1 }}>{t('tools.fpRow', { date: when(h.t), n: Math.round(h.value) })}</Muted>
                <Pressable
                  testID={`facepulse-remove-${h.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('ai.remove')}: ${t('tools.fpRow', { date: when(h.t), n: Math.round(h.value) })}`}
                  onPress={() => remove(h)}
                  style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }}>
                  <Text style={[Type.subheadline, { color: c.accent, fontWeight: '600' }]}>{t('ai.remove')}</Text>
                </Pressable>
              </View>
            ))}
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>{t('tools.fpFooter')}</Muted>
      <Muted style={{ fontSize: 12.5 }}>{t('tools.fcNotMedical')}</Muted>
    </Screen>
  );
}

/** "Too far … just right … too close": the dot follows the face, so people can see which way to move the phone. */
function DistanceLine({ width, right }: { width: number | null; right: boolean }) {
  const c = useTheme();
  const t = useT();
  const line = faceLine(width ?? 0);
  return (
    <View testID="facepulse-distance" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ gap: 4 }}>
      <View style={{ height: 22, justifyContent: 'center' }}>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: c.backgroundElement }} />
        <View style={{ position: 'absolute', left: `${line.from * 100}%`, width: `${(line.to - line.from) * 100}%`, height: 8, borderRadius: 4, backgroundColor: c.strong, opacity: right ? 1 : 0.45 }} />
        {width != null ? <View style={{ position: 'absolute', left: `${line.at * 100}%`, marginLeft: -11, width: 22, height: 22, borderRadius: 11, borderWidth: 3, borderColor: c.text, backgroundColor: right ? c.strong : c.danger }} /> : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Muted style={{ fontSize: 13 }}>{t('tools.fpFar')}</Muted>
        <Muted style={{ fontSize: 13 }}>{t('tools.fpJust')}</Muted>
        <Muted style={{ fontSize: 13 }}>{t('tools.fpNear')}</Muted>
      </View>
    </View>
  );
}
