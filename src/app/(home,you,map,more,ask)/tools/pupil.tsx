/**
 * Pupil response to light: 3 seconds dark, then 3 seconds of bright light (the screen turns white, or a
 * helper's back camera with the flashlight). How much each pupil narrows (%) and how soon it starts (ms),
 * saved as a 'Pupil response' reading (value % constriction, second value latency ms) to compare over time.
 * The math is in lib/face-math.ts; the camera and pupil sizing in modules/face-sensor.
 */
import { Camera } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { RideNote } from '@/components/moving-note';
import { NumberMeaning } from '@/components/number-meaning';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { FaceSensor, PUPIL_VITAL, faceCheckBlocker, faceHistory, pupilSeries, saveFaceVital, startFaceFrames, type LiveFrame, type SavedReading } from '@/lib/face-checks';
import { lightOnset, pupilResponse, pupilTrend, type PupilResult } from '@/lib/face-math';
import { success, tick } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';
import { usePeople } from '@/lib/people';
import { track } from '@/lib/progress';

const DARK_S = 3;
const LIGHT_S = 3;
const nowMs = () => Date.now();
/** How long to wait for a face before giving up (the 3 dark seconds start once one is seen). */
const FIND_S = 15;
type Mode = 'front' | 'back';
type Outcome = { a: PupilResult | null; b: PupilResult | null; pct: number | null; ms: number | null; trend: ReturnType<typeof pupilTrend> };

export default function Pupil() {
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const insets = useSafeAreaInsets();
  const { active } = usePeople();
  const blocker = faceCheckBlocker();
  const [mode, setMode] = useState<Mode>('front');
  const [phase, setPhase] = useState<'ready' | 'dark' | 'light' | 'done'>('ready');
  const [err, setErr] = useState('');
  const [eyesSeen, setEyesSeen] = useState(false);
  const [out, setOut] = useState<Outcome | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [history, setHistory] = useState<SavedReading[]>([]);
  const frames = useRef<LiveFrame[]>([]);
  const seenAt = useRef(0);
  const stopRef = useRef<(() => void) | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const brightness = useRef<number | null>(null);
  const flashCam = useRef<number | null>(null);

  useEffect(() => {
    faceHistory(active, PUPIL_VITAL).then(setHistory);
  }, [active, saved]);

  const lightsOff = () => {
    if (brightness.current != null) FaceSensor?.setBrightness(brightness.current).catch(() => {});
    brightness.current = null;
    try {
      FaceSensor?.torch(false);
    } catch {}
  };
  const cleanup = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    stopRef.current?.();
    stopRef.current = null;
    lightsOff();
  };
  // Unmount only: camera off, flashlight off, screen brightness back.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => cleanup, []);

  const finish = async () => {
    const all = frames.current;
    cleanup();
    // When the light came on, by the picture itself (the face gets brighter); the planned time as a fallback.
    const lum = all.filter((f) => f.found).map((f) => ({ t: f.t, lum: 0.299 * f.rgb.r + 0.587 * f.rgb.g + 0.114 * f.rgb.b }));
    const planned = flashCam.current ?? (all[0]?.t ?? 0) + DARK_S;
    const onset = lightOnset(lum, planned - 0.3);
    const at = onset ?? planned;
    const a = pupilResponse(pupilSeries(all, 0), at);
    const b = pupilResponse(pupilSeries(all, 1), at);
    const good = [a, b].filter((r): r is PupilResult => !!r && r.ok);
    const pct = good.length ? Math.round((good.reduce((s, r) => s + r.constrictionPct, 0) / good.length) * 10) / 10 : null;
    const lats = good.map((r) => r.latencyMs).filter((v): v is number => v != null);
    // Without the light seen in the picture itself, the start time isn't known well enough to give a delay.
    const ms = onset != null && lats.length ? Math.round(lats.reduce((s, v) => s + v, 0) / lats.length) : null;
    setOut({ a, b, pct, ms, trend: pct != null ? pupilTrend(pct, history.map((h) => h.value)) : null });
    setPhase('done');
    if (pct == null) return cue(t('tools.puNone'));
    success();
    track('reading');
    cue(`${t('tools.puResult', { pct })}. ${ms != null ? t('tools.puLatency', { ms }) : ''}`);
    const side = (r: PupilResult | null) => (r?.ok ? `${r.constrictionPct}%` : 'not measured');
    setSaved(
      await saveFaceVital({
        name: PUPIL_VITAL,
        value: pct,
        value2: ms,
        unit: '%',
        detail: mode === 'front' ? 'face_camera' : 'back_camera',
        context: `constriction %, latency ${ms ?? '?'} ms; ${mode === 'front' ? 'front camera and screen flash' : 'back camera and flashlight'}; left of picture ${side(a)}, right ${side(b)}`,
      }),
    );
  };

  const start = async () => {
    cleanup();
    setErr('');
    const p = await Camera.requestCameraPermissionsAsync();
    if (!p.granted) return setErr(t('tools.fcCamOff'));
    frames.current = [];
    flashCam.current = null;
    setOut(null);
    setSaved(null);
    setEyesSeen(false);
    seenAt.current = 0;
    try {
      stopRef.current = startFaceFrames(mode, true, (fs) => {
        frames.current.push(...fs);
        const last = fs.at(-1)!;
        // Held for a second, so a blink doesn't read as "can't see the eyes".
        if (last.found) seenAt.current = nowMs();
        setEyesSeen(nowMs() - seenAt.current < 1000);
      });
    } catch {
      return setErr(t('tools.fcCamFail'));
    }
    setPhase('dark');
    cue(t('tools.puReady'));
    if (mode === 'front') FaceSensor?.setBrightness(0.3).then((b) => (brightness.current = b)).catch(() => {});
    const began = nowMs();
    const wait = setInterval(() => {
      if (seenAt.current) {
        clearInterval(wait);
        run();
      } else if (nowMs() - began > FIND_S * 1000) {
        stop();
        setErr(t('tools.puNoFace'));
        cue(t('tools.puNoFace'));
      }
    }, 200);
    timers.current.push(wait);
  };

  /** A face is in the picture: 3 seconds dark, then the light. */
  const run = () => {
    timers.current.push(
      setTimeout(() => {
        // The camera's clock at the switch, from the newest frame (the picture's own brightening is used first).
        flashCam.current = frames.current.at(-1)?.t ?? null;
        setPhase('light');
        tick();
        if (mode === 'front') FaceSensor?.setBrightness(1).catch(() => {});
        else FaceSensor?.torch(true);
      }, DARK_S * 1000),
      setTimeout(finish, (DARK_S + LIGHT_S) * 1000),
    );
  };

  const stop = () => {
    cleanup();
    setPhase('ready');
  };

  const when = (ms: number) => new Date(ms).toLocaleString(intlLocale(lang), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const trend = out?.trend ?? null;
  const uneven = !!(out?.a?.ok && out?.b?.ok && Math.abs(out.a.constrictionPct - out.b.constrictionPct) >= 15);

  // Front camera: the whole screen is the light. Dark first with a dot to look at, then bright white.
  if (mode === 'front' && (phase === 'dark' || phase === 'light')) {
    const bright = phase === 'light';
    const fg = bright ? '#000000' : '#FFFFFF';
    return (
      <View testID="pupil-running" style={{ flex: 1, backgroundColor: bright ? '#FFFFFF' : '#000000', alignItems: 'center', justifyContent: 'center', paddingBottom: insets.bottom }}>
        <View accessible={false} style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: bright ? '#000000' : '#FF3B30' }} />
        <Text accessibilityLiveRegion="assertive" style={{ color: fg, fontSize: 20, fontWeight: '700', textAlign: 'center', marginTop: 28, paddingHorizontal: 24 }}>
          {eyesSeen ? t(bright ? 'tools.puFlash' : 'tools.puReady') : t('tools.puNoFace')}
        </Text>
        <Pressable
          testID="pupil-stop"
          accessibilityRole="button"
          accessibilityLabel={t('tools.fcStop')}
          onPress={stop}
          style={{ position: 'absolute', bottom: Math.max(insets.bottom, 16) + 8, minHeight: 48, minWidth: 140, borderRadius: Radius.control, borderWidth: 2, borderColor: fg, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: fg, fontSize: 18, fontWeight: '700' }}>{t('tools.fcStop')}</Text>
        </Pressable>
      </View>
    );
  }

  const modeBtn = (m: Mode, label: string) => {
    const on = mode === m;
    return (
      <Pressable
        key={m}
        testID={`pupil-mode-${m}`}
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        onPress={() => setMode(m)}
        style={{ minHeight: 48, borderRadius: Radius.control, paddingHorizontal: 14, paddingVertical: 10, justifyContent: 'center', backgroundColor: on ? c.primary : c.backgroundSelected }}>
        <Text style={{ color: on ? c.onPrimary : c.text, fontSize: 16, fontWeight: '700' }}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <Screen noTopInset>
      <RideNote />
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.puTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.puIntro')}</Muted>
      </FadeIn>

      {blocker ? (
        <GlassCard tint="danger" testID="pupil-blocked">
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t(blocker === 'build' ? 'tools.fcNeedsBuild' : 'tools.fcNeedsPhone')}</Text>
        </GlassCard>
      ) : null}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

      {phase === 'dark' || phase === 'light' ? (
        <GlassCard tint="accent" gap={10} testID="pupil-running">
          <Text accessibilityLiveRegion="polite" style={[Type.headline, { color: eyesSeen ? c.text : c.danger, textAlign: 'center' }]}>
            {eyesSeen ? t(phase === 'light' ? 'tools.puFlash' : 'tools.puReady') : t('tools.puNoFace')}
          </Text>
          <GlassButton testID="pupil-stop" title={t('tools.fcStop')} variant="glass" onPress={stop} />
        </GlassCard>
      ) : (
        <GlassCard gap={10}>
          <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
            {modeBtn('front', t('tools.puFront'))}
            {modeBtn('back', t('tools.puBack'))}
          </View>
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t(mode === 'front' ? 'tools.puHowFront' : 'tools.puHowBack')}</Text>
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '700' }}>{t('tools.puFlashWarn')}</Text>
        </GlassCard>
      )}

      {phase === 'done' && out ? (
        <GlassCard tint={out.pct != null ? 'primary' : 'danger'} gap={8} testID="pupil-result">
          {out.pct != null ? (
            <>
              <Text style={{ fontSize: 44, fontWeight: '800', color: c.text, textAlign: 'center' }}>{t('tools.puResult', { pct: out.pct })}</Text>
              {out.ms != null ? <Text style={{ color: c.text, fontSize: 16, textAlign: 'center' }}>{t('tools.puLatency', { ms: out.ms })}</Text> : null}
              <Muted>{t('tools.puEyes', { a: out.a?.ok ? out.a.constrictionPct : '—', b: out.b?.ok ? out.b.constrictionPct : '—' })}</Muted>
              {uneven ? <Text style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '700' }}>{t('tools.puUneven')}</Text> : null}
              {trend ? <Muted>{t(trend === 'same' ? 'tools.puSame' : trend === 'less' ? 'tools.puLess' : 'tools.puMore')}</Muted> : null}
              {saved != null ? <Muted>{t(saved ? 'tools.fcSaved' : 'tools.fcNotSaved')}</Muted> : null}
              {saved ? <NumberMeaning names={[PUPIL_VITAL]} refresh={saved} /> : null}
            </>
          ) : (
            <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t('tools.puNone')}</Text>
          )}
        </GlassCard>
      ) : null}

      {phase === 'ready' || phase === 'done' ? (
        <GlassButton testID="pupil-start" title={phase === 'done' ? t('tools.puAgain') : t('tools.puStart')} icon="eye" size="lg" onPress={start} disabled={!!blocker} />
      ) : null}

      {history.length ? (
        <GlassCard gap={6}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.puRecent')}
          </Text>
          {history
            .slice(-5)
            .reverse()
            .map((h) => (
              <Muted key={h.t}>{t('tools.puRow', { date: when(h.t), pct: h.value, ms: h.value2 ?? '—' })}</Muted>
            ))}
        </GlassCard>
      ) : null}
      <Muted style={{ fontSize: 12.5 }}>{t('tools.puFooter')}</Muted>
    </Screen>
  );
}
