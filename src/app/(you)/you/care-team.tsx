import { CareTeamSection } from '@/components/care-team-section';
import { Screen } from '@/components/ui';
import { usePeople } from '@/lib/people';
import { useYou } from '@/lib/you';

/** Everyone on the care team: doctors, pharmacies and other contacts by organization. */
export default function CareTeam() {
  const { active } = usePeople();
  const { data } = useYou(active);
  return <Screen noTopInset>{[<CareTeamSection key="team" data={data} />]}</Screen>;
}
