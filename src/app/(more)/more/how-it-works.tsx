import { HowItWorksDiagram, HowPrivateList } from '@/components/how-it-works-diagram';
import { GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';

/** How Super Health works: one diagram of the app's parts, each tappable, then what stays private. */
export default function HowItWorks() {
  return (
    <Screen noTopInset testID="how-it-works">
      <HowItWorksDiagram />
      <GlassCard gap={10} testID="how-private">
        <HowPrivateList />
      </GlassCard>
    </Screen>
  );
}
