import { useLocalSearchParams } from 'expo-router';

import { ThingPage } from '@/components/graph-ui/thing-page';

/**
 * One page for each thing (a medicine, a health problem, a doctor, a clinic or pharmacy, a lab test, a document).
 * Shared by every tab, Ask included, so it opens over the tab you're on: tap a thing's name in an answer, a
 * search result, a record row or the map. Open it with openThing(id) from src/lib/graph-ui/data.ts.
 */
export default function ThingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ThingPage id={id ?? ''} />;
}
