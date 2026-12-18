import { useCallback, useRef, useState } from 'react';
import { Text } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { dbAvailable } from '@/lib/db';
import type { ReadingRow } from '@/lib/number-meaning';
import { farFromUsual, sameTwice } from '@/lib/pulse-usual';

type Odd = { bpm: number; usual: number };

/**
 * Before a pulse is saved: is it far from this person's own recent checks? Then it waits: check again, or save it
 * anyway. The same number twice in a row is believed (lib/pulse-usual.ts).
 */
export function useOddPulse(person: string) {
  const [odd, setOdd] = useState<Odd | null>(null);
  const before = useRef<number | null>(null);
  /** Null: fine to save. */
  const check = useCallback(
    async (bpm: number): Promise<Odd | null> => {
      let usual: number | null = null;
      if (dbAvailable) {
        try {
          const repo = await import('@/lib/repo');
          usual = farFromUsual(bpm, (await repo.vitals.list(person)) as unknown as ReadingRow[], Date.now());
        } catch (e) {
          console.warn('odd pulse: could not read the record', e);
        }
      }
      const out = usual != null && !sameTwice(before.current, bpm) ? { bpm, usual } : null;
      before.current = out ? bpm : null;
      setOdd(out);
      return out;
    },
    [person],
  );
  const clear = useCallback(() => setOdd(null), []);
  return { odd, check, clear };
}

export function OddPulse({ odd, onAgain, onKeep }: { odd: Odd; onAgain: () => void; onKeep: () => void }) {
  const c = useTheme();
  const t = useT();
  return (
    <GlassCard tint="danger" gap={10} testID="odd-pulse">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('numbers.oddTitle', { n: odd.bpm })}
      </Text>
      <Text style={[Type.body, { color: c.text }]}>{t('numbers.oddBody', { usual: odd.usual })}</Text>
      <Text style={[Type.subheadline, { color: c.text }]}>{t(odd.bpm < odd.usual ? 'toolsb.pulseLow' : 'toolsb.pulseHigh')}</Text>
      <GlassButton testID="odd-again" title={t('toolsb.pulseAgain')} icon="arrow.clockwise" onPress={onAgain} />
      <GlassButton testID="odd-keep" title={t('numbers.oddKeep')} variant="glass" onPress={onKeep} />
    </GlassCard>
  );
}
