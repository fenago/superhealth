import { Accelerometer } from 'expo-sensors';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { DepthCamera, NoDepth, SaveLine, TrendBars, useDepthCaps } from '@/components/depth-ui';
import { NextSteps } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Label } from '@/components/tool-ui';
import { RideNote } from '@/components/moving-note';
import { NumberMeaning } from '@/components/number-meaning';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { saveCheck, useChecks } from '@/lib/depth-checks';
import { angleBetween, bestAngle, DEPTH_VITALS, jointAngle, meanVec, median, rangeFromGravity, rangeVitalName, spread, type JointId, type P3 } from '@/lib/depth-math';
import { success, tick } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { usePeople } from '@/lib/people';

/**
 * Posture and joint range (Extra). ARKit body tracking (the back camera sees the whole body) measures shoulder raise,
 * elbow and knee bend, and forward head posture. Without body tracking, the phone held flat along the limb measures
 * how far the limb turned (the change in the direction of gravity it feels). Saved as vitals like
 * 'Range: right shoulder' and 'Posture: forward head' (degrees). Numbers and left-right comparison only.
 */
const JOINT_IDS: JointId[] = ['shoulder_right', 'shoulder_left', 'elbow_right', 'elbow_left', 'knee_right', 'knee_left', 'posture_head'];
const vitalOf = (j: JointId) => (j === 'posture_head' ? DEPTH_VITALS.forwardHead : rangeVitalName(j));
const RECORD_MS = 10_000;

export default function Range() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const caps = useDepthCaps();
  const [joint, setJoint] = useState<JointId>('shoulder_right');
  const { rows, reload } = useChecks(active, JOINT_IDS.map(vitalOf));
  const [saved, setSaved] = useState<'saved' | 'failed' | null | undefined>(undefined);
  const mine = (rows ?? []).filter((r) => r.name === vitalOf(joint)).map((r) => ({ at: r.at, value: r.value }));

  const save = async (deg: number, tool: string) => {
    const st = await saveCheck(active, { name: vitalOf(joint), value: deg, unit: '°', tool });
    setSaved(st);
    if (st === 'saved') {
      success();
      cue(t('depth.saved'));
    }
    reload();
  };

  return (
    <Screen noTopInset>
      <RideNote />
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('depth.rgTitle')}
        </Text>
        <Muted style={{ fontSize: 16 }}>{t('depth.rgIntro')}</Muted>
      </FadeIn>
      <Label>{t('depth.rgWhich')}</Label>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {JOINT_IDS.map((j) => (
          <Chip
            key={j}
            label={t(`depth.j_${j}` as MessageKey)}
            selected={joint === j}
            onPress={() => {
              setJoint(j);
              setSaved(undefined);
            }}
          />
        ))}
      </View>
      <Muted>{t(`depth.how_${joint.split('_')[0]}` as MessageKey)}</Muted>

      {caps.body ? (
        <BodyTrack key={joint} joint={joint} onSave={(d) => save(d, 'body_tracking')} />
      ) : (
        <NoDepth need="body">{joint === 'posture_head' ? <Muted>{t('depth.headNeedsBody')}</Muted> : <PhoneAlong key={joint} onSave={(d) => save(d, 'phone_motion')} />}</NoDepth>
      )}
      <SaveLine state={saved} />
      {saved === 'saved' ? <NumberMeaning card names={[vitalOf(joint)]} refresh={rows} /> : null}
      {mine.length ? (
        <GlassCard gap={6} testID="range-history">
          <TrendBars title={t(`depth.j_${joint}` as MessageKey)} points={mine} show={(v) => `${Math.round(v)}°`} />
          <Muted style={{ fontSize: 13 }}>{t('depth.rgNote')}</Muted>
        </GlassCard>
      ) : null}
      <NextSteps id="range" />
    </Screen>
  );
}

/** Body tracking: 10 seconds of the move; the best angle reached (or, for posture, the usual angle). */
function BodyTrack({ joint, onSave }: { joint: JointId; onSave: (deg: number) => void }) {
  const c = useTheme();
  const t = useT();
  const series = useRef<{ t: number; deg: number }[]>([]);
  const [live, setLive] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [res, setRes] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!running) return;
    const id = setTimeout(() => {
      setRunning(false);
      const s = series.current;
      const r = joint === 'posture_head' ? (s.length ? Math.round(median(s.map((x) => x.deg))) : null) : bestAngle(s);
      setRes(r);
      cue(r != null ? t('depth.rgResult', { n: r }) : t('depth.rgNoBody'));
    }, RECORD_MS);
    return () => clearTimeout(id);
  }, [running, joint, t]);
  return (
    <GlassCard gap={10} testID="range-body">
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('depth.bodyHow')}</Text>
      <DepthCamera
        mode="body"
        height={360}
        label={t('depth.cameraA11y')}
        onBody={(e) => {
          const js: Record<string, P3> = {};
          for (const [k, v] of Object.entries(e.nativeEvent.joints)) js[k] = { x: v[0], y: v[1], z: v[2] };
          const a = e.nativeEvent.tracked ? jointAngle(joint, js) : null;
          setLive(a);
          if (running && a != null) series.current.push({ t: e.nativeEvent.t, deg: a });
        }}
      />
      <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 22, fontWeight: '800', textAlign: 'center' }}>
        {live != null ? `${Math.round(live)}°` : t('depth.rgLooking')}
      </Text>
      {running ? (
        <Muted>{t('depth.rgRecording')}</Muted>
      ) : (
        <GlassButton
          testID="range-start"
          title={t(res !== undefined ? 'depth.again' : 'depth.rgStart')}
          icon="figure.arms.open"
          size="lg"
          onPress={() => {
            series.current = [];
            setRes(undefined);
            setRunning(true);
            tick();
          }}
        />
      )}
      {res != null ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{t('depth.rgResult', { n: res })}</Text>
          <GlassButton testID="range-save" title={t('depth.save')} onPress={() => onSave(res)} />
        </View>
      ) : res === null ? (
        <Text style={{ color: c.danger, fontSize: 16 }}>{t('depth.rgNoBody')}</Text>
      ) : null}
    </GlassCard>
  );
}

/** Phone flat along the limb: hold still at the start, then at the end; the angle between is the range. */
function PhoneAlong({ onSave }: { onSave: (deg: number) => void }) {
  const c = useTheme();
  const t = useT();
  const [avail, setAvail] = useState<boolean | null>(null);
  const [startG, setStartG] = useState<P3 | null>(null);
  const [res, setRes] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    (Platform.OS === 'web' ? Promise.resolve(false) : Accelerometer.isAvailableAsync()).then(setAvail).catch(() => setAvail(false));
  }, []);
  /** One second of readings while the phone is held still. */
  const still = () =>
    new Promise<P3 | null>((resolve) => {
      const xs: P3[] = [];
      Accelerometer.setUpdateInterval(20);
      const sub = Accelerometer.addListener((m) => xs.push({ x: m.x, y: m.y, z: m.z }));
      setTimeout(() => {
        sub.remove();
        // A hand that trembles in place is fine: its average still points one way. Turning during the second is not.
        const half = xs.length >> 1;
        const turned = angleBetween(meanVec(xs.slice(0, half)), meanVec(xs.slice(half)));
        resolve(xs.length >= 10 && spread(xs) < 0.2 && turned < 8 ? meanVec(xs) : null);
      }, 1000);
    });
  const mark = async (which: 'start' | 'end') => {
    setBusy(true);
    setMsg('');
    tick();
    const g = await still();
    setBusy(false);
    if (!g) return setMsg(t('depth.holdStill'));
    if (which === 'start') {
      setStartG(g);
      setRes(null);
      cue(t('depth.startMarked'));
    } else if (startG) {
      const d = rangeFromGravity(startG, g);
      setRes(d);
      cue(t('depth.rgResult', { n: d }));
    }
  };
  if (avail === false) return <Muted>{t('depth.noMotion')}</Muted>;
  return (
    <View style={{ gap: 8 }} testID="range-phone">
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('depth.alongHow')}</Text>
      <GlassButton testID="range-mark-start" title={t(startG ? 'depth.markStartAgain' : 'depth.markStart')} variant={startG ? 'glass' : 'primary'} loading={busy && !startG} disabled={busy} onPress={() => mark('start')} />
      {startG ? <GlassButton testID="range-mark-end" title={t('depth.markEnd')} loading={busy} disabled={busy} onPress={() => mark('end')} /> : null}
      {msg ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.danger }}>
          {msg}
        </Text>
      ) : null}
      {res != null ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{t('depth.rgResult', { n: res })}</Text>
          <GlassButton testID="range-phone-save" title={t('depth.save')} onPress={() => onSave(res)} />
        </View>
      ) : null}
    </View>
  );
}
