/**
 * Yellow eyes (jaundice) and pale inner eyelid or nail beds (anemia): a rough color estimate from one photo,
 * against a white paper in the same photo. ESTIMATES ONLY, behind CAMERA_ESTIMATES (lib/camera-estimates.ts,
 * App Store guideline 1.4.1), labeled "Estimate — not reliable", always pointing to a blood test.
 * Saved as 'Eye yellowness (camera estimate)' or 'Pallor (camera estimate)' readings, which care rules,
 * trends and the AI skip (isCameraEstimate). The math is in lib/face-math.ts.
 */
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { NumberMeaning } from '@/components/number-meaning';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { CAMERA_ESTIMATES } from '@/lib/camera-estimates';
import { EYE_YELLOW_VITAL, FaceSensor, PALLOR_VITAL, faceCheckBlocker, faceHistory, saveFaceVital, type FaceRGB, type SavedReading } from '@/lib/face-checks';
import { PALLOR_FLAG, YELLOW_FLAG, pallorIndex, pinkTissue, whiteOk, yellownessIndex } from '@/lib/face-math';
import { tick } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';
import { usePeople } from '@/lib/people';
import { track } from '@/lib/progress';

type Mode = 'yellow' | 'lid' | 'nail';
const MODES: { id: Mode; title: MessageKey; sub: MessageKey; how: MessageKey }[] = [
  { id: 'yellow', title: 'tools.ecModeYellow', sub: 'tools.ecModeYellowSub', how: 'tools.ecHowYellow' },
  { id: 'lid', title: 'tools.ecModeLid', sub: 'tools.ecModeLidSub', how: 'tools.ecHowLid' },
  { id: 'nail', title: 'tools.ecModeNail', sub: 'tools.ecModeNailSub', how: 'tools.ecHowNail' },
];
const WHAT: Record<Mode, string> = { yellow: 'whites of the eyes', lid: 'inner eyelid', nail: 'nail beds' };
type Photo = { uri: string; w: number; h: number };
type Reading = { index: number; referenced: boolean; natural: boolean };

export default function EyeColor() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const blocker = faceCheckBlocker();
  const [mode, setMode] = useState<Mode>('yellow');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [history, setHistory] = useState<SavedReading[]>([]);
  const [photoW, setPhotoW] = useState(0);

  useEffect(() => {
    Promise.all([faceHistory(active, EYE_YELLOW_VITAL), faceHistory(active, PALLOR_VITAL)]).then(([a, b]) => setHistory([...a, ...b].sort((x, y) => x.t - y.t)));
  }, [active, saved]);

  const done = async (m: Mode, index: number, white: FaceRGB | undefined, natural = false) => {
    const referenced = whiteOk(white);
    setReading({ index, referenced, natural });
    track('reading');
    const flag = m === 'yellow' ? index >= YELLOW_FLAG : index >= PALLOR_FLAG;
    cue(`${t(m === 'yellow' ? 'tools.ecYellowVal' : 'tools.ecPallorVal', { n: index })}. ${t('tools.ecEstimate')}. ${t(m === 'yellow' ? (flag ? 'tools.ecYellowHigh' : 'tools.ecYellowOk') : natural ? 'tools.ecNotPink' : flag ? 'tools.ecPallorHigh' : 'tools.ecPallorOk')}`);
    setSaved(
      await saveFaceVital({
        name: m === 'yellow' ? EYE_YELLOW_VITAL : PALLOR_VITAL,
        value: index,
        unit: 'index',
        detail: 'camera_estimate',
        context: `${WHAT[m]}; camera estimate, not reliable; ${referenced ? 'white paper reference' : 'no white reference'}${natural ? '; natural color may hide the pink' : ''}`,
      }),
    );
  };

  /** Pale checks: the color at the tapped spot (or the middle) against the white paper. */
  const measureSpot = async (p: Photo, x: number, y: number, m: Mode) => {
    if (!FaceSensor) return;
    setSpot({ x, y });
    setBusy(true);
    setProblem(null);
    setReading(null);
    setSaved(null);
    try {
      const r = await FaceSensor.photoColors(p.uri, x, y, 0.035);
      if (!r) return setProblem('tools.fcBaselineFail');
      // Brown nail beds are common in darker skin: their number is shown, but never called pale.
      await done(m, pallorIndex(r.target, r.white), r.white, !pinkTissue(r.target, r.white));
    } catch {
      setProblem('tools.fcCamFail');
    } finally {
      setBusy(false);
    }
  };

  const take = async () => {
    if (!FaceSensor) return;
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return setProblem('tools.fcCamOff');
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      cameraType: mode === 'nail' ? ImagePicker.CameraType.back : ImagePicker.CameraType.front,
      quality: 0.9,
      exif: false,
    });
    const a = res.canceled ? null : res.assets[0];
    if (!a) return;
    const p = { uri: a.uri, w: a.width || 3, h: a.height || 4 };
    setPhoto(p);
    setSpot(null);
    setReading(null);
    setSaved(null);
    setProblem(null);
    // Pale checks wait for a tap: the middle of the photo is often cheek, not eyelid.
    if (mode !== 'yellow') return;
    setBusy(true);
    try {
      const f = await FaceSensor.analyzePhoto(a.uri);
      if (!f || !f.sclera) return setProblem('tools.ecNoFace');
      await done('yellow', yellownessIndex(f.sclera, f.white), f.white);
    } catch {
      setProblem('tools.ecNoFace');
    } finally {
      setBusy(false);
    }
  };

  const when = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric' });
  const flag = reading && !reading.natural ? (mode === 'yellow' ? reading.index >= YELLOW_FLAG : reading.index >= PALLOR_FLAG) : false;

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.ecTitle')}
        </Text>
        <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, backgroundColor: c.danger }}>
          <Text style={{ color: c.onDanger, fontSize: 14, fontWeight: '800' }}>{t('tools.ecEstimate')}</Text>
        </View>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.ecIntro')}</Muted>
      </FadeIn>

      {!CAMERA_ESTIMATES ? (
        <GlassCard testID="eyecolor-off">
          <Text style={{ color: c.text, fontSize: 16 }}>{t('tools.ecOff')}</Text>
        </GlassCard>
      ) : (
        <>
          {blocker ? (
            <GlassCard tint="danger" testID="eyecolor-blocked">
              <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t(blocker === 'build' ? 'tools.fcNeedsBuild' : 'tools.fcNeedsPhone')}</Text>
            </GlassCard>
          ) : null}

          <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
            {MODES.map((m) => {
              const on = m.id === mode;
              return (
                <Pressable
                  key={m.id}
                  testID={`eyecolor-mode-${m.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${t(m.title)}. ${t(m.sub)}`}
                  onPress={() => {
                    tick();
                    setMode(m.id);
                    setPhoto(null);
                    setReading(null);
                    setProblem(null);
                  }}
                  style={{ minHeight: 56, borderRadius: Radius.control, padding: 12, backgroundColor: on ? c.primary : c.backgroundSelected }}>
                  <Text style={{ color: on ? c.onPrimary : c.text, fontSize: 17, fontWeight: '700' }}>{t(m.title)}</Text>
                  <Text style={{ color: on ? c.onPrimary : c.textSecondary, fontSize: 14 }}>{t(m.sub)}</Text>
                </Pressable>
              );
            })}
          </View>

          <GlassCard gap={10}>
            <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t(MODES.find((m) => m.id === mode)!.how)}</Text>
            <GlassButton testID="eyecolor-take" title={photo ? t('tools.ecRetake') : t('tools.ecTake')} icon="camera" onPress={take} disabled={!!blocker || busy} />
          </GlassCard>

          {photo ? (
            <GlassCard gap={8}>
              <Pressable
                testID="eyecolor-photo"
                accessibilityRole="imagebutton"
                accessibilityLabel={t('tools.ecPhotoA11y')}
                disabled={mode === 'yellow' || busy}
                onPress={(e) => {
                  const { locationX, locationY } = e.nativeEvent;
                  const w = photoW || 1;
                  measureSpot(photo, Math.min(1, Math.max(0, locationX / w)), Math.min(1, Math.max(0, locationY / (w * (photo.h / photo.w)))), mode);
                }}>
                <PhotoBox photo={photo} spot={mode === 'yellow' ? null : spot} color={c.primary} onWidth={setPhotoW} />
              </Pressable>
              {mode !== 'yellow' ? (
                <>
                  <Muted>{t('tools.ecTapSpot')}</Muted>
                  <GlassButton title={t('tools.ecUseMiddle')} variant="glass" onPress={() => measureSpot(photo, 0.5, 0.5, mode)} disabled={busy} />
                </>
              ) : null}
            </GlassCard>
          ) : null}

          {busy ? <Text accessibilityLiveRegion="polite" style={{ color: c.textSecondary, fontSize: 15 }}>{t('tools.ecReading')}</Text> : null}
          {problem ? <Text style={{ color: c.danger, fontSize: 15, lineHeight: 21 }}>{t(problem)}</Text> : null}

          {reading ? (
            <GlassCard tint={flag ? 'danger' : 'primary'} gap={8} testID="eyecolor-result">
              <Text style={{ color: c.text, fontSize: 13, fontWeight: '800', textTransform: 'uppercase' }}>{t('tools.ecEstimate')}</Text>
              <Text style={[Type.title2, { color: c.text }]}>{t(mode === 'yellow' ? 'tools.ecYellowVal' : 'tools.ecPallorVal', { n: reading.index })}</Text>
              <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>
                {t(mode === 'yellow' ? (flag ? 'tools.ecYellowHigh' : 'tools.ecYellowOk') : reading.natural ? 'tools.ecNotPink' : flag ? 'tools.ecPallorHigh' : 'tools.ecPallorOk')}
              </Text>
              {!reading.referenced ? <Muted>{t('tools.ecNoWhite')}</Muted> : null}
              <Text style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '700' }}>{t(mode === 'yellow' ? 'tools.ecTestYellow' : 'tools.ecTestPale')}</Text>
              <GlassButton testID="eyecolor-labs" title={t('tools.ecLabs')} icon="drop" onPress={() => router.push('/labs' as never)} />
              {saved != null ? <Muted>{t(saved ? 'tools.fcSaved' : 'tools.fcNotSaved')}</Muted> : null}
              {saved ? <NumberMeaning names={[mode === 'yellow' ? EYE_YELLOW_VITAL : PALLOR_VITAL]} refresh={saved} /> : null}
            </GlassCard>
          ) : null}

          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('tools.ecUrgent')}</Text>

          {history.length ? (
            <GlassCard gap={6}>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {t('tools.ecRecent')}
              </Text>
              {history
                .slice(-5)
                .reverse()
                .map((h) => (
                  <Muted key={`${h.t}-${h.context}`}>{t('tools.ecRow', { date: when(h.t), n: Math.round(h.value), what: h.context.split(';')[0] })}</Muted>
                ))}
            </GlassCard>
          ) : null}
        </>
      )}
      <Muted style={{ fontSize: 12.5 }}>{t('tools.fcNotMedical')}</Muted>
    </Screen>
  );
}

/** The photo at its own shape (so a tap maps to the same spot in the picture), with the measured spot ringed. */
function PhotoBox({ photo, spot, color, onWidth }: { photo: Photo; spot: { x: number; y: number } | null; color: string; onWidth: (w: number) => void }) {
  return (
    <View
      onLayout={(e) => onWidth(e.nativeEvent.layout.width)}
      style={{ width: '100%', aspectRatio: photo.w / photo.h, borderRadius: Radius.control, overflow: 'hidden' }}>
      <Image source={{ uri: photo.uri }} style={{ width: '100%', height: '100%' }} contentFit="fill" accessible={false} />
      {spot ? (
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: 28, height: 28, marginLeft: -14, marginTop: -14, borderRadius: 14, borderWidth: 3, borderColor: color }}
        />
      ) : null}
    </View>
  );
}
