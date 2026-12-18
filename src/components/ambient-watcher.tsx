import * as Location from 'expo-location';
import { LightSensor } from 'expo-sensors';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { daylightSensorSupported, loadAmbient, noteFix, noteLux, onAmbient, outdoorsSupported, resetLux, type AmbientSettings } from '@/lib/ambient';

const FIX_EVERY = 10 * 60_000;
let lastFix = 0;

/**
 * Always mounted; does nothing until Outdoors or Daylight is turned on (tools/outdoors.tsx).
 * - Outdoors: one location fix each time the app comes to the front (at most every 10 minutes), only
 *   with "while using the app" permission already given. It never asks, and never runs in the background.
 * - Daylight (Android): the light sensor while the app is open, for minutes over 1,000 lux.
 * Only daily summaries are saved (src/lib/ambient.ts); no coordinates are kept.
 */
export function AmbientWatcher() {
  const [s, setS] = useState<AmbientSettings | null>(null);

  useEffect(() => {
    const read = () => loadAmbient().then(setS).catch(() => {});
    read();
    return onAmbient(read);
  }, []);

  const outdoors = !!s?.outdoors && outdoorsSupported;
  const daylight = !!s?.daylight && daylightSensorSupported;

  useEffect(() => {
    if (!outdoors) return;
    const fix = async () => {
      if (Date.now() - lastFix < FIX_EVERY) return;
      const p = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (!p?.granted) return;
      lastFix = Date.now();
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (pos) await noteFix({ t: pos.timestamp, lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy }).catch(() => {});
    };
    fix();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && fix());
    return () => sub.remove();
  }, [outdoors]);

  useEffect(() => {
    if (!daylight) return;
    let sub: { remove(): void } | null = null;
    const start = async () => {
      if (sub || !(await LightSensor.isAvailableAsync().catch(() => false))) return;
      LightSensor.setUpdateInterval(5000);
      sub = LightSensor.addListener((m) => {
        noteLux({ t: Date.now(), lux: m.illuminance }).catch(() => {});
      });
    };
    const stop = () => {
      sub?.remove();
      sub = null;
      resetLux();
    };
    start();
    const app = AppState.addEventListener('change', (st) => (st === 'active' ? start() : stop()));
    return () => {
      app.remove();
      stop();
    };
  }, [daylight]);

  return null;
}
