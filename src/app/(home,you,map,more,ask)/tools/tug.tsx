import { useKeepAwake } from 'expo-keep-awake';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { NextSteps } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { BigNumber, BigTap, Fixer, recordAccel, say, useAccelAvailable } from '@/components/motion-check-ui';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { Field } from '@/components/tool-ui';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useT } from '@/i18n';
import { useTheme } from '@/hooks/use-theme';
import { success } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { useLang } from '@/lib/i18n';
import { tugEnd, tugRisk } from '@/lib/motion-checks-math';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';

/** Long enough for a slow walk with a walker. */
const MAX_S = 120;

/** Timed Up and Go (CDC STEADI): seconds from "Go" to sitting back down; the phone stops when you sit still, or a helper taps. */
export default function Tug() {
  // Nobody touches the screen during this check: without this the phone locks after 30 seconds and it stops.
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const avail = useAccelAvailable();
  const [phase, setPhase] = useState<'idle' | 'count' | 'run' | 'done'>('idle');
  const [left, setLeft] = useState(3);
  const [elapsed, setElapsed] = useState(0);
  const [secs, setSecs] = useState(0);
  const [noStop, setNoStop] = useState(false);
  // The phone saw no end: the person types the time, and nothing is judged or saved until then.
  const [typed, setTyped] = useState('');
  const [byPhone, setByPhone] = useState(false);
  const [rec, setRec] = useState<RecordState>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const satRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      stopRef.current?.();
      Speech.stop();
    },
    [],
  );

  const start = () => {
    setRec(null);
    setNoStop(false);
    setTyped('');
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
    setElapsed(0);
    const r = avail ? recordAccel(20) : null;
    const wall0 = Date.now();
    let done = false;
    const finish = (seconds: number, phone: boolean, stopped: boolean) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      r?.stop();
      stopRef.current = null;
      satRef.current = null;
      Speech.stop();
      const s = Math.max(0, Math.round(seconds * 10) / 10);
      setSecs(stopped ? s : 0);
      setByPhone(phone);
      setNoStop(!stopped);
      setPhase('done');
      cue(stopped ? t('tools.tugTime', { s: s.toFixed(1) }) : t('tools.tugNoStop'));
      if (stopped) success();
    };
    const timer = setInterval(() => {
      const el = (Date.now() - wall0) / 1000;
      setElapsed(Math.floor(el));
      if (r && r.samples.length > 50) {
        const res = tugEnd(r.samples, r.samples[0].t);
        if (res.ok && res.seconds != null) return finish(res.seconds, true, true);
      }
      if (el >= MAX_S) finish(el, false, false);
    }, 500);
    satRef.current = () => finish((Date.now() - wall0) / 1000, false, true);
    stopRef.current = () => {
      clearInterval(timer);
      r?.stop();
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
      name: 'Timed up and go',
      value: secs.toFixed(1),
      unit: 's',
      context: `Timed Up and Go, 10 feet, ${noStop ? 'time typed' : byPhone ? 'stopped by phone motion' : 'stopped by tap'}`,
      tool: 'tug',
    }).catch(() => undefined);
    setRec(row === undefined ? 'failed' : row ? 'saved' : null);
  };

  const ready = !noStop || secs >= 2;
  const risk = ready && tugRisk(secs);

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.n_tug')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.tugSub')}</Muted>
      </View>

      <GlassCard tint="accent">
        <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22, fontWeight: '600' }}>{t('tools.mcChairSafety')}</Text>
      </GlassCard>

      {avail === false ? <Muted>{t('tools.mcNoSensor')}</Muted> : null}

      {phase === 'count' || phase === 'run' ? (
        <GlassCard tint="primary" gap={10} testID="tug-running">
          <BigNumber n={phase === 'count' ? left : elapsed} label={phase === 'count' ? t('tools.mcReady') : t('tools.tugTime', { s: elapsed })} />
          {phase === 'run' ? <BigTap label={t('tools.tugSat')} onPress={() => satRef.current?.()} testID="tug-sat" /> : null}
          <Button title={t('tools.mcStop')} variant="ghost" onPress={cancel} testID="tug-stop" />
        </GlassCard>
      ) : (
        <GlassCard gap={8}>
          {phase === 'done' ? null : <CheckGuide pose="walk" how={t('tools.tugHow')} />}
          <Muted>{t('tools.tugHow')}</Muted>
          <Button title={phase === 'done' ? t('tools.mcAgain') : t('tools.tugStart')} variant={phase === 'done' ? 'ghost' : 'primary'} onPress={start} testID="tug-start" />
        </GlassCard>
      )}

      {phase === 'done' ? (
        <GlassCard tint={risk ? 'danger' : 'primary'} gap={10} testID="tug-result">
          {noStop ? <Text style={{ color: c.text, fontSize: 15 }}>{t('tools.tugNoStop')}</Text> : null}
          <Muted>{t('tools.tugFix')}</Muted>
          {noStop ? (
            <Field
              value={typed}
              onChangeText={(v) => {
                setTyped(v);
                const n = parseFloat(v.replace(',', '.'));
                setSecs(Number.isFinite(n) && n >= 2 && n <= 600 ? n : 0);
              }}
              keyboardType="decimal-pad"
              accessibilityLabel={t('tools.tugFix')}
              testID="tug-typed"
            />
          ) : (
            <Fixer
              value={secs.toFixed(1)}
              a11yValue={t('tools.tugTime', { s: secs.toFixed(1) })}
              onLess={() => setSecs((s) => Math.max(0, Math.round((s - 0.5) * 10) / 10))}
              onMore={() => setSecs((s) => Math.min(MAX_S, Math.round((s + 0.5) * 10) / 10))}
              lessLabel={t('tools.tugLess')}
              moreLabel={t('tools.tugMore')}
              testID="tug-fix"
            />
          )}
          {ready ? (
            <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>
              {risk ? t('tools.tugRisk') : t('tools.tugOk')}
            </Text>
          ) : null}
          {ready && rec !== 'saved' ? <Button title={t('tools.mcSave')} onPress={save} testID="tug-save" /> : null}
          <SavedToRecord state={rec} about={['Timed up and go']} testID="tug-saved" />
        </GlassCard>
      ) : null}

      <Muted style={{ fontSize: 12.5 }}>{t('tools.mcNote')}</Muted>
      <NextSteps id="tug" />
    </Screen>
  );
}
