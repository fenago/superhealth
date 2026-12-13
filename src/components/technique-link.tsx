import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { DEVICES, type DeviceId } from '@/lib/technique';

/**
 * "How to use it: Inhaler, a step-by-step coach". Shown on the label reader and on a medicine in
 * the person's list when the medicine is an inhaler, insulin, eye drop, nasal spray or auto-injector.
 */
export function TechniqueLink({ device, compact }: { device: DeviceId; compact?: boolean }) {
  const c = useTheme();
  const t = useT();
  const name = t(`coach.d_${device}` as MessageKey);
  return (
    <Pressable
      testID={`technique-link-${device}`}
      accessibilityRole="link"
      accessibilityLabel={`${t('coach.linkTitle')}. ${t('coach.linkSub', { device: name })}`}
      onPress={() => router.push(`/tools/technique?device=${device}` as never)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 44,
        paddingVertical: compact ? 6 : 10,
        paddingHorizontal: compact ? 0 : 12,
        borderRadius: Radius.md,
        backgroundColor: compact ? 'transparent' : c.primarySoft,
        opacity: pressed ? 0.75 : 1,
      })}>
      <Text accessible={false} style={{ fontSize: compact ? 18 : 24 }}>
        {DEVICES[device].icon}
      </Text>
      <View style={{ flex: 1 }}>
        <Text style={[compact ? Type.subheadline : Type.headline, { color: c.link, fontWeight: '700' }]}>{t('coach.linkTitle')} ›</Text>
        {compact ? null : <Text style={[Type.footnote, { color: c.text }]}>{t('coach.linkSub', { device: name })}</Text>}
      </View>
    </Pressable>
  );
}
