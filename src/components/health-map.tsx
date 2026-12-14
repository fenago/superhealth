import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import type { Badge, BadgeDetail, HealthMap as HMap, MapGroup, MapNode } from '@/lib/graph/map';

/**
 * The health map drawn with plain views (no drawing library): the person in the middle, six groups
 * around them, a dot for each thing, and lines for how things link. Every dot is a button with its
 * full name and badge for screen readers; the same things are listed in words on the screen.
 */
export const GROUP_KEY: Record<MapGroup, MessageKey> = {
  health: 'care.mapGroupHealth',
  medicines: 'care.mapGroupMedicines',
  tests: 'care.mapGroupTests',
  readings: 'care.mapGroupReadings',
  care: 'care.mapGroupCare',
  money: 'care.mapGroupMoney',
};
export const BADGE_KEY: Record<Badge, MessageKey> = {
  overdue: 'care.mapBadgeOverdue',
  due: 'care.mapBadgeDue',
  costly: 'care.mapBadgeCostly',
  check: 'care.mapBadgeCheck',
};

export function useMapColors() {
  const c = useTheme();
  const group: Record<MapGroup | 'person', string> = { person: c.accent, health: c.human, medicines: c.medicine, tests: c.labs, readings: c.link, care: c.doctor, money: c.modest };
  const badge: Record<Badge, string> = { overdue: c.danger, check: c.danger, due: c.modest, costly: c.modest };
  return { group, badge };
}

/** The reason for a badge, in the person's language, from the map's data. */
export function useWhy() {
  const t = useT();
  return (n: MapNode): string => {
    const d: BadgeDetail = n.detail ?? {};
    switch (n.badge) {
      case 'overdue':
        return t('care.mapWhyOverdue', { date: d.date ?? '', n: Math.abs(d.days ?? 0) });
      case 'due':
        return d.days === 0 ? t('care.mapWhyToday', { date: d.date ?? '' }) : t(n.kind === 'medicine' || n.kind === 'supplement' ? 'care.mapWhyRefill' : 'care.mapWhyDue', { date: d.date ?? '', n: d.days ?? 0 });
      case 'costly':
        return t('care.mapWhyCostly', { amount: `$${((d.cents ?? 0) / 100).toFixed(2).replace(/\.00$/, '')}`, seller: d.seller ?? '' });
      case 'check':
        return t(d.dir === 'below' ? 'care.mapWhyBelow' : 'care.mapWhyAbove', { range: d.range ?? '' });
      default:
        return '';
    }
  };
}

function Line({ x1, y1, x2, y2, color, width = 1.5, opacity = 0.45 }: { x1: number; y1: number; x2: number; y2: number; color: string; width?: number; opacity?: number }) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 1) return null;
  const ang = Math.atan2(y2 - y1, x2 - x1);
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: (x1 + x2) / 2 - len / 2, top: (y1 + y2) / 2 - width / 2, width: len, height: width, backgroundColor: color, opacity, transform: [{ rotate: `${ang}rad` }] }}
    />
  );
}

/** lit: the dots the last answer used (cited: bright ring; read: thin ring); the rest dim while it shows. */
export function HealthMapView({ map, selected, onSelect, names, lit }: { map: HMap; selected: string | null; onSelect: (ref: string | null) => void; names: boolean; lit?: { used: Set<string>; read: Set<string> } | null }) {
  const c = useTheme();
  const t = useT();
  const why = useWhy();
  const col = useMapColors();
  const [w, setW] = useState(0);
  const h = w * 1.05;
  const at = (n: { x: number; y: number }) => ({ x: n.x * w, y: n.y * h });
  const byRef = new Map(map.nodes.map((n) => [n.ref, n]));
  const center = map.nodes[0];
  const linked = new Set(selected ? map.links.filter((l) => l.a === selected || l.b === selected).flatMap((l) => [l.a, l.b]) : []);

  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      accessibilityLabel={t('care.mapA11y', { n: map.nodes.length - 1 })}
      style={{ width: '100%', height: h || 320, position: 'relative' }}>
      {w > 0 ? (
        <>
          {/* Spokes: the person to each group, each group to its things. */}
          {map.groups.map((g) => {
            const a = at(center);
            const b = at(g);
            return <Line key={`s-${g.group}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} color={col.group[g.group]} width={2} opacity={0.35} />;
          })}
          {map.nodes.slice(1).map((n) => {
            const g = map.groups.find((x) => x.group === n.group)!;
            const a = at(g);
            const b = at(n);
            return <Line key={`g-${n.ref}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} color={col.group[n.group]} width={1} opacity={0.25} />;
          })}
          {/* Links between things: brighter for the one tapped. */}
          {map.links.map((l) => {
            const a = byRef.get(l.a);
            const b = byRef.get(l.b);
            if (!a || !b) return null;
            const on = selected === l.a || selected === l.b;
            const p = at(a);
            const q = at(b);
            return <Line key={`l-${l.a}-${l.b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} color={on ? c.accent : c.textSecondary} width={on ? 2.5 : 1} opacity={on ? 0.9 : selected ? 0.04 : 0.13} />;
          })}

          {/* Group names. */}
          {map.groups.map((g) => {
            const p = at(g);
            return (
              <View key={`n-${g.group}`} pointerEvents="none" style={{ position: 'absolute', left: p.x - 50, top: p.y - 11, width: 100, alignItems: 'center' }}>
                <Text numberOfLines={1} style={[Type.caption2, { color: col.group[g.group], backgroundColor: c.background, paddingHorizontal: 6, borderRadius: 8, overflow: 'hidden' }]}>
                  {t(GROUP_KEY[g.group])}
                  {g.more ? ` ${t('care.mapMore', { n: g.more })}` : ''}
                </Text>
              </View>
            );
          })}

          {/* Dots. */}
          {map.nodes.map((n, i) => {
            const p = at(n);
            const me = i === 0;
            const size = me ? 52 : n.badge ? 20 : 15;
            const on = selected === n.ref;
            const used = !!lit?.used.has(n.ref);
            const read = used || !!lit?.read.has(n.ref);
            const dim = selected ? !on && !linked.has(n.ref) && !me : !!lit && !read && !me;
            return (
              <Pressable
                key={n.ref}
                accessibilityRole="button"
                accessibilityLabel={[me ? n.label : `${t(GROUP_KEY[n.group as MapGroup])}: ${n.label}`, used ? t('care.mapLitUsed') : read ? t('care.mapLitRead') : '', n.badge ? `${t(BADGE_KEY[n.badge])}. ${why(n)}` : '', n.suggested ? t('care.mapSuggested') : ''].filter(Boolean).join('. ')}
                accessibilityState={{ selected: on }}
                hitSlop={10}
                onPress={() => onSelect(me ? null : on ? null : n.ref)}
                style={{ position: 'absolute', left: p.x - size / 2, top: p.y - size / 2, opacity: dim ? 0.25 : 1, alignItems: 'center' }}>
                {read && !me ? (
                  <View
                    pointerEvents="none"
                    style={{ position: 'absolute', left: -(used ? 7 : 5), top: -(used ? 7 : 5), width: size + (used ? 14 : 10), height: size + (used ? 14 : 10), borderRadius: (size + 14) / 2, borderWidth: used ? 3 : 1.5, borderColor: c.primary, opacity: used ? 1 : 0.7 }}
                  />
                ) : null}
                <View
                  style={{
                    width: size,
                    height: size,
                    borderRadius: size / 2,
                    backgroundColor: n.suggested ? c.background : col.group[n.group],
                    borderWidth: n.badge ? 3.5 : n.suggested ? 2 : on ? 3 : 0,
                    borderColor: n.badge ? col.badge[n.badge] : on ? c.text : col.group[n.group],
                    borderStyle: n.suggested && !n.badge ? 'dashed' : 'solid',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  {me ? <Text style={[Type.headline, { color: c.onPrimary }]}>{n.short.slice(0, 1).toUpperCase()}</Text> : n.badge ? <Text style={{ color: col.badge[n.badge], fontSize: 10, fontWeight: '800' }}>!</Text> : null}
                </View>
                {me ? (
                  <Text numberOfLines={1} style={[Type.caption1, { color: c.text, marginTop: 2, width: 90, textAlign: 'center' }]}>
                    {n.short}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
          {/* Names, drawn after the dots so they stay readable. */}
          {map.nodes.slice(1).map((n) => {
            const on = selected === n.ref;
            if (!(names || on || !!n.badge || linked.has(n.ref) || lit?.used.has(n.ref))) return null;
            const p = at(n);
            const left = Math.min(Math.max(p.x - 45, 0), w - 90);
            return (
              <View key={`t-${n.ref}`} pointerEvents="none" style={{ position: 'absolute', left, top: p.y + 10, width: 90, alignItems: 'center' }}>
                <Text numberOfLines={2} style={{ fontSize: 10.5, lineHeight: 12.5, fontWeight: on ? '700' : '500', color: c.text, textAlign: 'center', backgroundColor: c.background, borderRadius: 4, overflow: 'hidden', paddingHorizontal: 2 }}>
                  {n.short}
                </Text>
              </View>
            );
          })}
        </>
      ) : null}
    </View>
  );
}
