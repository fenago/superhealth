import { useEffect, useState } from 'react';
import { Share, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { displayName } from '@/lib/memory';
import { getProgress, track, type Progress } from '@/lib/progress';
import { celebrate, money, startOfYear } from '@/lib/wins';

const MILE = 2100;

/** Health Wrapped: the year in one shareable story. */
export default function Wrapped() {
  const c = useTheme();
  const [p, setP] = useState<Progress | null>(null);
  const [year] = useState(() => new Date().getFullYear());
  const [since] = useState(() => startOfYear());

  useEffect(() => {
    getProgress().then(setP);
  }, []);

  if (!p) return <Screen noTopInset><Muted>Wrapping up your year…</Muted></Screen>;
  const s = p.stats;
  const yearSteps = Object.entries(s.steps)
    .filter(([d]) => d.startsWith(String(year)))
    .reduce((a, [, v]) => a + v, 0);
  const best = Object.entries(s.steps).filter(([d]) => d.startsWith(String(year))).sort((a, b) => b[1] - a[1])[0];
  const winsYear = s.wins.filter((w) => w.t >= since);
  const activeDays = s.days.filter((d) => d.startsWith(String(year))).length;
  const name = displayName();

  const cards: { emoji: string; big: string; small: string }[] = [
    yearSteps ? { emoji: '👟', big: `${Math.round(yearSteps / MILE).toLocaleString('en-US')} miles`, small: `${yearSteps.toLocaleString('en-US')} steps tracked by your phone` } : null,
    best ? { emoji: '🏅', big: `${best[1].toLocaleString('en-US')} steps`, small: `Your best day: ${new Date(best[0] + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}` } : null,
    s.savedYear ? { emoji: '💰', big: money(s.savedYear), small: 'saved on health care' } : null,
    winsYear.length ? { emoji: '🏆', big: `${winsYear.length} wins`, small: winsYear.slice(-3).map((w) => w.text).join(' · ') } : null,
    s.visits ? { emoji: '📝', big: `${s.visits} visit${s.visits > 1 ? 's' : ''}`, small: 'summarized so nothing was forgotten' } : null,
    s.events.snap ? { emoji: '✨', big: `${s.events.snap} Magic Snaps`, small: 'bills, bottles, labs and meals made clear' } : null,
    s.events.translate ? { emoji: '🗣️', big: `${s.events.translate} conversations`, small: 'with your doctor, in your language' } : null,
    s.readings ? { emoji: '🩺', big: `${s.readings} readings`, small: 'you know your numbers' } : null,
    s.walkTests.length ? { emoji: '🚶', big: `${Math.max(...s.walkTests).toLocaleString('en-US')} feet`, small: 'your best 6-minute walk' } : null,
    activeDays ? { emoji: '🔥', big: `${activeDays} days`, small: 'you took a step for your health' } : null,
    { emoji: p.level.emoji, big: p.level.name, small: `${p.earned.length} badges earned` },
  ].filter((x): x is { emoji: string; big: string; small: string } => !!x);

  const share = async () => {
    track('share');
    celebrate('Shared your year!', '🎁');
    await Share.share({
      message: [`🎁 ${name ? `${name}’s` : 'My'} ${year} Health Wrapped`, ...cards.map((x) => `${x.emoji} ${x.big}: ${x.small}`), '', 'Made with Super Health'].join('\n'),
    });
  };

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 4 }}>
        <Text style={[Type.caption1, { color: c.textSecondary }]}>YOUR YEAR</Text>
        <Text accessibilityRole="header" style={[Type.largeTitle, { color: c.text }]}>
          🎁 {name ? `${name}’s` : 'Your'} {year} Health Wrapped
        </Text>
      </FadeIn>
      {cards.map((x, i) => (
        <FadeIn key={i} index={i + 1}>
          <GlassCard tint={i % 3 === 0 ? 'primary' : i % 3 === 1 ? 'accent' : 'human'} gap={4}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text style={{ fontSize: 36 }}>{x.emoji}</Text>
              <View style={{ flex: 1 }}>
                <Text style={[Type.title2, { color: c.text }]}>{x.big}</Text>
                <Text style={[Type.subheadline, { color: c.textSecondary }]}>{x.small}</Text>
              </View>
            </View>
          </GlassCard>
        </FadeIn>
      ))}
      {cards.length <= 1 ? <Muted>Your story is just starting. Use Super Health for a few weeks and come back. This fills up fast.</Muted> : null}
      <GlassButton testID="wrapped-share" title="Share my year" icon="square.and.arrow.up" onPress={share} />
      <Muted style={{ fontSize: 12.5 }}>Sharing sends only these lines, to whoever you pick.</Muted>
    </Screen>
  );
}
