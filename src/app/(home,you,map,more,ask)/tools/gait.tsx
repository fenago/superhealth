import { Accelerometer } from 'expo-sensors';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { NextSteps } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { Field } from '@/components/tool-ui';
import { Button, Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { ftIn, loadBody } from '@/lib/body-basics';
import { fmtNumber } from '@/lib/format';
import { success, tick } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { useLang } from '@/lib/i18n';
import { ttsLocale } from '@/lib/languages';
import { activeId } from '@/lib/people';
import { saveReading, type RecordState } from '@/lib/readings';
import { analyzeGait, analyzeSway, rombergRatio, SLOW_GAIT_MS, type GaitResult, type Sample, type SwayResult } from '@/lib/motion-math';

/** 50 samples a second is plenty for steps and sway. */
const INTERVAL_MS = 20;
const WALK_SECONDS = 30;
/** With a measured distance the person taps Stop at the end; this is only a ceiling. */
const DIST_MAX_SECONDS = 120;
const STAND_SECONDS = 20;

type Stage = 'prep' | 'walk' | 'open' | 'closed' | 'tandem';
type Step = { stage: Stage; seconds: number; say: MessageKey; label: MessageKey };
type Run = { kind: 'walk' | 'bal'; i: number; left: number; steps: Step[] };

const STAGE_LABEL: Record<'open' | 'closed' | 'tandem', MessageKey> = { open: 'tools.gaitStageOpen', closed: 'tools.gaitStageClosed', tandem: 'tools.gaitStageTandem' };
const PROBLEM: Record<string, MessageKey> = {
  short: 'tools.gaitProblemShort',
  slow: 'tools.gaitProblemSlow',
  still: 'tools.gaitProblemStill',
  irregular: 'tools.gaitProblemIrregular',
  moving: 'tools.gaitBalProblemMoving',
};

/** Walking speed and balance: the phone's accelerometer during a 30-second walk and three 20-second stances. */
export default function Gait() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [avail, setAvail] = useState<boolean | null>(null);
  const [heightIn, setHeightIn] = useState<number | undefined>();
  const [useDist, setUseDist] = useState(false);
  const [dist, setDist] = useState('');
  const [distUnit, setDistUnit] = useState<'m' | 'ft'>('m');
  const [tandem, setTandem] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [walk, setWalk] = useState<GaitResult | null>(null);
  const [sway, setSway] = useState<Partial<Record<'open' | 'closed' | 'tandem', SwayResult>> | null>(null);
  const [problem, setProblem] = useState<MessageKey | ''>('');
  const [walkRec, setWalkRec] = useState<RecordState>(null);
  const [balRec, setBalRec] = useState<RecordState>(null);
  const stopRef = useRef<((finish: boolean) => void) | null>(null);

  useEffect(() => {
    (Platform.OS === 'web' ? Promise.resolve(false) : Accelerometer.isAvailableAsync()).then(setAvail).catch(() => setAvail(false));
    loadBody(activeId())
      .then((b) => setHeightIn(b.heightIn))
      .catch(() => {});
    return () => {
      stopRef.current?.(false);
      Speech.stop();
    };
  }, []);

  const say = (k: MessageKey) => cue(t(k));

  /** Runs the steps in order with one accelerometer listener; samples go to the step that records. */
  const start = (kind: 'walk' | 'bal', steps: Step[], done: (b: Partial<Record<Stage, Sample[]>>, stoppedEarly: boolean) => void) => {
    setProblem('');
    const buckets: Partial<Record<Stage, Sample[]>> = {};
    let i = 0;
    let t0 = Date.now();
    let told = -1;
    const stamp = (ts: number | undefined) => (ts && ts > 0 ? ts * 1000 : Date.now());
    Accelerometer.setUpdateInterval(INTERVAL_MS);
    const sub = Accelerometer.addListener((m) => {
      const s = steps[i];
      if (!s || s.stage === 'prep') return;
      (buckets[s.stage] ??= []).push({ t: stamp(m.timestamp), x: m.x, y: m.y, z: m.z });
    });
    activateKeepAwakeAsync('gait').catch(() => {});
    say(steps[0].say);
    setRun({ kind, i: 0, left: steps[0].seconds, steps });
    const timer = setInterval(() => {
      const el = Math.floor((Date.now() - t0) / 1000);
      const left = Math.max(0, steps[i].seconds - el);
      setRun({ kind, i, left, steps });
      if (left > 0 && left % 10 === 0 && left !== told && steps[i].stage !== 'prep') {
        told = left;
        cue(t('tools.gaitSecondsLeft', { n: left }));
      }
      if (el < steps[i].seconds) return;
      i++;
      t0 = Date.now();
      if (i >= steps.length) return stop(true, false);
      tick();
      say(steps[i].say);
      setRun({ kind, i, left: steps[i].seconds, steps });
    }, 250);
    let over = false;
    const stop = (finish: boolean, early: boolean) => {
      if (over) return;
      over = true;
      clearInterval(timer);
      sub.remove();
      deactivateKeepAwake('gait').catch(() => {});
      stopRef.current = null;
      setRun(null);
      if (finish) done(buckets, early);
    };
    stopRef.current = (finish) => stop(finish, true);
  };

  const distM = (() => {
    const n = parseFloat(dist.replace(',', '.'));
    if (!useDist || !Number.isFinite(n) || n <= 0) return undefined;
    return distUnit === 'ft' ? n * 0.3048 : n;
  })();

  const startWalk = () => {
    setWalk(null);
    setWalkRec(null);
    const steps: Step[] = [
      { stage: 'prep', seconds: 5, say: 'tools.gaitReadyWalk', label: 'tools.gaitGetReady' },
      { stage: 'walk', seconds: distM ? Math.max(DIST_MAX_SECONDS, Math.ceil(distM / 0.2)) : WALK_SECONDS, say: 'tools.gaitGo', label: 'tools.gaitWalking' },
    ];
    start('walk', steps, async (b, tapped) => {
      say('tools.gaitStopSay');
      // "I'm at the end" was never tapped: the time isn't the walk's time, so there is no speed to show or save.
      if (distM && !tapped) {
        setProblem('tools.gaitDistHow');
        cue(t('tools.gaitDistHow'));
        return;
      }
      const r = analyzeGait(b.walk ?? [], { heightCm: heightIn ? heightIn * 2.54 : undefined, distanceM: distM, trimSec: distM ? 0 : 2, minSeconds: distM ? 3 : 10 });
      if (!r.ok) {
        setProblem(PROBLEM[r.problem ?? 'short']);
        cue(t(PROBLEM[r.problem ?? 'short']));
        return;
      }
      setWalk(r);
      success();
      const how = r.fromDistance ? `walked ${distM?.toFixed(1)} m in ${r.seconds} s` : `${r.seconds} s walk, step length from ${heightIn ? 'height' : 'an average height'}`;
      const pid = activeId();
      const rows = await Promise.all([
        saveReading(pid, { name: 'Walking speed', value: r.speedMs.toFixed(2), unit: 'm/s', context: `phone motion check, ${how}`, tool: 'gait' }),
        saveReading(pid, { name: 'Cadence', value: String(r.cadence), unit: 'steps/min', context: `phone motion check, ${how}`, tool: 'gait' }),
        saveReading(pid, { name: 'Step regularity', value: String(r.regularity), unit: '%', context: `phone motion check${r.symmetry !== null ? `, left-right evenness ${r.symmetry}%` : ''}`, tool: 'gait' }),
      ]).catch(() => undefined);
      setWalkRec(rows === undefined ? 'failed' : rows[0] ? 'saved' : null);
      cue(t('tools.gaitSpeedLine', { ms: fmtNumber(r.speedMs), mph: fmtNumber(Math.round(r.speedMs * 22.37) / 10) }));
    });
  };

  const startBal = () => {
    setSway(null);
    setBalRec(null);
    const steps: Step[] = [
      { stage: 'prep', seconds: 5, say: 'tools.gaitSayOpen', label: 'tools.gaitGetReady' },
      { stage: 'open', seconds: STAND_SECONDS, say: 'tools.gaitSayStill', label: 'tools.gaitStageOpen' },
      { stage: 'prep', seconds: 3, say: 'tools.gaitSayClosed', label: 'tools.gaitGetReady' },
      { stage: 'closed', seconds: STAND_SECONDS, say: 'tools.gaitSayStill', label: 'tools.gaitStageClosed' },
      ...(tandem
        ? ([
            { stage: 'prep', seconds: 6, say: 'tools.gaitSayTandem', label: 'tools.gaitGetReady' },
            { stage: 'tandem', seconds: STAND_SECONDS, say: 'tools.gaitSayStill', label: 'tools.gaitStageTandem' },
          ] as Step[])
        : []),
    ];
    start('bal', steps, async (b) => {
      say('tools.gaitSayDone');
      const out: Partial<Record<'open' | 'closed' | 'tandem', SwayResult>> = {};
      for (const k of ['open', 'closed', 'tandem'] as const) if (b[k]?.length) out[k] = analyzeSway(b[k] ?? []);
      const bad = Object.values(out).find((r) => !r.ok);
      // A slip in one stance doesn't throw away the others: show what worked and say what didn't.
      if (bad || !out.closed) {
        const p: MessageKey = bad?.problem === 'moving' || bad?.problem === 'slow' ? PROBLEM[bad.problem] : 'tools.gaitBalProblemShort';
        setProblem(p);
        cue(t(p));
      }
      if (Object.values(out).some((r) => r.ok)) setSway(out);
      // Eyes closed is the number that is saved.
      if (!out.closed?.ok) return;
      success();
      const ratio = !out.open?.ok ? null : rombergRatio(out.open.rmsMg, out.closed.rmsMg);
      const row = await saveReading(activeId(), {
        name: 'Balance sway',
        value: out.closed.rmsMg.toFixed(1),
        unit: 'score',
        context: `feet together, eyes closed, 20 s, phone held to chest (RMS sway in milli-g; lower is steadier)${out.open?.ok ? `. Eyes open ${out.open.rmsMg.toFixed(1)}` : ''}${ratio ? `, eyes-closed ratio ${ratio}` : ''}${out.tandem?.ok ? `, one foot in front ${out.tandem.rmsMg.toFixed(1)}` : ''}`,
        tool: 'gait',
      }).catch(() => undefined);
      setBalRec(row === undefined ? 'failed' : row ? 'saved' : null);
    });
  };

  const cur = run ? run.steps[run.i] : null;
  const walkingToMark = run?.kind === 'walk' && cur?.stage === 'walk' && !!distM;

  const swayRow = (k: 'open' | 'closed' | 'tandem') => {
    const r = sway?.[k];
    if (!r?.ok) return null;
    const line = t('tools.gaitSwayLine', { stage: t(STAGE_LABEL[k]), n: fmtNumber(r.rmsMg, undefined, { maximumFractionDigits: 1 }) });
    return (
      <Text key={k} accessible accessibilityLabel={line} style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>
        {line}
      </Text>
    );
  };
  const ratio = sway?.open?.ok && sway.closed?.ok ? rombergRatio(sway.open.rmsMg, sway.closed.rmsMg) : null;

  return (
    <Screen noTopInset>
      <RideNote />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('tools.gaitTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('tools.gaitSub')}</Muted>
      </View>

      {avail === false ? (
        <GlassCard tint="danger">
          <Text style={[Type.headline, { color: c.text }]}>{t('tools.gaitNoSensor')}</Text>
        </GlassCard>
      ) : null}

      {run && cur ? (
        <GlassCard tint="primary" gap={10} testID="gait-running">
          <Text style={[Type.headline, { color: c.text }]}>{t(cur.label)}</Text>
          <Text accessibilityRole="timer" accessibilityLabel={t('tools.gaitSecondsLeft', { n: run.left })} style={{ fontSize: 56, fontWeight: '800', color: c.text, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
            {walkingToMark ? '…' : run.left}
          </Text>
          <Text style={[Type.title3, { color: c.text, textAlign: 'center' }]}>{t(cur.say)}</Text>
          {walkingToMark ? <Muted style={{ textAlign: 'center' }}>{t('tools.gaitDistHow')}</Muted> : null}
          <Button
            title={t(walkingToMark ? 'tools.gaitAtEnd' : 'tools.gaitStop')}
            variant={walkingToMark ? 'primary' : 'ghost'}
            onPress={() => {
              Speech.stop();
              if (walkingToMark) stopRef.current?.(true);
              else {
                stopRef.current?.(false);
                setProblem('tools.gaitStopped');
              }
            }}
            testID="gait-stop"
          />
        </GlassCard>
      ) : (
        <>
          <GlassCard gap={8}>
            <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
              {t('tools.gaitWalkH')}
            </Text>
            <CheckGuide pose="walk" how={t('tools.gaitWalkHow')} />
            <Muted>{t('tools.gaitWalkHow')}</Muted>
            <Muted style={{ fontSize: 13 }}>{heightIn ? t('tools.gaitHeightUsed', { height: ftIn(heightIn) }) : t('tools.gaitHeightNone')}</Muted>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Chip label={t('tools.gaitDistChip')} selected={useDist} onPress={() => setUseDist((v) => !v)} />
            </View>
            {useDist ? (
              <View style={{ gap: 6 }}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('tools.gaitDistLabel')}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <View style={{ flexGrow: 1, minWidth: 110 }}>
                    <Field testID="gait-dist" value={dist} onChangeText={setDist} keyboardType="decimal-pad" placeholder={distUnit === 'm' ? '10' : '33'} accessibilityLabel={t('tools.gaitDistLabel')} />
                  </View>
                  <Chip label="m" selected={distUnit === 'm'} onPress={() => setDistUnit('m')} />
                  <Chip label="ft" selected={distUnit === 'ft'} onPress={() => setDistUnit('ft')} />
                </View>
                <Muted style={{ fontSize: 13 }}>{t('tools.gaitDistHow')}</Muted>
              </View>
            ) : null}
            <Button title={t('tools.gaitStartWalk')} variant={walk ? 'ghost' : 'primary'} onPress={startWalk} testID="gait-walk" />
          </GlassCard>

          <GlassCard gap={8}>
            <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
              {t('tools.gaitBalH')}
            </Text>
            <Muted>{t('tools.gaitBalHow')}</Muted>
            <Text accessibilityRole="alert" style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>
              ⚠︎ {t('tools.gaitBalSafety')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Chip label={t('tools.gaitTandemChip')} selected={tandem} onPress={() => setTandem((v) => !v)} />
            </View>
            <Button title={t('tools.gaitStartBal')} variant={sway ? 'ghost' : 'primary'} onPress={startBal} testID="gait-bal" />
          </GlassCard>
        </>
      )}

      {problem ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15, lineHeight: 21 }} testID="gait-problem">
          {t(problem)}
        </Text>
      ) : null}

      {walk ? (
        <GlassCard tint="primary" gap={6} testID="gait-walk-result">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.gaitWalkResultH')}
          </Text>
          <Text style={[Type.title3, { color: c.text }]}>{t('tools.gaitSpeedLine', { ms: fmtNumber(walk.speedMs), mph: fmtNumber(Math.round(walk.speedMs * 22.37) / 10) })}</Text>
          <Text style={{ color: c.text, fontSize: 16 }}>{t('tools.gaitCadence', { n: walk.cadence })}</Text>
          <Text style={{ color: c.text, fontSize: 16 }}>{t('tools.gaitRegularity', { n: walk.regularity })}</Text>
          {walk.symmetry !== null ? <Text style={{ color: c.text, fontSize: 16 }}>{t('tools.gaitSymmetry', { n: walk.symmetry })}</Text> : null}
          <Muted>{t(walk.fromDistance ? 'tools.gaitFromDistance' : 'tools.gaitEstimate')} {t('tools.gaitSpeedHelp')}</Muted>
          {walk.speedMs < SLOW_GAIT_MS ? (
            <Text testID="gait-slow" style={{ color: c.text, fontSize: 15.5, lineHeight: 22, fontWeight: '600' }}>
              {t('tools.gaitSlowNote')}
            </Text>
          ) : null}
          <SavedToRecord state={walkRec} about={['Walking speed', 'Cadence', 'Step regularity']} testID="gait-walk-saved" />
        </GlassCard>
      ) : null}

      {sway?.open?.ok ? (
        <GlassCard tint="primary" gap={6} testID="gait-bal-result">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('tools.gaitBalResultH')}
          </Text>
          {swayRow('open')}
          {swayRow('closed')}
          {swayRow('tandem')}
          {ratio ? <Text style={{ color: c.text, fontSize: 15.5 }}>{t('tools.gaitRomberg', { x: fmtNumber(ratio, undefined, { maximumFractionDigits: 1 }) })}</Text> : null}
          <Muted>{t('tools.gaitSwayHelp')}</Muted>
          <SavedToRecord state={balRec} about={['Balance sway']} testID="gait-bal-saved" />
        </GlassCard>
      ) : null}

      <Muted style={{ fontSize: 12.5 }}>{t('tools.gaitNote')}</Muted>
      <NextSteps id="gait" />
    </Screen>
  );
}
