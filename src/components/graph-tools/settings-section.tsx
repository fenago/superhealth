/**
 * Settings (More tab): "Your health graph". Check my graph, Check these (with a count), Change history,
 * and a plain status line: things, connections, documents, last checked.
 */
import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { PressableScale } from '@/components/glass';
import { H, Muted } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { localeOf } from '@/lib/format';
import { useDoctorSummary, useGraphStatus, useReviewCount } from '@/lib/graph-tools/doctor';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import { fwd } from '@/lib/rtl';
import { LevelTag, useGtWords } from './words';

function Row({ title, sub, onPress, testID, right }: { title: string; sub?: string; onPress: () => void; testID: string; right?: React.ReactNode }) {
  const c = useTheme();
  return (
    <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={sub ? `${title}. ${sub}` : title} haptic="selection" onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 14, minHeight: 52 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{title}</Text>
        {sub ? <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{sub}</Text> : null}
      </View>
      {right}
      <Text style={{ color: c.textSecondary, fontSize: 20 }}>{fwd()}</Text>
    </PressableScale>
  );
}

export function GraphSettingsSection() {
  const c = useTheme();
  const { lang } = useLang();
  const { active } = usePeople();
  const { gt } = useGtWords();
  const n = useReviewCount(active, 600);
  const st = useGraphStatus(active);
  const sum = useDoctorSummary(active);
  const level = sum ? (sum.problems ? 'problem' : sum.needsYou ? 'needs_you' : 'ok') : null;
  const when = st?.lastChecked ? gt('lastChecked', { when: new Date(st.lastChecked).toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }) : gt('neverChecked');
  const sep = <View style={{ height: 0.5, backgroundColor: c.line, marginStart: 14 }} />;
  return (
    <View style={{ gap: 8 }} testID="settings-graph">
      <View style={{ paddingHorizontal: 4, gap: 2 }}>
        <H level={3}>{gt('sectionTitle')}</H>
        <Muted style={{ fontSize: 13.5 }}>{gt('sectionSub')}</Muted>
      </View>
      <View style={{ borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.card, overflow: 'hidden' }}>
        <Row testID="settings-graph-doctor" title={gt('rowDoctor')} sub={`${gt('rowDoctorSub')} ${when}`} onPress={() => router.push('/graph-doctor' as never)} right={level && level !== 'ok' ? <LevelTag level={level} /> : null} />
        {sep}
        <Row testID="settings-graph-check" title={gt('rowCheck')} sub={n == null ? undefined : n ? gt('rowCheckCount', { count: n }) : gt('rowCheckNone')} onPress={() => router.push('/check-these' as never)} />
        {sep}
        <Row testID="settings-graph-history" title={gt('rowHistory')} sub={gt('rowHistorySub')} onPress={() => router.push('/change-history' as never)} />
      </View>
      {st ? (
        <Muted testID="settings-graph-status" style={{ fontSize: 13, paddingHorizontal: 4 }}>
          {gt('status', { things: st.things.toLocaleString(localeOf(lang)), connections: st.connections.toLocaleString(localeOf(lang)), documents: st.documents.toLocaleString(localeOf(lang)) })}
        </Muted>
      ) : null}
    </View>
  );
}
