import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDecay, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useDotLabel, useMapColors } from '@/components/health-map';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { GROUPS, type HealthMap as HMap, type MapGroup, type MapNode } from '@/lib/graph/map';
import { placeLabels } from '@/lib/graph/label-place';
import { groups3dLayout, layered3dLayout, layeredLayout, web3dLayout, type XYZ } from '@/lib/graph/map-layout';
import { useMotion } from '@/lib/motion-pref';

/**
 * The health map as a ball of dots you can spin with a finger (pinch to zoom). The layout is the 3D
 * web (map-layout.ts), worked out once; turning it runs on the UI thread (Reanimated), so it stays
 * smooth on older phones. Dots in front are bigger and brighter and drawn on top. Lit dots keep their
 * rings, and every dot is still a button with the same VoiceOver label as the flat map.
 */
type View3 = { yaw: SharedValue<number>; pitch: SharedValue<number>; zoom: SharedValue<number>; R: number; cx: number; cy: number };
const PITCH_MAX = 1.4;

/** Turn a point by yaw (around the up axis) then pitch, and put it in perspective. z > 0 is toward you. */
function project(p: XYZ, yaw: number, pitch: number) {
  'worklet';
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = p.x * cy + p.z * sy;
  const z1 = -p.x * sy + p.z * cy;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = p.y * cp - z1 * sp;
  const z2 = p.y * sp + z1 * cp;
  const k = 4 / (4 - z2);
  return { x: x1 * k, y: y2 * k, z: z2, k };
}
const clamp = (v: number, lo: number, hi: number) => {
  'worklet';
  return Math.min(hi, Math.max(lo, v));
};

/** A faint outline of the ball, so it reads as something you can turn. */
function Rim({ v, color }: { v: View3; color: string }) {
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: v.cx }, { translateY: v.cy }, { scale: v.zoom.get() }] }));
  const d = v.R * 2.1;
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: -d / 2, top: -d / 2, width: d, height: d, borderRadius: d / 2, borderWidth: 1, borderColor: color, opacity: 0.22 }, style]} />;
}

function Line3({ a, b, v, color, on, dimmed, faint = false }: { a: XYZ; b: XYZ; v: View3; color: string; on: boolean; dimmed: boolean; faint?: boolean }) {
  const style = useAnimatedStyle(() => {
    const p = project(a, v.yaw.get(), v.pitch.get());
    const q = project(b, v.yaw.get(), v.pitch.get());
    const s = v.R * v.zoom.get();
    const x1 = v.cx + p.x * s;
    const y1 = v.cy + p.y * s;
    const x2 = v.cx + q.x * s;
    const y2 = v.cy + q.y * s;
    const len = Math.max(0.01, Math.hypot(x2 - x1, y2 - y1));
    const depth = (p.z + q.z) / 2; // -1 back .. 1 front
    return {
      opacity: (on ? 0.95 : faint ? (dimmed ? 0.12 : 0.35) : dimmed ? 0.06 : 0.55) * clamp(0.45 + depth * 0.35, 0.15, 1),
      zIndex: Math.round((depth + 1) * 1000),
      transform: [{ translateX: (x1 + x2) / 2 }, { translateY: (y1 + y2) / 2 }, { rotate: `${Math.atan2(y2 - y1, x2 - x1)}rad` }, { scaleX: len / 100 }],
    };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: -50, top: on ? -1.25 : -0.75, width: 100, height: on ? 2.5 : 1.5, backgroundColor: color }, style]} />;
}

function Dot3({ n, p, v, size, children, onPress, label, selected, dim }: { n: MapNode; p: XYZ; v: View3; size: number; children: React.ReactNode; onPress: () => void; label: string; selected: boolean; dim: boolean }) {
  const style = useAnimatedStyle(() => {
    const q = project(p, v.yaw.get(), v.pitch.get());
    const s = v.R * v.zoom.get();
    return {
      opacity: (dim ? 0.25 : 1) * clamp(0.55 + q.z * 0.45, 0.25, 1),
      zIndex: Math.round((q.z + 1) * 1000) + 1,
      transform: [{ translateX: v.cx + q.x * s }, { translateY: v.cy + q.y * s }, { scale: clamp(q.k * (0.7 + 0.3 * v.zoom.get()), 0.5, 2) }],
    };
  });
  return (
    <Animated.View style={[{ position: 'absolute', left: -size / 2, top: -size / 2 }, style]}>
      <Pressable testID={`map3d-${n.ref}`} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} hitSlop={10} onPress={onPress}>
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** A name, at the spot label-place.ts chose for it (dx, dy from its dot) when the ball last stood still. */
function Label3({ p, v, text, always, bold, color, bg, box }: { p: XYZ; v: View3; text: string; always: boolean; bold: boolean; color: string; bg: string; box: { dx: number; dy: number; w: number; h: number } }) {
  const style = useAnimatedStyle(() => {
    const q = project(p, v.yaw.get(), v.pitch.get());
    const s = v.R * v.zoom.get();
    // Names only on the front half, unless this one matters (tapped, lit, marked).
    return {
      opacity: always ? clamp(0.5 + q.z * 0.5, 0.35, 1) : clamp(q.z * 2.5, 0, 1),
      zIndex: Math.round((q.z + 1) * 1000) + 2,
      transform: [{ translateX: v.cx + q.x * s + box.dx }, { translateY: v.cy + q.y * s + box.dy }],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: box.w, alignItems: 'center' }, style]}>
      <Text numberOfLines={box.h > 14 ? 2 : 1} style={{ fontSize: 10.5, lineHeight: 12.5, fontWeight: bold ? '700' : '500', color, textAlign: 'center', backgroundColor: bg, borderRadius: 4, overflow: 'hidden', paddingHorizontal: 2 }}>
        {text}
      </Text>
    </Animated.View>
  );
}

export function HealthMap3D({
  map,
  selected,
  onSelect,
  names,
  lit,
  onTouching,
  layout = 'web',
  spokes = false,
}: {
  map: HMap;
  selected: string | null;
  onSelect: (ref: string | null) => void;
  names: boolean;
  lit?: { used: Set<string>; read: Set<string> } | null;
  /** True while a finger is on the map, so the page doesn't scroll under it. */
  onTouching?: (on: boolean) => void;
  /** How the ball is arranged: a force web (default), group clusters, or the layered columns as slabs. */
  layout?: 'web' | 'groups' | 'layered';
  /** Faint lines from the person to every thing. */
  spokes?: boolean;
}) {
  const c = useTheme();
  const t = useT();
  const col = useMapColors();
  const dotLabel = useDotLabel();
  const motion = useMotion();
  const reduced = useReducedMotion();
  const still = reduced || !motion;
  const [w, setW] = useState(0);
  const h = w * 1.05;
  const yaw = useSharedValue(0.5);
  const pitch = useSharedValue(-0.25);
  const zoom = useSharedValue(1);
  const zoomAtStart = useSharedValue(1);
  const center = map.nodes[0];
  const pos = useMemo(() => {
    if (layout === 'groups' && center) return groups3dLayout(center.ref, map.nodes.slice(1).map((n) => ({ ref: n.ref, group: n.group })), GROUPS);
    if (layout === 'layered' && center) {
      const g = new Map(map.nodes.map((n) => [n.ref, GROUPS.indexOf(n.group as MapGroup)]));
      return layered3dLayout(layeredLayout(map.nodes.slice(1).map((n) => n.ref), map.links, { order: (r) => g.get(r) ?? 0 }).pos, center.ref);
    }
    return web3dLayout(map.nodes.map((n) => n.ref), map.links, { pinned: center?.ref });
  }, [map, center, layout]);
  const v: View3 = { yaw, pitch, zoom, R: w * 0.38, cx: w / 2, cy: h / 2 };
  const linked = new Set(selected ? map.links.filter((l) => l.a === selected || l.b === selected).flatMap((l) => [l.a, l.b]) : []);

  // Names are placed (no two on top of each other) whenever the ball stands still: on opening, when
  // what's tapped or lit changes, and when a spin, pinch or reset ends. While it turns they ride along.
  const [boxes, setBoxes] = useState<Map<string, { dx: number; dy: number; w: number; h: number }>>(new Map());
  const relabel = () => {
    if (!w) return;
    const s = v.R * zoom.get();
    const at = new Map(
      map.nodes.flatMap((n) => {
        const p = pos.get(n.ref);
        if (!p) return [];
        const q = project(p, yaw.get(), pitch.get());
        return [[n.ref, { x: v.cx + q.x * s, y: v.cy + q.y * s, z: q.z, k: q.k }] as const];
      }),
    );
    const sizeOf = (n: MapNode) => (n === center ? 34 : n.badge ? 20 : 15);
    const items = map.nodes.slice(1).flatMap((n) => {
      const a = at.get(n.ref);
      const prio = selected === n.ref ? 0 : lit?.used.has(n.ref) ? 1 : n.badge || linked.has(n.ref) ? 2 : names && a && a.z > 0 ? 3 : -1;
      if (!a || prio < 0 || a.x < 0 || a.y < 0 || a.x > w || a.y > h) return [];
      const ring = lit?.read.has(n.ref) || lit?.used.has(n.ref) ? 6 : 0;
      return [{ ref: n.ref, x: a.x, y: a.y, r: (sizeOf(n) * Math.min(2, a.k)) / 2 + ring, text: n.short, prio }];
    });
    // Only dots on the front half block a name; the ones behind are faint anyway.
    const dots = map.nodes.flatMap((n) => {
      const a = at.get(n.ref);
      return a && a.z > -0.2 ? [{ ref: n.ref, x: a.x, y: a.y, r: (sizeOf(n) * a.k) / 2 }] : [];
    });
    const out = new Map<string, { dx: number; dy: number; w: number; h: number }>();
    for (const [ref, b] of placeLabels(items, { w, h }, dots)) {
      const a = at.get(ref)!;
      out.set(ref, { dx: b.x - a.x, dy: b.y - a.y, w: b.w, h: b.h });
    }
    setBoxes(out);
  };
  const relabelRef = useRef(relabel);
  useLayoutEffect(() => {
    relabelRef.current = relabel;
  });
  const relabelNow = useCallback(() => relabelRef.current(), []);
  useEffect(() => {
    relabelRef.current();
  }, [w, map, selected, lit, names]);

  const touching = (on: boolean) => onTouching?.(on);
  const pan = usePanGesture({
    minDistance: 4,
    onBegin: () => {
      'worklet';
      cancelAnimation(yaw);
      cancelAnimation(pitch);
      if (onTouching) scheduleOnRN(touching, true);
    },
    onUpdate: (e) => {
      'worklet';
      yaw.set(yaw.get() + e.changeX * 0.012);
      pitch.set(clamp(pitch.get() - e.changeY * 0.012, -PITCH_MAX, PITCH_MAX));
    },
    onDeactivate: (e) => {
      'worklet';
      // Let it keep turning a little after the finger lifts (not with Reduce Motion).
      if (still) return;
      yaw.set(withDecay({ velocity: e.velocityX * 0.012, deceleration: 0.995 }, (done) => {
        if (done) scheduleOnRN(relabelNow);
      }));
      pitch.set(withDecay({ velocity: -e.velocityY * 0.012, deceleration: 0.995, clamp: [-PITCH_MAX, PITCH_MAX] }));
    },
    onFinalize: () => {
      'worklet';
      if (onTouching) scheduleOnRN(touching, false);
      if (still) scheduleOnRN(relabelNow);
    },
  });
  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      zoomAtStart.set(zoom.get());
    },
    onUpdate: (e) => {
      'worklet';
      zoom.set(clamp(zoomAtStart.get() * e.scale, 0.6, 3));
    },
    onFinalize: () => {
      'worklet';
      scheduleOnRN(relabelNow);
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch);
  const reset = () => {
    const d = still ? 0 : 400;
    yaw.set(withTiming(0.5, { duration: d }));
    pitch.set(withTiming(-0.25, { duration: d }));
    zoom.set(withTiming(1, { duration: d }, (done) => {
      if (done) scheduleOnRN(relabelNow);
    }));
  };

  return (
    <View>
      <GestureHandlerRootView style={{ width: '100%' }}>
        <GestureDetector gesture={gesture}>
          <View
            onLayout={(e) => setW(e.nativeEvent.layout.width)}
            accessibilityLabel={t('care.mapA11y', { n: map.nodes.length - 1 })}
            style={{ width: '100%', height: h || 320, overflow: 'hidden' }}>
            {w > 0 ? (
              <>
                <Rim v={v} color={c.textSecondary} />
                {spokes && center
                  ? map.nodes.slice(1).map((n) => {
                      const a = pos.get(center.ref);
                      const b = pos.get(n.ref);
                      if (!a || !b) return null;
                      return <Line3 key={`y-${n.ref}`} a={a} b={b} v={v} color={col.group[n.group as MapGroup] ?? c.textSecondary} on={false} dimmed faint />;
                    })
                  : null}
                {map.links.map((l) => {
                  const a = pos.get(l.a);
                  const b = pos.get(l.b);
                  if (!a || !b) return null;
                  const on = selected === l.a || selected === l.b;
                  return <Line3 key={`l-${l.a}-${l.b}`} a={a} b={b} v={v} color={on ? c.accent : l.kind === 'shared' ? c.link : c.textSecondary} on={on} dimmed={!!selected && !on} faint={l.kind === 'shared' && !on} />;
                })}
                {map.nodes.map((n) => {
                  const p = pos.get(n.ref);
                  if (!p) return null;
                  const me = n === center;
                  const size = me ? 34 : n.badge ? 20 : 15;
                  const on = selected === n.ref;
                  const used = !!lit?.used.has(n.ref);
                  const read = used || !!lit?.read.has(n.ref);
                  const dim = selected ? !on && !linked.has(n.ref) && !me : !!lit && !read && !me;
                  return (
                    <Dot3 key={n.ref} n={n} p={p} v={v} size={size} label={dotLabel(n, me, used, read)} selected={on} dim={dim} onPress={() => onSelect(me || on ? null : n.ref)}>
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
                        {me ? <Text style={[Type.subheadline, { color: c.onPrimary }]}>{n.short.slice(0, 1).toUpperCase()}</Text> : n.badge ? <Text style={{ color: col.badge[n.badge], fontSize: 10, fontWeight: '800' }}>!</Text> : null}
                      </View>
                    </Dot3>
                  );
                })}
                {map.nodes.slice(1).map((n) => {
                  const p = pos.get(n.ref);
                  const box = boxes.get(n.ref);
                  if (!p || !box) return null;
                  const on = selected === n.ref;
                  const always = on || !!n.badge || linked.has(n.ref) || !!lit?.used.has(n.ref);
                  return <Label3 key={`t-${n.ref}`} p={p} v={v} text={n.short} always={always} bold={on} color={c.text} bg={c.background} box={box} />;
                })}
              </>
            ) : null}
          </View>
        </GestureDetector>
      </GestureHandlerRootView>
      <Pressable accessibilityRole="button" accessibilityLabel={t('care.mapGlobeReset')} onPress={reset} hitSlop={8} style={{ position: 'absolute', right: 4, top: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: c.backgroundElement, zIndex: 5000 }}>
        <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text }}>{t('care.mapGlobeReset')}</Text>
      </Pressable>
    </View>
  );
}
