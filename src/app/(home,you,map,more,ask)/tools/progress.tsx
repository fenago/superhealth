import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { checkBadges, getProgress, type Progress } from '@/lib/progress';
import { money } from '@/lib/wins';

/** My progress: level, kind streaks and badges for real steps. */
export default function ProgressScreen() {
  const c = useTheme();
  const t = useT();
  const [p, setP] = useState<Progress | null>(null);

  useFocusEffect(
    useCallback(() => {
      getProgress().then(setP);
      checkBadges().catch(() => {});
    }, []),
  );

  if (!p) return <Screen noTopInset><Muted>{t('toolsb.progLoading')}</Muted></Screen>;
  const { level: lv, stats: s } = p;
  return (
    <Screen noTopInset>
      <FadeIn index={0}>
        <GlassCard tint="primary" gap={8} testID="level-card">
          <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('toolsb.progLevel', { n: lv.index })}</Text>
          <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
            {lv.emoji} {lv.name}
          </Text>
          <View style={{ height: 12, borderRadius: Radius.pill, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
            <View style={{ width: `${Math.round(lv.pct * 100)}%`, height: '100%', backgroundColor: c.primary }} />
          </View>
          <Muted>
            {lv.next ? t('toolsb.progToNext', { n: lv.toNext, next: `${lv.next.emoji} ${lv.next.name}` }) : t('toolsb.progTop')}
          </Muted>
        </GlassCard>
      </FadeIn>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <GlassCard style={{ flex: 1 }} gap={4}>
          <Text style={{ fontSize: 30 }}>🔥</Text>
          <Text style={[Type.title2, { color: c.text }]}>{t('toolsb.progDays', { count: s.checkin.days })}</Text>
          <Muted style={{ fontSize: 13 }}>{t('toolsb.progCare')}{s.checkin.passUsed ? t('toolsb.progPass') : ''}</Muted>
        </GlassCard>
        <GlassCard style={{ flex: 1 }} gap={4}>
          <Text style={{ fontSize: 30 }}>👟</Text>
          <Text style={[Type.title2, { color: c.text }]}>{t('toolsb.progDays', { count: s.walking.days })}</Text>
          <Muted style={{ fontSize: 13 }}>{t('toolsb.progSteps', { n: s.goal.toLocaleString('en-US') })}{s.walking.passUsed ? t('toolsb.progPass') : ''}</Muted>
        </GlassCard>
      </View>
      <Muted style={{ fontSize: 12.5 }}>{t('toolsb.progForgive')}</Muted>

      <GlassCard gap={10}>
        <Text style={[Type.headline, { color: c.text }]}>
          {t('toolsb.progBadges', { n: p.earned.length, total: p.earned.length + p.locked.length })}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {[...p.earned, ...p.locked].map((b) => {
            const got = p.earned.includes(b);
            return (
              <View
                key={b.id}
                accessibilityLabel={got ? t('toolsb.progBadgeEarned', { title: b.title }) : t('toolsb.progBadgeToEarn', { title: b.title, how: b.how })}
                style={{ width: '30%', flexGrow: 1, alignItems: 'center', gap: 4, padding: 10, borderRadius: Radius.md, backgroundColor: got ? c.primarySoft : c.backgroundElement, opacity: got ? 1 : 0.6 }}>
                <Text style={{ fontSize: 30 }}>{got ? b.emoji : '🔒'}</Text>
                <Text style={[Type.caption1, { color: c.text, textAlign: 'center', fontWeight: '700' }]}>{b.title}</Text>
                {!got ? <Text style={[Type.caption2, { color: c.textSecondary, textAlign: 'center' }]}>{b.how}</Text> : null}
              </View>
            );
          })}
        </View>
      </GlassCard>

      {s.savedAll ? (
        <GlassCard gap={4}>
          <Text style={[Type.headline, { color: c.text }]}>{t('toolsb.progSaved', { amount: money(s.savedYear) })}</Text>
          <Muted>{t('toolsb.progKeepLogging')}</Muted>
        </GlassCard>
      ) : null}

      <GlassButton testID="open-wrapped" title={t('toolsb.progWrapped')} onPress={() => router.push('/tools/wrapped' as never)} />
      <GlassButton title={t('toolsb.progLogWin')} variant="glass" onPress={() => router.push('/tools/wins' as never)} />
      <GlassButton title={t('toolsb.progWeek')} variant="glass" onPress={() => router.push('/tools/week' as never)} />
      <Muted style={{ fontSize: 12.5 }}>{t('toolsb.progPrivate')}</Muted>
    </Screen>
  );
}
