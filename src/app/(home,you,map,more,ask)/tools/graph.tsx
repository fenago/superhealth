import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Switch, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { BADGE_KEY, GROUP_KEY, HealthMapView, useMapColors, useWhy } from '@/components/health-map';
import { HealthMap3D } from '@/components/health-map-3d';
import { docName } from '@/lib/graph/points';
import { RedFlagCard } from '@/components/red-flag-card';
import { Field } from '@/components/tool-ui';
import { askAI } from '@/lib/ai-ask';
import type { RedFlag } from '@/lib/red-flags';
import { MAP_VIEWS, type MapView } from '@/lib/graph/map-layout';
import { setMapView, useMapView } from '@/lib/graph/map-view-pref';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useThemePref } from '@/lib/theme-pref';
import { useT } from '@/i18n';
import { clearGraph, embedSupported, graphContext, loadGraph, mapData, removeNode, routeOf, setGraphOn, setVectors, useGraph, type MapData } from '@/lib/graph';
import { FocusedMap } from '@/components/graph-tools/focused-map';
import { DEPTHS, YOU, type Depth } from '@/lib/graph-tools/layers';
import { FixThisSheet } from '@/components/graph-tools/fix-sheet';
import { useGtWords } from '@/components/graph-tools/words';
import { useReviewCount } from '@/lib/graph-tools/doctor';
import { openThing } from '@/lib/graph-ui/data';
import { buildMap, groupOfKind, GROUPS, linkedTo, shortOf, type MapNode } from '@/lib/graph/map';
import { newestNamed, recentlyAdded } from '@/lib/graph/recent';
import { localeOf } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { reanalyze, type ReStep } from '@/lib/graph/reanalyze';
import { setLastWalk, useLastWalk } from '@/lib/graph/lit';
import { unlockPerson } from '@/lib/lock';
import { onDataChanged } from '@/lib/repo/base';
import { usePeople } from '@/lib/people';
import { rtl } from '@/lib/rtl';

/**
 * The health map (version 2, Phase 7): the person's graph as one picture, with what's due, overdue,
 * outside a range or costing too much. Tap a dot to see everything linked to it and ask about it.
 * It fills in as they add things. Below it: the search settings (Deep memory, smarter search).
 */
/**
 * My Care. The record screens (You) fill three slots: top (whose care this is), needs (suggestions
 * waiting for a yes, right under What needs you) and below (telling the app, next steps, the record).
 */
/** Points up to which the map opens as the whole picture (beyond it, focused on one thing). */
const FULL_MAP_MAX = 400;
/** Points from which My Care shows a picture of the map (fewer: a slim row, so a new map doesn't look empty). */
const PREVIEW_MIN = 15;
/** A file name as people say it: "maestro-lab-lipids.pdf" → "Maestro lab lipids". Real titles pass through. */
const readable = (name: string) =>
  /^[\w.-]+$/.test(name) && /[-_]/.test(name) ? name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[-_]+/g, ' ').replace(/^./, (x) => x.toUpperCase()) : name;

/**
 * card: My Care's version. The search box, a Health map card with a small picture (tap: the map full screen at
 * /health-map, where rotating with a finger doesn't fight the page scroll), then what needs you and the record.
 * Without card: the full map. ?focus=<thing id> starts focused on that thing; ?open=<ref> opens that dot;
 * ?show=<reading names, split by |> opens the newest of those readings (the one just taken).
 */
export default function GraphScreen({ top, needs, glance, below, arrange, card = false }: { top?: ReactNode; needs?: ReactNode; glance?: ReactNode; below?: ReactNode; arrange?: (own: { map: ReactNode }) => ReactNode; card?: boolean } = {}) {
  const params = useLocalSearchParams<{ focus?: string; open?: string; show?: string; egg?: string; depth?: string }>();
  // Reached by shaking the phone on Home (a hidden surprise): opens spinning in 3D, with a small note.
  const egg = !card && params.egg === '1';
  // ?focus=you&depth=2: the layered map, walking out in rings from the person (the AI's "graphlayers" skill opens this).
  const [walk, setWalk] = useState<{ start: string; depth: Depth } | null>(null);
  const startFocus = card ? undefined : (walk?.start ?? params.focus);
  const depthParam = card ? undefined : DEPTHS.find((d) => String(d) === params.depth);
  const startDepth: Depth | undefined = walk?.depth ?? depthParam;
  const c = useTheme();
  const g = useGraph();
  const tr = useT();
  const why = useWhy();
  const col = useMapColors();
  const { active } = usePeople();
  const { lang } = useLang();
  const [data, setData] = useState<MapData | null>(null);
  const [picked, setOpen] = useState<string | null | undefined>(undefined);
  const showNames = card || params.show == null ? null : params.show;
  // Private results are shown for one person at a time: switching people hides them again.
  const [privateFor, setPrivateFor] = useState<string | null>(null);
  const showPrivate = privateFor === active;
  const [names, setNames] = useState<boolean | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState('');
  const view = useMapView();
  // A calm backing behind the map drawing, so the scene photo doesn't show through it (any view).
  const mapBacking = useThemePref().scheme === 'light' ? 'rgba(255,255,255,0.9)' : 'rgba(12,14,22,0.88)';
  // While a finger turns the 3D map, the page holds still.
  const [spinning, setSpinning] = useState(false);
  // Ask right here and watch the dots light up (askAI sets the last walk, the map reads it).
  const [ask, setAsk] = useState('');
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<{ q: string; text: string; flag?: RedFlag; err?: boolean } | null>(null);

  const reload = useCallback(() => {
    mapData(active)
      .then((x) => setData(x))
      .catch(() => setData(null));
    loadGraph(active);
  }, [active]);

  useEffect(() => {
    reload();
    // The map fills in as they add things (every save calls this, a few seconds later).
    return onDataChanged(reload);
  }, [active, reload]);

  const today = new Date().toLocaleDateString('en-CA');
  const showRef = useMemo(() => (showNames != null && data && data.personId === active ? newestNamed(data.points, showNames.split('|').filter(Boolean), active) : null), [showNames, data, active]);
  // Until they tap something, the dot they came to see is the open one.
  const openRef = picked !== undefined ? picked : card ? null : (params.open ?? showRef);
  const first = card ? null : (params.open ?? showRef);
  const map = useMemo(() => (data && data.personId === active ? buildMap({ person: active, points: [...data.points, ...data.approved], edges: data.edges, today, showPrivate, first }) : null), [data, active, today, showPrivate, first]);
  // Lines: to the person (on by default: every record is theirs), and shared links through things not drawn.
  const [toYou, setToYou] = useState(true);
  const [sharedOn, setSharedOn] = useState(true);
  const [spin3d, setSpin3d] = useState(egg);
  const shownMap = useMemo(() => (map && !sharedOn ? { ...map, links: map.links.filter((l) => l.kind !== 'shared') } : map), [map, sharedOn]);
  const sel: MapNode | undefined = map?.nodes.find((n) => n.ref === openRef);
  // A tapped dot that isn't on this map (another person's, or now hidden) closes the panel.
  const open = sel ? openRef : null;
  const near = useMemo(() => (data && open ? linkedTo(open, [...data.points, ...data.approved], data.edges, active, showPrivate) : []), [data, open, active, showPrivate]);
  const count = (map?.nodes.length ?? 1) - 1;
  // The last answer's dots (from the chat), for this person and only those on this map.
  const last = useLastWalk();
  const lit = useMemo(() => {
    if (!last || last.person !== active || !map) return null;
    const on = new Set(map.nodes.map((n) => n.ref));
    const used = new Set(last.used.filter((r) => on.has(r)));
    const read = new Set(last.read.filter((r) => on.has(r)));
    return read.size || used.size ? { used, read } : null;
  }, [last, active, map]);
  const namesOn = names ?? count <= 14;
  // What was saved most recently, and when the map last changed.
  const recent = useMemo(() => (data && data.personId === active ? recentlyAdded(data.points, 8, showPrivate) : []), [data, active, showPrivate]);
  const [reStep, setReStep] = useState<ReStep | null>(null);
  const [reDone, setReDone] = useState('');
  const reRead = async () => {
    if (reStep && reStep !== 'done') return;
    setReDone('');
    const r = await reanalyze(active, lang, setReStep).catch(() => null);
    setReStep(null);
    setReDone(r ? tr('care.reDone', { labs: r.labs, same: r.same }) : tr('care.mapAskErr'));
    reload();
  };

  // The graph doctor, Check these and Change history have their own screens (graph tools); the map links to them.
  const { gt } = useGtWords();
  const toCheck = useReviewCount(active, 1200);
  // The picture comes first: the whole map draws when it's small enough to read (and fast to draw). A very big map
  // starts focused on one thing instead; "Show everything" and "Focus on one thing" switch either way.
  const [fullChoice, setFull] = useState<boolean | null>(null);
  const full = fullChoice ?? (startFocus ? false : showNames != null ? true : count <= FULL_MAP_MAX);
  const openMap = (p: { focus?: string; open?: string } = {}) => router.push({ pathname: '/health-map', params: p } as never);
  // "Fix this" on a map dot: this screen's own sheet. Fix this on a thing page opens the app-wide one (app/_layout.tsx FixHost).
  const [fixRef, setFixRef] = useState<string | null>(null);

  const search = async () => setFound((await graphContext(q)) || tr('toolsa.graphNothing'));
  const askAbout = (n: MapNode) => router.push({ pathname: '/tools/chat', params: { q: tr('care.mapAskQ', { name: n.short }) } });
  const askHere = async () => {
    const text = ask.trim();
    if (!text || asking) return;
    setAsking(true);
    setReply({ q: text, text: '' });
    try {
      const r = await askAI({ text, onToken: (so) => setReply({ q: text, text: so }) });
      setReply({ q: text, text: r.text, flag: r.flag.level ? r.flag : undefined });
      setAsk('');
    } catch {
      setReply({ q: text, text: tr('care.mapAskErr'), err: true });
    } finally {
      setAsking(false);
    }
  };
  // What the map points at, in words; and what was added lately. pick: open that dot (here, or on the full map).
  const attentionCard = (pick: (ref: string) => void) => (map ? (
          <GlassCard gap={8}>
            <Text style={[Type.headline, { color: c.text }]}>{tr('care.mapNeeds')}</Text>
            {map.attention.length ? (
              map.attention.slice(0, 6).map((n) => (
                <Pressable key={n.ref} accessibilityRole="button" onPress={() => pick(n.ref)} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                  <View style={{ marginTop: 3, paddingHorizontal: 7, paddingVertical: 2, borderRadius: Radius.pill, backgroundColor: col.badge[n.badge!] }}>
                    <Text style={[Type.caption2, { color: c.onDanger }]}>{tr(BADGE_KEY[n.badge!])}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{n.short}</Text>
                    <Muted style={{ fontSize: 13.5 }}>{why(n)}</Muted>
                  </View>
                </Pressable>
              ))
            ) : (
              <Muted>{tr('care.mapNothing')}</Muted>
            )}
          </GlassCard>
  ) : null);
  const recentCard = (pick: (ref: string) => void, max = 8) => (map ? recent.length ? (
            <GlassCard gap={6} testID="map-recent">
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>{tr('care.recentTitle')}</Text>
              <Muted style={{ fontSize: 13.5 }}>{tr('care.recentLast', { when: new Date(recent[0].at).toLocaleString(localeOf(lang), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}</Muted>
              {recent.slice(0, max).map(({ point, at }) => (
                <Pressable key={point.ref} accessibilityRole="button" onPress={() => map.nodes.some((n) => n.ref === point.ref) ? pick(point.ref) : routeOf(point.ref) && router.push(routeOf(point.ref) as never)} style={{ flexDirection: 'row', gap: 8, minHeight: 32, alignItems: 'center' }}>
                  <Text style={[Type.subheadline, { color: c.text, flex: 1 }]} numberOfLines={2}>
                    <Text style={{ color: groupOfKind(point.kind) ? col.group[groupOfKind(point.kind)!] : c.textSecondary, fontWeight: '700' }}>
                      {`${groupOfKind(point.kind) ? tr(GROUP_KEY[groupOfKind(point.kind)!]) : point.kind === 'document' ? tr('care.recentDoc') : tr('care.recentNote')} · `}
                    </Text>
                    {point.kind === 'document' ? readable(docName((point.row ?? {}) as Parameters<typeof docName>[0])) : shortOf(point)}
                  </Text>
                  <Muted style={{ fontSize: 12.5 }}>{new Date(at).toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric' })}</Muted>
                </Pressable>
              ))}
            </GlassCard>
          ) : null : null);
  const VIEW_KEY = { web: 'care.mapViewWeb', layered: 'care.mapViewLayered', globe: 'care.mapViewGlobe', groups: 'care.mapViewGroups' } as const;
  const VIEW_HINT = { web: 'care.mapViewWebHint', layered: 'care.mapViewLayeredHint', globe: 'care.mapViewGlobeHint', groups: 'care.mapViewGroupsHint' } as const;
  const togglePrivate = async (on: boolean) => {
    if (on && !(await unlockPerson(tr('care.mapPrivateAsk')))) return;
    setPrivateFor(on ? active : null);
  };

  return (
    <Screen noTopInset scrollEnabled={!spinning}>
      {egg ? (
        <Text testID="map-egg" accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text }]}>
          {`✨ ${tr('eggs.shakeFound')}`}
        </Text>
      ) : null}
      {card ? null : (
      <FadeIn index={0} style={{ gap: 6 }}>
        <Muted style={{ fontSize: 15.5 }}>{tr('care.mapIntro')}</Muted>
      </FadeIn>
      )}
      {top}

      {map && count > 0 && card ? (
        <>
          {/* My Care, in order of what people come for: find it, what needs you, your care at a glance, then the map. */}
          <FocusedMap searchOnly showPrivate={showPrivate} onShowAll={() => openMap()} onPick={(id) => openMap({ focus: id })} />
          {/* An empty "nothing needs you" card would contradict the next steps right under it, so it shows only with something in it. */}
          {map.attention.length ? attentionCard((ref) => openMap({ open: ref })) : null}
          {needs}
          {/* arrange (My Care): the caller orders its sections and places the map card among them (Arrange My Care). */}
          {arrange ? null : glance}
          {((mapPart: ReactNode) => (arrange ? arrange({ map: mapPart }) : <>{mapPart}{below}</>))(<>
          <Pressable
            testID="map-open"
            accessibilityRole="button"
            accessibilityLabel={`${tr('care.mapTitle')}. ${tr('care.ctlCount', { n: String(count) })}`}
            accessibilityHint={tr('care.mapOpenHint')}
            onPress={() => openMap()}
            style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
            <GlassCard gap={8} padding={count >= PREVIEW_MIN ? undefined : 14}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text importantForAccessibility="no" style={{ fontSize: 22 }}>{'🕸️'}</Text>
                <View style={{ flex: 1 }}>
                  <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>{tr('care.mapTitle')}</Text>
                  <Muted style={{ fontSize: 14 }}>
                    {tr('care.ctlCount', { n: String(count) })}
                    {map.attention.length ? ` · ${tr('care.mapOpenNeeds', { n: String(map.attention.length) })}` : ''}
                  </Muted>
                </View>
                <Text style={{ color: c.link, fontSize: 22, fontWeight: '600' }}>{rtl() ? '‹' : '›'}</Text>
              </View>
              {/* A picture only once the map has enough on it to look like one; it opens full screen either way. */}
              {count >= PREVIEW_MIN && count <= FULL_MAP_MAX ? (
                <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 170, overflow: 'hidden', borderRadius: Radius.md }}>
                  <HealthMapView map={map} selected={null} onSelect={() => {}} names={false} view="web" />
                </View>
              ) : null}
            </GlassCard>
          </Pressable>
          {recentCard((ref) => openMap({ open: ref }), 3)}
          </>)}
        </>
      ) : null}
      {map && count > 0 && !card ? (
        <>
          {showNames ? (
            <Text testID="map-shown" accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text }]}>
              {showRef && map.nodes.some((n) => n.ref === showRef) ? tr('care.mapShown', { name: map.nodes.find((n) => n.ref === showRef)!.short }) : tr('care.mapShownSoon')}
            </Text>
          ) : null}
          {!full ? <FocusedMap key={walk ? `walk-${walk.start}` : `focus-${params.focus ?? ''}-${params.depth ?? ''}`} onShowAll={() => setFull(true)} showPrivate={showPrivate} start={startFocus} startDepth={startDepth} /> : null}
          {full ? (
          <GlassCard gap={8}>
            <GlassButton testID="map-focus" title={gt('focusOne')} variant="glass" onPress={() => setFull(false)} />
            {/* More than one ring out: your things, what they link to, and the links between those. */}
            <GlassButton
              testID="map-layers"
              title={gt('layersWalk')}
              variant="glass"
              onPress={() => {
                setWalk({ start: YOU, depth: 2 });
                setFull(false);
              }}
            />
            {/* Two (three) drawings of the same graph. */}
            {/* The view buttons, and beside them a switch that spins the flat views in 3D. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <View accessibilityRole="tablist" accessibilityLabel={tr('care.mapViewA11y')} style={{ flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'flex-start', padding: 3, borderRadius: Radius.pill, backgroundColor: c.backgroundElement, gap: 2 }}>
                {MAP_VIEWS.map((v: MapView) => {
                  const on = view === v;
                  return (
                    <Pressable
                      key={v}
                      testID={`map-view-${v}`}
                      accessibilityRole="tab"
                      accessibilityLabel={tr(VIEW_KEY[v])}
                      accessibilityHint={tr(VIEW_HINT[v])}
                      accessibilityState={{ selected: on }}
                      onPress={() => setMapView(v)}
                      style={{ minHeight: 32, paddingHorizontal: 14, justifyContent: 'center', borderRadius: Radius.pill, backgroundColor: on ? c.surface : 'transparent', borderWidth: on ? 1 : 0, borderColor: c.line }}>
                      <Text style={{ fontSize: 13.5, fontWeight: on ? '700' : '500', color: on ? c.text : c.textSecondary }}>{tr(VIEW_KEY[v])}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {view !== 'globe' ? (
                <Pressable
                  testID="map-3d"
                  accessibilityRole="switch"
                  accessibilityLabel={tr('care.map3d')}
                  accessibilityState={{ checked: spin3d }}
                  onPress={() => setSpin3d(!spin3d)}
                  hitSlop={6}
                  style={{ minHeight: 38, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: Radius.pill, borderWidth: 1, borderColor: spin3d ? c.accent : c.line, backgroundColor: spin3d ? c.primarySoft : 'transparent' }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: spin3d ? c.accent : c.textSecondary }}>{`${spin3d ? '●' : '○'} ${tr('care.map3d')}`}</Text>
                </Pressable>
              ) : null}
            </View>
            <Muted style={{ fontSize: 12.5 }}>{tr(spin3d && view !== 'globe' ? VIEW_HINT.globe : VIEW_HINT[view])}</Muted>
            {/* The backing: the scene photo doesn't show through behind the drawing. */}
            <View style={{ backgroundColor: mapBacking, borderRadius: Radius.md, overflow: 'hidden' }}>
            {view === 'globe' || spin3d ? (
              <HealthMap3D key={`3d-${view}`} map={shownMap ?? map} selected={open} onSelect={setOpen} names={namesOn} lit={lit} onTouching={setSpinning} layout={view === 'globe' ? 'web' : view} spokes={toYou} />
            ) : (
              <HealthMapView key={view} map={shownMap ?? map} selected={open} onSelect={setOpen} names={namesOn} lit={lit} view={view} onTouching={setSpinning} spokes={toYou} />
            )}
            </View>
            {/* Which lines to draw, and spin any drawing in 3D. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={[Type.footnote, { color: c.text, flex: 1 }]}>{tr('care.mapToYou')}</Text>
              <Switch testID="map-to-you" value={toYou} onValueChange={setToYou} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={[Type.footnote, { color: c.text }]}>{tr('care.mapShared')}</Text>
                <Muted style={{ fontSize: 12 }}>{tr('care.mapSharedHint', { n: String(map.links.filter((l) => l.kind === 'shared').length), d: String(map.links.filter((l) => l.kind !== 'shared').length) })}</Muted>
              </View>
              <Switch testID="map-shared" value={sharedOn} onValueChange={setSharedOn} />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              {GROUPS.filter((x) => map.groups.some((y) => y.group === x)).map((x) => (
                <View key={x} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: col.group[x] }} />
                  <Text style={[Type.caption1, { color: c.textSecondary }]}>{tr(GROUP_KEY[x])}</Text>
                </View>
              ))}
            </View>
            <Muted style={{ fontSize: 12.5 }}>{tr('care.mapLegend')}</Muted>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={[Type.footnote, { color: c.text, flex: 1 }]}>{tr('care.mapNames')}</Text>
              <Switch testID="map-names" value={namesOn} onValueChange={setNames} />
            </View>
            {map.hiddenPrivate > 0 || showPrivate ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={[Type.footnote, { color: c.text, flex: 1 }]}>{tr('care.mapPrivate', { n: map.hiddenPrivate ? `(${map.hiddenPrivate})` : '' })}</Text>
                <Switch testID="map-private" value={showPrivate} onValueChange={togglePrivate} />
              </View>
            ) : null}
          </GlassCard>

          ) : null}

          {/* The tapped thing: what it is, why it's marked, everything linked, and ask about it. */}
          {!full ? null : sel ? (
            <GlassCard gap={8}>
              <Text style={[Type.headline, { color: c.text }]}>{sel.label}</Text>
              {sel.badge ? <Text style={[Type.footnote, { color: col.badge[sel.badge], fontWeight: '700' }]}>{`${tr(BADGE_KEY[sel.badge])}: ${why(sel)}`}</Text> : null}
              {sel.suggested ? <Muted style={{ fontSize: 13 }}>{tr('care.mapSuggested')}</Muted> : null}
              <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{tr('care.mapLinked')}</Text>
              {near.length ? (
                near.slice(0, 12).map((x) => (
                  <Pressable key={x.point.ref} accessibilityRole="button" onPress={() => map.nodes.some((n) => n.ref === x.point.ref) && setOpen(x.point.ref)}>
                    <Text style={[Type.footnote, { color: c.text }]}>
                      {x.out === !rtl() ? '→' : '←'} {x.rel} · {shortOf(x.point)}
                    </Text>
                  </Pressable>
                ))
              ) : (
                <Muted style={{ fontSize: 13 }}>{tr('care.mapNoLinks')}</Muted>
              )}
              <GlassButton title={tr('care.mapAsk')} onPress={() => askAbout(sel)} />
              {routeOf(sel.ref) ? <GlassButton title={tr('care.mapOpen')} variant="glass" onPress={() => router.push(routeOf(sel.ref) as never)} /> : null}
              {sel.ref.includes(':') && sel.kind !== 'person' ? <GlassButton testID="map-open-page" title={gt('focusOpen')} variant="glass" onPress={() => openThing(sel.ref)} /> : null}
              {sel.ref.includes(':') && sel.kind !== 'person' ? <GlassButton testID="map-fix" title={gt('fixTitle')} variant="glass" onPress={() => setFixRef(sel.ref)} /> : null}
              <Pressable accessibilityRole="button" onPress={() => removeNode(sel.ref).then(reload)} hitSlop={8}>
                <Text style={{ color: c.danger, fontSize: 13, fontWeight: '700' }}>{tr('toolsa.graphRemove')}</Text>
              </Pressable>
            </GlassCard>
          ) : (
            <Muted style={{ fontSize: 13, textAlign: 'center' }}>{tr('care.mapTap')}</Muted>
          )}

          {attentionCard(setOpen)}

          {needs}

          {recentCard(setOpen)}

          {below}

          {lit && last ? (
            <GlassCard gap={6}>
              <Text style={[Type.headline, { color: c.text }]}>{tr('care.mapLitTitle')}</Text>
              <Muted style={{ fontSize: 13.5 }}>{`“${last.question.length > 120 ? `${last.question.slice(0, 117)}…` : last.question}”`}</Muted>
              <Text style={[Type.footnote, { color: c.text }]}>
                {tr('care.mapLitCount', { used: lit.used.size, read: lit.read.size })}
              </Text>
              {lit.used.size ? (
                <Text style={[Type.footnote, { color: c.text }]}>
                  {map.nodes
                    .filter((n) => lit.used.has(n.ref))
                    .map((n) => n.short)
                    .join(', ')}
                </Text>
              ) : null}
              <Pressable accessibilityRole="button" onPress={() => setLastWalk(null)} hitSlop={8}>
                <Text style={{ color: c.link, fontSize: 13, fontWeight: '700' }}>{tr('care.mapLitClear')}</Text>
              </Pressable>
            </GlassCard>
          ) : null}
          {/* Ask from the map: the answer's dots light up below. */}
          <GlassCard gap={8}>
            <Text style={[Type.headline, { color: c.text }]}>{tr('care.mapAskTitle')}</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Field
                  testID="map-ask"
                  value={ask}
                  onChangeText={setAsk}
                  placeholder={tr('care.mapAskPh')}
                  accessibilityLabel={tr('care.mapAskTitle')}
                  onSubmitEditing={askHere}
                  returnKeyType="send"
                  editable={!asking}
                />
              </View>
              <Pressable
                testID="map-ask-go"
                accessibilityRole="button"
                accessibilityLabel={tr('care.mapAskGo')}
                accessibilityState={{ disabled: asking || !ask.trim(), busy: asking }}
                disabled={asking || !ask.trim()}
                onPress={askHere}
                style={{ minHeight: 44, paddingHorizontal: 16, borderRadius: Radius.pill, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', opacity: asking || !ask.trim() ? 0.5 : 1 }}>
                {asking ? <ActivityIndicator color={c.onPrimary} /> : <Text style={{ color: c.onPrimary, fontWeight: '700', fontSize: 15 }}>{tr('care.mapAskGo')}</Text>}
              </Pressable>
            </View>
            {reply ? (
              <View style={{ gap: 6 }}>
                {reply.flag ? <RedFlagCard flag={reply.flag} note={tr('safety.rfAnswerBelow')} /> : null}
                <Text style={[Type.footnote, { color: reply.err ? c.danger : c.text }]} numberOfLines={8} accessibilityLiveRegion="polite">
                  {reply.text || tr('care.mapAsking')}
                </Text>
                {!asking ? (
                  <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.push({ pathname: '/tools/chat', params: { q: reply.q } })}>
                    <Text style={{ color: c.link, fontSize: 13, fontWeight: '700' }}>{tr('care.mapAskMore')}</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <Muted style={{ fontSize: 13 }}>{tr('care.mapAskHint')}</Muted>
            )}
          </GlassCard>

          {/* The same things in words, by group (for screen readers and a quick read). */}
          <GlassCard gap={6}>
            <Text style={[Type.headline, { color: c.text }]}>{tr('care.mapList')}</Text>
            {map.groups.map((x) => (
              <Text key={x.group} style={[Type.footnote, { color: c.text }]}>
                <Text style={{ fontWeight: '700', color: col.group[x.group] }}>{`${tr(GROUP_KEY[x.group])} (${x.count}): `}</Text>
                {map.nodes
                  .filter((n) => n.group === x.group)
                  .map((n) => n.short)
                  .join(', ')}
                {x.more ? `, ${tr('care.mapMore', { n: x.more })}` : ''}
              </Text>
            ))}
          </GlassCard>
        </>
      ) : card && map && count > 0 ? null : (
        // First run: nothing yet. The map fills in as they answer a few questions or snap a pill bottle.
        <GlassCard gap={10}>
          <Text style={[Type.headline, { color: c.text }]}>{tr('care.mapEmptyTitle')}</Text>
          <Muted>{tr('care.mapEmpty')}</Muted>
          <GlassButton title={tr('care.mapStart')} onPress={() => router.push('/tools/interview' as never)} />
          <GlassButton title={tr('care.mapSnap')} variant="glass" onPress={() => router.push('/tools/pill-scan' as never)} />
        </GlassCard>
      )}
      {map && count > 0 ? null : (
        <>
          {needs}
          {arrange ? arrange({ map: null }) : (
            <>
              {glance}
              {below}
            </>
          )}
        </>
      )}

      {/* Search settings (was Deep memory): on the full map only. */}
      {card ? null : (
      <GlassCard gap={12}>
        <Text style={[Type.headline, { color: c.text }]}>{tr('care.mapSettings')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{tr('toolsa.graphDeepMemory')}</Text>
            <Muted style={{ fontSize: 13.5 }}>{tr('toolsa.graphDeepMemoryHint')}</Muted>
          </View>
          <Switch testID="graph-on" value={g.on} onValueChange={setGraphOn} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{tr('toolsa.graphSmarterSearch')}</Text>
            <Muted style={{ fontSize: 13.5 }}>{embedSupported() ? tr('toolsa.graphSmarterHint') : tr('toolsa.graphNeedsFullApp')}</Muted>
            {g.embedStatus === 'downloading' ? <Muted style={{ fontSize: 13 }}>{tr('toolsa.graphDownloading', { pct: Math.round(g.progress * 100) })}</Muted> : null}
            {g.vectors && (g.embedStatus === 'ready' || g.embedStatus === 'off') ? <Muted style={{ fontSize: 13 }}>{tr('toolsa.graphVectorsOn')}</Muted> : null}
            {g.embedStatus === 'error' ? <Muted style={{ fontSize: 13, color: c.danger }}>{tr('toolsa.graphLoadErr')}</Muted> : null}
          </View>
          <Switch testID="graph-vectors" value={g.vectors} onValueChange={setVectors} disabled={!embedSupported() || !g.on} />
        </View>
        <Muted style={{ fontSize: 13 }}>{tr(g.busy ? 'toolsa.graphCountsBusy' : 'toolsa.graphCounts', { things: count, links: map?.links.length ?? 0, notes: g.graph.chunks.length })}</Muted>
        {g.on ? (
          <>
            <Field value={q} onChangeText={setQ} placeholder={tr('toolsa.graphSearchPlaceholder')} onSubmitEditing={search} returnKeyType="search" />
            <GlassButton title={tr('toolsa.graphSearch')} variant="glass" onPress={search} />
            {found ? <Text style={[Type.footnote, { color: c.text }]}>{found}</Text> : null}
          </>
        ) : null}
        {count ? (
          <View style={{ gap: 6 }}>
            <Muted style={{ fontSize: 13.5 }}>{tr('care.reHint')}</Muted>
            <GlassButton testID="map-reread" title={reStep ? tr(`care.re_${reStep}` as never) : tr('care.reButton')} variant="glass" onPress={reRead} />
            {reDone ? <Text style={[Type.footnote, { color: c.text }]}>{reDone}</Text> : null}
          </View>
        ) : null}
        {count ? (
          <View style={{ gap: 6 }} testID="graph-check">
            <Muted style={{ fontSize: 13.5 }}>{tr('care.checkHint')}</Muted>
            <GlassButton testID="graph-check-run" title={gt('rowDoctor')} variant="glass" onPress={() => router.push('/graph-doctor' as never)} />
            <GlassButton testID="graph-check-these" title={toCheck ? `${gt('rowCheck')} (${toCheck})` : gt('rowCheck')} variant="glass" onPress={() => router.push('/check-these' as never)} />
            <GlassButton testID="graph-history" title={gt('rowHistory')} variant="glass" onPress={() => router.push('/change-history' as never)} />
          </View>
        ) : null}
        {count ? <GlassButton title={tr('toolsa.graphErase')} variant="danger" onPress={() => clearGraph().then(reload)} /> : null}
      </GlassCard>
      )}
      {fixRef ? <FixThisSheet nodeId={fixRef} visible onClose={() => setFixRef(null)} onDone={reload} /> : null}
    </Screen>
  );
}
