import { Modal, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, H } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ACK, useAck } from '@/lib/consent';

const POINTS: [string, string][] = [
  ['Education, not medical advice.', 'Super Health shares general health information. It does not diagnose, treat or replace a doctor, nurse or pharmacist.'],
  ['Talk to a professional first.', 'Check with a clinician or pharmacist before you start, stop or change anything, especially if you are pregnant, take medicines or have a health condition.'],
  ['Never stop a prescription on your own.', 'Some medicines prevent heart attacks, strokes or seizures. Stopping suddenly can be dangerous.'],
  ['In an emergency, call 911.', 'For a mental health crisis, call or text 988.'],
  ['Your info stays on your phone.', 'No account, no tracking. Nothing you enter is sent to us.'],
];

/** Shown once, on first launch, before anything else. */
export function FirstRun() {
  const c = useTheme();
  const { done, accept } = useAck(ACK.firstRun);
  // A Modal sits outside the app's safe-area view, so pad for the notch / Dynamic Island ourselves.
  const insets = useSafeAreaInsets();
  if (done !== false) return null;
  return (
    <Modal animationType="fade" presentationStyle="fullScreen" visible onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: c.background }}>
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: Spacing.four,
            paddingTop: insets.top + Spacing.four,
            paddingBottom: insets.bottom + Spacing.four,
            gap: Spacing.three,
          }}>
          <H level={1} style={{ fontSize: 26 }}>Before you start</H>
          {POINTS.map(([b, rest]) => (
            <View key={b} style={{ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: 12, padding: 14, gap: 4 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{b}</Text>
              <Text style={{ color: c.textSecondary, fontSize: 15, lineHeight: 22 }}>{rest}</Text>
            </View>
          ))}
          <Text style={{ color: c.textSecondary, fontSize: 13.5, lineHeight: 20 }}>
            By continuing you agree to the Terms of use and Privacy policy, which you can read any time in the More tab.
          </Text>
          <Button testID="first-run-ok" title="I understand" onPress={accept} />
        </ScrollView>
      </View>
    </Modal>
  );
}
