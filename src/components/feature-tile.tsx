import { router } from 'expo-router';
import { Text, View, useWindowDimensions } from 'react-native';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { toolName, toolTagline } from '@/components/feature-ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { Feature } from '@/lib/features';
import { useLang } from '@/lib/i18n';
import { inExpoGo } from '@/lib/native';
import { togglePin, usePins } from '@/lib/pins';

/** Heart to pin a tool to Home's "Now for you". */
export function HeartButton({ id, size = 18, testID }: { id: string; size?: number; testID?: string }) {
  const pins = usePins();
  const t = useT();
  const on = pins.includes(id);
  return (
    <PressableScale
      testID={testID ?? `pin-${id}`}
      accessibilityRole="button"
      accessibilityLabel={on ? t('tools.unpin') : t('tools.pin')}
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
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const name = toolName(f, lang);
  const tag = toolTagline(f, lang);
  return (
    <PressableScale
      testID={`feature-${f.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${tag}`}
      accessibilityHint={t('tools.opens', { name })}
      haptic="selection"
      onPress={() => router.push(`/feature/${f.id}` as never)}
      style={{ width }}>
      <Frost radius={22} style={{ padding: 14, gap: 8, minHeight: 168 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Icon sf={f.sf ?? 'sparkles'} size={22} color={OnScene.text} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {isNew ? (
              <View style={{ backgroundColor: c.primary, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 }}>
                <Text style={{ color: c.onPrimary, fontSize: 10, fontWeight: '700' }}>{t('tools.newTag')}</Text>
              </View>
            ) : null}
            <HeartButton id={f.id} size={16} />
          </View>
        </View>
        <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }} numberOfLines={2}>
          {name}
        </Text>
        <Text style={{ color: OnScene.soft, fontSize: 12.5, lineHeight: 17, flex: 1 }} numberOfLines={3}>
          {tag}
          {f.fullAppOnly && inExpoGo ? ` · ${t('tools.fullApp')}` : ''}
        </Text>
        <PressableScale
          testID={`try-${f.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${t('tools.tryThis')}: ${name}`}
          haptic="selection"
          onPress={() => router.push(f.route as never)}
          style={{ alignSelf: 'flex-start', backgroundColor: c.primary, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, minHeight: 36, justifyContent: 'center' }}>
          <Text style={{ color: c.onPrimary, fontSize: 13, fontWeight: '600' }}>{t('tools.tryThis')}</Text>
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
