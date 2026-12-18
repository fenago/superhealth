import * as Location from 'expo-location';
import { useFocusEffect } from 'expo-router';
import { Accelerometer } from 'expo-sensors';
import { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { movedDuring, ridingAt, ridingFixes, SHAKE_LIMIT, shakes, shakeShare, shakingNow, type Fix, type Moving, type Shake } from '@/lib/still';

/** "I'm not in a car": the person knows better than the phone. Holds for half an hour, on every check. */
let sayNot = 0;
export const notRiding = () => {
  sayNot = Date.now() + 30 * 60_000;
};

/**
 * Watches whether the phone is shaking or riding in a car while a check is on screen. Speed is read only when the
 * person already allowed location (never asks), and nothing is saved or sent.
 * `shake: false` for checks that read the motion sensor themselves: they pass their own samples to shakeShare.
 */
export function useMoving({ shake = true, limit = SHAKE_LIMIT }: { shake?: boolean; limit?: number } = {}) {
  const [moving, setMoving] = useState<Moving>('still');
  const xs = useRef<Shake[]>([]);
  const from = useRef<number | null>(null);
  const fastAt = useRef<number | null>(null);
  const fixes = useRef<Fix[]>([]);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === 'web') return;
      let live = true;
      let acc: { remove(): void } | null = null;
      let loc: { remove(): void } | null = null;
      xs.current = [];
      fixes.current = [];
      if (shake)
        Accelerometer.isAvailableAsync()
          .then((ok) => {
            if (!ok || !live) return;
            Accelerometer.setUpdateInterval(20);
            acc = Accelerometer.addListener((m) => {
              const t = Date.now();
              xs.current.push({ t, x: m.x, y: m.y, z: m.z });
              // Two minutes is longer than any check.
              if (xs.current.length > 9000) xs.current.splice(0, 3000);
            });
          })
          .catch(() => {});
      Location.getForegroundPermissionsAsync()
        .then(async (p) => {
          if (!p.granted || !live) return;
          const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 0 }, (pos) => {
            fixes.current = [...fixes.current.slice(-5), { t: pos.timestamp, speed: pos.coords.speed, acc: pos.coords.accuracy, lat: pos.coords.latitude, lon: pos.coords.longitude }];
            if (ridingFixes(fixes.current)) fastAt.current = Date.now();
          });
          if (live) loc = sub;
          else sub.remove();
        })
        .catch(() => {});
      const id = setInterval(() => {
        setMoving(Date.now() > sayNot && ridingAt(fastAt.current, Date.now()) ? 'car' : shake && shakingNow(xs.current.slice(-250), limit) ? 'phone' : 'still');
      }, 1000);
      return () => {
        live = false;
        acc?.remove();
        loc?.remove();
        clearInterval(id);
      };
    }, [shake, limit]),
  );

  /** Call when the recording starts. */
  const mark = useCallback(() => {
    from.current = Date.now();
  }, []);
  /** Call when it ends: why the reading can't be trusted ('car', 'phone'), or null. Pass the check's own samples when it has them. */
  const moved = useCallback(
    (own?: readonly Shake[]) => {
      const t0 = from.current ?? 0;
      return movedDuring({ share: shakeShare(own ?? xs.current.filter((x) => x.t >= t0), limit), rode: Date.now() > sayNot && fastAt.current != null && fastAt.current >= t0 - 60_000 });
    },
    [limit],
  );
  /** Shaking in each half second since the start (g), for the check log. */
  const shaking = useCallback(() => shakes(xs.current.filter((x) => x.t >= (from.current ?? 0))).map((v) => Math.round(v * 1000) / 1000), []);
  return { moving, mark, moved, shaking };
}
