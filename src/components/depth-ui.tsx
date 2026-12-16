import { router } from 'expo-router';
import { forwardRef, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Image, Linking, Pressable, Text, View, type LayoutChangeEvent } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Chip, Muted } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { autoOutline, COINS_MM, depthUnder, mmPerPixel, mmPerPixelFromCoin, outlineSize, type Coin, type P2, type WoundSize } from '@/lib/depth-math';
import { tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';
import { depthCaps, DepthSenseView, type DepthCaps, type DepthPhoto, type DepthViewProps, type DepthViewRef } from '../../modules/depth-sense';

/** Shared pieces for the depth-sensor body checks (skin size, swelling, breathing, range). */

export function useDepthCaps(): DepthCaps {
  return useMemo(() => depthCaps(), []);
}

/** The live depth camera, or nothing where the module isn't in this build. */
export const DepthCamera = forwardRef<DepthViewRef, DepthViewProps & { height?: number; label: string }>(function DepthCamera({ height = 380, label, ...props }, ref) {
  if (!DepthSenseView) return null;
  const V = DepthSenseView as unknown as React.ComponentType<DepthViewProps & { ref: unknown }>;
  return (
    <View accessible accessibilityLabel={label} style={{ height, borderRadius: Radius.card, overflow: 'hidden', backgroundColor: '#000' }}>
      <V ref={ref} {...props} style={{ flex: 1 }} />
    </View>
  );
});

/** "Needs a phone with a depth sensor": said plainly, with what this phone can do instead (children). */
export function NoDepth({ need, children }: { need: 'depth' | 'body'; children?: ReactNode }) {
  const c = useTheme();
  const t = useT();
  return (
    <GlassCard gap={8} testID="depth-none">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t(need === 'body' ? 'depth.noneBodyTitle' : 'depth.noneTitle')}
      </Text>
      <Muted>{t(need === 'body' ? 'depth.noneBody' : 'depth.noneDepth')}</Muted>
      {children}
    </GlassCard>
  );
}

const fmtDay = (at: number, lang: string) => new Date(at).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric' });

/** Bars of the last few results, oldest on the left, with the numbers read out for VoiceOver. */
export function TrendBars({ title, points, show }: { title: string; points: { at: number; value: number }[]; show: (v: number) => string }) {
  const c = useTheme();
  const { lang } = useLang();
  const last = points.slice(-8);
  if (!last.length) return null;
  const max = Math.max(...last.map((p) => p.value), 1);
  const min = Math.min(...last.map((p) => p.value));
  const floor = min > 0 && min / max > 0.6 ? min * 0.9 : 0; // small changes stay visible
  const label = `${title}. ${last.map((p) => `${fmtDay(p.at, lang)}: ${show(p.value)}`).join('; ')}`;
  return (
    <View accessible accessibilityLabel={label} style={{ gap: 6 }}>
      <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: '700' }]}>{title}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 110 }}>
        {last.map((p, i) => (
          <View key={`${p.at}-${i}`} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: c.text, fontSize: 11, fontWeight: '700' }}>
              {show(p.value)}
            </Text>
            <View style={{ width: '70%', height: Math.max(4, ((p.value - floor) / (max - floor || 1)) * 70), borderRadius: 4, backgroundColor: i === last.length - 1 ? c.primary : c.textSecondary }} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: c.textSecondary, fontSize: 11 }}>
              {fmtDay(p.at, lang)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** What happened to the save, said plainly (saved where, or why not). */
export function SaveLine({ state }: { state: 'saved' | 'failed' | null | undefined }) {
  const c = useTheme();
  const t = useT();
  if (state === undefined) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={{ color: state === 'failed' ? c.danger : c.text, fontSize: 15 }}>
      {t(state === 'saved' ? 'depth.saved' : state === 'failed' ? 'depth.saveFailed' : 'depth.notSavedWeb')}
    </Text>
  );
}

/** Call buttons for the safety notes. */
export function CallRow({ doctor }: { doctor?: boolean }) {
  const t = useT();
  return (
    <View style={{ gap: 8 }}>
      {doctor ? <GlassButton title={t('depth.findCare')} icon="cross.case.fill" variant="glass" onPress={() => router.push('/tools/triage' as never)} /> : null}
      <GlassButton title={t('depth.call911')} icon="phone.fill" variant="danger" onPress={() => Linking.openURL('tel:911')} />
    </View>
  );
}

/* ---------------- wound and skin-spot size ---------------- */

type Scale = { kind: 'depth'; photo: DepthPhoto } | { kind: 'coin' };

/**
 * Measure a spot on a photo: with a depth photo the scale is known (tap the spot's middle for an automatic outline,
 * or trace it); without one, mark the two edges of a coin first. Returns the size, or null to skip.
 */
export function SizeMeasure({ uri, scale, onDone }: { uri: string; scale: Scale; onDone: (s: WoundSize | null) => void }) {
  const c = useTheme();
  const t = useT();
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [img, setImg] = useState<{ w: number; h: number } | null>(scale.kind === 'depth' ? { w: scale.photo.width, h: scale.photo.height } : null);
  const [coin, setCoin] = useState<Coin>('quarter');
  const [coinPts, setCoinPts] = useState<P2[]>([]);
  const [pts, setPts] = useState<P2[]>([]);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (scale.kind !== 'depth') Image.getSize(uri, (w, h) => setImg({ w, h }), () => setImg({ w: 1000, h: 1333 }));
  }, [uri, scale.kind]);

  const needCoin = scale.kind === 'coin' && coinPts.length < 2;
  const k = box && img ? box.w / img.w : 1; // screen px per image px
  const toImg = (x: number, y: number): P2 => ({ x: x / k, y: y / k });

  const mmPx = useMemo(() => {
    if (scale.kind === 'coin') return coinPts.length === 2 ? mmPerPixelFromCoin(coinPts[0], coinPts[1], coin) : NaN;
    const p = scale.photo;
    if (!p.depth?.length || !p.gridW || !p.gridH) return NaN;
    const d = depthUnder(pts, { w: p.gridW, h: p.gridH, depth: p.depth }, { w: p.width, h: p.height });
    return mmPerPixel(d, (p.fx + p.fy) / 2);
  }, [scale, coinPts, coin, pts]);
  const size = pts.length >= 3 && mmPx > 0 ? outlineSize(pts, mmPx) : null;

  const tap = (x: number, y: number) => {
    tick();
    const p = toImg(x, y);
    if (needCoin) return setCoinPts((xs) => [...xs, p]);
    setPts((xs) => [...xs, p]);
    setMsg('');
  };
  const auto = () => {
    if (scale.kind !== 'depth' || !scale.photo.rgb || !scale.photo.rgbW || !scale.photo.rgbH || !pts.length) return setMsg(t('depth.autoTapFirst'));
    const seed = pts[pts.length - 1];
    const o = autoOutline(scale.photo.rgb, scale.photo.rgbW, scale.photo.rgbH, seed, { w: scale.photo.width, h: scale.photo.height });
    if (!o) return setMsg(t('depth.autoFailed'));
    setPts(o);
    setMsg(t('depth.autoDone'));
  };
  const depthM = scale.kind === 'depth' && mmPx > 0 ? (mmPx * (scale.photo.fx + scale.photo.fy)) / 2 / 1000 : undefined;

  return (
    <GlassCard gap={10} testID="skin-size">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('depth.sizeTitle')}
      </Text>
      <Muted>{t(needCoin ? 'depth.coinHow' : scale.kind === 'depth' ? 'depth.traceHowDepth' : 'depth.traceHow')}</Muted>
      {needCoin ? (
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(Object.keys(COINS_MM) as Coin[]).map((k2) => (
            <Chip key={k2} label={t(`depth.coin_${k2}` as MessageKey)} selected={coin === k2} onPress={() => setCoin(k2)} />
          ))}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel={t(needCoin ? 'depth.coinA11y' : 'depth.traceA11y', { n: needCoin ? coinPts.length : pts.length })}
        onLayout={(e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        onPress={(e) => tap(e.nativeEvent.locationX, e.nativeEvent.locationY)}
        style={{ width: '100%', aspectRatio: img ? img.w / img.h : 0.75, borderRadius: Radius.md, overflow: 'hidden', backgroundColor: c.backgroundElement }}>
        <Image source={{ uri }} accessibilityIgnoresInvertColors style={{ width: '100%', height: '100%' }} />
        {[...coinPts.map((p) => ({ p, coin: true })), ...pts.map((p) => ({ p, coin: false }))].map(({ p, coin: isCoin }, i) => (
          <View key={i} pointerEvents="none" style={{ position: 'absolute', left: p.x * k - 5, top: p.y * k - 5, width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: '#fff', backgroundColor: isCoin ? '#F7B500' : c.primary }} />
        ))}
      </Pressable>
      {size ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>
          {t('depth.sizeLine', { l: size.lengthMm, w: size.widthMm, a: size.areaMm2 })}
        </Text>
      ) : null}
      {msg ? <Muted>{msg}</Muted> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {scale.kind === 'depth' ? <GlassButton title={t('depth.auto')} icon="wand.and.stars" variant="glass" onPress={auto} /> : null}
        <GlassButton title={t('depth.undo')} variant="glass" onPress={() => (pts.length ? setPts((xs) => xs.slice(0, -1)) : setCoinPts((xs) => xs.slice(0, -1)))} />
        <GlassButton
          title={t('depth.clear')}
          variant="glass"
          onPress={() => {
            setPts([]);
            setCoinPts([]);
          }}
        />
      </View>
      <GlassButton testID="skin-size-use" title={t('depth.useSize')} disabled={!size} onPress={() => size && onDone({ ...size, method: scale.kind, depthM })} />
      <GlassButton title={t('depth.skipSize')} variant="glass" onPress={() => onDone(null)} />
    </GlassCard>
  );
}
