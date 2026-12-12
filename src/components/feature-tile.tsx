import { router } from 'expo-router';
import { Text, View, useWindowDimensions } from 'react-native';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import type { Feature } from '@/lib/features';
import { inExpoGo } from '@/lib/native';
import { togglePin, usePins } from '@/lib/pins';

/** Heart to pin a tool to Home's "Now for you". */
export function HeartButton({ id, size = 18, testID }: { id: string; size?: number; testID?: string }) {
  const pins = usePins();
  const on = pins.includes(id);
  return (
    <PressableScale
      testID={testID ?? `pin-${id}`}
      accessibilityRole="button"
      accessibilityLabel={on ? 'Unpin from Home' : 'Pin to Home'}
      accessibilityState={{ selected: on }}
      haptic="selection"
      hitSlop={10}
      onPress={() => togglePin(id)}
      style={{ padding: 4 }}>
      <Icon sf={on ? 'heart.fill' : 'heart'} size={size} color={on ? '#FF5CAD' : OnScene.soft} />
    </PressableScale>
  );
}

/** Two tiles per row on phones, three on wide screens. */
export function useTileWidth() {
  const { width } = useWindowDimensions();
  const inner = Math.min(width, MaxContentWidth) - Spacing.three * 2;
  const cols = inner > 600 ? 3 : 2;
  return Math.floor((inner - 10 * (cols - 1)) / cols);
}

/** A Tide-style frosted tile: icon, title, one line, a heart and a small Try pill. Tap the tile for details. */
export function FeatureTile({ f, isNew, width }: { f: Feature; isNew?: boolean; width: number }) {
  return (
    <PressableScale
      testID={`feature-${f.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${f.title}. ${f.tagline}`}
      accessibilityHint="Opens details"
      haptic="selection"
      onPress={() => router.push(`/feature/${f.id}` as never)}
      style={{ width }}>
      <Frost radius={22} style={{ padding: 14, gap: 8, minHeight: 168 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Icon sf={f.sf ?? 'sparkles'} size={22} color={OnScene.text} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {isNew ? (
              <View style={{ backgroundColor: '#FF5CAD', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 }}>
                <Text style={{ color: '#FFF', fontSize: 10, fontWeight: '700' }}>NEW</Text>
              </View>
            ) : null}
            <HeartButton id={f.id} size={16} />
          </View>
        </View>
        <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }} numberOfLines={2}>
          {f.title}
        </Text>
        <Text style={{ color: OnScene.soft, fontSize: 12.5, lineHeight: 17, flex: 1 }} numberOfLines={3}>
          {f.tagline}
          {f.fullAppOnly && inExpoGo ? ' · full app' : ''}
        </Text>
        <PressableScale
          testID={`try-${f.id}`}
          accessibilityRole="button"
          accessibilityLabel={`Try ${f.title}`}
          haptic="selection"
          onPress={() => router.push(f.route as never)}
          style={{ alignSelf: 'flex-start', backgroundColor: '#FFFFFF', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 }}>
          <Text style={{ color: '#1B2033', fontSize: 13, fontWeight: '600' }}>Try this</Text>
        </PressableScale>
      </Frost>
    </PressableScale>
  );
}

/** A wrap of tiles. */
export function TileGrid({ items, isNew }: { items: Feature[]; isNew?: (id: string) => boolean }) {
  const w = useTileWidth();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {items.map((f) => (
        <FeatureTile key={f.id} f={f} isNew={isNew?.(f.id)} width={w} />
      ))}
    </View>
  );
}
