import { BloodCard } from '@/components/blood-card';
import { BodyCard } from '@/components/body-card';
import { PhoneChecks } from '@/components/phone-checks';
import { Screen } from '@/components/ui';
import { usePeople } from '@/lib/people';

/** Your basics, on their own screen (opened from My Care's "Your basics" card): height, weight, habits, the checks the phone itself can take, blood type. */
export default function ProfileScreen() {
  const { active } = usePeople();
  return (
    <Screen>
      <BodyCard personId={active} />
      <PhoneChecks personId={active} />
      <BloodCard personId={active} />
    </Screen>
  );
}
