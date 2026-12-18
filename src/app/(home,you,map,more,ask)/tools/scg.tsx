import { router } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { BigNumber, recordAccel, say, useAccelAvailable } from '@/components/motion-check-ui';
import { MovingNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useT } from '@/i18n';
import { CheckGuide } from '@/components/check-guide';
import { OddPulse, useOddPulse } from '@/components/odd-pulse';
import { RecentPulse } from '@/components/recent-checks';
import { useMoving } from '@/hooks/use-moving';
import { useTheme } from '@/hooks/use-theme';
import { success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { analyzeScg, type ScgResult } from '@/lib/motion-checks-math';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { cue } from '@/lib/voice-cues';
import { clearEnough, SHAKE_LIMIT_HELD } from '@/lib/still';

const DETAIL = 'chest_motion';
const SECONDS = 30;
/** Time to put the phone down before the count starts, and when the phone says how long is left. */
const READY = 8;
const SAY_AT = [20, 10];
/** How long a short line takes to say, in ms: the speaker shakes the sensor, so those moments are left out. */
const TALK_MS = 2500;

/** Heartbeat vibrations (seismocardiography): lying down, phone flat on the chest for 30 seconds → heart rate and how steady the beats are. */
export default function Scg() {
  // Nobody touches the screen during this check: without this the phone locks after 30 seconds and it stops.
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const avail = useAccelAvailable();
  const [running, setRunning] = useState(false);
  const [left, setLeft] = useState(SECONDS);
  const [ready, setReady] = useState<number | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const [res, setRes] = useState<ScgResult | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
  const [why, setWhy] = useState<'phone' | 'car' | null>(null);
  // This check reads the motion sensor itself, so only riding in a car is watched here; shaking is judged from its own samples.
  const { moving, mark, moved } = useMoving({ shake: false, limit: SHAKE_LIMIT_HELD });
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      stopRef.current?.();
      Speech.stop();
    },
    [],
  );

  const [odd, setOdd] = useState<ScgResult | null>(null);
  const far = useOddPulse(activeId());

  const keep = async (out: ScgResult) => {
    setOdd(null);
    const row = await saveReading(activeId(), {
      name: 'Heart rate',
      value: String(out.bpm),
      unit: 'bpm',
      context: `30-second chest motion check lying down (seismocardiography); beats looked ${out.irregular ? 'uneven' : 'steady'}`,
      tool: DETAIL,
    }).catch(() => undefined);
    setRec(row === undefined ? 'failed' : row ? 'saved' : null);
    cue(t(row ? 'toolsb.recSaved' : 'toolsb.recFailed'));
  };

  const measure = () => {
    const r = recordAccel(10);
    mark();
    const t0 = Date.now();
    let done = false;
    const spoke: [number, number][] = [];
    const talks = [...SAY_AT];
    let looked = 12;
    const timer = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      setLeft(Math.max(0, SECONDS - el));
      if (el >= SECONDS) return finish();
      if (talks.length && SECONDS - el <= talks[0]) {
        const at = r.samples.at(-1)?.t;
        if (at != null) spoke.push([at, at + TALK_MS]);
        say(t('tools.scgLeftSay', { n: talks.shift()! }), lang);
      }
      // The number so far, every 3 seconds once there is enough to go on.
      if (el >= looked + 3) {
        looked = el;
        const now = analyzeScg(r.samples, spoke);
        if (now.ok && now.bpm) setLive(now.bpm);
      }
    }, 250);
    const stop = () => {
      clearInterval(timer);
      r.stop();
    };
    stopRef.current = stop;
    const finish = async () => {
      if (done) return;
      done = true;
      stop();
      stopRef.current = null;
      setRunning(false);
      const shook = moved(r.samples.filter((s) => !spoke.some(([a, b]) => s.t >= a && s.t <= b)));
      const out = analyzeScg(r.samples, spoke);
      // The heartbeat decides: some shaking only raises how clear it must be. In a car nothing counts.
      if (shook && !(out.ok && clearEnough(out.clarity ?? 0, shook))) {
        setWhy(shook);
        say(`${t('tools.scgFailSay')} ${t(shook === 'car' ? 'numbers.failCar' : 'numbers.failPhone')}`, lang);
        return;
      }
      setRes(out);
      if (!out.ok || !out.bpm) {
        // Out loud: the phone is lying on the chest, where nobody can read it.
        say(`${t('tools.scgFailSay')} ${t(out.problem === 'slow' ? 'tools.scgSlow' : out.problem === 'short' ? 'tools.scgShort' : 'tools.scgUnclear')}`, lang);
        return;
      }
      success();
      const strange = await far.check(out.bpm);
      if (strange) {
        setOdd(out);
        say(t('numbers.oddSay', { n: strange.bpm, usual: strange.usual }), lang);
        return;
      }
      say(`${t('tools.scgDoneSay', { n: out.bpm })}${out.irregular ? ` ${t('tools.scgIrregular')}` : ''}`, lang);
      await keep(out);
    };
  };
  const start = () => {
    setOdd(null);
    setRes(null);
    setRec(null);
    setWhy(null);
    setRunning(true);
    setLeft(SECONDS);
    setLive(null);
    // First time to put the phone down, then the count.
    say(t('tools.scgReadySay'), lang);
    setReady(READY);
    const from = Date.now();
    let told = false;
    const wait = setInterval(() => {
      const s = READY - (Date.now() - from) / 1000;
      setReady(Math.max(0, Math.ceil(s)));
      if (s <= 3 && !told) {
        told = true;
        say(t('tools.scgNowSay'), lang);
      }
      if (s > 0) return;
      clearInterval(wait);
      setReady(null);
      measure();
    }, 200);
    stopRef.current = () => clearInterval(wait);
  };

  const cancel = () => {
    stopRef.current?.();
    stopRef.current = null;
    Speech.stop();
    setReady(null);
    setRunning(false);
  };

  const problemKey = res && !res.ok ? (res.problem === 'slow' ? 'tools.scgSlow' : res.problem === 'short' ? 'tools.scgShort' : 'tools.scgUnclear') : null;

  return (
    <Screen noTopInset>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.n_scg')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.scgSub')}</Muted>
      </View>

      {avail === false ? (
        <GlassCard tint="danger">
          <Text style={[Type.headline, { color: c.text }]}>{t('tools.scgNoSensor')}</Text>
        </GlassCard>
      ) : null}

      <MovingNote moving={moving} />
      {why ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }} testID="scg-moved">
          {t(why === 'car' ? 'numbers.failCar' : 'numbers.failPhone')}
        </Text>
      ) : null}

      {running ? (
        <GlassCard tint="primary" gap={10} testID="scg-running">
          <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{t(ready != null ? 'tools.scgReady' : 'tools.scgHold')}</Text>
          <BigNumber n={ready ?? left} label={t('tools.mcSecondsLeft', { n: ready ?? left })} />
          {ready == null ? (
            <>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
                <View style={{ width: `${((SECONDS - left) / SECONDS) * 100}%`, height: '100%', backgroundColor: c.primary }} />
              </View>
              <Text testID="scg-live" style={{ color: c.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>
                {live != null ? t('tools.scgSoFar', { n: live }) : t('tools.scgListen')}
              </Text>
            </>
          ) : null}
          <Button title={t('tools.mcStop')} variant="ghost" onPress={cancel} testID="scg-stop" />
        </GlassCard>
      ) : (
        <GlassCard gap={8}>
          {res ? null : <CheckGuide pose="chest" how={t('tools.scgHow')} />}
          <Muted>{t('tools.scgHow')}</Muted>
          {/* Owner: "what if a woman is chesty?" Soft tissue softens the tiny movement; bone carries it. */}
          <Muted testID="scg-chest-tip">{t('tools.scgChestTip')}</Muted>
          {avail === false ? null : <Button title={res ? t('tools.mcAgain') : t('tools.scgStart')} variant={res?.ok ? 'ghost' : 'primary'} onPress={start} testID="scg-start" />}
        </GlassCard>
      )}

      {problemKey ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }} testID="scg-problem">
          {t(problemKey)}
        </Text>
      ) : null}
      {problemKey || avail === false ? (
        <GlassCard gap={8} testID="scg-other-ways">
          <Muted>{t('tools.scgOtherWays')}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button title={t('tools.scgUseFinger')} variant="ghost" onPress={() => router.push('/tools/pulse' as never)} testID="scg-to-finger" />
            <Button title={t('tools.scgUseFace')} variant="ghost" onPress={() => router.push('/tools/face-pulse' as never)} testID="scg-to-face" />
          </View>
        </GlassCard>
      ) : null}

      {res?.ok && res.bpm ? (
        <GlassCard tint={res.irregular ? 'danger' : 'primary'} gap={10} testID="scg-result">
          <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
            {t('tools.scgBpm', { n: res.bpm })}
          </Text>
          <Text accessibilityRole={res.irregular ? 'alert' : undefined} style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>
            {res.irregular ? t('tools.scgIrregular') : t('tools.scgRegular')}
          </Text>
          <SavedToRecord state={rec} about={['Heart rate']} detail={DETAIL} testID="scg-saved" />
        </GlassCard>
      ) : null}
      {odd && far.odd ? <OddPulse odd={far.odd} onAgain={start} onKeep={() => keep(odd)} /> : null}
      {running ? null : <RecentPulse person={activeId()} detail={DETAIL} title={t('numbers.lastOnes')} refresh={rec} />}

      <Muted style={{ fontSize: 12.5 }}>{t('tools.mcNote')}</Muted>
      <NextSteps id="scg" />
    </Screen>
  );
}
