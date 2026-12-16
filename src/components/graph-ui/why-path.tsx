import { router } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { openThing } from '@/lib/graph-ui/data';
import { chainSentences, iconOf, type PathStep } from '@/lib/graph-ui/pure';
import { closeVoiceMode } from '@/lib/voice-mode';

import { useGraphWords } from './words';

/**
 * "How we know this": the links an answer used, as small horizontal paths, e.g.
 * Januvia → prescribed by → Dr. Ruiz (visit, Mar 2024), and Januvia → for → Diabetes.
 * Each thing opens its page; each source chip opens the record or document it came from.
 * Make the chains with `pathsFromLinks` (src/lib/graph-ui/pure.ts).
 */
export function WhyPath({ chains, testID = 'why-path' }: { chains: PathStep[][]; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const w = useGraphWords();
  if (!chains.length) return null;
  const spoken = chains.flatMap((ch) => chainSentences(ch, w.relVerb)).join(' ');
  return (
    <View testID={testID} style={{ gap: 6 }}>
      <Text accessibilityRole="header" accessibilityLabel={t('graphui.whyA11y', { sentences: spoken })} style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>
        {t('graphui.whyTitle')}
      </Text>
      {chains.map((ch, ci) => (
        <ScrollView key={ci} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ alignItems: 'center', gap: 6, paddingVertical: 2 }}>
          {ch.map((s, i) =>
            s.type === 'thing' ? (
              <Pressable
                key={`t${i}`}
                testID={`why-thing-${s.id}`}
                accessibilityRole="link"
                accessibilityLabel={t('graphui.openA11y', { name: s.possible ? `${s.name}, ${t('graphui.srcPossible')}` : s.name })}
                onPress={() => {
                  closeVoiceMode();
                  openThing(s.id);
                }}
                style={({ pressed }) => ({
                  minHeight: 44,
                  justifyContent: 'center',
                  paddingHorizontal: 12,
                  borderRadius: Radius.pill,
                  borderWidth: 1,
                  borderStyle: s.possible ? 'dashed' : 'solid',
                  borderColor: c.line,
                  backgroundColor: c.surface,
                  opacity: pressed ? 0.7 : 1,
                })}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>
                  <Text importantForAccessibility="no">{iconOf(s.kind)} </Text>
                  {s.name}
                </Text>
                {s.possible ? <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('graphui.srcPossible')}</Text> : null}
              </Pressable>
            ) : (
              <View key={`l${i}`} style={{ alignItems: 'center', gap: 2 }}>
                <Text style={[Type.caption1, { color: c.textSecondary }]} importantForAccessibility="no" accessibilityElementsHidden>
                  {s.dir === 'fwd' ? `${w.relVerb(s.rel)} →` : `← ${w.relVerb(s.rel)}`}
                </Text>
                {s.source ? (
                  <Pressable
                    testID="why-source"
                    accessibilityRole={s.source.route ? 'button' : 'text'}
                    accessibilityLabel={t('graphui.whyOpenSource', { label: s.source.label })}
                    disabled={!s.source.route}
                    hitSlop={8}
                    onPress={() => {
                      if (!s.source?.route) return;
                      closeVoiceMode();
                      router.push(s.source.route as never);
                    }}
                    style={{ maxWidth: 180, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radius.sm, backgroundColor: c.backgroundElement }}>
                    <Text numberOfLines={1} style={[Type.caption2, { color: s.source.route ? c.link : c.textSecondary }]}>
                      {s.source.label}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ),
          )}
        </ScrollView>
      ))}
    </View>
  );
}
