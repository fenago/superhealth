import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Switch, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { SavedToRecord } from '@/components/saved-to-record';
import { Crisis988Buttons } from '@/components/red-flag-card';
import { GlassCard } from '@/components/glass';
import { OfficialAlerts } from '@/components/official-alerts';
import { Button, Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useT, type MessageKey } from '@/i18n';
import { useTheme } from '@/hooks/use-theme';
import { ensureChannel } from '@/lib/geofence';
import { announce, tick } from '@/lib/haptics';
import { useMemory } from '@/lib/memory';
import { pickNotify, tuneAll, type OfficialAlert } from '@/lib/official-weather';
import { activeId } from '@/lib/people';
import { dbAvailable } from '@/lib/db';
import type { RecordState } from '@/lib/readings';
import { loadDayLogs, saveWeatherDays, setSymptomDay } from '@/lib/sensor-store';
import AsyncStorage from '@/lib/store';
import { daysToGo, findLinks, forecastWarnings, lowMoodDays, riskAlerts, riskGroups, SYMPTOMS, type DayLog, type Link, type RiskGroup, type Symptom } from '@/lib/triggers';
import { fetchOfficialAlerts, fetchWeather, readBarometer, type WeatherPack } from '@/lib/weather-triggers';

const WARN_KEY = 'hsl-trigger-warn';
const WARN_SENT = 'hsl-trigger-warn-day';
const CHANNEL = 'weather';
/** Official alerts already notified (notifyKey → time), so each one is sent once. */
const NWS_SEEN = 'hsl-nws-seen';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Weather and pressure triggers: one-tap symptom check-ins, local weather, personal patterns and heads-ups. */
export default function Triggers() {
  const c = useTheme();
  const t = useT();
  const mem = useMemory();
  const [logs, setLogs] = useState<DayLog[]>([]);
  const [wx, setWx] = useState<WeatherPack | null>(null);
  const [baro, setBaro] = useState<number | null | undefined>(undefined);
  const [state, setState] = useState<'idle' | 'loading' | 'noLoc' | 'error' | 'ok'>('idle');
  const [warn, setWarn] = useState(false);
  const [official, setOfficial] = useState<{ alerts: OfficialAlert[]; at: Date } | null>(null);
  const [officialFailed, setOfficialFailed] = useState(false);
  const [rec, setRec] = useState<RecordState>(null);

  const day = today();
  const todayLog = logs.find((l) => l.date === day);

  const reload = useCallback(async () => setLogs(await loadDayLogs(activeId()).catch(() => [])), []);

  const getWeather = useCallback(
    async (ask: boolean) => {
      if (Platform.OS === 'web' && !ask) return setState('noLoc');
      setState('loading');
      try {
        const perm = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
        if (!perm.granted) return setState('noLoc');
        const pos = await Location.getLastKnownPositionAsync().then((p) => p ?? Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }));
        const { latitude: la, longitude: lo } = pos.coords;
        const [w, b, o] = await Promise.all([fetchWeather(la, lo), readBarometer(), fetchOfficialAlerts(la, lo).catch(() => null)]);
        setBaro(b);
        setOfficial(o);
        setOfficialFailed(!o);
        if (!w) return setState('error');
        setWx(w);
        setState('ok');
        await saveWeatherDays(Object.fromEntries(Object.entries(w.days).filter(([d]) => d <= w.today)));
        reload();
      } catch {
        setState('error');
      }
    },
    [reload],
  );

  useEffect(() => {
    loadDayLogs(activeId())
      .then(setLogs)
      .catch(() => {});
    // Weather only if location was already allowed; otherwise the person taps "Use my location".
    Location.getForegroundPermissionsAsync()
      .then((p) => (p.granted ? getWeather(false) : setState('noLoc')))
      .catch(() => setState('noLoc'));
    AsyncStorage.getItem(WARN_KEY).then((v) => setWarn(v === '1'));
  }, [getWeather]);

  const links: Link[] = useMemo(() => {
    // Weather for days without a fresh fetch comes from what was saved; the fetched pack fills the rest.
    const merged = logs.map((l) => ({ ...(wx?.days[l.date] ?? {}), ...l }));
    return findLinks(merged);
  }, [logs, wx]);

  const tomorrow = wx ? (wx.days[wx.tomorrow] ?? null) : null;
  const warnings = forecastWarnings(tomorrow, links);
  const age = parseInt(mem.form.age, 10);
  const groups = riskGroups(
    mem.form.on,
    mem.facts.map((f) => f.text),
    Number.isFinite(age) ? age : null,
  );
  const alerts = riskAlerts(wx ? { ...wx.days[wx.today], ...maxDay(wx.days[wx.today], tomorrow) } : null, groups);
  const groupKey = groups.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tuned = useMemo(() => (official ? tuneAll(official.alerts, groups) : null), [official, groupKey]);

  // An official alert that matters for this person: one notification per alert, only when heads-ups are on.
  // Lock-screen words are generic: the event name, never the person's conditions.
  useEffect(() => {
    if (!warn || !tuned?.length || Platform.OS === 'web') return;
    (async () => {
      const seen = JSON.parse((await AsyncStorage.getItem(NWS_SEEN)) ?? '{}') as Record<string, number>;
      const { notify, seen: next } = pickNotify(tuned, seen);
      await AsyncStorage.setItem(NWS_SEEN, JSON.stringify(next));
      if (!notify.length) return;
      await ensureChannel(CHANNEL, t('triggers.channel'));
      for (const n of notify)
        await Notifications.scheduleNotificationAsync({
          content: { title: t('wxalerts.nTitle'), body: t('wxalerts.nBody', { event: n.alert.event }), data: { url: '/tools/triggers' } },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(Date.now() + 5_000), channelId: CHANNEL },
        }).catch(() => null);
    })();
  }, [warn, tuned, t]);

  // Heads-up notification for this evening, once a day, when on and a pattern is in tomorrow's forecast.
  const w0 = warnings[0];
  const warnText = w0 ? t('triggers.warnLine', { trigger: t(`triggers.t_${w0.trigger}` as MessageKey), symptom: t(`triggers.y_${w0.symptom}` as MessageKey) }) : '';
  useEffect(() => {
    if (!warn || !warnText || Platform.OS === 'web') return;
    (async () => {
      if ((await AsyncStorage.getItem(WARN_SENT)) === day) return;
      const at = new Date();
      at.setHours(19, 0, 0, 0);
      if (at.getTime() < Date.now() + 60_000) at.setTime(Date.now() + 60_000);
      await ensureChannel(CHANNEL, t('triggers.channel'));
      await AsyncStorage.setItem(WARN_SENT, day);
      await Notifications.scheduleNotificationAsync({
        // Generic words on the lock screen: never the symptom (mood, asthma…) or the trigger.
        content: { title: t('triggers.nWarnTitle'), body: t('triggers.nWarnBody'), data: { url: '/tools/triggers' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
      }).catch(() => null);
    })();
  }, [warn, warnText, day, t]);

  const tap = async (s: Symptom | 'none') => {
    tick();
    const cur = todayLog?.symptoms ?? [];
    const next = s === 'none' ? [] : cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s];
    // Kept in the health record (symptom_days, shown in My Care as "Daily symptom check-ins").
    const ok = await setSymptomDay(activeId(), day, next).then(
      () => true,
      () => false,
    );
    setRec(ok ? (dbAvailable ? 'saved' : null) : 'failed');
    if (!ok) return;
    await reload();
    announce(next.length ? t('triggers.loggedToday', { list: next.map((x) => t(`triggers.s_${x}` as MessageKey)).join(', ') }) : t('triggers.loggedNone'));
  };

  const setWarnOn = async (v: boolean) => {
    setWarn(v);
    await AsyncStorage.setItem(WARN_KEY, v ? '1' : '0');
    if (v && Platform.OS !== 'web') await Notifications.requestPermissionsAsync().catch(() => null);
  };

  const groupWords = (gs: RiskGroup[]) => {
    const w = gs.map((g) => t(`triggers.g_${g}` as MessageKey));
    return w.length > 1 ? `${w.slice(0, -1).join(', ')} ${t('triggers.and')} ${w[w.length - 1]}` : (w[0] ?? '');
  };
  const pct = (x: number) => Math.round(x * 100);
  const togo = daysToGo(logs);
  const feels = Math.round(Math.max(wx?.days[wx.today]?.feelsMaxF ?? -999, tomorrow?.feelsMaxF ?? -999));
  const aqi = Math.round(Math.max(wx?.days[wx.today]?.aqiMax ?? -1, tomorrow?.aqiMax ?? -1));

  return (
    <Screen noTopInset>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('triggers.title')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{t('triggers.sub')}</Muted>
      </View>

      <GlassCard gap={10} testID="triggers-today">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('triggers.todayH')}
        </Text>
        <Muted>{t('triggers.todayHint')}</Muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {SYMPTOMS.map((s) => (
            <Chip key={s} label={t(`triggers.s_${s}` as MessageKey)} selected={!!todayLog?.symptoms.includes(s)} onPress={() => tap(s)} />
          ))}
          <Chip label={t('triggers.none')} selected={!!todayLog && !todayLog.symptoms.length} onPress={() => tap('none')} />
        </View>
        {todayLog ? (
          <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 14 }}>
            {todayLog.symptoms.length ? t('triggers.loggedToday', { list: todayLog.symptoms.map((x) => t(`triggers.s_${x}` as MessageKey)).join(', ') }) : t('triggers.loggedNone')}
          </Text>
        ) : null}
        <SavedToRecord state={rec} testID="triggers-saved" />
      </GlassCard>

      {lowMoodDays(logs, day) >= 5 ? (
        <GlassCard gap={10} testID="triggers-mood-988">
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23, fontWeight: '600' }}>{t('triggers.moodCrisis')}</Text>
          <Crisis988Buttons />
        </GlassCard>
      ) : null}

      <OfficialAlerts tuned={tuned} checkedAt={official?.at ?? null} failed={officialFailed && state === 'ok'} groupWords={groupWords} />

      {warnings.length || alerts.length ? (
        <GlassCard tint="accent" gap={10} testID="triggers-warnings">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('triggers.alertsH')}
          </Text>
          {warnings.map((w) => (
            <View key={`${w.symptom}-${w.trigger}`} style={{ gap: 4 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '600', lineHeight: 22 }}>
                {t('triggers.warnLine', { trigger: t(`triggers.t_${w.trigger}` as MessageKey), symptom: t(`triggers.y_${w.symptom}` as MessageKey) })}
              </Text>
              <Muted>{t(`triggers.tip_${w.symptom}` as MessageKey)}</Muted>
            </View>
          ))}
          {alerts.map((a) => (
            <Text key={a.kind} style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
              {t(`triggers.a_${a.kind}` as MessageKey, { f: feels, aqi, groups: groupWords(a.groups) })}
            </Text>
          ))}
          {warnings.length ? <Button title={t('triggers.doctor')} variant="ghost" onPress={() => router.push('/need/doctor' as never)} testID="triggers-doctor" /> : null}
        </GlassCard>
      ) : null}

      <GlassCard gap={6} testID="triggers-now">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('triggers.nowH')}
        </Text>
        {state === 'loading' ? <Muted>{t('triggers.loading')}</Muted> : null}
        {state === 'noLoc' || state === 'idle' ? (
          <>
            <Muted>{t('triggers.locOff')}</Muted>
            <Button title={t('triggers.allowLoc')} variant="ghost" onPress={() => getWeather(true)} testID="triggers-loc" />
          </>
        ) : null}
        {state === 'error' ? <Muted>{t('triggers.noWeather')}</Muted> : null}
        {wx ? (
          <>
            {baro != null || wx.pressureNow != null ? (
              <Text style={{ color: c.text, fontSize: 16 }}>
                {t('triggers.pressure', { hpa: Math.round(baro ?? wx.pressureNow!) })} · {t(baro != null ? 'triggers.sourceBaro' : 'triggers.sourceForecast')}
              </Text>
            ) : null}
            {baro === null ? <Muted style={{ fontSize: 12.5 }}>{t('triggers.baroNone')}</Muted> : null}
            {wx.feelsNow != null ? <Text style={{ color: c.text, fontSize: 16 }}>{t('triggers.feels', { f: Math.round(wx.feelsNow) })}</Text> : null}
            {wx.humidityNow != null ? <Text style={{ color: c.text, fontSize: 16 }}>{t('triggers.humidity', { pct: Math.round(wx.humidityNow) })}</Text> : null}
            {wx.aqiNow != null ? <Text style={{ color: c.text, fontSize: 16 }}>{t('triggers.aqi', { aqi: Math.round(wx.aqiNow) })}</Text> : null}
            <Text style={{ color: c.text, fontSize: 16 }}>{wx.pollenNow != null ? t('triggers.pollen', { n: Math.round(wx.pollenNow) }) : t('triggers.pollenNone')}</Text>
          </>
        ) : null}
      </GlassCard>

      <GlassCard gap={10} testID="triggers-links">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('triggers.linksH')}
        </Text>
        {togo > 0 ? <Muted>{t('triggers.toGo', { n: togo })}</Muted> : null}
        {togo === 0 && !links.length ? <Muted>{t('triggers.noLinks')}</Muted> : null}
        {links.map((l) => (
          <View key={`${l.symptom}-${l.trigger}`} style={{ gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
              {t('triggers.linkLine', { symptom: t(`triggers.y_${l.symptom}` as MessageKey), with: pct(l.rateWith), without: pct(l.rateWithout), trigger: t(`triggers.tl_${l.trigger}` as MessageKey) })}
            </Text>
            <Muted>{t('triggers.linkConf', { conf: t(`triggers.c_${l.confidence}` as MessageKey), n: l.n })}</Muted>
          </View>
        ))}
      </GlassCard>

      <GlassCard gap={6}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{t('triggers.warnMe')}</Text>
          <Switch value={warn} onValueChange={setWarnOn} accessibilityLabel={t('triggers.warnMe')} testID="triggers-warn" />
        </View>
        <Muted>{warn ? t('triggers.warnOn') : t('triggers.warnOff')}</Muted>
        {warn ? <Muted>{t('wxalerts.warnAlso')}</Muted> : null}
      </GlassCard>

      <Muted style={{ fontSize: 12.5 }}>
        {t('triggers.note')} {t('triggers.privacy')} {t('wxalerts.privacy')}
      </Muted>
      <NextSteps id="triggers" />
    </Screen>
  );
}

/** The worse of today and tomorrow, for heat and air heads-ups. */
function maxDay(a: WeatherPack['days'][string] | undefined, b: WeatherPack['days'][string] | null) {
  const m = (x?: number | null, y?: number | null) => (x == null ? (y ?? null) : y == null ? x : Math.max(x, y));
  return { feelsMaxF: m(a?.feelsMaxF, b?.feelsMaxF), tempMaxF: m(a?.tempMaxF, b?.tempMaxF), aqiMax: m(a?.aqiMax, b?.aqiMax), pollenMax: m(a?.pollenMax, b?.pollenMax) };
}
