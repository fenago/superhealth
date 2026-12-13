import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Bullets, Links } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { loadForm } from '@/lib/profile';
import { addReminder, askPermission, supported } from '@/lib/reminders';
import { useT } from '@/i18n';
import { aqiBand, conditions, heatBand, nwsAlerts, type Alert, type Conditions } from '@/lib/weather';

const HEAT_RISK = ['c_heart', 'c_bp', 'c_sugar', 'c_kidney', 's_preg'];

/** Heat, hurricane, flood and air-quality alerts for where you are, explained for your own health. */
export default function Alerts() {
  const c = useTheme();
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [now, setNow] = useState<Conditions | null>(null);
  const [sensitive, setSensitive] = useState(false);
  const [daily, setDaily] = useState(false);

  const check = async () => {
    setErr('');
    setBusy(true);
    try {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) throw new Error(t('toolsa.alertsLocationOff'));
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
      const { latitude: la, longitude: lo } = pos.coords;
      const [a, w, f] = await Promise.all([nwsAlerts(la, lo).catch(() => []), conditions(la, lo), loadForm()]);
      setAlerts(a);
      setNow(w);
      setSensitive(!!f && (f.on.some((id) => HEAT_RISK.includes(id)) || parseInt(f.age, 10) >= 65));
    } catch (e: any) {
      setErr(e?.message ?? t('toolsa.alertsCouldntCheck'));
    } finally {
      setBusy(false);
    }
  };

  const heat = now?.maxFeelsF != null ? heatBand(now.maxFeelsF) : null;
  const air = now?.aqi != null ? aqiBand(now.aqi) : null;
  const hurricane = alerts?.some((a) => /hurricane|tropical|storm surge|flood/i.test(a.event));
  const col = (l: number) => [c.primary, c.accent, c.danger, c.danger, c.danger][l];

  return (
    <Screen noTopInset>
      <Muted>{t('toolsa.alertsIntro')}</Muted>
      <Button title={busy ? t('toolsa.alertsChecking') : alerts ? t('toolsa.alertsCheckAgain') : t('toolsa.alertsCheckHere')} onPress={check} testID="alerts-go" />
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

      {alerts?.map((a) => (
        <Card key={a.headline} style={{ borderColor: c.danger }}>
          <Text style={{ color: c.danger, fontWeight: '800', fontSize: 17 }}>⚠️ {a.event}</Text>
          <Text style={{ color: c.text, fontSize: 14.5 }}>{a.headline}</Text>
          {a.instruction ? <Muted>{a.instruction.replace(/\s+/g, ' ').slice(0, 500)}</Muted> : null}
        </Card>
      ))}
      {alerts && !alerts.length ? <Muted>{t('toolsa.alertsNone')}</Muted> : null}

      {heat ? (
        <Card style={{ borderColor: col(heat.level) }}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>
            {t('toolsa.alertsHeatTitle', { temp: Math.round(now!.maxFeelsF!), label: heat.label })}
          </Text>
          {heat.level >= 1 ? (
            <Bullets
              items={[
                t('toolsa.alertsHeatWater'),
                t('toolsa.alertsHeatAc'),
                t('toolsa.alertsHeatCar'),
                ...(sensitive ? [t('toolsa.alertsHeatSensitive')] : []),
                t('toolsa.alertsHeatStroke'),
              ]}
            />
          ) : null}
        </Card>
      ) : null}

      {air ? (
        <Card style={{ borderColor: col(Math.min(air.level, 4)) }}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>
            {t('toolsa.alertsAirTitle', { aqi: now!.aqi!, label: air.label })}
          </Text>
          {air.level >= 2 ? (
            <Bullets items={[t('toolsa.alertsAirLimit'), t('toolsa.alertsAirWindows'), t('toolsa.alertsAirMask'), t('toolsa.alertsAirInhaler')]} />
          ) : (
            <Muted>{t('toolsa.alertsAirFine')}</Muted>
          )}
        </Card>
      ) : null}

      {hurricane ? (
        <Card style={{ borderColor: c.danger }}>
          <Bullets
            title={t('toolsa.alertsStormTitle')}
            items={[
              t('toolsa.alertsStormMeds'),
              t('toolsa.alertsStormBag'),
              t('toolsa.alertsStormInsulin'),
              t('toolsa.alertsStormShelter'),
              t('toolsa.alertsStormGenerator'),
            ]}
          />
          <Button title={t('toolsa.alertsMedList')} variant="ghost" onPress={() => router.push('/tools/doctor-report')} />
        </Card>
      ) : null}

      {supported && alerts ? (
        <Button
          title={daily ? t('toolsa.alertsDailySet') : t('toolsa.alertsRemindDaily')}
          variant="ghost"
          onPress={async () => {
            if (await askPermission()) {
              await addReminder({ title: 'Check today’s heat, air and storm alerts', repeat: 'daily', hour: 8, minute: 0 });
              setDaily(true);
            }
          }}
        />
      ) : null}
      <View />
      <Links
        links={[
          [t('toolsa.alertsLinkShelter'), 'https://snr.floridadisaster.org'],
          [t('toolsa.alertsLinkReady'), 'https://www.ready.gov/plan'],
          [t('toolsa.alertsLinkAirNow'), 'https://www.airnow.gov'],
        ]}
      />
      <Muted>{t('toolsa.alertsSources')}</Muted>
      <NextSteps id="alerts" />
    </Screen>
  );
}
