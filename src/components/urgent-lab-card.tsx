import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Linking, Pressable, Text, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { press } from '@/lib/haptics';
import { doctorToCall, type DoctorToCall } from '@/lib/voice-actions';

/**
 * The fixed "call your doctor today" card for URGENT lab results (lib/lab-urgent.ts). Written in code,
 * never by the AI, and shown above the results on "Your lab results" and on a saved report.
 * Call my doctor dials the primary doctor in the care team (or opens the care team to add one);
 * Call 911 is always there. No animation, so Reduce Motion needs nothing.
 */
export function UrgentLabCard({ personId, names, testID }: { personId: string; names: string[]; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const [doc, setDoc] = useState<DoctorToCall | null>(null);
  const show = names.length > 0;

  useEffect(() => {
    if (!show) return;
    let live = true;
    doctorToCall(personId)
      .then((d) => live && setDoc(d))
      .catch(() => {});
    AccessibilityInfo.announceForAccessibility(t('labres.urgentTitle'));
    return () => {
      live = false;
    };
  }, [personId, show, t]);

  if (!show) return null;

  const btn = (label: string, onPress: () => void, danger: boolean, id: string, hint?: string) => (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={() => {
        press();
        onPress();
      }}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: 140,
        minHeight: 52,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: Radius.control,
        backgroundColor: danger ? c.danger : c.backgroundSelected,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
      })}>
      <Text style={{ color: danger ? c.onDanger : c.text, fontSize: 17, fontWeight: '800', textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );

  return (
    <View
      testID={testID ?? 'lab-urgent'}
      accessibilityRole="alert"
      style={{ gap: 10, padding: 16, borderRadius: Radius.card, borderWidth: 2, borderColor: c.danger, backgroundColor: c.glassFillOpaque }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 21, lineHeight: 27, fontWeight: '800' }}>
        {t('labres.urgentTitle')}
      </Text>
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 23, fontWeight: '700' }}>{names.join(', ')}</Text>
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('labres.urgentBody')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {doc
          ? btn(t('labres.urgentCallDoc', { name: doc.name }), () => Linking.openURL(`tel:${doc.tel}`).catch(() => {}), false, 'lab-urgent-doctor')
          : btn(t('labres.urgentFindDoc'), () => router.push('/you/care-team' as never), false, 'lab-urgent-doctor')}
        {btn(t('safety.call911Now'), () => Linking.openURL('tel:911').catch(() => {}), true, 'lab-urgent-911', t('safety.hint911'))}
      </View>
    </View>
  );
}
