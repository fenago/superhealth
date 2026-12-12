import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { EmptyState } from '@/components/empty-state';
import { NextSteps } from '@/components/feature-ui';
import { Frost, sceneShadow } from '@/components/scene';
import { Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { byDay, KIND_COLOR, loadHistory, type HistoryItem, type Kind } from '@/lib/history';
import { MATERIAL } from '@/lib/icons';

const FILTERS: { id: 'all' | Kind; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'meds', label: 'Medicines' },
  { id: 'mood', label: 'Mood' },
  { id: 'sleep', label: 'Sleep' },
  { id: 'readings', label: 'Readings' },
];

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Everything you logged, newest first, grouped by day (Tide's Focus Log). */
export default function HistoryScreen() {
  const c = useTheme();
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [filter, setFilter] = useState<'all' | Kind>('all');

  useFocusEffect(
    useCallback(() => {
      loadHistory().then(setItems);
    }, []),
  );

  const shown = (items ?? []).filter((x) => filter === 'all' || x.kind === filter);
  const groups = byDay(shown.slice(0, 400));

  return (
    <Screen noTopInset>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {FILTERS.map((f) => (
          <Chip key={f.id} label={f.label} selected={filter === f.id} onPress={() => setFilter(f.id)} />
        ))}
      </View>

      {items && !shown.length ? (
        <EmptyState
          testID="history-empty"
          sf="list.bullet.clipboard"
          emoji="🗒️"
          title={filter === 'all' ? 'Nothing logged yet' : 'Nothing here yet'}
          body="Doses, check-ins, mood, nights and readings you log show up here, day by day."
          action={{ title: 'Do an evening check-in', onPress: () => router.push('/tools/checkin' as never) }}
        />
      ) : null}

      {groups.map((g) => (
        <View key={g.day} style={{ gap: 8 }} testID="history-day">
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '700', marginTop: 6, ...sceneShadow }}>{g.label}</Text>
          {g.items.map((it, i) => (
            <Frost key={`${it.t}-${i}`} radius={18} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14 }}>
              <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: KIND_COLOR[it.kind] }} />
              <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' }}>
                {Platform.OS === 'ios' || MATERIAL[it.sf] ? <Icon sf={it.sf} size={17} color="#FFFFFF" /> : <Text style={{ fontSize: 16 }}>{it.emoji}</Text>}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '600' }} numberOfLines={2}>
                  {it.title}
                </Text>
                <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 13 }} numberOfLines={2}>
                  {it.detail}
                </Text>
              </View>
              <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 12.5 }}>{time(it.t)}</Text>
            </Frost>
          ))}
        </View>
      ))}

      {items && shown.length ? <Muted>Everything here stays on your phone.</Muted> : null}
      <NextSteps id="history" />
    </Screen>
  );
}
