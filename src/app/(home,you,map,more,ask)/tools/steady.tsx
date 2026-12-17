/* eslint-disable @typescript-eslint/no-require-imports */
import { Accelerometer, Gyroscope } from 'expo-sensors';
import { intlLocale, ttsLocale } from '@/lib/languages';
import * as Speech from 'expo-speech';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { CheckGuide, CheckPicture } from '@/components/check-guide';
import { CostBars } from '@/components/charts';
import { NextSteps } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { Button, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useT } from '@/i18n';
import { useTheme } from '@/hooks/use-theme';
import { announce, success, tick } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { useLang } from '@/lib/i18n';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { addSteadyCheck, listSteadyChecks } from '@/lib/sensor-store';
import { analyzeTremor, changeAfterMed, weeklyTrend, type MedChange, type Mode, type Sample, type SteadyCheck, type TremorResult } from '@/lib/tremor';

const SECONDS = 15;
/** Ask for 100 samples a second: the most iOS gives, and well under Android 12's 200 Hz cap. */
const INTERVAL_MS = 10;

async function medStarts(personId: string) {
  if (Platform.OS === 'web') return [];
  try {
    const repo = require('@/lib/repo') as typeof import('@/lib/repo');
    const rows = await repo.medications.list(personId);
    return rows.filter((m) => m.started_on).map((m) => ({ name: m.display || m.raw_text, startedOn: m.started_on as string }));
  } catch {
    return [];
  }
}

async function loadHistory() {
  const pid = activeId();
  const xs = await listSteadyChecks(pid).catch(() => [] as SteadyCheck[]);
  return { xs, change: changeAfterMed(xs, await medStarts(pid)) };
}

/** Steadiness check: 15 seconds resting, 15 seconds with the arm out; shake level from the motion sensors. */
export default function Steady() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [avail, setAvail] = useState<boolean | null>(null);
  const [running, setRunning] = useState<Mode | null>(null);
  const [left, setLeft] = useState(SECONDS);
  const [results, setResults] = useState<Partial<Record<Mode, TremorResult>>>({});
  const [problem, setProblem] = useState<'' | 'slow' | 'short'>('');
  const [history, setHistory] = useState<SteadyCheck[]>([]);
  const [change, setChange] = useState<MedChange | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const refresh = useCallback(() => {
    loadHistory().then(({ xs, change: ch }) => {
      setHistory(xs);
      setChange(ch);
    });
  }, []);

  useEffect(() => {
    (Platform.OS === 'web' ? Promise.resolve(false) : Accelerometer.isAvailableAsync()).then(setAvail).catch(() => setAvail(false));
    loadHistory().then(({ xs, change: ch }) => {
      setHistory(xs);
      setChange(ch);
    });
    return () => {
      stopRef.current?.();
      Speech.stop();
    };
  }, []);

  const run = async (mode: Mode) => {
    setProblem('');
    setRunning(mode);
    setRec(null);
    setLeft(SECONDS);
    const acc: Sample[] = [];
    const gyr: Sample[] = [];
    const hasGyro = await Gyroscope.isAvailableAsync().catch(() => false);
    Accelerometer.setUpdateInterval(INTERVAL_MS);
    if (hasGyro) Gyroscope.setUpdateInterval(INTERVAL_MS);
    // Phone timestamps are in seconds on iOS and Android; fall back to the clock if missing.
    const stamp = (ts: number | undefined) => (ts && ts > 0 ? ts * 1000 : Date.now());
    const a = Accelerometer.addListener((m) => acc.push({ t: stamp(m.timestamp), x: m.x, y: m.y, z: m.z }));
    const g = hasGyro ? Gyroscope.addListener((m) => gyr.push({ t: stamp(m.timestamp), x: m.x, y: m.y, z: m.z })) : null;
    cue(t('steady.hold'));
    const t0 = Date.now();
    let told = SECONDS;
    const timer = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      const l = Math.max(0, SECONDS - el);
      setLeft(l);
      if (l > 0 && l % 5 === 0 && l !== told) {
        told = l;
        announce(t('steady.secondsLeft', { n: l }));
      }
      if (el >= SECONDS) finish();
    }, 250);
    let done = false;
    const stop = () => {
      clearInterval(timer);
      a.remove();
      g?.remove();
    };
    stopRef.current = stop;
    const finish = async () => {
      if (done) return;
      done = true;
      stop();
      stopRef.current = null;
      setRunning(null);
      const r = analyzeTremor(acc, gyr);
      if (!r.ok) {
        setProblem(r.problem ?? 'short');
        cue(t(r.problem === 'slow' ? 'steady.slow' : 'steady.short'));
        return;
      }
      setResults((x) => ({ ...x, [mode]: r }));
      tick();
      cue(t('steady.saved'));
      await addSteadyCheck(activeId(), { at: Date.now(), mode, rmsMg: r.rmsMg, freqHz: r.freqHz, rateHz: r.rateHz, gyroDps: r.gyroDps }).catch(() => {});
      // Also a reading in the health record (My Care, Readings), so the AI and the doctor report see it.
      const row = await saveReading(activeId(), {
        name: mode === 'rest' ? 'Hand shake at rest' : 'Hand shake, arm held out',
        value: r.rmsMg.toFixed(1),
        unit: 'mg',
        context: `15-second phone motion check${r.freqHz ? `, about ${r.freqHz.toFixed(1)} shakes a second` : ''}`,
        tool: 'steady',
      }).catch(() => undefined);
      setRec(row === undefined ? 'failed' : row ? 'saved' : null);
      cue(t('steady.levelA11y', { mode: t(mode === 'rest' ? 'steady.rest' : 'steady.arm'), mg: r.rmsMg.toFixed(1) }));
      if (mode === 'arm') success();
      refresh();
    };
  };

  const cancel = () => {
    stopRef.current?.();
    stopRef.current = null;
    setRunning(null);
  };

  const trend = weeklyTrend(history);
  const weekLabel = (w: string) => new Date(`${w}T12:00:00`).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric' });
  const armBars = trend.filter((p) => p.arm != null).map((p) => ({ label: t('steady.weekOf', { date: weekLabel(p.week) }), value: Math.round(p.arm! * 10) / 10 }));
  const restBars = trend.filter((p) => p.rest != null).map((p) => ({ label: t('steady.weekOf', { date: weekLabel(p.week) }), value: Math.round(p.rest! * 10) / 10 }));

  const resultCard = (mode: Mode) => {
    const r = results[mode];
    if (!r) return null;
    return (
      <View accessible accessibilityLabel={t('steady.levelA11y', { mode: t(mode === 'rest' ? 'steady.rest' : 'steady.arm'), mg: r.rmsMg.toFixed(1) })} style={{ gap: 2 }}>
        <Text style={[Type.headline, { color: c.text }]}>{t(mode === 'rest' ? 'steady.rest' : 'steady.arm')}</Text>
        <Text style={[Type.title2, { color: c.text }]}>{t('steady.level', { mg: r.rmsMg.toFixed(1) })}</Text>
        {r.freqHz ? <Muted>{t('steady.freq', { hz: r.freqHz.toFixed(1) })}</Muted> : null}
        <Muted style={{ fontSize: 12.5 }}>{t('steady.rate', { hz: Math.round(r.rateHz) })}</Muted>
      </View>
    );
  };

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('steady.title')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('steady.sub')}</Muted>
      </View>

      {avail === false ? (
        <GlassCard tint="danger">
          <Text style={[Type.headline, { color: c.text }]}>{t('steady.noSensor')}</Text>
        </GlassCard>
      ) : null}

      {running ? (
        <GlassCard tint="primary" gap={10} testID="steady-running">
          <Text style={[Type.headline, { color: c.text }]}>{t(running === 'rest' ? 'steady.restH' : 'steady.armH')}</Text>
          <Text accessibilityRole="timer" accessibilityLabel={t('steady.secondsLeft', { n: left })} style={{ fontSize: 64, fontWeight: '800', color: c.text, textAlign: 'center' }}>
            {left}
          </Text>
          <Text style={[Type.title3, { color: c.text, textAlign: 'center' }]}>{t('steady.hold')}</Text>
          <Button title={t('steady.stop')} variant="ghost" onPress={cancel} testID="steady-stop" />
        </GlassCard>
      ) : (
        <>
          <GlassCard gap={8}>
            <Text style={[Type.headline, { color: c.text }]}>{t('steady.restH')}</Text>
            <CheckGuide pose="lap" how={t('steady.restHow')} />
            <Muted>{t('steady.restHow')}</Muted>
            <Button title={t('steady.startRest')} variant={results.rest ? 'ghost' : 'primary'} onPress={() => run('rest')} testID="steady-rest" />
          </GlassCard>
          <GlassCard gap={8}>
            <Text style={[Type.headline, { color: c.text }]}>{t('steady.armH')}</Text>
            <CheckPicture pose="arm" label={t('steady.armHow')} />
            <Muted>{t('steady.armHow')}</Muted>
            <Button title={t('steady.startArm')} variant={results.rest && !results.arm ? 'primary' : 'ghost'} onPress={() => run('arm')} testID="steady-arm" />
          </GlassCard>
        </>
      )}

      {problem ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15 }}>
          {t(problem === 'slow' ? 'steady.slow' : 'steady.short')}
        </Text>
      ) : null}

      {results.rest || results.arm ? (
        <GlassCard tint="primary" gap={10} testID="steady-result">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {results.rest && results.arm ? t('steady.done') : t('steady.resultH')}
          </Text>
          {resultCard('rest')}
          {resultCard('arm')}
          <Muted>{t('steady.levelHelp')}</Muted>
          <SavedToRecord state={rec} about={['Hand shake at rest', 'Hand shake, arm held out']} testID="steady-saved" />
        </GlassCard>
      ) : null}

      {change ? (
        <GlassCard tint="accent" testID="steady-med-change">
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>{t('steady.medChange', { med: change.med })}</Text>
        </GlassCard>
      ) : null}

      <GlassCard gap={10}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('steady.trendH')}
        </Text>
        {armBars.length + restBars.length >= 2 ? (
          <>
            {armBars.length ? <CostBars title={t('steady.chartTitle')} bars={armBars} testID="steady-chart-arm" /> : null}
            {restBars.length ? <CostBars title={t('steady.chartTitleRest')} bars={restBars} testID="steady-chart-rest" /> : null}
          </>
        ) : (
          <Muted>{t('steady.trendNone')}</Muted>
        )}
      </GlassCard>

      <Muted style={{ fontSize: 12.5 }}>
        {t('steady.note')} {t('steady.privacy')}
      </Muted>
      <NextSteps id="steady" />
    </Screen>
  );
}
