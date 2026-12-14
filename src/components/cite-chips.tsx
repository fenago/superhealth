import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { PriceCompare, RangeGauge } from '@/components/charts';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { Cite } from '@/lib/graph';
import { closeVoiceMode } from '@/lib/voice-mode';

/**
 * "From your records" under an AI answer: one chip per fact the answer cited ([2] → the chip "2").
 * Each shows what it is and where it came from, and opens that record. Shows how the answer knows.
 */
export function CiteChips({ cites }: { cites: Cite[] }) {
  const c = useTheme();
  const t = useT();
  if (!cites.length) return null;
  // Cards from the records themselves (a result on its report's range, prices side by side): at most 2.
  const cards = cites.filter((x) => x.card).slice(0, 2);
  return (
    <View testID="cite-chips" style={{ gap: 6 }}>
      {cards.map((x) =>
        x.card!.type === 'range' ? (
          <RangeGauge key={`card-${x.n}`} testID={`cite-card-${x.n}`} title={x.card!.title} value={x.card!.value} unit={x.card!.unit} usual={x.card!.usual} source={t('care.yourReport')} />
        ) : (
          <PriceCompare key={`card-${x.n}`} testID={`cite-card-${x.n}`} title={x.card!.title} items={x.card!.items.map((i) => ({ label: i.label, low: i.dollars }))} />
        ),
      )}
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.fromRecords')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {cites.map((x) => (
          <Pressable
            key={x.n}
            testID={`cite-${x.n}`}
            accessibilityRole={x.route ? 'button' : 'text'}
            accessibilityLabel={x.route ? t('care.openRecord', { label: x.label }) : x.label}
            disabled={!x.route}
            onPress={() => x.route && router.push(x.route as never)}
            style={{ maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 6, borderRadius: Radius.control, borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill }}>
            <Text numberOfLines={2} style={[Type.footnote, { color: c.text }]}>
              <Text style={{ fontWeight: '700', color: c.primary }}>{x.n} </Text>
              {x.label}
              {x.source ? <Text style={{ color: c.textSecondary }}>{` · ${x.source}`}</Text> : null}
            </Text>
          </Pressable>
        ))}
      </View>
      <Pressable
        testID="cite-map"
        accessibilityRole="button"
        accessibilityHint={t('care.mapLitHint')}
        hitSlop={8}
        onPress={() => {
          closeVoiceMode();
          router.push('/map' as never);
        }}
        style={{ minHeight: 32, justifyContent: 'center' }}>
        <Text style={{ color: c.link, fontSize: 13.5, fontWeight: '700' }}>{t('care.mapLitSee')}</Text>
      </Pressable>
    </View>
  );
}
