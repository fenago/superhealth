import { router } from 'expo-router';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/calm';
import { EmergencyLink } from '@/components/safety-bar';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { press } from '@/lib/haptics';

/**
 * Magic Snap, one tap from every screen: a camera button in the same top-right spot everywhere.
 * In a header (`compact`) the system draws the button chrome; elsewhere it's a small glass circle.
 */
export function SnapButton({ compact, color, style }: { compact?: boolean; color?: string; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  const t = useT();
  return (
    <Pressable
      testID="snap-button"
      accessibilityRole="button"
      accessibilityLabel={t('screens.tileSnap')}
      accessibilityHint={t('screens.tileSnapSub')}
      hitSlop={8}
      onPress={() => {
        press();
        router.push('/tools/snap' as never);
      }}
      style={({ pressed }) => [
        {
          minWidth: 44,
          minHeight: 44,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: compact ? 6 : 0,
          borderRadius: Radius.pill,
          borderWidth: compact ? 0 : 1,
          borderColor: c.line,
          backgroundColor: compact ? 'transparent' : c.glassFill,
          opacity: pressed ? 0.7 : 1,
        },
        style,
      ]}>
      <Icon sf="camera.fill" size={19} color={color ?? c.accent} />
    </Pressable>
  );
}

/** The top-right corner of a screen without a header: Magic Snap, then "Emergency?". */
export function TopActions({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }, style]}>
      <SnapButton />
      <EmergencyLink />
    </View>
  );
}

/** The header's right side on every screen that has one. */
export function HeaderActions() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      <SnapButton compact />
      <EmergencyLink compact />
    </View>
  );
}
