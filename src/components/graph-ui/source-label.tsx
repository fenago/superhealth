import { Text, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { SourceKind } from '@/lib/graph-ui/pure';

import { useGraphWords } from './words';

const MARK: Record<SourceKind, string> = { lab: '🧪', pharmacy: '🏪', told: '💬', ai: '✨', confirmed: '✓', possible: '?' };

/**
 * Where something came from, in one small label: "From your lab report", "From your pharmacy", "You told us",
 * "AI suggestion — not confirmed", "You confirmed", "Possible — not confirmed" (a suspected condition). An AI suggestion has a dashed edge, so it doesn't rely on
 * color alone. Nothing is drawn when the source is unknown.
 */
export function SourceLabel({ source, testID }: { source: SourceKind | null | undefined; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const w = useGraphWords();
  if (!source) return null;
  const label = w.source(source);
  // An AI suggestion and a possible (not confirmed) condition both get the dashed, muted look.
  const ai = source === 'ai' || source === 'possible';
  return (
    <View
      testID={testID ?? `source-${source}`}
      accessible
      accessibilityLabel={t('graphui.srcA11y', { label })}
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: Radius.pill,
        borderWidth: 1,
        borderStyle: ai ? 'dashed' : 'solid',
        borderColor: ai ? c.modest : c.line,
        backgroundColor: ai ? c.modestBg : c.backgroundElement,
      }}>
      <Text style={[Type.caption1, { color: ai ? c.modest : c.textSecondary }]} importantForAccessibility="no" accessibilityElementsHidden>
        {MARK[source]}
      </Text>
      <Text style={[Type.caption1, { color: ai ? c.modest : c.textSecondary, fontWeight: '700', flexShrink: 1 }]}>{label}</Text>
    </View>
  );
}
