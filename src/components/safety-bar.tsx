import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useReduceMotion } from '@/components/glass';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { press } from '@/lib/haptics';
import { VA_CRISIS } from '@/lib/va';
import { useIsVeteran } from '@/lib/va-coverage';

const open = (url: string) => {
  press();
  Linking.openURL(url).catch(() => {});
};

/**
 * Emergency help, calm by default.
 *
 *   <SafetyBar />                  a small "Emergency?" link that opens the emergency sheet (two deliberate taps)
 *   <SafetyBar full />             the full bar: "Call 911" plus "988: call or text". Only where it matters:
 *                                  triage, the emergency screen, the mood check. The AI red-flag card is separate.
 *   <SafetyBar full sticky />      the full bar pinned to the bottom of its parent, above the home indicator
 *
 * The parent of a sticky bar should leave about 80pt of bottom padding so content isn't hidden.
 */
export function SafetyBar({ full, sticky, style }: { full?: boolean; sticky?: boolean; style?: StyleProp<ViewStyle> }) {
  if (!full) return <EmergencyLink style={[{ alignSelf: 'flex-end' }, style]} />;
  return <FullBar sticky={sticky} style={style} />;
}

function FullBar({ sticky, style }: { sticky?: boolean; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();

  const btn = (bg: string): ViewStyle => ({
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radius.control,
    backgroundColor: bg,
    alignItems: 'center',
    justifyContent: 'center',
  });

  return (
    <View
      accessibilityRole="toolbar"
      accessibilityLabel={t('safety.barLabel')}
      style={[
        {
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          padding: 8,
          borderRadius: Radius.tile,
          backgroundColor: c.glassFillOpaque,
          borderWidth: 0.5,
          borderColor: c.line,
        },
        sticky ? { position: 'absolute', left: 12, right: 12, bottom: Math.max(insets.bottom, 12) } : null,
        style,
      ]}>
      <Pressable
        testID="safety-911"
        accessibilityRole="button"
        accessibilityLabel={t('safety.call911')}
        accessibilityHint={t('safety.hint911')}
        onPress={() => open('tel:911')}
        style={({ pressed }) => [btn(c.danger), { flexGrow: 1, flexBasis: 120, opacity: pressed ? 0.85 : 1 }]}>
        <Text style={{ color: c.onDanger, fontSize: 17, fontWeight: '800', textAlign: 'center' }}>{t('safety.call911')}</Text>
      </Pressable>

      <View style={{ flexGrow: 2, flexBasis: 180, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <Text accessible={false} importantForAccessibility="no" style={{ color: c.text, fontSize: 15, fontWeight: '700', paddingHorizontal: 4 }}>
          {t('safety.bar988')}
        </Text>
        <Pressable
          testID="safety-988-call"
          accessibilityRole="button"
          accessibilityLabel={t('safety.call988')}
          accessibilityHint={t('safety.hintCall988')}
          onPress={() => open('tel:988')}
          style={({ pressed }) => [btn(c.backgroundSelected), { flexGrow: 1, minWidth: 64, opacity: pressed ? 0.85 : 1 }]}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t('safety.callShort')}</Text>
        </Pressable>
        <Pressable
          testID="safety-988-text"
          accessibilityRole="button"
          accessibilityLabel={t('safety.text988')}
          accessibilityHint={t('safety.hintText988')}
          onPress={() => open('sms:988')}
          style={({ pressed }) => [btn(c.backgroundSelected), { flexGrow: 1, minWidth: 64, opacity: pressed ? 0.85 : 1 }]}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t('safety.textShort')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * A small, low-key "Emergency?" link. One tap opens the sheet; a second tap on a number calls.
 * Use it in a header (`compact`, see stack-options), a corner, or under a screen's content.
 */
export function EmergencyLink({ style, compact }: { style?: StyleProp<ViewStyle>; compact?: boolean }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        testID="emergency-link"
        accessibilityRole="button"
        accessibilityLabel={t('safety.emergencyLink')}
        accessibilityHint={t('safety.emergencyLinkHint')}
        hitSlop={8}
        onPress={() => {
          press();
          setOpen(true);
        }}
        style={({ pressed }) => [
          {
            minHeight: 44,
            justifyContent: 'center',
            paddingHorizontal: compact ? 4 : 10,
            minWidth: 44,
            alignItems: 'center',
            borderRadius: Radius.pill,
            // In a header the system draws its own button chrome, so the link stays bare there.
            borderWidth: compact ? 0 : 1,
            borderColor: c.line,
            backgroundColor: compact ? 'transparent' : c.glassFill,
            opacity: pressed ? 0.7 : 1,
          },
          style,
        ]}>
        {/* Short on purpose ("SOS") so the screen's title and the other buttons fit; read aloud as "Emergency?". */}
        <Text maxFontSizeMultiplier={1.4} style={{ color: c.danger, fontSize: 13, fontWeight: '800', letterSpacing: 0.5 }}>
          {t('safety.sosShort')}
        </Text>
      </Pressable>
      <EmergencySheet visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The emergency sheet: 911, 988 call, 988 text and Poison Control, each a big, labeled row. */
export function EmergencySheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const veteran = useIsVeteran();

  const row = (testID: string, label: string, sub: string, url: string, hint: string | undefined, danger?: boolean) => (
    <Pressable
      key={testID}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${sub}`}
      accessibilityHint={hint}
      onPress={() => open(url)}
      style={({ pressed }) => ({
        minHeight: 60,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: Radius.control,
        backgroundColor: danger ? c.danger : c.backgroundSelected,
        gap: 2,
        opacity: pressed ? 0.85 : 1,
      })}>
      <Text style={{ color: danger ? c.onDanger : c.text, fontSize: 18, fontWeight: '800' }}>{label}</Text>
      <Text style={{ color: danger ? c.onDanger : c.textSecondary, fontSize: 14 }}>{sub}</Text>
    </Pressable>
  );

  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
        <Pressable accessibilityElementsHidden importantForAccessibility="no" style={{ flex: 1 }} onPress={onClose} />
        <View
          accessibilityViewIsModal
          testID="emergency-sheet"
          style={{
            backgroundColor: c.glassFillOpaque,
            borderTopStartRadius: Radius.sheet,
            borderTopEndRadius: Radius.sheet,
            borderWidth: 0.5,
            borderColor: c.line,
            maxHeight: '90%',
          }}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 10 }}>
            <Text accessibilityRole="header" style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>
              {t('safety.sheetTitle')}
            </Text>
            <Text style={{ color: c.textSecondary, fontSize: 15, marginBottom: 4 }}>{t('safety.sheetSub')}</Text>
            {row('sheet-911', t('safety.call911'), t('safety.sheet911Sub'), 'tel:911', t('safety.hint911'), true)}
            {row('sheet-988-call', t('safety.call988'), t('safety.sheet988Sub'), 'tel:988', t('safety.hintCall988'))}
            {row('sheet-988-text', t('safety.text988'), t('safety.sheet988Sub'), 'sms:988', t('safety.hintText988'))}
            {/* Veterans Crisis Line, only for people whose coverage is the VA (lib/va.ts). */}
            {veteran ? row('sheet-va-crisis', t('va.sheetRow'), t('va.sheetRowSub'), VA_CRISIS.call, t('va.crisisCallHint')) : null}
            {row('sheet-poison', t('safety.callPoisonControl'), t('safety.sheetPoisonSub'), 'tel:18002221222', undefined)}
            <Pressable
              testID="sheet-fast"
              accessibilityRole="button"
              accessibilityLabel={`${t('fast.sheetRow')}. ${t('fast.sheetRowSub')}`}
              onPress={() => {
                press();
                onClose();
                router.push('/tools/fast' as never);
              }}
              style={({ pressed }) => ({ minHeight: 60, paddingVertical: 12, paddingHorizontal: 16, borderRadius: Radius.control, backgroundColor: c.backgroundSelected, gap: 2, opacity: pressed ? 0.85 : 1 })}>
              <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{t('fast.sheetRow')}</Text>
              <Text style={{ color: c.textSecondary, fontSize: 14 }}>{t('fast.sheetRowSub')}</Text>
            </Pressable>
            <Pressable
              testID="sheet-close"
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => ({ minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
              <Text style={{ color: c.link, fontSize: 17, fontWeight: '700' }}>{t('safety.sheetClose')}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
