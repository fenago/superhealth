import * as Clipboard from 'expo-clipboard';
import { useState, type ReactNode } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { tick } from '@/lib/haptics';

/**
 * Copy what's inside with a tap (or a long press when `longOnly`, for blocks that hold links and
 * buttons). A small "Copied" note shows for 2 seconds; no big buttons.
 */
export function CopyTap({ text, children, longOnly, style, testID }: { text: string; children: ReactNode; longOnly?: boolean; style?: StyleProp<ViewStyle>; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const [done, setDone] = useState(false);
  const copy = async () => {
    await Clipboard.setStringAsync(text).catch(() => {});
    tick();
    setDone(true);
    setTimeout(() => setDone(false), 2000);
  };
  return (
    <Pressable
      testID={testID}
      accessibilityHint={t('care.copyHint')}
      onPress={longOnly ? undefined : copy}
      onLongPress={copy}
      delayLongPress={400}
      style={style}>
      {children}
      {done ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 4, right: 8, backgroundColor: c.text, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 }}>
          <Text style={{ color: c.background, fontSize: 12, fontWeight: '700' }}>{t('care.copied')}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
