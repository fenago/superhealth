import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Switch, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { NumberMeaning } from '@/components/number-meaning';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { lifeSpaceLevel, type Fix } from '@/lib/ambient-math';
import { daylightSensorSupported, loadAmbient, onAmbient, outdoorsSupported, saveAmbient, saveWalk, setHomeHere, todayAmbient, weekLevel, type AmbientSettings, type WalkResult } from '@/lib/ambient';
import { fmtNumber } from '@/lib/format';
import { success } from '@/lib/haptics';

type Today = Awaited<ReturnType<typeof todayAmbient>>;
const mph = (ms: number) => Math.round(ms * 2.237 * 10) / 10;

function Stat({ label, value, a11y }: { label: string; value: string; a11y?: string }) {
  const c = useTheme();
  return (
    <View accessible accessibilityLabel={a11y ?? `${label}: ${value}`} style={{ flexBasis: '47%', flexGrow: 1, gap: 2, paddingVertical: 6 }}>
      <Text style={{ color: c.textSecondary, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{value}</Text>
    </View>
  );
}

function Toggle({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ color: c.text, fontSize: 16, fontWeight: '600', flex: 1 }}>{label}</Text>
      <Switch testID={testID} accessibilityLabel={label} value={value} onValueChange={onChange} />
    </View>
  );
}

/**
 * Outdoors: outdoor walking speed, time outside and life-space (how far from home a person gets),
 * plus daylight. Off by default; location is "while using the app" only and never leaves the phone.
 * Only daily summaries are saved to the person's record (src/lib/ambient.ts).
 */
export default function Outdoors() {
  const c = useTheme();
  const t = useT();
  const [s, setS] = useState<AmbientSettings | null>(null);
  const [today, setToday] = useState<Today | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [recording, setRecording] = useState(false);
  const [secs, setSecs] = useState(0);
  const [result, setResult] = useState<WalkResult | null>(null);
  const fixes = useRef<Fix[]>([]);
  const watch = useRef<{ remove(): void } | null>(null);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    setS(await loadAmbient());
    setToday(await todayAmbient().catch(() => null));
    setLevel(await weekLevel().catch(() => null));
  }, []);

  useEffect(() => {
    // Deferred, like steps.tsx: the first render isn't held up, and settings changes re-read.
    const first = setTimeout(refresh, 0);
    const off = onAmbient(() => {
      refresh();
    });
    return () => {
      clearTimeout(first);
      off();
    };
  }, [refresh]);

  useEffect(
    () => () => {
      watch.current?.remove();
      if (tick.current) clearInterval(tick.current);
    },
    [],
  );

  const turnOutdoors = async (on: boolean) => {
    setNote('');
    if (on) {
      const p = await Location.requestForegroundPermissionsAsync().catch(() => null);
      if (!p?.granted) return setNote(t('tools.amb_locDenied'));
    }
    await saveAmbient({ outdoors: on });
    if (!on) setNote(t('tools.amb_offNote'));
  };

  const homeHere = async () => {
    setNote('');
    const p = await Location.requestForegroundPermissionsAsync().catch(() => null);
    if (!p?.granted) return setNote(t('tools.amb_locDenied'));
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
    if (!pos) return setNote(t('tools.amb_noFix'));
    await setHomeHere(pos.coords.latitude, pos.coords.longitude);
    success();
    setNote(t('tools.amb_homeSet'));
  };

  const start = async () => {
    setNote('');
    setResult(null);
    const p = await Location.requestForegroundPermissionsAsync().catch(() => null);
    if (!p?.granted) return setNote(t('tools.amb_locDenied'));
    fixes.current = [];
    setSecs(0);
    try {
      watch.current = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 }, (pos) => {
        fixes.current.push({ t: pos.timestamp, lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy });
      });
    } catch {
      return setNote(t('tools.amb_noFix'));
    }
    const t0 = Date.now();
    tick.current = setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 1000);
    setRecording(true);
  };

  const stop = async () => {
    watch.current?.remove();
    watch.current = null;
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
    setRecording(false);
    setNote(t('tools.amb_saving'));
    try {
      const r = await saveWalk(fixes.current);
      fixes.current = [];
      setResult(r);
      setNote(r.saved ? t('tools.amb_savedWhere') : '');
      if (r.saved) success();
      refresh();
    } catch (e) {
      setNote(t('tools.amb_saveFailed', { why: e instanceof Error ? e.message : String(e) }));
    }
  };

  if (!outdoorsSupported) {
    return (
      <Screen noTopInset>
        <Card>
          <H level={3}>{t('tools.n_outdoors')}</H>
          <Muted>{t('tools.amb_phoneOnly')}</Muted>
        </Card>
      </Screen>
    );
  }

  const on = !!s?.outdoors;
  const mm = Math.floor(secs / 60);
  const ss = String(secs % 60).padStart(2, '0');
  const lvl = level ?? (today?.lifeKm != null ? lifeSpaceLevel(today.lifeKm) : null);

  return (
    <Screen noTopInset>
      <Card>
        <H level={3}>{t('tools.amb_title')}</H>
        <Muted>{t('tools.amb_what')}</Muted>
        <Toggle testID="outdoors-toggle" label={t('tools.amb_toggle')} value={on} onChange={turnOutdoors} />
        <Muted style={{ fontSize: 13.5 }}>{t('tools.amb_privacy')}</Muted>
      </Card>

      {note ? (
        <Card>
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15 }}>
            {note}
          </Text>
        </Card>
      ) : null}

      {on ? (
        <>
          <Card>
            <H level={3}>{t('tools.amb_today')}</H>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Stat
                label={t('tools.amb_speed')}
                value={today?.speed != null ? t('tools.amb_speedVal', { ms: fmtNumber(today.speed), mph: fmtNumber(mph(today.speed)) }) : '–'}
              />
              <Stat label={t('tools.amb_outside')} value={today?.outside != null ? t('tools.amb_minutes', { n: fmtNumber(today.outside) }) : '–'} />
              <Stat label={t('tools.amb_farthest')} value={today?.lifeKm != null ? t('tools.amb_km', { n: fmtNumber(today.lifeKm) }) : '–'} />
              <Stat label={t('tools.amb_level')} value={lvl != null ? t('tools.amb_levelVal', { n: lvl }) : '–'} />
            </View>
            <Muted style={{ fontSize: 13 }}>{t('tools.amb_levels')}</Muted>
          </Card>

          <Card>
            <H level={3}>{t('tools.amb_walkTitle')}</H>
            <Muted>{t('tools.amb_walkHow')}</Muted>
            {recording ? (
              <>
                <Text accessibilityLabel={t('tools.amb_recordingA11y', { m: mm, s: secs % 60 })} style={{ color: c.text, fontSize: 40, fontWeight: '800', textAlign: 'center' }}>
                  {`${mm}:${ss}`}
                </Text>
                <Button testID="outdoors-stop" title={t('tools.amb_stop')} onPress={stop} />
              </>
            ) : (
              <Button testID="outdoors-start" title={t('tools.amb_start')} onPress={start} />
            )}
            {result ? (
              <Muted testID="outdoors-result">
                {result.speed != null
                  ? t('tools.amb_result', { ms: fmtNumber(result.speed), mph: fmtNumber(mph(result.speed)), n: result.minutesOutside })
                  : t('tools.amb_noSegment')}
              </Muted>
            ) : null}
          </Card>

          <Card>
            <H level={3}>{t('tools.amb_homeTitle')}</H>
            <Muted>{s?.home ? t(s.homeBy === 'me' ? 'tools.amb_homeMine' : 'tools.amb_homeAuto') : t('tools.amb_homeNone')}</Muted>
            <Button testID="outdoors-home" title={t('tools.amb_homeHere')} variant="ghost" onPress={homeHere} />
          </Card>
        </>
      ) : null}

      <Card>
        <H level={3}>{t('tools.amb_dayTitle')}</H>
        {daylightSensorSupported ? (
          <>
            <Muted>{t('tools.amb_dayAndroid')}</Muted>
            <Toggle testID="daylight-toggle" label={t('tools.amb_dayToggle')} value={!!s?.daylight} onChange={(v) => saveAmbient({ daylight: v })} />
            {today?.light != null ? <Muted>{t('tools.amb_dayToday', { n: fmtNumber(today.light) })}</Muted> : null}
          </>
        ) : (
          <>
            <Muted>{Platform.OS === 'ios' ? t('tools.amb_dayIos') : t('tools.amb_phoneOnly')}</Muted>
            <Button title={t('tools.amb_openHealth')} variant="ghost" onPress={() => router.push('/tools/health' as never)} />
          </>
        )}
      </Card>

      <NumberMeaning card older names={['Outdoor walking speed', 'Life-space level']} refresh={result} />
      <NextSteps id="outdoors" />
    </Screen>
  );
}
