import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { checkBadges, getProgress, type Progress } from '@/lib/progress';
import { money } from '@/lib/wins';

/** My progress: level, kind streaks and badges for real steps. */
export default function ProgressScreen() {
  const c = useTheme();
  const [p, setP] = useState<Progress | null>(null);

  useFocusEffect(
    useCallback(() => {
      getProgress().then(setP);
      checkBadges().catch(() => {});
    }, []),
  );

  if (!p) return <Screen noTopInset><Muted>Loading…</Muted></Screen>;
  const { level: lv, stats: s } = p;
  return (
    <Screen noTopInset>
      <FadeIn index={0}>
        <GlassCard tint="primary" gap={8} testID="level-card">
          <Text style={[Type.caption1, { color: c.textSecondary }]}>LEVEL {lv.index}</Text>
          <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
            {lv.emoji} {lv.name}
          </Text>
          <View style={{ height: 12, borderRadius: Radius.pill, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
            <View style={{ width: `${Math.round(lv.pct * 100)}%`, height: '100%', backgroundColor: c.primary }} />
          </View>
          <Muted>
            {lv.next ? `${lv.toNext} points to ${lv.next.emoji} ${lv.next.name}. Points come only from real steps, like saving money or keeping a follow-up.` : 'The top level. You’re an inspiration!'}
          </Muted>
        </GlassCard>
      </FadeIn>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <GlassCard style={{ flex: 1 }} gap={4}>
          <Text style={{ fontSize: 30 }}>🔥</Text>
          <Text style={[Type.title2, { color: c.text }]}>{s.checkin.days} day{s.checkin.days === 1 ? '' : 's'}</Text>
          <Muted style={{ fontSize: 13 }}>Taking care of your health{s.checkin.passUsed ? ' · free pass used 🎟️' : ''}</Muted>
        </GlassCard>
        <GlassCard style={{ flex: 1 }} gap={4}>
          <Text style={{ fontSize: 30 }}>👟</Text>
          <Text style={[Type.title2, { color: c.text }]}>{s.walking.days} day{s.walking.days === 1 ? '' : 's'}</Text>
          <Muted style={{ fontSize: 13 }}>Hitting {s.goal.toLocaleString('en-US')} steps{s.walking.passUsed ? ' · free pass used 🎟️' : ''}</Muted>
        </GlassCard>
      </View>
      <Muted style={{ fontSize: 12.5 }}>Missed a day? Streaks forgive one missed day each week. Life happens.</Muted>

      <GlassCard gap={10}>
        <Text style={[Type.headline, { color: c.text }]}>
          Badges · {p.earned.length} of {p.earned.length + p.locked.length}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {[...p.earned, ...p.locked].map((b) => {
            const got = p.earned.includes(b);
            return (
              <View
                key={b.id}
                accessibilityLabel={`${b.title}. ${got ? 'Earned' : 'To earn: ' + b.how}`}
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
          <Text style={[Type.headline, { color: c.text }]}>💰 {money(s.savedYear)} saved this year</Text>
          <Muted>Keep logging what you save. It adds up to badges and levels.</Muted>
        </GlassCard>
      ) : null}

      <GlassButton testID="open-wrapped" title="🎁 My Health Wrapped" onPress={() => router.push('/tools/wrapped' as never)} />
      <GlassButton title="💰 Log a win or money saved" variant="glass" onPress={() => router.push('/tools/wins' as never)} />
      <GlassButton title="🌟 My week in health" variant="glass" onPress={() => router.push('/tools/week' as never)} />
      <Muted style={{ fontSize: 12.5 }}>Your progress stays on this phone. There are no public leaderboards, and nobody sees your health but you.</Muted>
    </Screen>
  );
}
