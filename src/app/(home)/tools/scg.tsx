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
import { useMoving } from '@/hooks/use-moving';
import { useTheme } from '@/hooks/use-theme';
import { announce, success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { analyzeScg, type ScgResult } from '@/lib/motion-checks-math';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { clearEnough, SHAKE_LIMIT_HELD } from '@/lib/still';

const SECONDS = 30;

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

  const start = () => {
    setRes(null);
    setRec(null);
    setWhy(null);
    setRunning(true);
    setLeft(SECONDS);
    say(t('tools.scgHold'), lang);
    const r = recordAccel(10);
    mark();
    const t0 = Date.now();
    let done = false;
    const timer = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      setLeft(Math.max(0, SECONDS - el));
      if (el >= SECONDS) finish();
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
      const shook = moved(r.samples);
      const out = analyzeScg(r.samples);
      // The heartbeat decides: some shaking only raises how clear it must be. In a car nothing counts.
      if (shook && !(out.ok && clearEnough(out.clarity ?? 0, shook))) {
        setWhy(shook);
        announce(t(shook === 'car' ? 'numbers.failCar' : 'numbers.failPhone'));
        return;
      }
      setRes(out);
      if (!out.ok || !out.bpm) {
        announce(t(out.problem === 'slow' ? 'tools.scgSlow' : out.problem === 'short' ? 'tools.scgShort' : 'tools.scgUnclear'));
        return;
      }
      success();
      say(t('tools.scgBpm', { n: out.bpm }), lang);
      const row = await saveReading(activeId(), {
        name: 'Heart rate',
        value: String(out.bpm),
        unit: 'bpm',
        context: `30-second chest motion check lying down (seismocardiography); beats looked ${out.irregular ? 'uneven' : 'steady'}`,
        tool: 'chest_motion',
      }).catch(() => undefined);
      setRec(row === undefined ? 'failed' : row ? 'saved' : null);
    };
  };

  const cancel = () => {
    stopRef.current?.();
    stopRef.current = null;
    Speech.stop();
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
          <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{t('tools.scgHold')}</Text>
          <BigNumber n={left} label={t('tools.mcSecondsLeft', { n: left })} />
          <Button title={t('tools.mcStop')} variant="ghost" onPress={cancel} testID="scg-stop" />
        </GlassCard>
      ) : (
        <GlassCard gap={8}>
          <Muted>{t('tools.scgHow')}</Muted>
          {avail === false ? null : <Button title={res ? t('tools.mcAgain') : t('tools.scgStart')} variant={res?.ok ? 'ghost' : 'primary'} onPress={start} testID="scg-start" />}
        </GlassCard>
      )}

      {problemKey ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }} testID="scg-problem">
          {t(problemKey)}
        </Text>
      ) : null}

      {res?.ok && res.bpm ? (
        <GlassCard tint={res.irregular ? 'danger' : 'primary'} gap={10} testID="scg-result">
          <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
            {t('tools.scgBpm', { n: res.bpm })}
          </Text>
          <Text accessibilityRole={res.irregular ? 'alert' : undefined} style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>
            {res.irregular ? t('tools.scgIrregular') : t('tools.scgRegular')}
          </Text>
          <SavedToRecord state={rec} about={['Heart rate']} testID="scg-saved" />
        </GlassCard>
      ) : null}

      <Muted style={{ fontSize: 12.5 }}>{t('tools.mcNote')}</Muted>
      <NextSteps id="scg" />
    </Screen>
  );
}
