import { useLocalSearchParams } from 'expo-router';

import { BloodCard } from '@/components/blood-card';
import { BodyCard } from '@/components/body-card';
import { DentalEyeCard } from '@/components/dental-eye-card';
import { FamilyHistoryCard } from '@/components/family-history-card';
import { LifeCard } from '@/components/life-card';
import { PhoneChecks } from '@/components/phone-checks';
import { Screen } from '@/components/ui';
import { usePeople } from '@/lib/people';

/** Your basics, on their own screen (opened from My Care's "Your basics" card): height, weight, habits, teeth and eyes, the checks the phone itself can take, blood type, their life (partner, kids, pets) and family health history. */
export default function ProfileScreen() {
  const { active } = usePeople();
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  return (
    <Screen>
      <BodyCard personId={active} edit={edit === '1'} />
      <DentalEyeCard personId={active} />
      <PhoneChecks personId={active} />
      <BloodCard personId={active} />
      <LifeCard personId={active} />
      <FamilyHistoryCard personId={active} />
    </Screen>
  );
}
