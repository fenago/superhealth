import { Text, View } from 'react-native';

import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Cite } from '@/lib/graph';
import { useAnswerGraph } from '@/lib/graph-ui/data';

import { ThingName } from './thing-name';
import { TrendLine } from './trend-line';
import { WhyPath } from './why-path';
import { useGraphWords } from './words';

/**
 * Under an Ask answer (show, don't just tell): a small trend chart when the answer is about a series
 * (A1c, blood pressure, weight, cholesterol…), and "How we know this", the path of links the answer used.
 * Draws nothing until there is something real to show; never holds up the answer.
 */
export function AnswerGraphVisuals({ question, answer, cites }: { question: string; answer: string; cites: readonly Cite[] }) {
  const c = useTheme();
  const w = useGraphWords();
  const { data } = useAnswerGraph(question, answer, cites, w.day);
  if (!data || (!data.chains.length && !data.trends.length)) return null;
  return (
    <View testID="answer-graph" style={{ gap: 12 }}>
      {data.trends.map((tr) => (
        <View key={tr.thing.id} style={{ gap: 6 }}>
          <Text style={[Type.headline, { color: c.text }]}>
            <ThingName id={tr.thing.id} name={tr.thing.name} />
          </Text>
          <TrendLine series={tr.series} range={tr.range} name={tr.thing.name} field={tr.series.field} testID={`answer-trend-${tr.thing.id}`} />
        </View>
      ))}
      <WhyPath chains={data.chains} />
    </View>
  );
}
