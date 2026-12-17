import { useKeepAwake } from 'expo-keep-awake';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { NextSteps } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { BigNumber, BigTap, Fixer, recordAccel, say, useAccelAvailable, useAgeSex } from '@/components/motion-check-ui';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useT } from '@/i18n';
import { useTheme } from '@/hooks/use-theme';
import { success } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { useLang } from '@/lib/i18n';
import { chairStandNorm, chairStandVerdict, countChairStands } from '@/lib/motion-checks-math';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';

const SECONDS = 30;

/** 30-second chair stand (CDC STEADI): phone held to the chest counts full stands, or a helper counts by hand. */
export default function SitStand() {
  // Nobody touches the screen during this check: without this the phone locks after 30 seconds and it stops.
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const avail = useAccelAvailable();
  const { age, sex } = useAgeSex();
  const [manual, setManual] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'count' | 'run' | 'done'>('idle');
  const [left, setLeft] = useState(3);
  const [taps, setTaps] = useState(0);
  const [stands, setStands] = useState(0);
  const [still, setStill] = useState(false);
  const [rec, setRec] = useState<RecordState>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const tapsRef = useRef(0);
  const useHand = manual || avail === false;

  useEffect(
    () => () => {
      stopRef.current?.();
      Speech.stop();
    },
    [],
  );

  const start = () => {
    setRec(null);
    setStill(false);
    setTaps(0);
    tapsRef.current = 0;
    setPhase('count');
    setLeft(3);
    say(t('tools.mcReady'), lang);
    let n = 3;
    const cd = setInterval(() => {
      n -= 1;
      if (n > 0) {
        setLeft(n);
        say(String(n), lang);
        return;
      }
      clearInterval(cd);
      go();
    }, 1000);
    stopRef.current = () => clearInterval(cd);
  };

  const go = () => {
    say(t('tools.mcGo'), lang);
    setPhase('run');
    setLeft(SECONDS);
    const r = useHand ? null : recordAccel(10);
    const t0 = Date.now();
    let told = false;
    const timer = setInterval(() => {
      const l = Math.max(0, SECONDS - Math.floor((Date.now() - t0) / 1000));
      setLeft(l);
      if (l === 10 && !told) {
        told = true;
        cue(t('tools.mcSecondsLeft', { n: 10 }));
      }
      if (l <= 0) finish();
    }, 250);
    let done = false;
    const stop = () => {
      clearInterval(timer);
      r?.stop();
    };
    stopRef.current = stop;
    const finish = () => {
      if (done) return;
      done = true;
      stop();
      stopRef.current = null;
      say(t('tools.ssSayStop'), lang);
      let n = tapsRef.current;
      if (r) {
        const res = countChairStands(r.samples, SECONDS);
        n = res.stands;
        if (!res.ok || res.problem === 'still') setStill(true);
      }
      setStands(n);
      setPhase('done');
      cue(t('tools.ssCountA11y', { n }));
      success();
    };
  };

  const cancel = () => {
    stopRef.current?.();
    stopRef.current = null;
    Speech.stop();
    setPhase('idle');
  };

  const save = async () => {
    const row = await saveReading(activeId(), {
      name: 'Chair stands in 30 s',
      value: String(stands),
      unit: 'stands',
      context: `30-second chair stand, ${useHand ? 'counted by hand' : 'counted by phone motion'}${age ? `, age ${age}` : ''}`,
      tool: 'sitstand',
    }).catch(() => undefined);
    setRec(row === undefined ? 'failed' : row ? 'saved' : null);
  };

  const norm = chairStandNorm(age, sex);
  const verdict = chairStandVerdict(stands, age, sex);

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.n_sitstand')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.ssSub')}</Muted>
      </View>

      <GlassCard tint="accent">
        <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22, fontWeight: '600' }}>{t('tools.mcChairSafety')}</Text>
      </GlassCard>

      {avail === false ? <Muted>{t('tools.mcNoSensor')}</Muted> : null}

      {phase === 'count' || phase === 'run' ? (
        <GlassCard tint="primary" gap={10} testID="sitstand-running">
          <BigNumber n={left} label={phase === 'count' ? t('tools.mcReady') : t('tools.mcSecondsLeft', { n: left })} />
          {useHand && phase === 'run' ? (
            <>
              <BigTap
                label={t('tools.ssTap')}
                onPress={() => {
                  tapsRef.current += 1;
                  setTaps(tapsRef.current);
                }}
                testID="sitstand-tap"
              />
              <Text style={[Type.title2, { color: c.text, textAlign: 'center' }]}>{t('tools.ssCount', { n: taps })}</Text>
            </>
          ) : null}
          <Button title={t('tools.mcStop')} variant="ghost" onPress={cancel} testID="sitstand-stop" />
        </GlassCard>
      ) : (
        <GlassCard gap={8}>
          {phase === 'done' ? null : <CheckGuide pose="chair" how={useHand ? t('tools.ssManualHow') : t('tools.ssHow')} />}
          <Muted>{useHand ? t('tools.ssManualHow') : t('tools.ssHow')}</Muted>
          <Button title={phase === 'done' ? t('tools.mcAgain') : t('tools.ssStart')} variant={phase === 'done' ? 'ghost' : 'primary'} onPress={start} testID="sitstand-start" />
          {avail ? <Button title={manual ? t('tools.ssSensor') : t('tools.ssManual')} variant="ghost" onPress={() => setManual((m) => !m)} testID="sitstand-manual" /> : null}
        </GlassCard>
      )}

      {phase === 'done' ? (
        <GlassCard tint={verdict === 'below' && !(still && !stands) ? 'danger' : 'primary'} gap={10} testID="sitstand-result">
          {still ? <Text style={{ color: c.text, fontSize: 15 }}>{t('tools.ssStill')}</Text> : null}
          <Muted>{t('tools.ssFix')}</Muted>
          <Fixer
            value={String(stands)}
            a11yValue={t('tools.ssCountA11y', { n: stands })}
            onLess={() => setStands((n) => Math.max(0, n - 1))}
            onMore={() => setStands((n) => Math.min(60, n + 1))}
            lessLabel={t('tools.mcLess')}
            moreLabel={t('tools.mcMore')}
            testID="sitstand-fix"
          />
          {still && !stands ? null : (
            <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>
              {verdict === 'below' ? t('tools.ssBelow', { norm: norm ?? 0 }) : verdict === 'ok' ? t('tools.ssOk', { norm: norm ?? 0 }) : age && age < 60 ? t('tools.ssNoNorm') : t('tools.mcProfile')}
            </Text>
          )}
          {rec !== 'saved' && !(still && !stands) ? <Button title={t('tools.mcSave')} onPress={save} testID="sitstand-save" /> : null}
          <SavedToRecord state={rec} about={['Chair stands in 30 s']} testID="sitstand-saved" />
        </GlassCard>
      ) : null}

      <Muted style={{ fontSize: 12.5 }}>{t('tools.mcNote')}</Muted>
      <NextSteps id="sitstand" />
    </Screen>
  );
}
