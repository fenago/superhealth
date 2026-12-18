import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { CheckGuide } from '@/components/check-guide';
import { CallRow, DepthCamera, NoDepth, SaveLine, TrendBars, useDepthCaps } from '@/components/depth-ui';
import { NextSteps } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Field, Label } from '@/components/tool-ui';
import { RideNote } from '@/components/moving-note';
import { NumberMeaning } from '@/components/number-meaning';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { loadBody } from '@/lib/body-basics';
import { saveCheck, useChecks } from '@/lib/depth-checks';
import { cmToIn, DEPTH_VITALS, inToCmExact, measureLeg, weekChange, type P3, type SwellingResult } from '@/lib/depth-math';
import { success } from '@/lib/haptics';
import { cue } from '@/lib/voice-cues';
import { usePeople } from '@/lib/people';
import type { DepthViewRef } from '../../../../modules/depth-sense';

/**
 * Leg or ankle swelling (Doctor promise). A LiDAR scan of the lower leg: the circumference 10 cm above the floor and
 * the volume from 4 to 30 cm up, the same heights every time so week-to-week numbers compare. Phones without a
 * depth sensor use a tape measure at the same height. Saved as vitals 'Ankle circumference' (cm, shown in the
 * person's units from body basics) and 'Leg volume' (mL), with the side in `context`. Numbers only; never a diagnosis.
 */
type Side = 'left' | 'right';

export default function Swelling() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const caps = useDepthCaps();
  const [metric, setMetric] = useState(false);
  const [side, setSide] = useState<Side>('left');
  const { rows, reload } = useChecks(active, [DEPTH_VITALS.ankle, DEPTH_VITALS.legVolume]);
  const [saved, setSaved] = useState<'saved' | 'failed' | null | undefined>(undefined);

  useEffect(() => {
    loadBody(active)
      .then((b) => setMetric(b.units === 'metric'))
      .catch(() => {});
  }, [active]);

  const showLen = (cm: number) => (metric ? t('depth.cm', { n: cm.toFixed(1) }) : t('depth.in', { n: cmToIn(cm).toFixed(1) }));
  const ctx = side === 'left' ? 'left leg' : 'right leg';
  const ankle = (rows ?? []).filter((r) => r.name === DEPTH_VITALS.ankle && r.context === ctx).map((r) => ({ at: r.at, value: r.value }));
  const vol = (rows ?? []).filter((r) => r.name === DEPTH_VITALS.legVolume && r.context === ctx).map((r) => ({ at: r.at, value: r.value }));
  const wk = weekChange(ankle);

  const save = async (ankleCm: number | null, volumeMl: number | null, tool: string) => {
    let st: 'saved' | 'failed' | null = null;
    if (ankleCm != null) st = await saveCheck(active, { name: DEPTH_VITALS.ankle, value: ankleCm, unit: 'cm', tool, context: ctx });
    if (volumeMl != null && st !== 'failed') st = await saveCheck(active, { name: DEPTH_VITALS.legVolume, value: volumeMl, unit: 'mL', tool, context: ctx });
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
          {t('depth.swTitle')}
        </Text>
        <Muted style={{ fontSize: 16 }}>{t('depth.swIntro')}</Muted>
      </FadeIn>

      <GlassCard tint="danger" gap={8} testID="swelling-safety">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('depth.swSafetyTitle')}
        </Text>
        <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('depth.swSafety')}</Text>
        <CallRow doctor />
      </GlassCard>

      <Label>{t('depth.whichLeg')}</Label>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 8 }}>
        <Chip label={t('depth.leftLeg')} selected={side === 'left'} onPress={() => setSide('left')} />
        <Chip label={t('depth.rightLeg')} selected={side === 'right'} onPress={() => setSide('right')} />
      </View>

      {caps.depth ? (
        <LegScan showLen={showLen} onSave={(r) => save(r.ankleCm, r.volumeMl, 'depth_camera')} />
      ) : (
        <NoDepth need="depth">
          <TapeEntry metric={metric} setMetric={setMetric} onSave={(cm) => save(cm, null, 'tape')} />
        </NoDepth>
      )}
      <SaveLine state={saved} />
      {saved === 'saved' ? <NumberMeaning card names={[DEPTH_VITALS.ankle, DEPTH_VITALS.legVolume]} refresh={rows} /> : null}

      {ankle.length ? (
        <GlassCard gap={8} testID="swelling-history">
          <TrendBars title={t('depth.ankleTrend')} points={ankle} show={(v) => (metric ? v.toFixed(1) : cmToIn(v).toFixed(1))} />
          {wk ? <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t(wk.delta === 0 ? 'depth.wkSame' : wk.delta > 0 ? 'depth.wkUp' : 'depth.wkDown', { d: showLen(Math.abs(wk.delta)), days: wk.days })}</Text> : <Muted>{t('depth.wkNone')}</Muted>}
          {vol.length ? <TrendBars title={t('depth.volTrend')} points={vol} show={(v) => `${Math.round(v)}`} /> : null}
          <Muted style={{ fontSize: 13 }}>{t('depth.swNote')}</Muted>
        </GlassCard>
      ) : null}
      <NextSteps id="swelling" />
    </Screen>
  );
}

/** The LiDAR scan: start, walk the phone around the lower leg, stop; the result shows before anything is saved. */
function LegScan({ showLen, onSave }: { showLen: (cm: number) => string; onSave: (r: SwellingResult) => void }) {
  const c = useTheme();
  const t = useT();
  const ref = useRef<DepthViewRef>(null);
  const [scanning, setScanning] = useState(false);
  const [points, setPoints] = useState(0);
  const [res, setRes] = useState<SwellingResult | null>(null);
  const [err, setErr] = useState('');

  const start = async () => {
    setRes(null);
    setErr('');
    setPoints(0);
    try {
      await ref.current!.startScan();
      setScanning(true);
      cue(t('depth.scanStarted'));
    } catch {
      setErr(t('depth.captureFailed'));
    }
  };
  const stop = async () => {
    try {
      const out = await ref.current!.stopScan();
      const pts: P3[] = [];
      for (let i = 0; i + 2 < out.points.length; i += 3) pts.push({ x: out.points[i], y: out.points[i + 1], z: out.points[i + 2] });
      const r = measureLeg(pts, out.floorY);
      setRes(r);
      cue(r.ok && r.ankleCm != null ? t('depth.scanResult', { c: showLen(r.ankleCm) }) : t('depth.scanMore'));
    } catch {
      setErr(t('depth.captureFailed'));
    }
    setScanning(false);
  };

  return (
    <GlassCard gap={10} testID="swelling-scan">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('depth.scanTitle')}
      </Text>
      <CheckGuide pose="ankle" how={t('depth.scanHow')} />
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('depth.scanHow')}</Text>
      <DepthCamera ref={ref} mode="scan" height={320} label={t('depth.cameraA11y')} onStatus={(e) => e.nativeEvent.points != null && setPoints(e.nativeEvent.points)} />
      {scanning ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 16 }}>
            {t('depth.scanPoints', { n: points })}
          </Text>
          <GlassButton testID="swelling-stop" title={t('depth.scanStop')} icon="stop.fill" size="lg" onPress={stop} />
        </>
      ) : (
        <GlassButton testID="swelling-start" title={t(res ? 'depth.scanAgain' : 'depth.scanStart')} icon="viewfinder" size="lg" onPress={start} />
      )}
      {res ? (
        res.ok && res.ankleCm != null ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{t('depth.scanResult', { c: showLen(res.ankleCm) })}</Text>
            {res.volumeMl != null ? <Text style={{ color: c.text, fontSize: 16 }}>{t('depth.volResult', { v: res.volumeMl })}</Text> : null}
            <GlassButton testID="swelling-save" title={t('depth.save')} onPress={() => onSave(res)} />
          </View>
        ) : (
          <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 16 }}>
            {t('depth.scanMore')}
          </Text>
        )
      ) : null}
      {err ? <Text style={{ color: c.danger }}>{err}</Text> : null}
    </GlassCard>
  );
}

/** No depth sensor: a tape measure at the same height, typed as a plain number with a cm / in switch. */
function TapeEntry({ metric, setMetric, onSave }: { metric: boolean; setMetric: (m: boolean) => void; onSave: (cm: number) => void }) {
  const t = useT();
  const [v, setV] = useState('');
  const n = parseFloat(v.replace(',', '.'));
  const cm = Number.isFinite(n) && n > 0 ? (metric ? n : inToCmExact(n)) : null;
  const ok = cm != null && cm >= 10 && cm <= 80;
  return (
    <View style={{ gap: 8 }} testID="swelling-tape">
      <Label>{t('depth.tapeTitle')}</Label>
      <Muted>{t('depth.tapeHow')}</Muted>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Field testID="swelling-tape-value" value={v} onChangeText={setV} keyboardType="decimal-pad" placeholder={metric ? '24.5' : '9.6'} accessibilityLabel={t('depth.tapeTitle')} />
        </View>
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 6 }}>
          <Chip label="cm" selected={metric} onPress={() => setMetric(true)} />
          <Chip label="in" selected={!metric} onPress={() => setMetric(false)} />
        </View>
      </View>
      {v && !ok ? <Muted>{t('depth.tapeRange')}</Muted> : null}
      <GlassButton testID="swelling-tape-save" title={t('depth.save')} disabled={!ok} onPress={() => cm != null && onSave(Math.round(cm * 10) / 10)} />
    </View>
  );
}
