import { Linking, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { press } from '@/lib/haptics';

const open = (url: string) => {
  press();
  Linking.openURL(url).catch(() => {});
};

/**
 * A compact emergency bar: "Call 911" plus "988: call or text" (988 text opens sms:988).
 * Translated, with 48pt+ tap targets that wrap at large text sizes.
 *
 *   <SafetyBar />                  inline, wherever the screen puts it
 *   <SafetyBar sticky />           pinned to the bottom of its parent, above the home indicator
 *
 * The parent of a sticky bar should leave about 80pt of bottom padding so content isn't hidden.
 */
export function SafetyBar({ sticky, style }: { sticky?: boolean; style?: StyleProp<ViewStyle> }) {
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
