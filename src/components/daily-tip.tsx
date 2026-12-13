import { useState } from 'react';
import { Pressable, Share, Text, View } from 'react-native';

import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useT } from '@/i18n';
import { tipFor } from '@/lib/daily-tip';
import { fmtDate } from '@/lib/format';
import { tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';

/** Today's tip, on frosted glass over the scene: the date, one tip and a share pill. */
export function DailyTip() {
  const [now] = useState(() => new Date());
  const t = useT();
  const { lang } = useLang();
  const tip = tipFor(now);
  const date = fmtDate(now, lang, { weekday: 'long', month: 'long', day: 'numeric' });
  const share = () => {
    tick();
    Share.share({ message: t('screens.tipShareMsg', { tip }) }).catch(() => {});
  };
  return (
    <Frost radius={24} style={{ padding: 18, gap: 10 }}>
      <View testID="daily-tip" accessible accessibilityLabel={t('screens.tipA11y', { date, tip })} style={{ gap: 8 }}>
        <Text style={[{ color: OnScene.faint, fontSize: 13, fontWeight: '600', letterSpacing: 0.6 }, sceneShadow]}>{t('screens.tipHeader', { date: date.toUpperCase() })}</Text>
        <Text style={[{ color: OnScene.text, fontSize: 20, fontWeight: '700', lineHeight: 26 }, sceneShadow]}>{tip}</Text>
      </View>
      <Pressable
        testID="daily-tip-share"
        accessibilityRole="button"
        accessibilityLabel={t('screens.tipShareA11y')}
        onPress={share}
        style={({ pressed }) => ({ alignSelf: 'flex-start', borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8, opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600' }}>{t('screens.tipShare')}</Text>
      </Pressable>
    </Frost>
  );
}
