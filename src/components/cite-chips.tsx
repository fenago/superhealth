import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { Cite } from '@/lib/graph';

/**
 * "From your records" under an AI answer: one chip per fact the answer cited ([2] → the chip "2").
 * Each shows what it is and where it came from, and opens that record. Shows how the answer knows.
 */
export function CiteChips({ cites }: { cites: Cite[] }) {
  const c = useTheme();
  const t = useT();
  if (!cites.length) return null;
  return (
    <View testID="cite-chips" style={{ gap: 6 }}>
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
    </View>
  );
}
