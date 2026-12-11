import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { GlassCard, PressableScale } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getFeature } from '@/lib/features';
import { buildInsights, hasProfile, topThree } from '@/lib/insights';
import { getNeed, type NeedId } from '@/lib/needs';
import { usePeople } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { describe, loadReminders, upcoming } from '@/lib/reminders';

type Item = { key: string; title: string; sub: string; sf: string; emoji: string; route: string; tint: 'primary' | 'accent' | 'human' | 'danger' };

/** Up to 3 personal suggestions. Everything is read from this phone; nothing is sent anywhere. */
export function ForYou({ needs }: { needs: NeedId[] }) {
  const c = useTheme();
  const [items, setItems] = useState<Item[]>([]);
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;

  useFocusEffect(
    useCallback(() => {
      let live = true;
      Promise.all([loadForm(active), loadReminders().catch(() => [])]).then(([form, rems]) => {
        const out: Item[] = [];
        const next = upcoming(rems)[0];
        if (next) {
          out.push({ key: 'rem', title: `Next reminder: ${next.title}`, sub: describe(next), sf: 'bell', emoji: '⏰', route: '/tools/reminders', tint: 'accent' });
        }
        const empty = !hasProfile(form);
        if (!empty) {
          // Personal picks from the profile come first.
          for (const it of topThree(buildInsights(form).items)) {
            out.push({
              key: `ins-${it.id}`,
              title: it.title,
              sub: it.why,
              sf: it.kind === 'ask' ? 'stethoscope' : it.kind === 'save' ? 'dollarsign.circle' : 'lightbulb',
              emoji: it.kind === 'ask' ? '🩺' : it.kind === 'save' ? '💵' : '💡',
              route: '/tools/insights',
              tint: it.kind === 'ask' ? 'danger' : it.kind === 'save' ? 'accent' : 'primary',
            });
          }
        }
        if (empty) {
          out.push({
            key: 'list',
            title: 'Make my health list',
            sub: 'The tests and habits that matter for you. About 3 minutes.',
            sf: 'checklist',
            emoji: '📝',
            route: '/build',
            tint: 'primary',
          });
        }
        for (const id of needs) {
          const need = getNeed(id);
          const f = need && getFeature(need.start);
          if (need && f) out.push({ key: f.id, title: f.title, sub: f.tagline, sf: f.sf ?? need.sf, emoji: f.icon, route: f.route, tint: need.tint });
        }
        if (live) setItems(out.slice(0, 3));
      });
      return () => {
        live = false;
      };
    }, [needs, active]),
  );

  if (!items.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {person.id === 'me' ? 'For you' : `For ${person.name}`}
        </Text>
        <Text accessibilityRole="link" onPress={() => router.push('/tools/insights' as never)} style={[Type.subheadline, { color: c.link, fontWeight: '600' }]}>
          All picks ›
        </Text>
      </View>
      {items.map((it) => (
        <PressableScale
          key={it.key}
          testID={`foryou-${it.key}`}
          accessibilityRole="button"
          accessibilityLabel={`${it.title}, ${it.sub}`}
          haptic="selection"
          onPress={() => router.push(it.route as never)}>
          <GlassCard interactive padding={14} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <IconBadge sf={it.sf} emoji={it.emoji} tint={it.tint} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={[Type.headline, { color: c.text }]}>{it.title}</Text>
              <Text style={[Type.footnote, { color: c.textSecondary }]}>{it.sub}</Text>
            </View>
            <Text accessible={false} style={{ color: c.textSecondary, fontSize: 22 }}>
              ›
            </Text>
          </GlassCard>
        </PressableScale>
      ))}
    </View>
  );
}
