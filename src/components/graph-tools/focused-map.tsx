/**
 * The focused map (graph tools §7): the health map starts from one thing. Pick it (search or recent), see
 * only what is directly connected, filter by kind and by time, tap a neighbor to move to it, go back along
 * the breadcrumb, and "Open page" for the thing page (route `thing/[id]`). "Show everything" switches to the
 * full map. Fast with a lot of data: the lookups are built once per load, at most 40 neighbors are shown,
 * and the rest are counted ("Showing 40 of 312").
 *
 * The picture (center and up to 8 neighbors around it) is decorative; the list below it is what screen
 * readers use, and it has everything the picture has.
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Switch, Text, useWindowDimensions, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Field } from '@/components/tool-ui';
import { Chip, Muted } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { backend, onGraphToolsChange } from '@/lib/graph-tools/backend';
import { FOCUS_CAP, focusOn, indexGraph, inTime, looksLikeQuestion, nextTrail, searchThings, type TimeFilter } from '@/lib/graph-tools/focus';
import { DEPTHS, layersFrom, YOU, type Depth } from '@/lib/graph-tools/layers';
import { addRecent, recentThings } from '@/lib/graph-tools/recent';
import { TOOL_GROUPS, type ToolGraph, type ToolGroup, type ToolNode } from '@/lib/graph-tools/types';
import { openThing } from '@/lib/graph-ui/data';
import { usePeople } from '@/lib/people';
import { onDataChanged } from '@/lib/repo/base';
import { back as backArrow } from '@/lib/rtl';
import { FixThisSheet } from './fix-sheet';
import { LayerList, LayerPicture, useGroupColor } from './layer-map';
import { useGtWords } from './words';

const TIMES: TimeFilter[] = ['now', 'year', 'all'];

/** The center and up to 8 neighbors around it. Decorative: hidden from screen readers (the list says it all). */
function Ring({ center, around, onPick }: { center: ToolNode; around: ToolNode[]; onPick: (id: string) => void }) {
  const c = useTheme();
  const color = useGroupColor();
  const { width } = useWindowDimensions();
  const size = Math.min(width - 64, 340);
  const r = size / 2 - 46;
  const xs = around.slice(0, 8);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, alignSelf: 'center' }}>
      {xs.map((n, i) => {
        const a = (2 * Math.PI * i) / xs.length - Math.PI / 2;
        // A thin line from the center, turned toward the neighbor.
        return <View key={`l-${n.id}`} style={{ position: 'absolute', left: size / 2, top: size / 2, width: r, height: 1.5, backgroundColor: c.line, transformOrigin: 'left center', transform: [{ rotate: `${a}rad` }] }} />;
      })}
      {xs.map((n, i) => {
        const a = (2 * Math.PI * i) / xs.length - Math.PI / 2;
        return (
          <Pressable key={n.id} onPress={() => onPick(n.id)} style={{ position: 'absolute', left: size / 2 + r * Math.cos(a) - 42, top: size / 2 + r * Math.sin(a) - 22, width: 84, minHeight: 44, borderRadius: Radius.md, backgroundColor: c.surface, borderWidth: 2, borderColor: color(n.group), padding: 4, justifyContent: 'center' }}>
            <Text style={{ color: c.text, fontSize: 12, fontWeight: '600', textAlign: 'center' }} numberOfLines={2}>
              {n.name}
            </Text>
          </Pressable>
        );
      })}
      <View style={{ position: 'absolute', left: size / 2 - 60, top: size / 2 - 32, width: 120, minHeight: 64, borderRadius: Radius.lg, backgroundColor: color(center.group), padding: 8, justifyContent: 'center' }}>
        <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800', textAlign: 'center' }} numberOfLines={3}>
          {center.name}
        </Text>
      </View>
    </View>
  );
}

/**
 * searchOnly: just the search box, its matches and Ask (My Care's top); a tapped match goes to onPick instead of
 * focusing here. start: begin focused on this thing (the full-screen map opened from a match), or YOU ('you').
 * startDepth: how many rings out to start with (1 = only what is directly connected; 2, 3 or 'all' = the
 * layered map, with the links between outer things too).
 */
export function FocusedMap({ onShowAll, showPrivate = false, searchOnly = false, onPick, start, startDepth }: { onShowAll: () => void; showPrivate?: boolean; searchOnly?: boolean; onPick?: (id: string) => void; start?: string; startDepth?: Depth }) {
  const c = useTheme();
  const color = useGroupColor();
  const { active } = usePeople();
  const { gt, kind } = useGtWords();
  const [g, setG] = useState<ToolGraph | null>(null);
  const [failed, setFailed] = useState(false);
  const [trail, setTrail] = useState<{ person: string; ids: string[] }>({ person: active, ids: start ? [start] : [] });
  const [groups, setGroups] = useState<ToolGroup[]>([]);
  const [time, setTime] = useState<TimeFilter>('all');
  const [q, setQ] = useState('');
  const [recent, setRecent] = useState<{ person: string; ids: string[] }>({ person: active, ids: [] });
  const [fixOpen, setFixOpen] = useState(false);
  // How far out (1, 2, 3 or all rings), and whether suggested links are drawn (off: only confirmed links).
  const [depth, setDepth] = useState<Depth>(startDepth ?? (start === YOU ? 2 : 1));
  const [sugOn, setSugOn] = useState(false);
  const youName = gt('layersYou');

  const reload = useCallback(() => {
    backend
      .graph(active)
      .then((x) => {
        setG(x);
        setFailed(false);
      })
      .catch(() => setFailed(true));
    recentThings(active).then((ids) => setRecent({ person: active, ids }));
  }, [active]);
  useEffect(() => {
    reload();
    const a = onDataChanged(reload);
    const b = onGraphToolsChange(reload);
    return () => {
      a();
      b();
    };
  }, [reload]);

  const view = g && g.person === active ? g : null;
  const ix = useMemo(() => (view ? indexGraph(view) : null), [view]);
  // Switching people starts over (the trail and recent list are per person).
  const ids = trail.person === active ? trail.ids : [];
  const center = ids[ids.length - 1] ?? null;
  const today = new Date().toISOString().slice(0, 10);
  const focus = useMemo(() => (ix && center ? focusOn(ix, center, { groups, time, today, cap: FOCUS_CAP, showPrivate }) : null), [ix, center, groups, time, today, showPrivate]);
  // The layered map: from you always; from a thing when more than one step out is picked.
  const layered = !!center && (center === YOU || depth !== 1);
  const layers = useMemo(
    () => (ix && center && layered ? layersFrom(ix, center, active, youName, { depth, showPrivate, suggested: sugOn, groups, keep: time === 'all' ? undefined : (e, other) => inTime(e, other, time, today) }) : null),
    [ix, center, layered, active, youName, depth, showPrivate, sugOn, groups, time, today],
  );
  // Kind chips: counts from the one-step list, or (layered) from every thing the rings reached.
  const byGroup = useMemo(() => {
    if (!layers) return focus?.byGroup ?? {};
    const out: Partial<Record<ToolGroup, number>> = {};
    for (const r of layers.rings) for (const x of r.nodes) out[x.node.group] = (out[x.node.group] ?? 0) + 1;
    for (const g of groups) out[g] ??= 0;
    return out;
  }, [layers, focus, groups]);
  const found = useMemo(() => (ix && q.trim() ? searchThings(ix, q, 8, showPrivate) : []), [ix, q, showPrivate]);
  const recentNodes = useMemo(() => (ix && recent.person === active ? recent.ids.map((id) => ix.byId.get(id)).filter((n): n is ToolNode => !!n && (showPrivate || !n.sensitive)) : []), [ix, recent, active, showPrivate]);
  // With no recent things: the most connected ones are good places to start.
  const starters = useMemo(() => {
    if (!ix || recentNodes.length) return [];
    return [...ix.adj.entries()]
      .map(([id, es]) => [ix.byId.get(id), es.length] as const)
      .filter((x): x is readonly [ToolNode, number] => !!x[0] && !!x[0].person && x[0].kind !== 'person' && (showPrivate || !x[0].sensitive))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([n]) => n);
  }, [ix, recentNodes.length, showPrivate]);

  const go = (id: string) => {
    if (onPick) {
      setQ('');
      addRecent(active, id).then((r) => setRecent({ person: active, ids: r }));
      return onPick(id);
    }
    setTrail({ person: active, ids: nextTrail(ids, id) });
    setQ('');
    addRecent(active, id).then((r) => setRecent({ person: active, ids: r }));
  };
  const toggleGroup = (x: ToolGroup) => setGroups((gs) => (gs.includes(x) ? gs.filter((y) => y !== x) : [...gs, x]));

  if (failed) return <Muted>{gt('focusNone')}</Muted>;
  if (!ix) {
    return (
      <GlassCard gap={8}>
        <ActivityIndicator accessibilityLabel={gt('focusLoading')} />
        <Muted style={{ textAlign: 'center' }}>{gt('focusLoading')}</Muted>
      </GlassCard>
    );
  }

  const thingRow = (n: ToolNode, sub?: string, testID?: string) => (
    <Pressable key={n.id} testID={testID} accessibilityRole="button" accessibilityLabel={`${n.name}. ${kind(n.kind)}${sub ? `. ${sub}` : ''}`} accessibilityHint={gt('focusGo', { name: n.name })} onPress={() => go(n.id)} style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color(n.group) }} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: 16.5, fontWeight: '600' }}>{n.name}</Text>
        <Text style={{ color: c.textSecondary, fontSize: 14 }}>{sub ? `${kind(n.kind)} · ${sub}` : kind(n.kind)}</Text>
      </View>
    </Pressable>
  );

  return (
    <GlassCard gap={10} testID="focused-map">
      <Field testID="focus-search" value={q} onChangeText={setQ} placeholder={gt('focusSearchPh')} accessibilityLabel={gt('focusSearchA11y')} returnKeyType="search" />
      {q.trim() ? (
        found.length ? (
          <View>{found.map((n) => thingRow(n, undefined, `focus-found-${n.id}`))}</View>
        ) : (
          <Muted>{gt('fixNoMatch')}</Muted>
        )
      ) : null}
      {/* A question ("what is my cholesterol?") is answered from the whole record, not only matched by name. */}
      {q.trim() && (looksLikeQuestion(q) || !found.length) ? (
        <GlassButton
          testID="focus-ask"
          title={gt('focusAsk')}
          variant="glass"
          onPress={() => router.push({ pathname: '/tools/chat', params: { q: q.trim() } } as never)}
        />
      ) : null}

      {!searchOnly && !center && !q.trim() ? (
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {gt('focusPick')}
          </Text>
          {/* Walk out from yourself: your things, then what they link to, then what those build on. */}
          <Pressable testID="focus-from-you" accessibilityRole="button" accessibilityLabel={gt('layersFromYou')} onPress={() => go(YOU)} style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, opacity: pressed ? 0.7 : 1 })}>
            <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.primary }} />
            <Text style={{ color: c.text, fontSize: 16.5, fontWeight: '700', flex: 1 }}>{gt('layersFromYou')}</Text>
          </Pressable>
          {recentNodes.length || starters.length ? <Muted style={{ fontSize: 14 }}>{gt(recentNodes.length ? 'focusRecent' : 'focusStart')}</Muted> : null}
          {(recentNodes.length ? recentNodes : starters).map((n) => thingRow(n))}
        </View>
      ) : null}

      {!searchOnly && (layers || focus) ? (
        <View style={{ gap: 10 }}>
          {/* Breadcrumb: where you have been. */}
          {ids.length > 1 ? (
            <View accessibilityLabel={gt('focusTrail')} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <Pressable testID="focus-back" accessibilityRole="button" accessibilityLabel={gt('focusBack')} onPress={() => setTrail({ person: active, ids: ids.slice(0, -1) })} hitSlop={6} style={{ minHeight: 44, justifyContent: 'center', paddingEnd: 6 }}>
                <Text style={{ color: c.link, fontSize: 16, fontWeight: '700' }}>{`${backArrow()} ${gt('focusBack')}`}</Text>
              </Pressable>
              {ids.slice(0, -1).map((id) => {
                const n = id === YOU ? youName : ix.byId.get(id)?.name;
                return n ? <Chip key={id} label={n} onPress={() => setTrail({ person: active, ids: nextTrail(ids, id) })} /> : null;
              })}
            </View>
          ) : null}

          {(() => {
            const hd = layers?.center ?? focus!.center;
            const isYou = hd.kind === 'person' && hd.person === active;
            const total = layers ? layers.rings.reduce((n, r) => n + r.nodes.length + r.hidden, 0) : focus!.total;
            return (
              <>
                <View style={{ gap: 2 }}>
                  <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                    {isYou ? youName : hd.name}
                  </Text>
                  <Muted style={{ fontSize: 14 }}>{[isYou ? '' : kind(hd.kind), gt('focusConnected', { count: total })].filter(Boolean).join(' · ')}</Muted>
                </View>
                {isYou || !ix.byId.has(hd.id) ? null : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <GlassButton testID="focus-open" title={gt('focusOpen')} onPress={() => openThing(hd.id)} />
                    {hd.person ? <GlassButton testID="focus-fix" title={gt('focusFix')} variant="glass" onPress={() => setFixOpen(true)} /> : null}
                  </View>
                )}
              </>
            );
          })()}

          {/* How far out: 1 (only what is directly connected), 2, 3 or all rings. */}
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{gt('layersDepth')}</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={gt('layersDepthA11y')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {DEPTHS.map((d) => (
              <Chip key={String(d)} label={d === 'all' ? gt('layersAll') : String(d)} selected={depth === d} onPress={() => setDepth(d)} />
            ))}
          </View>
          {layers ? <Muted style={{ fontSize: 13.5 }}>{gt('layersDepthHint')}</Muted> : null}

          {layers ? (
            <View testID="layer-map" style={{ gap: 8 }}>
              {layers.rings.length ? <LayerPicture layers={layers} onPick={go} names youName={youName} /> : null}
              <Muted style={{ fontSize: 13 }}>{gt('layersLegend')}</Muted>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={[Type.footnote, { color: c.text }]}>{gt('layersSuggestedOn')}</Text>
                  <Muted style={{ fontSize: 12.5 }}>{sugOn ? gt('layersSuggestedShown') : layers.suggestedOff ? gt('layersSuggestedHint', { count: layers.suggestedOff }) : ''}</Muted>
                </View>
                <Switch testID="layer-suggested" accessibilityLabel={gt('layersSuggestedOn')} value={sugOn} onValueChange={setSugOn} />
              </View>
            </View>
          ) : focus && focus.shown.length ? (
            <Ring center={focus.center} around={focus.shown.map((x) => x.node)} onPick={go} />
          ) : null}

          {/* Filters: by kind (only kinds that are here), and by time. */}
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{gt('focusKinds')}</Text>
          <View accessibilityRole="toolbar" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {TOOL_GROUPS.filter((x) => byGroup[x] !== undefined && (byGroup[x] || groups.includes(x))).map((x) => (
              <Chip key={x} label={`${gt(`g_${x}`)} (${byGroup[x]})`} selected={groups.includes(x)} onPress={() => toggleGroup(x)} />
            ))}
          </View>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{gt('focusWhen')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {TIMES.map((x) => (
              <Chip key={x} label={gt(`t_${x}`)} selected={time === x} onPress={() => setTime(x)} />
            ))}
          </View>

          {layers ? (
            <LayerList layers={layers} onPick={go} youName={youName} />
          ) : focus ? (
            <>
              {focus.shown.length ? (
                <View>
                  {focus.shown.map(({ node, edge, out }) => {
                    const bits = [out ? edge.rel : `← ${edge.rel}`, edge.until || node.ended !== null ? gt('focusEnded') : '', edge.suggested ? gt('focusSuggested') : ''].filter(Boolean).join(' · ');
                    return thingRow(node, bits, `focus-n-${node.id}`);
                  })}
                </View>
              ) : (
                <Muted>{gt('focusNone')}</Muted>
              )}
              {focus.hidden ? <Muted style={{ fontSize: 14 }}>{gt('focusHidden', { shown: focus.shown.length, total: focus.shown.length + focus.hidden })}</Muted> : null}
            </>
          ) : null}
        </View>
      ) : null}

      {searchOnly ? null : <GlassButton testID="focus-show-all" title={gt('focusAll')} variant="glass" onPress={onShowAll} />}
      {center && center !== YOU ? <FixThisSheet nodeId={center} visible={fixOpen} onClose={() => setFixOpen(false)} onDone={reload} /> : null}
    </GlassCard>
  );
}
