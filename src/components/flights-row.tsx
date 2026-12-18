import { Barometer } from 'expo-sensors';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Card, Muted } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { barometerFlightsToday, saveBarometerFlights } from '@/lib/ambient';
import { makeFlightCounter } from '@/lib/ambient-math';
import { fmtNumber } from '@/lib/format';
import { flightsToday, healthName, isAvailable } from '@/lib/health-source';
import { useLang } from '@/lib/i18n';

/**
 * Flights climbed today, for the steps screen. The health store's count comes first (iPhone counts
 * flights all day; Health Connect when an app writes them). With none, the barometer counts while this
 * screen is open, and the day's total is saved to the person's record as 'Flights climbed'.
 */
export function FlightsRow() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [store, setStore] = useState<number | null>(null);
  const [baro, setBaro] = useState<number | null>(null);
  const base = useRef(0);
  const saved = useRef(0);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let sub: { remove(): void } | null = null;
    let alive = true;
    (async () => {
      const n = isAvailable() ? await flightsToday().catch(() => null) : null;
      if (!alive) return;
      if (n != null) return setStore(n);
      if (!(await Barometer.isAvailableAsync().catch(() => false)) || !alive) return;
      base.current = await barometerFlightsToday().catch(() => 0);
      saved.current = base.current;
      setBaro(base.current);
      const counter = makeFlightCounter();
      Barometer.setUpdateInterval(1000);
      sub = Barometer.addListener((m) => {
        const total = base.current + counter.push({ t: Date.now(), hPa: m.pressure });
        setBaro(total);
        if (total > saved.current) {
          saved.current = total;
          saveBarometerFlights(total);
        }
      });
    })();
    return () => {
      alive = false;
      sub?.remove();
    };
  }, []);

  const n = store ?? baro;
  if (n == null) return null;
  return (
    <Card>
      <View accessible accessibilityLabel={`${t('tools.amb_flights')}: ${fmtNumber(n)}`} style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t('tools.amb_flights')}</Text>
        <Text testID="flights-today" style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>
          {fmtNumber(n)}
        </Text>
      </View>
      <Muted style={{ fontSize: 13 }}>{store != null ? t('tools.amb_flightsFrom', { name: healthName(lang) }) : t('tools.amb_flightsBaro')}</Muted>
    </Card>
  );
}
