import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { PressableScale } from '@/components/glass';
import { useTheme } from '@/hooks/use-theme';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';
import { findNudges } from '@/lib/proactive';
import { loadForm } from '@/lib/profile';
import { upcomingVisits, type Appt } from '@/lib/visit-prep';
import { pillsTakenToday, setPillsTaken } from '@/lib/widget-sync';

type Now = { sf: string; emoji: string; kicker: string; title: string; body?: string; action: string; onPress: () => void; more?: number };

const today = () => new Date().toISOString().slice(0, 10);
const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const NUDGE_SF: Record<string, string> = {
  '❤️': 'heart.fill',
  '🌡️': 'sun.max.fill',
  '🎙️': 'mic.fill',
  '👟': 'figure.walk',
  '💊': 'pills.fill',
  '📸': 'photo.on.rectangle.angled',
  '🗓️': 'calendar',
  '😷': 'cloud.bolt',
  '🙂': 'pills',
  '🚨': 'cross.case.fill',
  '🚶': 'figure.walk',
  '🧾': 'doc.text.magnifyingglass',
};

/** A plain card: white (or night) surface, soft hairline, generous padding. */
export function Panel({ children, gap = 12, padding = 18 }: { children: React.ReactNode; gap?: number; padding?: number }) {
  const c = useTheme();
  return <View style={{ backgroundColor: c.surface, borderRadius: 22, padding, gap, borderWidth: 0.5, borderColor: c.glassStroke }}>{children}</View>;
}

/**
 * The one thing that matters right now. By time of day: a visit coming up, morning pills, the evening
 * check-in. Otherwise the most important heads-up (a refill, a heat warning…). Nothing to do: nothing shown.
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
    if (h >= 5 && h < 12 && meds && !taken)
      return setNow({
        sf: 'pills.fill',
        emoji: '💊',
        kicker: 'This morning',
        title: 'Your morning medicines',
        body: `${meds} on your list.`,
        action: 'I took them',
        onPress: async () => {
          await setPillsTaken(taken + 1);
          success();
          setN((x) => x + 1);
        },
      });
    if (h >= 18 && !checkedIn)
      return setNow({
        sf: 'moon.stars',
        emoji: '🌙',
        kicker: 'This evening',
        title: 'How was today?',
        body: 'Ten seconds: three taps.',
        action: 'Check in',
        onPress: () => router.push('/tools/checkin' as never),
      });
    const nudges = await findNudges().catch(() => []);
    const top = nudges.find((x) => x.id !== 'interview');
    if (top)
      return setNow({
        sf: NUDGE_SF[top.emoji] ?? 'bell',
        emoji: top.emoji,
        kicker: top.urgent ? 'Important' : 'Heads up',
        title: top.title,
        body: top.body,
        action: top.label,
        onPress: () => router.push(top.route as never),
        more: nudges.length - 1,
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
    <Panel>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <IconBadge sf={now.sf} emoji={now.emoji} tint={now.kicker === 'Important' ? 'danger' : 'accent'} size={40} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: now.kicker === 'Important' ? c.danger : c.accent, fontSize: 13, fontWeight: '600' }}>{now.kicker}</Text>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '600', lineHeight: 22 }}>{now.title}</Text>
        </View>
      </View>
      {now.body ? (
        <Text style={{ color: c.textSecondary, fontSize: 15, lineHeight: 21 }} numberOfLines={3}>
          {now.body}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <PressableScale accessibilityRole="button" haptic="selection" onPress={now.onPress} style={{ backgroundColor: c.primary, borderRadius: 999, paddingVertical: 11, paddingHorizontal: 20 }}>
          <Text style={{ color: c.onPrimary, fontSize: 15, fontWeight: '600' }}>{now.action}</Text>
        </PressableScale>
        {now.more ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.push('/tools/updates' as never)}>
            <Text style={{ color: c.link, fontSize: 15, fontWeight: '500' }}>
              {now.more} more
            </Text>
          </Pressable>
        ) : null}
      </View>
    </Panel>
  );
}

/** Four everyday tools as quiet tiles. */
export function QuickTiles() {
  const c = useTheme();
  const tiles: { sf: string; emoji: string; label: string; route: string; tint: 'primary' | 'accent' | 'human' | 'danger' }[] = [
    { sf: 'sparkles', emoji: '✨', label: 'Magic Snap', route: '/tools/snap', tint: 'accent' },
    { sf: 'pills', emoji: '💊', label: 'Pill bottle', route: '/tools/pill-scan', tint: 'primary' },
    { sf: 'waveform.path.ecg', emoji: '❤️', label: 'Pulse', route: '/tools/pulse', tint: 'human' },
    { sf: 'cross.case', emoji: '🆘', label: 'Emergency card', route: '/tools/emergency', tint: 'danger' },
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {tiles.map((t) => (
        <PressableScale
          key={t.route}
          accessibilityRole="button"
          accessibilityLabel={t.label}
          haptic="selection"
          onPress={() => router.push(t.route as never)}
          style={{ flexGrow: 1, flexBasis: '45%', backgroundColor: c.surface, borderRadius: 22, padding: 16, gap: 14, borderWidth: 0.5, borderColor: c.glassStroke }}>
          <IconBadge sf={t.sf} emoji={t.emoji} tint={t.tint} size={36} />
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t.label}</Text>
        </PressableScale>
      ))}
    </View>
  );
}
