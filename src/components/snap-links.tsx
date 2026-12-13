import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { GlassCard, PressableScale } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';

type Row = { route: string; title: MessageKey; sub: MessageKey; sf: string; emoji: string; testID: string };

/** A short card of photo tools in a hub (big rows, one tap each). */
function SnapRows({ rows }: { rows: Row[] }) {
  const c = useTheme();
  const t = useT();
  return (
    <GlassCard padding={14} gap={0}>
      {rows.map((r, i) => (
        <PressableScale
          key={r.route}
          testID={r.testID}
          accessibilityRole="button"
          accessibilityLabel={`${t(r.title)}. ${t(r.sub)}`}
          haptic="selection"
          onPress={() => router.push(r.route as never)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.line }}>
          <IconBadge sf={r.sf} emoji={r.emoji} size={36} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[Type.headline, { color: c.text }]}>{t(r.title)}</Text>
            <Text style={[Type.footnote, { color: c.textSecondary }]}>{t(r.sub)}</Text>
          </View>
          <Text accessible={false} style={{ color: c.textSecondary, fontSize: 22 }}>
            ›
          </Text>
        </PressableScale>
      ))}
    </GlassCard>
  );
}

/** Medicine hub: sweep the cabinet, snap a receipt or price tag. */
export function MedicineSnapLinks() {
  return (
    <SnapRows
      rows={[
        { route: '/tools/cabinet', title: 'cabinet.hubTitle', sub: 'cabinet.hubSub', sf: 'cabinet.fill', emoji: '🧺', testID: 'hub-cabinet' },
        { route: '/tools/receipt', title: 'receipt.hubTitle', sub: 'receipt.hubSub', sf: 'doc.text.viewfinder', emoji: '🧾', testID: 'hub-receipt' },
      ]}
    />
  );
}

/** Doctor hub: get ready for a video visit, track a spot on the skin. */
export function DoctorSnapLinks() {
  return (
    <SnapRows
      rows={[
        { route: '/tools/vitals-kit', title: 'vitals.hubTitle', sub: 'vitals.hubSub', sf: 'stethoscope', emoji: '🩺', testID: 'hub-vitals-kit' },
        { route: '/tools/skin', title: 'skin.hubTitle', sub: 'skin.hubSub', sf: 'camera.metering.center.weighted', emoji: '🩹', testID: 'hub-skin' },
      ]}
    />
  );
}
