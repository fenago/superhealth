/**
 * Home: one quiet line about the health graph, only when something needs the person.
 * - "3 things to check in your health graph" (Check these has items), or
 * - "Check my graph found something that needs you." (the last background check found something).
 * Nothing at all otherwise. Counted a moment after Home shows, so it never slows the first screen.
 */
import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useDoctorSummary, useReviewCount } from '@/lib/graph-tools/doctor';
import { usePeople } from '@/lib/people';
import { useGtWords } from './words';

export function GraphHomeCard() {
  const { active } = usePeople();
  const n = useReviewCount(active, 2500);
  const sum = useDoctorSummary(active);
  const { gt } = useGtWords();
  const doctor = !n && sum && (sum.needsYou > 0 || sum.problems > 0);
  if (!n && !doctor) return null;
  const label = n ? gt('homeCheck', { count: n }) : gt('homeDoctor');
  return (
    <PressableScale
      testID="home-graph-tools"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={gt(n ? 'homeCheckHint' : 'homeDoctorHint')}
      haptic="selection"
      onPress={() => router.push((n ? '/check-these' : '/graph-doctor') as never)}
      style={{ alignSelf: 'stretch' }}>
      <Frost radius={16} style={{ paddingVertical: 10, paddingHorizontal: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon sf={n ? 'checklist' : 'stethoscope'} size={18} color={OnScene.text} />
          <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600', flex: 1, ...sceneShadow }}>{label}</Text>
          <Icon sf="chevron.right" size={14} color={OnScene.soft} />
        </View>
      </Frost>
    </PressableScale>
  );
}
