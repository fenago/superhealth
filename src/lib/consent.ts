import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

/** One-time acknowledgements, kept on this phone only. Bump a key's version to ask again. */
export const ACK = { firstRun: 'hsl-ack-first-run-v1', meds: 'hsl-ack-meds-v1' } as const;

export function useAck(key: string) {
  const [done, setDone] = useState<boolean | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(key)
      .then((v) => setDone(v === '1'))
      .catch(() => setDone(false));
  }, [key]);
  const accept = () => {
    setDone(true);
    AsyncStorage.setItem(key, '1').catch(() => {});
  };
  return { done, accept };
}
