import { Pressable, Text, View } from 'react-native';

import { Type } from '@/constants/theme';
import { notRiding, useMoving } from '@/hooks/use-moving';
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
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t(moving === 'car' ? 'numbers.car' : 'numbers.phone')}</Text>
        {/* The phone can be wrong: the person decides, and the check goes on. */}
        {moving === 'car' ? (
          <Pressable testID="not-riding" accessibilityRole="button" onPress={notRiding} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={[Type.subheadline, { color: c.link, fontWeight: '700' }]}>{t('numbers.notCar')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** For checks where moving the phone is the test (walking, tapping, drawing): warns only about riding in a car. */
export function RideNote() {
  const { moving } = useMoving({ shake: false });
  return <MovingNote moving={moving} />;
}
