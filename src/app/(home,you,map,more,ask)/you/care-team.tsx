import { CareTeamSection } from '@/components/care-team-section';
import { Screen } from '@/components/ui';
import { UndoBar } from '@/components/you-ui';
import { usePeople } from '@/lib/people';
import { useYou } from '@/lib/you';

/** Everyone on the care team: doctors, pharmacies and other contacts by organization. */
export default function CareTeam() {
  const { active } = usePeople();
  const { data } = useYou(active);
  return <Screen noTopInset>{[<UndoBar key="undo" />, <CareTeamSection key="team" data={data} />]}</Screen>;
}
