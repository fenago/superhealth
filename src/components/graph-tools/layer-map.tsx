/**
 * The layered map's picture and its list (src/lib/graph-tools/layers.ts has the walk).
 *
 * Picture: the middle thing, then a ring per step out. Lines are only real links: solid for a saved link,
 * a thin gray line from "you" for "in your record", dotted for a suggested link (only when the person turns
 * suggested links on). Tap a dot to walk out from it. The picture is decorative for screen readers.
 *
 * List: the same things, ring by ring, each a button (name, kind, and the link that reaches it in words), with
 * its other links under it and "Where from?" for each link: the record, file or words behind it
 * (backend.why → whyLines). This is what VoiceOver and TalkBack read, and it scales with large text.
 */
import { memo, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, useWindowDimensions, View } from 'react-native';

import { useMapColors } from '@/components/health-map';
import { useGraphWords } from '@/components/graph-ui/words';
import { Muted } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { backend } from '@/lib/graph-tools/backend';
import { whyLines } from '@/lib/graph-tools/core';
import { linesOf, madeByKey, ringLayout, type LayerLine, type Layers } from '@/lib/graph-tools/layers';
import type { ToolGroup, ToolNode, WhyLine } from '@/lib/graph-tools/types';
import { usePeople } from '@/lib/people';
import { useThemePref } from '@/lib/theme-pref';
import { rtl } from '@/lib/rtl';
import { useGtWords } from './words';

/** Group → a map color (the same family the full map uses). */
export function useGroupColor() {
  const col = useMapColors();
  const c = useTheme();
  return (g: ToolGroup): string =>
    ({ medicines: col.group.medicines, doctors: col.group.care, conditions: col.group.health, labs: col.group.tests, places: col.group.readings, documents: col.group.money, other: c.textSecondary as string })[g];
}

/** A line in words: "Metformin for Type 2 diabetes. Read from a photo or file you added." */
export function useLineWords(byId: Map<string, ToolNode>, youName: string) {
  const { gt } = useGtWords();
  const { relVerb } = useGraphWords();
  const name = (id: string) => {
    const n = byId.get(id);
    return n ? (n.kind === 'person' ? youName : n.name) : '';
  };
  return {
    name,
    /** The link from one end's point of view (`from` is the thing whose row it sits under). */
    phrase: (l: LayerLine, from: string) => {
      if (l.own) return gt('layersOwn');
      const out = l.a === from;
      const other = name(out ? l.b : l.a);
      // "→ for Type 2 diabetes" under Metformin; "← Metformin for" under the diabetes.
      return out === !rtl() ? `→ ${relVerb(l.rel)} ${other}` : `← ${other} ${relVerb(l.rel)}`;
    },
    sentence: (l: LayerLine) => (l.own ? `${youName} → ${name(l.b)}.` : `${name(l.a)} ${relVerb(l.rel)} ${name(l.b)}.`),
    reason: (l: LayerLine) => [gt(madeByKey(l)), l.until !== null ? gt('focusEnded') : ''].filter(Boolean).join(' '),
    /** What a screen reader says for a line: the link, then why it is there (a line from you is just "In your record"). */
    full: (l: LayerLine) => (l.own ? gt('layersOwn') : `${name(l.a)} ${relVerb(l.rel)} ${name(l.b)}. ${[gt(madeByKey(l)), l.until !== null ? gt('focusEnded') : ''].filter(Boolean).join(' ')}`),
  };
}

const DOT = [30, 18, 14, 11, 9];

/** The picture. Memoized: it redraws only when the walk or the size changes. */
export const LayerPicture = memo(function LayerPicture({ layers, onPick, names, youName }: { layers: Layers; onPick: (id: string) => void; names: boolean; youName: string }) {
  const c = useTheme();
  const color = useGroupColor();
  // A calm backing, so the scene photo doesn't show through the drawing (the full map does the same).
  const backing = useThemePref().scheme === 'light' ? 'rgba(255,255,255,0.9)' : 'rgba(12,14,22,0.88)';
  const { width } = useWindowDimensions();
  const size = Math.min(width - 56, 380);
  const pad = 22;
  const R = size / 2 - pad;
  const pos = useMemo(() => ringLayout(layers), [layers]);
  const xy = (id: string) => {
    const p = pos.get(id);
    return p ? { x: size / 2 + p.x * R, y: size / 2 + p.y * R, ring: p.ring } : null;
  };
  const rings = layers.rings.length;
  const ring1Named = names && (layers.rings[0]?.nodes.length ?? 0) <= 10;

  const lineViews = layers.lines.map((l) => {
    const a = xy(l.a);
    const b = xy(l.b);
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return null;
    const ang = Math.atan2(dy, dx);
    if (l.suggested && !l.own) {
      // Dotted: small dots along the line (a dashed border does not draw on one side on iOS).
      const n = Math.min(60, Math.max(2, Math.floor(len / 7)));
      return (
        <View key={l.id} style={{ position: 'absolute', left: 0, top: 0 }}>
          {Array.from({ length: n }, (_, i) => (
            <View key={i} style={{ position: 'absolute', left: a.x + (dx * (i + 0.5)) / n - 1.5, top: a.y + (dy * (i + 0.5)) / n - 1.5, width: 3, height: 3, borderRadius: 1.5, backgroundColor: c.modest }} />
          ))}
        </View>
      );
    }
    return (
      <View
        key={l.id}
        style={{
          position: 'absolute',
          left: a.x,
          top: a.y - (l.own ? 0.5 : 0.75),
          width: len,
          height: l.own ? 1 : 1.5,
          backgroundColor: l.own ? c.line : c.textSecondary,
          opacity: l.own ? 0.8 : l.until !== null ? 0.35 : 0.7,
          transformOrigin: 'left center',
          transform: [{ rotate: `${ang}rad` }],
        }}
      />
    );
  });

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, alignSelf: 'center', borderRadius: 18, backgroundColor: backing }}>
      {/* A faint circle per ring. */}
      {layers.rings.map((r) => {
        const rr = (r.ring / rings) * R;
        return <View key={`g-${r.ring}`} style={{ position: 'absolute', left: size / 2 - rr, top: size / 2 - rr, width: rr * 2, height: rr * 2, borderRadius: rr, borderWidth: 1, borderColor: c.line, opacity: 0.45 }} />;
      })}
      {lineViews}
      {/* "+12" on a ring with things counted but not drawn. */}
      {layers.rings.filter((r) => r.hidden).map((r) => {
        const rr = (r.ring / rings) * R;
        return (
          <Text key={`h-${r.ring}`} maxFontSizeMultiplier={1.3} style={{ position: 'absolute', left: size / 2 + rr * 0.71 - 4, top: size / 2 + rr * 0.71 - 4, fontSize: 11, fontWeight: '700', color: c.textSecondary, backgroundColor: c.background, paddingHorizontal: 3, borderRadius: 6 }}>
            {`+${r.hidden}`}
          </Text>
        );
      })}
      {layers.rings.flatMap((r) =>
        r.nodes.map(({ node }) => {
          const p = xy(node.id);
          if (!p) return null;
          const d = DOT[Math.min(r.ring, DOT.length - 1)];
          const fill = color(node.group);
          return (
            <Pressable key={node.id} onPress={() => onPick(node.id)} hitSlop={Math.max(4, (44 - d) / 2)} style={{ position: 'absolute', left: p.x - d / 2, top: p.y - d / 2, width: d, height: d, borderRadius: d / 2, backgroundColor: node.suggested ? c.surface : fill, borderWidth: node.suggested ? 2 : 1, borderColor: node.suggested ? fill : c.surface, opacity: node.ended !== null ? 0.55 : 1 }}>
              {r.ring === 1 && ring1Named ? (
                <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ position: 'absolute', top: d + 1, left: -40 + d / 2, width: 80, textAlign: 'center', fontSize: 11, fontWeight: '600', color: c.text }}>
                  {node.name}
                </Text>
              ) : null}
            </Pressable>
          );
        }),
      )}
      {/* The middle. */}
      <View style={{ position: 'absolute', left: size / 2 - 52, top: size / 2 - DOT[0] / 2 - 4, width: 104, alignItems: 'center' }}>
        <View style={{ width: DOT[0], height: DOT[0], borderRadius: DOT[0] / 2, backgroundColor: layers.center.kind === 'person' ? c.primary : color(layers.center.group), borderWidth: 3, borderColor: c.surface }} />
        <Text numberOfLines={2} maxFontSizeMultiplier={1.3} style={{ marginTop: 2, fontSize: 12, fontWeight: '800', color: c.text, textAlign: 'center', backgroundColor: c.background, borderRadius: 6, paddingHorizontal: 4, overflow: 'hidden' }}>
          {layers.center.kind === 'person' ? youName : layers.center.name}
        </Text>
      </View>
    </View>
  );
});

/** One link under a row: the link in words, why it exists, and "Where from?" (the record or words behind it). */
function LineRow({ line, from, w }: { line: LayerLine; from: string; w: ReturnType<typeof useLineWords> }) {
  const c = useTheme();
  const { gt, words } = useGtWords();
  const { active } = usePeople();
  const [why, setWhy] = useState<WhyLine[] | null | 'loading'>(null);
  const load = async () => {
    if (why) return setWhy(null);
    setWhy('loading');
    try {
      // A line from you has no edge: what is behind it is the thing's own record.
      const r = await backend.why(active, line.own ? line.b : line.id);
      setWhy(whyLines(r.why, (id) => r.docs[id] ?? null));
    } catch {
      setWhy([]);
    }
  };
  const reason = w.reason(line);
  return (
    <View style={{ gap: 2, paddingStart: 22 }}>
      <Text
        accessible
        accessibilityLabel={w.full(line)}
        style={{ color: line.suggested ? c.modest : c.text, fontSize: 15 }}>
        {`${w.phrase(line, from)}${line.own ? '' : ` · ${reason}`}`}
      </Text>
      <Pressable testID={`layer-why-${line.id}`} accessibilityRole="button" accessibilityLabel={`${gt('layersWhy')}: ${w.sentence(line)}`} accessibilityState={{ expanded: !!why && why !== 'loading' }} hitSlop={6} onPress={load} style={{ minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' }}>
        <Text style={{ color: c.link, fontSize: 14, fontWeight: '700' }}>{gt('layersWhyShort')}</Text>
      </Pressable>
      {why === 'loading' ? <ActivityIndicator /> : null}
      {why && why !== 'loading' ? (
        <View style={{ gap: 2, paddingStart: 10, borderStartWidth: 2, borderColor: c.line }} accessibilityLiveRegion="polite">
          {why.length ? (
            why.map((l, k) => (
              <View key={k}>
                <Text style={{ color: c.text, fontSize: 14.5 }}>{words(l.words)}</Text>
                {l.quote ? <Text style={{ color: c.text, fontSize: 14.5, fontStyle: 'italic' }}>{`“${l.quote}”`}</Text> : null}
              </View>
            ))
          ) : (
            <Muted style={{ fontSize: 14 }}>{gt('whyNothing')}</Muted>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** The list: ring by ring, each thing a button (walk out from it) with its links in words. */
export function LayerList({ layers, onPick, youName }: { layers: Layers; onPick: (id: string) => void; youName: string }) {
  const c = useTheme();
  const color = useGroupColor();
  const { gt, kind } = useGtWords();
  const byId = useMemo(() => new Map<string, ToolNode>([[layers.center.id, layers.center], ...layers.rings.flatMap((r) => r.nodes.map((x) => [x.node.id, x.node] as const))]), [layers]);
  const w = useLineWords(byId, youName);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  return (
    <View style={{ gap: 12 }}>
      {layers.rings.map((ring) => (
        <View key={ring.ring} style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {`${gt('layersRing', { count: ring.ring })} · ${gt('layersRingCount', { count: ring.nodes.length + ring.hidden })}`}
          </Text>
          {ring.nodes.map(({ node, via }) => {
            const all = linesOf(layers, node.id);
            // The link that reached it first, then its other links.
            const lines = via ? [via, ...all.filter((l) => l.id !== via.id)] : all;
            const more = openRows.has(node.id) ? 0 : Math.max(0, lines.length - 3);
            const shown = more ? lines.slice(0, 3) : lines;
            return (
              <View key={node.id} style={{ gap: 2 }}>
                <Pressable
                  testID={`layer-n-${node.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={[node.name, kind(node.kind), via ? w.full(via) : '', node.suggested ? gt('focusSuggested') : ''].filter(Boolean).join('. ')}
                  accessibilityHint={gt('focusGo', { name: node.name })}
                  onPress={() => onPick(node.id)}
                  style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4, opacity: pressed ? 0.7 : 1 })}>
                  <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: node.suggested ? 'transparent' : color(node.group), borderWidth: 2, borderColor: color(node.group) }} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: c.text, fontSize: 16.5, fontWeight: '600' }}>{node.name}</Text>
                    <Text style={{ color: c.textSecondary, fontSize: 14 }}>{[kind(node.kind), node.ended !== null ? gt('focusEnded') : '', node.suggested ? gt('focusSuggested') : ''].filter(Boolean).join(' · ')}</Text>
                  </View>
                </Pressable>
                {shown.map((l) => (
                  <LineRow key={l.id} line={l} from={node.id} w={w} />
                ))}
                {more ? (
                  <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setOpenRows((s) => new Set(s).add(node.id))} style={{ minHeight: 36, justifyContent: 'center', paddingStart: 22, alignSelf: 'flex-start' }}>
                    <Text style={{ color: c.link, fontSize: 14, fontWeight: '700' }}>{gt('layersMoreLinks', { n: more })}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {ring.hidden ? <Muted style={{ fontSize: 14 }}>{gt('layersHiddenRing', { n: ring.hidden })}</Muted> : null}
        </View>
      ))}
      {!layers.rings.length ? <Muted>{gt('layersNoLines')}</Muted> : null}
      {layers.hiddenLines ? <Muted style={{ fontSize: 14 }}>{gt('layersLinesHidden', { n: layers.hiddenLines })}</Muted> : null}
      {layers.further ? <Muted style={{ fontSize: 14 }}>{gt('layersFurther', { count: layers.further })}</Muted> : null}
    </View>
  );
}
