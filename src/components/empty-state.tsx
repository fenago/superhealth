import { Platform, Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { useTheme } from '@/hooks/use-theme';
import { MATERIAL } from '@/lib/icons';
import { tick } from '@/lib/haptics';

/** Tide-style empty state: a soft large icon, one line, and an optional outlined pill. */
export function EmptyState({
  sf,
  emoji,
  title,
  body,
  action,
  testID,
}: {
  sf?: string;
  emoji?: string;
  title: string;
  body?: string;
  action?: { title: string; onPress: () => void };
  testID?: string;
}) {
  const c = useTheme();
  const useSymbol = !!sf && (Platform.OS === 'ios' || !!MATERIAL[sf]);
  return (
    <View testID={testID} style={{ alignItems: 'center', gap: 10, paddingVertical: 28, paddingHorizontal: 16 }}>
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={{ width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: c.backgroundElement }}>
        {useSymbol ? <Icon sf={sf!} size={28} color={c.textSecondary} /> : <Text style={{ fontSize: 28, opacity: 0.8 }}>{emoji ?? '✨'}</Text>}
      </View>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 16, fontWeight: '600', textAlign: 'center' }}>
        {title}
      </Text>
      {body ? <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center' }}>{body}</Text> : null}
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.title}
          onPress={() => {
            tick();
            action.onPress();
          }}
          style={({ pressed }) => ({ marginTop: 4, minHeight: 44, justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: c.text, opacity: pressed ? 0.6 : 1 })}>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', textAlign: 'center' }}>{action.title}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
