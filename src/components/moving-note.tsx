import { Text, View } from 'react-native';

import { Type } from '@/constants/theme';
import { useMoving } from '@/hooks/use-moving';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { Moving } from '@/lib/still';

/** "You're in a moving car" or "the phone is shaking": shown live on a check, because the number wouldn't be reliable. */
export function MovingNote({ moving }: { moving: Moving }) {
  const c = useTheme();
  const t = useT();
  if (moving === 'still') return null;
  return (
    <View testID={`moving-${moving}`} accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ flexDirection: 'row', gap: 10, alignItems: 'center', padding: 14, borderRadius: 14, borderWidth: 1.5, borderColor: c.modest, backgroundColor: c.modestBg }}>
      <Text accessible={false} style={{ fontSize: 26 }}>
        {moving === 'car' ? '🚗' : '📳'}
      </Text>
      <Text style={[Type.subheadline, { color: c.text, flex: 1, fontWeight: '700' }]}>{t(moving === 'car' ? 'numbers.car' : 'numbers.phone')}</Text>
    </View>
  );
}

/** For checks where moving the phone is the test (walking, tapping, drawing): warns only about riding in a car. */
export function RideNote() {
  const { moving } = useMoving({ shake: false });
  return <MovingNote moving={moving} />;
}
