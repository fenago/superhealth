/**
 * NEEDS CLINICIAN REVIEW before launch.
 *
 * Stroke check (FAST): Face, Arms, Speech, Time. A big "Call 911" button is always on screen.
 * Any positive sign → "Call 911 now" (lib/fast.ts). It never says "you are fine".
 * Reached from triage, the emergency card, and Home's "Emergency?" sheet (2 taps).
 */
import { Image } from 'expo-image';
import { intlLocale, sttLocale, ttsLocale } from '@/lib/languages';
import * as ImagePicker from 'expo-image-picker';
import { Accelerometer } from 'expo-sensors';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassCard } from '@/components/glass';
import { Button, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useT, type MessageKey } from '@/i18n';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI, useAI, usingCloud } from '@/lib/ai';
import { cloudAllows } from '@/lib/consent';
import { strokeCheckRecord } from '@/lib/care-rows';
import { dbAvailable } from '@/lib/db';
import { armDrift, DRIFT_DEG, fastDecision, sinceText, SPEECH_MIN, speechMatch, type ArmResult, type YesNo } from '@/lib/fast';
import { FACE_SYMMETRY_VITAL, FaceSensor, faceHistory, photoMarks, saveFaceVital } from '@/lib/face-checks';
import { droopVerdict, faceSymmetry, parseBaseline, symmetryContext } from '@/lib/face-math';
import { announce, press, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { activeId } from '@/lib/people';
import AsyncStorage from '@/lib/store';
import type { Sample } from '@/lib/tremor';
import { useDictation } from '@/lib/voice';

const ARM_SECONDS = 10;
// Live screen state only (reused for 24 hours); the check itself goes to the record (saveStrokeCheck).
const LW_KEY = 'hsl-fast-last-well';
/** Record text is English, like the rest of the record. */
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dial911 = () => {
  press();
  Linking.openURL('tel:911').catch(() => {});
};

/**
 * The check goes into the selected person's record once (graph-coverage.md G16): calling 911 is an ER event
 * (contact_events kind er), a check without a call is a loose fact. Nothing is logged or put in a URL.
 */
function saveStrokeCheck(i: Parameters<typeof strokeCheckRecord>[0]) {
  const r = strokeCheckRecord(i);
  if (!r || !dbAvailable) return;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const repo = require('@/lib/repo') as typeof import('@/lib/repo');
  const pid = activeId();
  (r.table === 'contact_events' ? repo.contactEvents.add(pid, r.row) : repo.looseFacts.add(pid, r.row)).catch(() => {});
}

const FACE_PROMPT = `Look at this photo of a person smiling. Is one side of the mouth or face clearly lower than the other (a droop)?
Answer ONLY with JSON: {"droop":"yes"} or {"droop":"no"} or {"droop":"unsure"}. If the face is not clear, answer unsure. Do not explain.`;

function YesNoRow({ q, value, onChange, testID }: { q: string; value: YesNo; onChange: (v: YesNo) => void; testID: string }) {
  const c = useTheme();
  const t = useT();
  const btn = (v: 'yes' | 'no') => {
    const on = value === v;
    return (
      <Pressable
        testID={`${testID}-${v}`}
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        accessibilityLabel={t('fast.answerA11y', { q, a: t(v === 'yes' ? 'fast.yes' : 'fast.no') })}
        onPress={() => {
          tick();
          onChange(on ? null : v);
        }}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: 52,
          borderRadius: Radius.control,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: on ? (v === 'yes' ? c.danger : c.text) : c.backgroundSelected,
          opacity: pressed ? 0.85 : 1,
        })}>
        <Text style={{ fontSize: 18, fontWeight: '800', color: on ? (v === 'yes' ? c.onDanger : c.background) : c.text }}>{t(v === 'yes' ? 'fast.yes' : 'fast.no')}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={q}>
      <Text style={{ color: c.text, fontSize: 17, fontWeight: '700', lineHeight: 23 }}>{q}</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {btn('yes')}
        {btn('no')}
      </View>
    </View>
  );
}

export default function FastCheck() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const ai = useAI();
  const insets = useSafeAreaInsets();

  const [lastWell, setLastWell] = useState<number | null>(null);
  // "Not sure / woke up like this": no time to show, only what to tell the paramedics.
  const [unknownTime, setUnknownTime] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [face, setFace] = useState<YesNo>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [faceAuto, setFaceAuto] = useState<'droop' | 'even' | 'unsure' | null>(null);
  const [faceBusy, setFaceBusy] = useState(false);
  const [camOff, setCamOff] = useState(false);
  // The phone's own face landmarks (modules/face-sensor): symmetry now, and the person's saved normal face.
  const [sym, setSym] = useState<{ score: number | null; verdict: 'droop' | 'even' | 'unsure'; turned: boolean; noFace: boolean } | null>(null);
  const [baseline, setBaseline] = useState<{ marks: { mouth: number; eye: number }; score: number; t: number } | null>(null);
  const [baseMsg, setBaseMsg] = useState<string | null>(null);
  useEffect(() => {
    faceHistory(activeId(), FACE_SYMMETRY_VITAL).then((rows) => {
      const last = [...rows].reverse().find((r) => parseBaseline(r.context));
      if (last) setBaseline({ marks: parseBaseline(last.context)!, score: last.value, t: last.t });
    });
  }, []);
  const saveNormalFace = async () => {
    if (!FaceSensor) return;
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return setBaseMsg(t('tools.fcCamOff'));
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], cameraType: ImagePicker.CameraType.front, quality: 0.6, exif: false });
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    try {
      const f = await FaceSensor.analyzePhoto(a.uri);
      const s = f ? faceSymmetry(photoMarks(f)) : null;
      if (!s || s.turned) throw new Error('no face');
      await saveFaceVital({ name: FACE_SYMMETRY_VITAL, value: s.score, unit: 'score', detail: 'face_camera', context: symmetryContext(s, true) });
      setBaseline({ marks: { mouth: s.mouth, eye: s.eye }, score: s.score, t: Date.now() });
      const msg = t('tools.fcBaselineSaved', { score: s.score });
      setBaseMsg(msg);
      announce(msg);
    } catch {
      setBaseMsg(t('tools.fcBaselineFail'));
      announce(t('tools.fcBaselineFail'));
    }
  };
  const [arm, setArm] = useState<YesNo>(null);
  const [armL, setArmL] = useState<ArmResult | null>(null);
  const [armR, setArmR] = useState<ArmResult | null>(null);
  const [armRunning, setArmRunning] = useState<'left' | 'right' | null>(null);
  const [armLeft, setArmLeftSecs] = useState(ARM_SECONDS);
  const [accel, setAccel] = useState<boolean | null>(null);
  const [speech, setSpeech] = useState<YesNo>(null);
  const [heard, setHeard] = useState('');
  const stopArm = useRef<(() => void) | null>(null);

  const sentence = t('fast.sentence');
  const dict = useDictation((text) => setHeard(text), lang);
  // The button works in every language, but words are only scored where the phone can listen in the language of the
  // sentence. Creole heard as French never matches, which would read as slurred speech in a healthy person.
  const canHear = sttLocale(lang).split('-')[0].replace('fil', 'tl') === lang.split('-')[0];
  const score = heard && canHear ? speechMatch(sentence, heard) : null;
  const decision = fastDecision({ face, faceAuto, armLeft: armL, armRight: armR, arm, speech, speechScore: score });

  // What the check found, for the record (saved once: at the 911 call, or when leaving the screen).
  const check = useRef({ signs: [] as string[], answered: false, lastWell: null as number | null });
  const saved = useRef(false);
  const answered = [face, faceAuto, arm, armL, armR, speech].some((x) => x != null) || !!heard;
  useEffect(() => {
    check.current = { signs: decision.signs, answered, lastWell };
  }, [decision.signs, answered, lastWell]);
  const call911 = () => {
    dial911();
    if (saved.current) return;
    saved.current = true;
    saveStrokeCheck({ ...check.current, called911: true, now: Date.now(), clock });
  };
  useEffect(() => {
    const ref = check;
    const done = saved;
    return () => {
      if (!done.current) saveStrokeCheck({ ...ref.current, called911: false, now: Date.now(), clock });
    };
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(LW_KEY).then((v) => {
      const n = Number(v);
      // Only reuse a time from the last 24 hours.
      if (n && Date.now() - n < 86_400_000) setLastWell(n);
    });
    (Platform.OS === 'web' ? Promise.resolve(false) : Accelerometer.isAvailableAsync()).then(setAccel).catch(() => setAccel(false));
    const i = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(i);
      stopArm.current?.();
      Speech.stop();
    };
  }, []);

  // Say it out loud for screen reader users the moment a sign is found.
  const called = useRef(false);
  useEffect(() => {
    if (decision.call911 && !called.current) {
      called.current = true;
      announce(t('fast.callNow'));
    }
    if (!decision.call911) called.current = false;
  }, [decision.call911, t]);

  const setLW = (ms: number) => {
    setUnknownTime(false);
    const v = Math.min(Date.now(), ms);
    setLastWell(v);
    setNow(Date.now());
    AsyncStorage.setItem(LW_KEY, String(v)).catch(() => {});
  };

  const takePhoto = async () => {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    setCamOff(!p.granted);
    if (!p.granted) return announce(t('tools.fcCamOff'));
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], cameraType: ImagePicker.CameraType.front, quality: 0.5, base64: true, exif: false });
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    setPhoto(a.uri);
    setFaceAuto(null);
    setSym(null);
    // First the face landmarks on the phone (mouth corners and eyes, against the saved normal face).
    if (FaceSensor) {
      setFaceBusy(true);
      try {
        const f = await FaceSensor.analyzePhoto(a.uri);
        const s = f ? faceSymmetry(photoMarks(f)) : null;
        if (s) {
          const v = droopVerdict(s, baseline?.marks);
          // Head turned: the score is shown and saved with that note, and never reads as "even" (droopVerdict says unsure).
          setSym({ score: s.score, verdict: v.verdict, turned: s.turned, noFace: false });
          setFaceAuto(v.verdict);
          saveFaceVital({ name: FACE_SYMMETRY_VITAL, value: s.score, unit: 'score', detail: 'face_camera', context: `${symmetryContext(s, false)}${s.turned ? '; head turned, less sure' : ''}` });
          return;
        }
        setSym({ score: null, verdict: 'unsure', turned: false, noFace: true });
      } catch {
        // Fall through to the AI read below.
      } finally {
        setFaceBusy(false);
      }
    }
    // A rough symmetry read, only on the phone's own AI or with the person's yes to sending health details.
    const canAI = (ai.status === 'ready' && !usingCloud(ai)) || (usingCloud(ai) && cloudAllows('health'));
    if (!canAI) return setFaceAuto('unsure');
    setFaceBusy(true);
    try {
      const out = await runAI([{ type: 'image', path: a.uri, base64: a.base64 ?? undefined }, { type: 'text', text: FACE_PROMPT }], undefined, undefined, undefined, { photos: 'scene' });
      const j = parseJSON<{ droop?: string }>(out);
      setFaceAuto(j?.droop === 'yes' ? 'droop' : j?.droop === 'no' ? 'even' : 'unsure');
    } catch {
      setFaceAuto('unsure');
    } finally {
      setFaceBusy(false);
    }
  };

  const runArm = (side: 'left' | 'right') => {
    const xs: Sample[] = [];
    Accelerometer.setUpdateInterval(20);
    const sub = Accelerometer.addListener((m) => xs.push({ t: Date.now(), x: m.x, y: m.y, z: m.z }));
    setArmRunning(side);
    setArmLeftSecs(ARM_SECONDS);
    Speech.speak(t('fast.closeEyes'), { language: ttsLocale(lang) });
    const t0 = Date.now();
    const timer = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      setArmLeftSecs(Math.max(0, ARM_SECONDS - el));
      if (el >= ARM_SECONDS) done();
    }, 250);
    let finished = false;
    const stop = () => {
      clearInterval(timer);
      sub.remove();
    };
    stopArm.current = stop;
    const done = () => {
      if (finished) return;
      finished = true;
      stop();
      stopArm.current = null;
      setArmRunning(null);
      Speech.speak(t('fast.openEyes'), { language: ttsLocale(lang) });
      const r = armDrift(xs);
      (side === 'left' ? setArmL : setArmR)(r);
      const sideName = t(side === 'left' ? 'fast.left' : 'fast.right');
      announce(r.ok ? t(r.driftDeg >= DRIFT_DEG ? 'fast.armDrift' : 'fast.armSteady', { side: sideName, deg: Math.round(r.driftDeg) }) : t('fast.armNoSensor'));
    };
  };

  const since = lastWell ? sinceText(lastWell, now) : null;
  const sinceWords = since ? (since.hours ? t('fast.sinceHM', { h: since.hours, m: since.mins }) : t('fast.sinceM', { m: since.minutes })) : '';
  const lwClock = lastWell ? new Date(lastWell).toLocaleTimeString(intlLocale(lang), { hour: 'numeric', minute: '2-digit' }) : '';
  const armLine = (side: 'left' | 'right', r: ArmResult | null) =>
    r ? (
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
        {r.ok ? t(r.driftDeg >= DRIFT_DEG ? 'fast.armDrift' : 'fast.armSteady', { side: t(side === 'left' ? 'fast.left' : 'fast.right'), deg: Math.round(r.driftDeg) }) : t('fast.armNoSensor')}
      </Text>
    ) : null;

  return (
    <View style={{ flex: 1 }}>
      <Screen noTopInset>
        <View style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
            {t('fast.title')}
          </Text>
          <Muted style={{ fontSize: 15.5 }}>{t('fast.sub')}</Muted>
        </View>

        {/* Result, at the top so it's seen first. */}
        {decision.call911 ? (
          <GlassCard tint="danger" gap={10} testID="fast-call-now">
            <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
              {t('fast.callNow')}
            </Text>
            <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>
              {t('fast.callNowSub', { signs: decision.signs.map((s) => t(`fast.sign_${s}` as MessageKey)).join(', ') })}
            </Text>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t('fast.noteTime')}</Text>
          </GlassCard>
        ) : null}

        {/* T first: the time matters most to the paramedics, and it's easy to forget later. */}
        <GlassCard gap={10} testID="fast-time">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('fast.timeH')}
          </Text>
          <Text style={{ color: c.text, fontSize: 16 }}>{t('fast.timeQ')}</Text>
          {lastWell ? (
            <View accessible accessibilityLabel={t('fast.lastWellA11y', { time: lwClock, since: sinceWords })} style={{ alignItems: 'center', gap: 2, paddingVertical: 6 }}>
              <Text style={{ color: c.textSecondary, fontSize: 15, fontWeight: '600' }}>{t('fast.lastWell')}</Text>
              <Text adjustsFontSizeToFit numberOfLines={1} style={{ color: c.text, fontSize: 56, fontWeight: '800' }}>
                {lwClock}
              </Text>
              <Text style={{ color: c.text, fontSize: 20, fontWeight: '700' }}>{sinceWords}</Text>
              <Muted>{t('fast.paramedics')}</Muted>
            </View>
          ) : null}
          {unknownTime ? (
            <Text accessibilityLiveRegion="polite" testID="fast-time-unknown-note" style={{ color: c.text, fontSize: 17, fontWeight: '700', lineHeight: 24 }}>
              {t('fast.unknownNote')}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button title={t('fast.setNow')} variant={lastWell || unknownTime ? 'ghost' : 'primary'} onPress={() => setLW(Date.now())} testID="fast-time-now" style={{ flexGrow: 1 }} />
            <Button
              title={t('fast.unknownTime')}
              variant={lastWell || unknownTime ? 'ghost' : 'primary'}
              onPress={() => {
                setUnknownTime(true);
                setLastWell(null);
                AsyncStorage.removeItem(LW_KEY).catch(() => {});
                announce(t('fast.unknownNote'));
              }}
              testID="fast-time-unknown"
              style={{ flexGrow: 1 }}
            />
            {lastWell ? (
              <>
                <Button title={t('fast.minus')} variant="ghost" onPress={() => setLW(lastWell - 15 * 60_000)} testID="fast-time-minus" style={{ flexGrow: 1 }} />
                <Button title={t('fast.plus')} variant="ghost" onPress={() => setLW(lastWell + 15 * 60_000)} testID="fast-time-plus" style={{ flexGrow: 1 }} />
              </>
            ) : null}
          </View>
        </GlassCard>

        <GlassCard gap={10} testID="fast-face">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('fast.faceH')}
          </Text>
          <Muted>{t('fast.faceHow')}</Muted>
          {Platform.OS !== 'web' ? <Button title={photo ? t('fast.retake') : t('fast.takePhoto')} variant="ghost" onPress={takePhoto} testID="fast-photo" /> : null}
          {camOff ? <Muted style={{ color: c.danger }}>{t('tools.fcCamOff')}</Muted> : null}
          {photo ? <Image source={{ uri: photo }} accessibilityLabel={t('fast.photoA11y')} style={{ width: '100%', aspectRatio: 1, borderRadius: Radius.control }} contentFit="cover" /> : null}
          {faceBusy ? <Muted>{t('fast.checking')}</Muted> : null}
          {sym && !sym.noFace ? (
            <View accessibilityLiveRegion="polite" testID="fast-face-sym" style={{ gap: 4 }}>
              <Text style={{ color: c.text, fontSize: sym.verdict === 'droop' ? 18 : 15, lineHeight: sym.verdict === 'droop' ? 24 : 21, fontWeight: sym.verdict === 'droop' ? '800' : '400' }}>
                {t(sym.verdict === 'droop' ? 'tools.fcFastDroop' : sym.verdict === 'even' ? 'tools.fcFastEven' : sym.turned ? 'tools.fcFastTurned' : 'tools.fcFastUnsure')}
              </Text>
              {sym.score != null ? <Muted>{baseline ? t('tools.fcFastScoreBase', { score: sym.score, base: Math.round(baseline.score) }) : t('tools.fcFastScore', { score: sym.score })}</Muted> : null}
            </View>
          ) : (
            <>
              {sym?.noFace ? <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('tools.fcFastNoFace')}</Text> : null}
              {faceAuto ? (
                <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: faceAuto === 'droop' ? '700' : '400' }}>
                  {t(faceAuto === 'droop' ? 'fast.faceAutoDroop' : faceAuto === 'even' ? 'fast.faceAutoEven' : 'fast.faceAutoNone')}
                </Text>
              ) : null}
            </>
          )}
          <YesNoRow q={t('fast.faceQ')} value={face} onChange={setFace} testID="fast-face-q" />
          <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20, fontWeight: '600' }}>{t('tools.fcFastMiss')}</Text>
          {FaceSensor && Platform.OS !== 'web' ? (
            <View style={{ gap: 6 }}>
              <Muted>{baseline ? t('tools.fcBaselineHave', { date: new Date(baseline.t).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric', year: 'numeric' }) }) : t('tools.fcBaselineHow')}</Muted>
              <Button title={t('tools.fcBaselineBtn')} variant="ghost" onPress={saveNormalFace} testID="fast-baseline" />
              {baseMsg ? <Muted>{baseMsg}</Muted> : null}
            </View>
          ) : null}
        </GlassCard>

        <GlassCard gap={10} testID="fast-arms">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('fast.armsH')}
          </Text>
          <Muted>{t('fast.armsHow')}</Muted>
          {armRunning ? (
            <Text accessibilityRole="timer" accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 28, fontWeight: '800', textAlign: 'center' }}>
              {t('fast.armHold', { n: armLeft })}
            </Text>
          ) : accel ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button title={t('fast.armLeft')} variant="ghost" onPress={() => runArm('left')} testID="fast-arm-left" style={{ flex: 1 }} />
              <Button title={t('fast.armRight')} variant="ghost" onPress={() => runArm('right')} testID="fast-arm-right" style={{ flex: 1 }} />
            </View>
          ) : accel === false ? (
            <Muted>{t('fast.armNoSensor')}</Muted>
          ) : null}
          {armLine('left', armL)}
          {armLine('right', armR)}
          <YesNoRow q={t('fast.armQ')} value={arm} onChange={setArm} testID="fast-arm-q" />
        </GlassCard>

        <GlassCard gap={10} testID="fast-speech">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('fast.speechH')}
          </Text>
          <Muted>{t('fast.speechHow')}</Muted>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '700', lineHeight: 28 }}>“{sentence}”</Text>
          {dict.available ? (
            <Button title={dict.listening ? t('fast.stopListening') : t('fast.speak')} variant="ghost" onPress={() => (dict.listening ? dict.stop() : (setHeard(''), dict.start()))} testID="fast-speak" />
          ) : (
            <Muted>{t('fast.speechUnavailable')}</Muted>
          )}
          {dict.error && !heard ? <Muted>{t('fast.speechUnavailable')}</Muted> : null}
          {dict.listening ? <Muted>{dict.partial || t('fast.listening')}</Muted> : null}
          {heard ? (
            <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
              {t('fast.heard', { text: heard })} {score == null ? t('fast.speechOwnEars') : score < SPEECH_MIN ? t('fast.speechMismatch') : t('fast.speechOk')}
            </Text>
          ) : null}
          <YesNoRow q={t('fast.speechQ')} value={speech} onChange={setSpeech} testID="fast-speech-q" />
        </GlassCard>

        {!decision.call911 ? (
          <GlassCard gap={8} testID="fast-result">
            <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
              {t('fast.resultH')}
            </Text>
            <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{face && arm && speech ? t('fast.noSigns') : t('fast.answerAll')}</Text>
          </GlassCard>
        ) : null}

        <Muted>{t('fast.other')}</Muted>
        <Muted style={{ fontSize: 12.5 }}>{t('fast.helper')}</Muted>
        <View style={{ height: 90 }} />
      </Screen>

      {/* Always on screen, over everything. */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: Math.max(insets.bottom, 12) }}>
        <Pressable
          testID="fast-911"
          accessibilityRole="button"
          accessibilityLabel={t('fast.call911')}
          accessibilityHint={t('fast.call911Hint')}
          onPress={call911}
          style={({ pressed }) => ({ minHeight: 64, borderRadius: Radius.control, backgroundColor: c.danger, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
          <Text style={{ color: c.onDanger, fontSize: 22, fontWeight: '900' }}>{t('fast.call911')}</Text>
        </Pressable>
      </View>
    </View>
  );
}
