import { router } from 'expo-router';
import { Text } from 'react-native';

import { fmt } from '@/components/charts';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { vaMonthRange } from '@/lib/va';
import { useIsVeteran } from '@/lib/va-coverage';

/** One short line, only for people whose coverage is the VA, with a link to the VA screen. */
function VaLine({ text, link, testID }: { text: string; link: string; testID: string }) {
  const c = useTheme();
  return (
    <Text
      testID={testID}
      accessibilityRole="link"
      onPress={() => router.push('/tools/va' as never)}
      style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
      {text} <Text style={{ color: c.link, fontWeight: '700' }}>{link} ›</Text>
    </Text>
  );
}

/** Medicine prices: "With VA coverage, a 30-day supply is usually $5 to $11 by mail from the VA." */
export function VaMedNote() {
  const t = useT();
  const veteran = useIsVeteran();
  if (!veteran) return null;
  const { low, high } = vaMonthRange();
  return <VaLine testID="va-med-note" text={t('va.medNote', { low: fmt(low, '$'), high: fmt(high, '$') })} link={t('va.medNoteLink')} />;
}

/** Lab tests: "Your VA care team can order labs…" */
export function VaLabNote() {
  const t = useT();
  const veteran = useIsVeteran();
  if (!veteran) return null;
  return <VaLine testID="va-lab-note" text={t('va.labNote')} link={t('va.labNoteLink')} />;
}
