import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { NumberMeaning } from '@/components/number-meaning';
import { Button } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { RecordState } from '@/lib/readings';

/**
 * Under a self-check result: says the reading is saved in the person's health record and where
 * (My Care, Readings), with a button that opens the health map on it, and what the numbers mean (`about`: the readings' names). If the save failed, says so plainly. Nothing when state is null.
 */
export function SavedToRecord({ state, about, detail, testID = 'saved-to-record' }: { state: RecordState; about?: readonly string[]; detail?: string; testID?: string }) {
  const c = useTheme();
  const t = useT();
  if (!state) return null;
  if (state === 'failed')
    return (
      <Text testID={`${testID}-failed`} accessibilityRole="alert" style={{ color: c.danger, fontSize: 15, lineHeight: 21 }}>
        {t('toolsb.recFailed')}
      </Text>
    );
  return (
    <View testID={testID} style={{ gap: 6 }}>
      {about ? <NumberMeaning names={about} detail={detail} refresh={state} /> : null}
      <Text accessibilityLiveRegion="polite" accessibilityLabel={t('toolsb.recSaved')} style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>
        ✓ {t('toolsb.recSaved')}
      </Text>
      <Button title={t('toolsb.pulseSee')} variant="ghost" onPress={() => router.push({ pathname: '/health-map', params: { show: (about ?? []).join('|') } } as never)} testID={`${testID}-see`} />
    </View>
  );
}
