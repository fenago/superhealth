import { useState } from 'react';
import { Text, View } from 'react-native';

import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useT } from '@/i18n';
import { announce } from '@/lib/haptics';
import { fixName, unknownMedicines } from '@/lib/med-names';

/**
 * "We don't know "Metfo". Did you mean metformin?" before a typed medicine is saved. Only names with a likely match
 * are asked about; the person can always keep what they typed. Nothing leaves the phone.
 */
export function useMedCheck() {
  const t = useT();
  const [asking, setAsking] = useState<{ typed: string; maybe: string[] }[]>([]);
  const [kept, setKept] = useState<string[]>([]);
  return {
    asking,
    /** Look at the names about to be saved. True when there is something to ask first. */
    check(names: readonly string[]): boolean {
      const ask = unknownMedicines(names).filter((x) => x.maybe.length && !kept.includes(x.typed));
      setAsking(ask);
      if (ask[0]) announce(`${t('medicine.unknownName', { name: ask[0].typed })} ${ask[0].maybe.join(', ')}`);
      return ask.length > 0;
    },
    /** One was answered: a name to use instead, or null to keep it as typed. */
    answer(typed: string, name: string | null) {
      if (!name) setKept((k) => [...k, typed]);
      setAsking((a) => a.filter((x) => x.typed !== typed));
    },
    clear: () => setAsking((a) => (a.length ? [] : a)),
  };
}

/** Swap one entry of a typed list ("metfo 500 mg, aspirin"), leaving the rest as typed. */
export const swapMed = (text: string, typed: string, name: string) => text.replace(typed, () => fixName(typed, name));

export function MedCheck({ check, onPick }: { check: ReturnType<typeof useMedCheck>; onPick: (typed: string, name: string) => void }) {
  const t = useT();
  if (!check.asking.length) return null;
  return (
    <View testID="med-check" accessibilityLiveRegion="polite" style={{ gap: 10 }}>
      {check.asking.map((x) => (
        <Frost key={x.typed} radius={18} style={{ padding: 14, gap: 10 }}>
          <Text style={{ color: OnScene.text, fontSize: 17, lineHeight: 23, fontWeight: '600', ...sceneShadow }}>{t('medicine.unknownName', { name: x.typed })}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {x.maybe.map((m) => (
              <Choice
                key={m}
                testID={`med-use-${m}`}
                label={m}
                strong
                onPress={() => {
                  onPick(x.typed, m);
                  check.answer(x.typed, m);
                }}
              />
            ))}
            <Choice testID="med-keep" label={t('medicine.keepTyped', { name: x.typed })} onPress={() => check.answer(x.typed, null)} />
          </View>
        </Frost>
      ))}
    </View>
  );
}

function Choice({ label, onPress, strong, testID }: { label: string; onPress: () => void; strong?: boolean; testID: string }) {
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      haptic="selection"
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: strong ? '#FFFFFF' : OnScene.faint, backgroundColor: strong ? '#FFFFFF' : 'transparent' }}>
      <Text style={{ color: strong ? '#14161F' : OnScene.text, fontSize: 16, fontWeight: '600' }}>{label}</Text>
    </PressableScale>
  );
}
