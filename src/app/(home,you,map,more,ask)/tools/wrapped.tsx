import { useEffect, useState } from 'react';
import { Share, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { displayName } from '@/lib/memory';
import { getProgress, track, type Progress } from '@/lib/progress';
import { celebrate, money, startOfYear } from '@/lib/wins';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/i18n';

const MILE = 2100;

/** Health Wrapped: the year in one shareable story. */
export default function Wrapped() {
  const c = useTheme();
  const t = useT();
  const [p, setP] = useState<Progress | null>(null);
  const [year] = useState(() => new Date().getFullYear());
  const [since] = useState(() => startOfYear());

  useEffect(() => {
    getProgress().then(setP);
  }, []);

  if (!p) return <Screen noTopInset><Muted>{t('toolsc.wrapLoading')}</Muted></Screen>;
  const s = p.stats;
  const yearSteps = Object.entries(s.steps)
    .filter(([d]) => d.startsWith(String(year)))
    .reduce((a, [, v]) => a + v, 0);
  const best = Object.entries(s.steps).filter(([d]) => d.startsWith(String(year))).sort((a, b) => b[1] - a[1])[0];
  const winsYear = s.wins.filter((w) => w.t >= since);
  const activeDays = s.days.filter((d) => d.startsWith(String(year))).length;
  const name = displayName();

  const cards: { emoji: string; big: string; small: string }[] = [
    yearSteps ? { emoji: '👟', big: t('toolsc.wrapMiles', { count: Math.round(yearSteps / MILE), n: fmtNumber(Math.round(yearSteps / MILE)) }), small: t('toolsc.wrapStepsTracked', { n: fmtNumber(yearSteps) }) } : null,
    best ? { emoji: '🏅', big: t('toolsc.wrapSteps', { count: best[1], n: fmtNumber(best[1]) }), small: t('toolsc.wrapBestDay', { date: fmtDate(best[0] + 'T12:00', undefined, { month: 'long', day: 'numeric' }) }) } : null,
    s.savedYear ? { emoji: '💰', big: money(s.savedYear), small: t('toolsc.wrapSaved') } : null,
    winsYear.length ? { emoji: '🏆', big: t('toolsc.wrapWins', { count: winsYear.length }), small: winsYear.slice(-3).map((w) => w.text).join(' · ') } : null,
    s.visits ? { emoji: '📝', big: t('toolsc.wrapVisits', { count: s.visits }), small: t('toolsc.wrapVisitsSmall') } : null,
    s.events.snap ? { emoji: '✨', big: t('toolsc.wrapSnaps', { count: s.events.snap }), small: t('toolsc.wrapSnapsSmall') } : null,
    s.events.translate ? { emoji: '🗣️', big: t('toolsc.wrapConvos', { count: s.events.translate }), small: t('toolsc.wrapConvosSmall') } : null,
    s.readings ? { emoji: '🩺', big: t('toolsc.wrapReadings', { count: s.readings }), small: t('toolsc.wrapReadingsSmall') } : null,
    s.walkTests.length ? { emoji: '🚶', big: t('toolsc.wrapFeet', { n: fmtNumber(Math.max(...s.walkTests)) }), small: t('toolsc.wrapFeetSmall') } : null,
    activeDays ? { emoji: '🔥', big: t('toolsc.wrapDays', { count: activeDays }), small: t('toolsc.wrapDaysSmall') } : null,
    { emoji: p.level.emoji, big: p.level.name, small: t('toolsc.wrapBadges', { count: p.earned.length }) },
  ].filter((x): x is { emoji: string; big: string; small: string } => !!x);

  const share = async () => {
    track('share');
    celebrate(t('toolsc.wrapShared'), '🎁');
    await Share.share({
      message: [`🎁 ${name ? t('toolsc.wrapTitleNamed', { name, year }) : t('toolsc.wrapTitleMine', { year })}`, ...cards.map((x) => `${x.emoji} ${x.big}: ${x.small}`), '', t('toolsc.wrapMadeWith')].join('\n'),
    });
  };

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 4 }}>
        <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('toolsc.wrapYourYear')}</Text>
        <Text accessibilityRole="header" style={[Type.largeTitle, { color: c.text }]}>
          🎁 {name ? t('toolsc.wrapTitleNamed', { name, year }) : t('toolsc.wrapTitleYour', { year })}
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
      {cards.length <= 1 ? <Muted>{t('toolsc.wrapEmpty')}</Muted> : null}
      <GlassButton testID="wrapped-share" title={t('toolsc.wrapShare')} icon="square.and.arrow.up" onPress={share} />
      <Muted style={{ fontSize: 12.5 }}>{t('toolsc.wrapShareNote')}</Muted>
    </Screen>
  );
}
