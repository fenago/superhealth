import { useState } from 'react';
import { Pressable, Share, Text, View } from 'react-native';

import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { tipFor } from '@/lib/daily-tip';
import { tick } from '@/lib/haptics';

/** Today's tip, on frosted glass over the scene: the date, one tip and a share pill. */
export function DailyTip() {
  const [now] = useState(() => new Date());
  const tip = tipFor(now);
  const date = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const share = () => {
    tick();
    Share.share({ message: `${tip}\n\nA tip from Super Health` }).catch(() => {});
  };
  return (
    <Frost radius={24} style={{ padding: 18, gap: 10 }}>
      <View testID="daily-tip" accessible accessibilityLabel={`Tip for ${date}. ${tip}`} style={{ gap: 8 }}>
        <Text style={[{ color: OnScene.faint, fontSize: 13, fontWeight: '600', letterSpacing: 0.6 }, sceneShadow]}>TODAY’S TIP · {date.toUpperCase()}</Text>
        <Text style={[{ color: OnScene.text, fontSize: 20, fontWeight: '700', lineHeight: 26 }, sceneShadow]}>{tip}</Text>
      </View>
      <Pressable
        testID="daily-tip-share"
        accessibilityRole="button"
        accessibilityLabel="Share this tip"
        onPress={share}
        style={({ pressed }) => ({ alignSelf: 'flex-start', borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8, opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600' }}>Share</Text>
      </Pressable>
    </Frost>
  );
}
