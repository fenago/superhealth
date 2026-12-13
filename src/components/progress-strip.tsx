import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { GlassCard, PressableScale } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { checkBadges, getProgress, type Progress } from '@/lib/progress';

/** One line on Home: streak, level and badges. Tap for the full progress screen. */
export function ProgressStrip() {
  const c = useTheme();
  const t = useT();
  const [p, setP] = useState<Progress | null>(null);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getProgress()
        .then((x) => alive && setP(x))
        .catch(() => {});
      checkBadges().catch(() => {});
      return () => {
        alive = false;
      };
    }, []),
  );
  if (!p) return null;
  const streak = p.stats.checkin.days;
  return (
    <PressableScale testID="progress-strip" accessibilityRole="button" accessibilityLabel={t('screens.progressA11y')} onPress={() => router.push('/tools/progress' as never)}>
      <GlassCard gap={6} padding={12}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>
            {streak ? t('screens.progressStreak', { n: streak }) : t('screens.progressStart')}
          </Text>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {t('screens.progressBadges', { level: p.level.name, count: p.earned.length })}
          </Text>
        </View>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
          <View style={{ width: `${Math.round(p.level.pct * 100)}%`, height: '100%', backgroundColor: c.primary }} />
        </View>
      </GlassCard>
    </PressableScale>
  );
}
