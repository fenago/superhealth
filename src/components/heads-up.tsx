import { useFocusEffect, router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Muted } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { usePeople } from '@/lib/people';
import { findNudges, morningOn, scheduleMorning, setMorning, snooze, type Nudge } from '@/lib/proactive';
import { askPermission } from '@/lib/reminders';

/** "Heads up": the proactive helper on Home. Speaks up before you ask. */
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

export function HeadsUp() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [list, setList] = useState<Nudge[]>([]);
  const [morning, setMorningState] = useState(false);
  const [all, setAll] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        const n = await findNudges().catch(() => []);
        const m = await morningOn();
        if (!alive) return;
        setList(n);
        setMorningState(m);
        scheduleMorning(n).catch(() => {});
      })();
      return () => {
        alive = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active]),
  );

  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 3);

  const toggleMorning = async (on: boolean) => {
    if (on && !(await askPermission())) return;
    await setMorning(on);
    setMorningState(on);
    if (on) scheduleMorning(list).catch(() => {});
  };

  return (
    <GlassCard gap={10} tint="human" testID="heads-up">
      <Text style={[Type.headline, { color: c.text }]}>{t('screens.headsUp')}</Text>
      {shown.map((n) => (
        <View key={n.id} style={{ gap: 6, paddingTop: 4 }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <IconBadge sf={NUDGE_SF[n.emoji] ?? 'bell'} emoji={n.emoji} tint={n.urgent ? 'danger' : 'human'} size={32} />
            <Text style={[Type.subheadline, { color: n.urgent ? c.danger : c.text, fontWeight: '700', flex: 1 }]}>{n.title}</Text>
          </View>
          <Muted style={{ fontSize: 14.5 }}>{n.body}</Muted>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={{ flex: 1 }}>
              <GlassButton title={n.label} variant="glass" onPress={() => router.push(n.route as never)} />
            </View>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={async () => {
                await snooze(n.id);
                setList((x) => x.filter((y) => y.id !== n.id));
              }}>
              <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '700' }}>{t('screens.headsUpNotNow')}</Text>
            </Pressable>
          </View>
        </View>
      ))}
      {list.length > 3 ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(!all)} hitSlop={8}>
          <Text style={{ color: c.link, fontSize: 13.5, fontWeight: '700' }}>{all ? t('screens.headsUpFewer') : t('screens.headsUpMore', { n: list.length - 3 })}</Text>
        </Pressable>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Muted style={{ flex: 1, fontSize: 13 }}>{t('screens.headsUpMorning')}</Muted>
        <Switch value={morning} onValueChange={toggleMorning} accessibilityLabel={t('screens.headsUpMorningA11y')} />
      </View>
    </GlassCard>
  );
}
