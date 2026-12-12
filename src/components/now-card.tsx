import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';
import { loadForm } from '@/lib/profile';
import { upcomingVisits, type Appt } from '@/lib/visit-prep';
import { pillsTakenToday, setPillsTaken } from '@/lib/widget-sync';

type Now = {
  sf: string;
  emoji: string;
  kicker: string;
  title: string;
  body?: string;
  action: string;
  onPress: () => void;
  second?: { title: string; onPress: () => void };
};

const today = () => new Date().toISOString().slice(0, 10);
const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/**
 * The one thing that matters right now, by time of day: morning pills, getting ready for a visit,
 * the 10-second evening check-in. Quiet when there is nothing to do.
 */
export function NowCard() {
  const c = useTheme();
  const [now, setNow] = useState<Now | null>(null);
  const [n, setN] = useState(0);

  const load = useCallback(async () => {
    const h = new Date().getHours();
    const [visits, form, taken, checkins] = await Promise.all([
      upcomingVisits(2).catch(() => [] as Appt[]),
      loadForm().catch(() => null),
      pillsTakenToday().catch(() => 0),
      AsyncStorage.getItem('hsl-checkins').catch(() => null),
    ]);
    const meds = form?.meds ? Engine.matchMeds(form.meds).found.length || form.meds.split(/[,;\n]/).filter((s) => s.trim()).length : 0;
    const visit = visits.find((v) => v.start - Date.now() < 30 * 3_600_000);
    const checkedIn = (JSON.parse(checkins ?? '[]') as { day: string }[]).some((x) => x.day === today());

    if (visit) {
      const isToday = new Date(visit.start).toDateString() === new Date().toDateString();
      const soon = visit.start - Date.now() < 45 * 60_000;
      return setNow({
        sf: 'stethoscope',
        emoji: '🩺',
        kicker: isToday ? 'Today' : 'Tomorrow',
        title: `${visit.title} at ${time(visit.start)}`,
        body: soon ? 'Want notes so you don’t miss anything?' : 'Two minutes now and you’ll walk in with your questions ready.',
        action: soon ? 'Take visit notes' : 'Prepare my questions',
        onPress: () => router.push(soon ? '/tools/visit' : { pathname: '/tools/visit-prep', params: { id: visit.id } }),
      });
    }
    if (h >= 5 && h < 12 && meds) {
      const done = taken >= 1;
      return setNow({
        sf: 'pills.fill',
        emoji: '💊',
        kicker: 'This morning',
        title: done ? 'Morning pills taken' : `Your morning medicines`,
        body: done ? 'Nice. That’s the most important thing you’ll do today.' : `${meds} medicine${meds > 1 ? 's' : ''} on your list.`,
        action: done ? 'See reminders' : 'I took them',
        onPress: done
          ? () => router.push('/tools/reminders')
          : async () => {
              await setPillsTaken(taken + 1);
              success();
              setN((x) => x + 1);
            },
      });
    }
    if (h >= 18 && !checkedIn)
      return setNow({
        sf: 'moon.stars',
        emoji: '🌙',
        kicker: 'This evening',
        title: 'How was today?',
        body: 'Ten seconds: three taps and a sentence if you like.',
        action: 'Check in',
        onPress: () => router.push('/tools/checkin' as never),
      });
    setNow(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load, n]),
  );

  if (!now) return null;
  return (
    <GlassCard testID="now-card">
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <IconBadge sf={now.sf} emoji={now.emoji} tint="accent" size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[Type.caption1, { color: c.accent, textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: '700' }]}>{now.kicker}</Text>
          <Text style={[Type.headline, { color: c.text }]}>{now.title}</Text>
        </View>
      </View>
      {now.body ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{now.body}</Text> : null}
      <GlassButton title={now.action} onPress={now.onPress} />
    </GlassCard>
  );
}

/** Four everyday tools as calm tiles with real icons. */
export function QuickTiles() {
  const c = useTheme();
  const tiles: { sf: string; emoji: string; label: string; route: string; tint?: 'primary' | 'accent' | 'human' | 'danger' }[] = [
    { sf: 'sparkles', emoji: '✨', label: 'Magic Snap', route: '/tools/snap', tint: 'accent' },
    { sf: 'pills', emoji: '💊', label: 'Scan a pill bottle', route: '/tools/pill-scan', tint: 'primary' },
    { sf: 'waveform.path.ecg', emoji: '❤️', label: 'Check my pulse', route: '/tools/pulse', tint: 'human' },
    { sf: 'cross.case', emoji: '🆘', label: 'Emergency card', route: '/tools/emergency', tint: 'danger' },
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {tiles.map((t) => (
        <PressableScale key={t.route} accessibilityRole="button" accessibilityLabel={t.label} haptic="selection" onPress={() => router.push(t.route as never)} style={{ flexGrow: 1, flexBasis: '45%' }}>
          <GlassCard interactive padding={14} gap={10}>
            <IconBadge sf={t.sf} emoji={t.emoji} tint={t.tint} size={36} />
            <Text style={[Type.headline, { color: c.text }]}>{t.label}</Text>
          </GlassCard>
        </PressableScale>
      ))}
    </View>
  );
}
