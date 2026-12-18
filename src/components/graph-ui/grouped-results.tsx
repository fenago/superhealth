import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { OnScene } from '@/components/scene';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { openThing, useThingsOfRefs } from '@/lib/graph-ui/data';
import { groupHitsByThing, iconOf, type HitGroup } from '@/lib/graph-ui/pure';

/**
 * Search results grouped under their thing: "Metformin — 12 records", tap the row to show or hide them, tap
 * "Open page" for Metformin's page. Records with no thing go last under "Other results". `renderHit` draws one
 * hit as the search screen already does. `tone: 'scene'` uses the light-on-scene colors of the Search tab.
 * Until the grouping is known (a moment), the hits show as a plain list.
 */
export function GroupedResults<H extends { ref: string }>({ hits, query, renderHit, tone = 'plain', testID = 'grouped-results' }: { hits: readonly H[]; query: string; renderHit: (h: H) => ReactNode; tone?: 'plain' | 'scene'; testID?: string }) {
  const refs = useMemo(() => hits.map((h) => h.ref), [hits]);
  const { data } = useThingsOfRefs(refs, query);
  const groups = useMemo(() => (data ? groupHitsByThing(hits, data) : null), [hits, data]);
  if (!groups) return <View style={{ gap: 8 }}>{hits.map((h) => <View key={h.ref}>{renderHit(h)}</View>)}</View>;
  return (
    <View testID={testID} style={{ gap: 10 }}>
      {groups.map((g, i) => (
        <Group key={g.thing?.id ?? 'other'} group={g} renderHit={renderHit} tone={tone} open={i === 0 || g.hits.length === 1} />
      ))}
    </View>
  );
}

function Group<H extends { ref: string }>({ group, renderHit, tone, open: open0 }: { group: HitGroup<H>; renderHit: (h: H) => ReactNode; tone: 'plain' | 'scene'; open: boolean }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(open0);
  const text = tone === 'scene' ? OnScene.text : c.text;
  const soft = tone === 'scene' ? OnScene.soft : c.textSecondary;
  const name = group.thing?.name ?? t('graphui.groupOther');
  const count = t('graphui.groupCount', { count: group.hits.length });
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Pressable
          testID={`group-${group.thing?.id ?? 'other'}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={t('graphui.groupShowA11y', { name, n: count })}
          onPress={() => setOpen((o) => !o)}
          style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 18 }} importantForAccessibility="no" accessibilityElementsHidden>
            {group.thing ? iconOf(group.thing.kind) : '•'}
          </Text>
          <Text style={[Type.headline, { color: text, flexShrink: 1 }]}>
            {name}
            <Text style={[Type.subheadline, { color: soft, fontWeight: '400' }]}>{` — ${count}`}</Text>
          </Text>
          <Text style={[Type.body, { color: soft }]} importantForAccessibility="no" accessibilityElementsHidden>
            {open ? '▾' : '▸'}
          </Text>
        </Pressable>
        {group.thing ? (
          <Pressable
            testID={`group-open-${group.thing.id}`}
            accessibilityRole="link"
            accessibilityLabel={t('graphui.openA11y', { name })}
            onPress={() => openThing(group.thing!.id)}
            hitSlop={6}
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderRadius: Radius.pill }}>
            <Text style={[Type.subheadline, { color: tone === 'scene' ? OnScene.text : c.link, fontWeight: '700', textDecorationLine: tone === 'scene' ? 'underline' : 'none' }]}>
              {t('graphui.groupOpenPage')}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {open ? group.hits.map((h) => <View key={h.ref}>{renderHit(h)}</View>) : null}
    </View>
  );
}
