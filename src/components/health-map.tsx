import { useLayoutEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { GROUPS, type Badge, type BadgeDetail, type HealthMap as HMap, type MapGroup, type MapNode } from '@/lib/graph/map';
import { placeLabels } from '@/lib/graph/label-place';
import { layeredLayout, webLayout, type MapView, type XY } from '@/lib/graph/map-layout';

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

/** What VoiceOver says for a dot: its group and name, whether the last answer used or read it, its badge. */
export function useDotLabel() {
  const t = useT();
  const why = useWhy();
  return (n: MapNode, me: boolean, used: boolean, read: boolean) =>
    [me ? n.label : `${t(GROUP_KEY[n.group as MapGroup])}: ${n.label}`, n.possible ? t('graphui.srcPossible') : '', used ? t('care.mapLitUsed') : read ? t('care.mapLitRead') : '', n.badge ? `${t(BADGE_KEY[n.badge])}. ${why(n)}` : '', n.suggested ? t('care.mapSuggested') : '']
      .filter(Boolean)
      .join('. ');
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

/** A small arrowhead at (x, y) pointing along `ang` (radians). */
function Arrow({ x, y, ang, color, size = 7, opacity = 0.6 }: { x: number; y: number; ang: number; color: string; size?: number; opacity?: number }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: x - size,
        top: y - size / 1.6,
        width: 0,
        height: 0,
        borderTopWidth: size / 1.6,
        borderBottomWidth: size / 1.6,
        borderLeftWidth: size,
        borderTopColor: 'transparent',
        borderBottomColor: 'transparent',
        borderLeftColor: color,
        opacity,
        transform: [{ translateX: size / 2 }, { rotate: `${ang}rad` }, { translateX: -size / 2 }],
      }}
    />
  );
}

/** lit: the dots the last answer used (cited: bright ring; read: thin ring); the rest dim while it shows. */
export function HealthMapView({
  map,
  selected,
  onSelect,
  names,
  lit,
  view = 'groups',
  onTouching,
  spokes = false,
}: {
  map: HMap;
  selected: string | null;
  onSelect: (ref: string | null) => void;
  names: boolean;
  lit?: { used: Set<string>; read: Set<string> } | null;
  /** groups: the person in the middle, groups around; web: a force layout; layered: columns that follow the links. */
  view?: MapView;
  /** True while two fingers (or a drag on a zoomed map) are on it, so the page doesn't scroll under them. */
  onTouching?: (on: boolean) => void;
  /** Faint lines from the person to every thing (web view; groups already has its spokes). */
  spokes?: boolean;
}) {
  const c = useTheme();
  const t = useT();
  const dotLabel = useDotLabel();
  const col = useMapColors();
  const [w, setW] = useState(0);
  const h = w * 1.05;
  const center = map.nodes[0];
  // Where each dot goes in this drawing (0..1). Layered leaves the person out: every record has a column.
  const place = useMemo<Map<string, XY>>(() => {
    if (view === 'web') return webLayout(map.nodes.map((n) => n.ref), map.links, { pinned: map.nodes[0]?.ref, aspect: 1.05 });
    if (view === 'layered') {
      const g = new Map(map.nodes.map((n) => [n.ref, GROUPS.indexOf(n.group as MapGroup)]));
      return layeredLayout(map.nodes.slice(1).map((n) => n.ref), map.links, { order: (r) => g.get(r) ?? 0 }).pos;
    }
    return new Map(map.nodes.map((n) => [n.ref, { x: n.x, y: n.y }]));
  }, [map, view]);
  // Zoom: pinch and drag move the drawing live on the UI thread (a plain scale); when the fingers lift
  // the zoom is kept as state and the map is redrawn at it, so names stay their normal size and more
  // of them fit. z: 1 (whole map) .. 4; x, y: how far it's moved, in points. A new drawing (graph.tsx
  // keys this view by drawing) starts at the whole map.
  const [view0, setView0] = useState({ z: 1, x: 0, y: 0, tick: 0 });
  const { z } = view0;
  const o = { x: view0.x, y: view0.y };
  const gs = useSharedValue(1);
  const gx = useSharedValue(0);
  const gy = useSharedValue(0);
  const startS = useSharedValue(1);
  const fingers = useSharedValue(0);
  const size = useSharedValue({ w: 0, h: 0 });
  const commit = (s: number, dx: number, dy: number, W: number, H: number) =>
    setView0((cur) => {
      const zz = Math.min(4, Math.max(1, cur.z * s));
      const mx = ((zz - 1) * W) / 2;
      const my = ((zz - 1) * H) / 2;
      return { z: zz, x: Math.min(mx, Math.max(-mx, cur.x * s + dx)), y: Math.min(my, Math.max(-my, cur.y * s + dy)), tick: cur.tick + 1 };
    });
  useLayoutEffect(() => {
    size.set({ w, h });
  }, [w, h, size]);
  // Once the redraw at the new zoom is on screen, drop the live scale (same frame, so no jump).
  useLayoutEffect(() => {
    gs.set(1);
    gx.set(0);
    gy.set(0);
  }, [view0, gs, gx, gy]);
  const resetZoom = () => setView0((v) => ({ z: 1, x: 0, y: 0, tick: v.tick + 1 }));
  const touching = (on: boolean) => onTouching?.(on);
  const begin = () => {
    'worklet';
    fingers.set(fingers.get() + 1);
    if (fingers.get() === 1 && onTouching) scheduleOnRN(touching, true);
  };
  // Pinch and drag can end in either order: commit once, when the last one ends.
  const end = () => {
    'worklet';
    fingers.set(Math.max(0, fingers.get() - 1));
    if (fingers.get() > 0) return;
    if (onTouching) scheduleOnRN(touching, false);
    if (gs.get() !== 1 || gx.get() !== 0 || gy.get() !== 0) scheduleOnRN(commit, gs.get(), gx.get(), gy.get(), size.get().w, size.get().h);
  };
  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      startS.set(gs.get());
      begin();
    },
    onUpdate: (e) => {
      'worklet';
      gs.set(startS.get() * e.scale);
    },
    onFinalize: () => {
      'worklet';
      end();
    },
  });
  // Dragging moves a zoomed-in map; at the whole map a finger scrolls the page as before.
  const pan = usePanGesture({
    enabled: z > 1,
    minDistance: 6,
    onBegin: () => {
      'worklet';
      begin();
    },
    onUpdate: (e) => {
      'worklet';
      gx.set(gx.get() + e.changeX);
      gy.set(gy.get() + e.changeY);
    },
    onFinalize: () => {
      'worklet';
      end();
    },
  });
  const both = useSimultaneousGestures(pinch, pan);
  const live = useAnimatedStyle(() => ({ transform: [{ translateX: gx.get() }, { translateY: gy.get() }, { scale: gs.get() }] }));
  const at = (n: { ref?: string; x: number; y: number }) => {
    const p = (n.ref && place.get(n.ref)) || n;
    return { x: (p.x * w - w / 2) * z + w / 2 + o.x, y: (p.y * h - h / 2) * z + h / 2 + o.y };
  };
  const nodes = map.nodes.filter((n) => place.has(n.ref));
  const byRef = new Map(nodes.map((n) => [n.ref, n]));
  const radial = view === 'groups';
  const sizeOf = (n: MapNode) => (n.kind === 'person' ? (radial ? 52 : 34) : n.badge ? 20 : 15);
  const linked = new Set(selected ? map.links.filter((l) => l.a === selected || l.b === selected).flatMap((l) => [l.a, l.b]) : []);
  // Names, placed so none sit on another name or dot (label-place.ts): the tapped one first, then what
  // the last answer used, marked and linked ones, then the rest (only with "Show names" on).
  const onMap = (p: { x: number; y: number }) => p.x >= -4 && p.y >= -4 && p.x <= w + 4 && p.y <= h + 4;
  const labels = w
    ? placeLabels(
        nodes
          .filter((n) => n !== center)
          .flatMap((n) => {
            const on = selected === n.ref;
            const prio = on ? 0 : lit?.used.has(n.ref) ? 1 : n.badge || linked.has(n.ref) ? 2 : names ? 3 : -1;
            const p = at(n);
            const ring = lit?.read.has(n.ref) || lit?.used.has(n.ref) ? 6 : 0;
            return prio < 0 || !onMap(p) ? [] : [{ ref: n.ref, x: p.x, y: p.y, r: sizeOf(n) / 2 + ring, text: n.possible ? `${n.short} (${t('graphui.srcPossible')})` : n.short, prio }];
          }),
        { w, h },
        [...nodes.map((n) => ({ ref: n.ref, ...at(n), r: sizeOf(n) / 2 })), ...(radial ? map.groups.map((g) => ({ ref: `group:${g.group}`, ...at(g), r: 11 })) : [])],
      )
    : new Map<string, { x: number; y: number; w: number; h: number }>();

  return (
    <View>
      <GestureHandlerRootView style={{ width: '100%' }}>
        <GestureDetector gesture={both}>
          <View
            onLayout={(e) => setW(e.nativeEvent.layout.width)}
            accessibilityLabel={t('care.mapA11y', { n: map.nodes.length - 1 })}
            style={{ width: '100%', height: h || 320, overflow: 'hidden' }}>
            <Animated.View style={[{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }, live]}>
            {w > 0 ? (
              <>
                {/* Spokes: the person to each group, each group to its things. */}
                {radial && map.groups.map((g) => {
                  const a = at(center);
                  const b = at(g);
                  return <Line key={`s-${g.group}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} color={col.group[g.group]} width={2} opacity={0.35} />;
                })}
                {radial && map.nodes.slice(1).map((n) => {
                  const g = map.groups.find((x) => x.group === n.group)!;
                  const a = at(g);
                  const b = at(n);
                  return <Line key={`g-${n.ref}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} color={col.group[n.group]} width={1} opacity={0.25} />;
                })}
                {spokes && !radial && byRef.has(center.ref)
                  ? map.nodes.slice(1).map((n) => {
                      const a = at(center);
                      const b = at(n);
                      return <Line key={`y-${n.ref}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} color={col.group[n.group as MapGroup]} width={1} opacity={selected ? 0.05 : 0.18} />;
                    })
                  : null}
                {/* Links between things: brighter for the one tapped. */}
                {map.links.map((l) => {
                  const a = byRef.get(l.a);
                  const b = byRef.get(l.b);
                  if (!a || !b) return null;
                  const on = selected === l.a || selected === l.b;
                  const p = at(a);
                  const q = at(b);
                  const shared = l.kind === 'shared';
                  const color = on ? c.accent : shared ? c.link : c.textSecondary;
                  const opacity = on ? 0.9 : selected ? 0.04 : shared ? 0.22 : radial ? 0.2 : 0.4;
                  // Web and layered show which way a link reads: from what a record builds on (b) to it (a).
                  const ang = Math.atan2(p.y - q.y, p.x - q.x);
                  const r = sizeOf(a) / 2 + 4;
                  return (
                    <View key={`l-${l.a}-${l.b}`} pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0 }}>
                      <Line x1={p.x} y1={p.y} x2={q.x} y2={q.y} color={color} width={on ? 2.5 : radial ? 1 : 1.3} opacity={opacity} />
                      {radial || shared ? null : <Arrow x={p.x - Math.cos(ang) * r} y={p.y - Math.sin(ang) * r} ang={ang} color={color} opacity={Math.min(1, opacity + 0.25)} />}
                    </View>
                  );
                })}

                {/* Group names. */}
                {radial && map.groups.map((g) => {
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
                {nodes.map((n) => {
                  const p = at(n);
                  const me = n === center;
                  const size = sizeOf(n);
                  const on = selected === n.ref;
                  const used = !!lit?.used.has(n.ref);
                  const read = used || !!lit?.read.has(n.ref);
                  const dim = selected ? !on && !linked.has(n.ref) && !me : !!lit && !read && !me;
                  return (
                    <Pressable
                      key={n.ref}
                      accessibilityRole="button"
                      accessibilityLabel={dotLabel(n, me, used, read)}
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
                        {me ? <Text style={[radial ? Type.headline : Type.subheadline, { color: c.onPrimary }]}>{n.short.slice(0, 1).toUpperCase()}</Text> : n.badge ? <Text style={{ color: col.badge[n.badge], fontSize: 10, fontWeight: '800' }}>!</Text> : null}
                      </View>
                      {me && radial ? (
                        <Text numberOfLines={1} style={[Type.caption1, { color: c.text, marginTop: 2, width: 90, textAlign: 'center' }]}>
                          {n.short}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
                {/* Names, drawn after the dots so they stay readable. */}
                {[...labels].map(([ref, b]) => (
                  <View key={`t-${ref}`} pointerEvents="none" style={{ position: 'absolute', left: b.x, top: b.y, width: b.w, alignItems: 'center' }}>
                    <Text numberOfLines={b.h > 14 ? 2 : 1} style={{ fontSize: 10.5, lineHeight: 12.5, fontWeight: selected === ref ? '700' : '500', color: c.text, textAlign: 'center', backgroundColor: c.background, borderRadius: 4, overflow: 'hidden', paddingHorizontal: 2 }}>
                      {byRef.get(ref)?.short}
                    </Text>
                  </View>
                ))}
              </>
            ) : null}
            </Animated.View>
          </View>
        </GestureDetector>
      </GestureHandlerRootView>
      {z > 1 ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('care.mapGlobeReset')} onPress={resetZoom} hitSlop={8} style={{ position: 'absolute', right: 4, top: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: c.backgroundElement }}>
          <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text }}>{t('care.mapGlobeReset')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
