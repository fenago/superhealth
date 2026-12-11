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
import { aqiBand, conditions, heatBand, nwsAlerts, type Alert, type Conditions } from '@/lib/weather';

const HEAT_RISK = ['c_heart', 'c_bp', 'c_sugar', 'c_kidney', 's_preg'];

/** Heat, hurricane, flood and air-quality alerts for where you are, explained for your own health. */
export default function Alerts() {
  const c = useTheme();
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
      if (!granted) throw new Error('Location is off. Allow it in Settings to check alerts where you are.');
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
      const { latitude: la, longitude: lo } = pos.coords;
      const [a, w, f] = await Promise.all([nwsAlerts(la, lo).catch(() => []), conditions(la, lo), loadForm()]);
      setAlerts(a);
      setNow(w);
      setSensitive(!!f && (f.on.some((id) => HEAT_RISK.includes(id)) || parseInt(f.age, 10) >= 65));
    } catch (e: any) {
      setErr(e?.message ?? 'Couldn’t check right now.');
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
      <Muted>Heat, smoke and storms are health emergencies, especially with heart, kidney or blood sugar problems, in pregnancy and over 65. Check today’s conditions where you are.</Muted>
      <Button title={busy ? 'Checking…' : alerts ? 'Check again' : 'Check where I am'} onPress={check} testID="alerts-go" />
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

      {alerts?.map((a) => (
        <Card key={a.headline} style={{ borderColor: c.danger }}>
          <Text style={{ color: c.danger, fontWeight: '800', fontSize: 17 }}>⚠️ {a.event}</Text>
          <Text style={{ color: c.text, fontSize: 14.5 }}>{a.headline}</Text>
          {a.instruction ? <Muted>{a.instruction.replace(/\s+/g, ' ').slice(0, 500)}</Muted> : null}
        </Card>
      ))}
      {alerts && !alerts.length ? <Muted>No official weather alerts for your area right now.</Muted> : null}

      {heat ? (
        <Card style={{ borderColor: col(heat.level) }}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>
            🌡️ Feels like up to {Math.round(now!.maxFeelsF!)}°F today · {heat.label}
          </Text>
          {heat.level >= 1 ? (
            <Bullets
              items={[
                'Drink water through the day, even if you aren’t thirsty (unless your doctor limits fluids).',
                'Stay in air conditioning during 11 am – 4 pm. Libraries, malls and cooling centers are free.',
                'Never leave anyone, or a pet, in a parked car.',
                ...(sensitive ? ['Your conditions raise your heat risk. Some medicines (water pills, blood pressure and mental health medicines) make heat harder on the body. Don’t stop them; ask your pharmacist how to stay safe.'] : []),
                'Heat stroke signs: hot red skin, confusion, fainting, no sweating. Call 911 and cool the person down.',
              ]}
            />
          ) : null}
        </Card>
      ) : null}

      {air ? (
        <Card style={{ borderColor: col(Math.min(air.level, 4)) }}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>
            🌫️ Air quality {now!.aqi} · {air.label}
          </Text>
          {air.level >= 2 ? (
            <Bullets items={['Limit time and hard exercise outside.', 'Keep windows closed and use a fan with a filter or an air purifier if you have one.', 'An N95 mask helps with smoke; cloth masks don’t.', 'Keep rescue inhalers close if you have asthma or COPD.']} />
          ) : (
            <Muted>Fine for most people.</Muted>
          )}
        </Card>
      ) : null}

      {hurricane ? (
        <Card style={{ borderColor: c.danger }}>
          <Bullets
            title="Storm health checklist"
            items={[
              'Get at least a 2-week supply of your medicines now. Florida law lets pharmacies refill early during a declared emergency.',
              'Put medicines, your medicine list and insurance card in a waterproof bag.',
              'Insulin keeps at room temperature for about 28 days; keep it out of heat.',
              'If you use oxygen, dialysis or power for medical equipment, register for special-needs shelter with your county now.',
              'Never run a generator indoors or in a garage.',
            ]}
          />
          <Button title="Make my medicine list (PDF)" variant="ghost" onPress={() => router.push('/tools/doctor-report')} />
        </Card>
      ) : null}

      {supported && alerts ? (
        <Button
          title={daily ? 'Daily reminder set ✓' : 'Remind me to check every morning'}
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
          ['Florida: special-needs shelter registry', 'https://snr.floridadisaster.org'],
          ['Ready.gov: make a plan', 'https://www.ready.gov/plan'],
          ['AirNow (EPA) air quality', 'https://www.airnow.gov'],
        ]}
      />
      <Muted>Alerts from the US National Weather Service. Heat and air from Open-Meteo. Only your approximate location is sent to look them up.</Muted>
      <NextSteps id="alerts" />
    </Screen>
  );
}
