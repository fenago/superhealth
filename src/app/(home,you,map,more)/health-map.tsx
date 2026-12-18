import { Stack } from 'expo-router';

import GraphScreen from '@/app/(home,you,map,more,ask)/tools/graph';
import { useT } from '@/i18n';
import { usePeople } from '@/lib/people';

/**
 * The health map, full screen (opened from My Care's Health map card). On its own screen, turning the 3D map with a
 * finger doesn't fight the page scroll, and the views, the tapped dot and Fix this all have room.
 * ?focus=<thing id> starts focused on one thing; ?open=<ref> opens that dot.
 */
export default function HealthMapScreen() {
  const t = useT();
  const { people, active } = usePeople();
  const who = people.find((p) => p.id === active);
  return (
    <>
      <Stack.Screen options={{ title: who && who.id !== 'me' ? t('care.mapTitleFor', { name: who.name }) : t('care.mapTitle') }} />
      <GraphScreen />
    </>
  );
}
