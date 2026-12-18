import { Text, type StyleProp, type TextStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { openThing } from '@/lib/graph-ui/data';

/**
 * A thing's name that opens its page when tapped, inside the tab you're on. Use it anywhere a medicine,
 * test, doctor, place or document is named (answers, search, record rows, the map).
 */
export function ThingName({ id, name, style, testID }: { id: string; name: string; style?: StyleProp<TextStyle>; testID?: string }) {
  const c = useTheme();
  const t = useT();
  return (
    <Text
      testID={testID ?? `thing-name-${id}`}
      accessibilityRole="link"
      accessibilityLabel={t('graphui.openA11y', { name })}
      onPress={() => openThing(id)}
      suppressHighlighting={false}
      style={[{ color: c.link, fontWeight: '700' }, style]}>
      {name}
    </Text>
  );
}
