import { HeadsUp } from '@/components/heads-up';
import { ProgressStrip } from '@/components/progress-strip';
import { TodayBrief } from '@/components/today';
import { Screen } from '@/components/ui';

/** Everything Super Health noticed for you, plus today's AI brief. Kept off Home so Home stays fast. */
export default function Updates() {
  return (
    <Screen noTopInset>
      <HeadsUp />
      <TodayBrief />
      <ProgressStrip />
    </Screen>
  );
}
