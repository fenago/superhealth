import type { PropsWithChildren } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { FadeIn } from '@/components/glass';
import { OnScene, sceneShadow } from '@/components/scene';

export type ReportStat = { label: string; value: string };

/**
 * The top of a report, straight on the scene: a small date label, one huge number,
 * a caption under it and up to three stat columns.
 */
export function ReportHero({ label, value, unit, caption, stats = [], testID }: { label: string; value: string; unit?: string; caption?: string; stats?: ReportStat[]; testID?: string }) {
  const cols = stats.slice(0, 3);
  return (
    <FadeIn index={0}>
      <View testID={testID} style={{ gap: 6, paddingVertical: 8 }} accessible accessibilityLabel={`${label}. ${value}${unit ? ` ${unit}` : ''}. ${caption ?? ''} ${cols.map((s) => `${s.label} ${s.value}`).join(', ')}`}>
        <Text style={[{ color: OnScene.faint, fontSize: 13, fontWeight: '600', letterSpacing: 0.6 }, sceneShadow]}>{label.toUpperCase()}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
          <Text adjustsFontSizeToFit numberOfLines={1} style={[{ color: OnScene.text, fontSize: 64, fontWeight: '800', letterSpacing: -1.5, flexShrink: 1 }, sceneShadow]}>
            {value}
          </Text>
          {unit ? <Text style={[{ color: OnScene.soft, fontSize: 20, fontWeight: '600', marginBottom: 12 }, sceneShadow]}>{unit}</Text> : null}
        </View>
        {caption ? <Text style={[{ color: OnScene.soft, fontSize: 16, lineHeight: 22 }, sceneShadow]}>{caption}</Text> : null}
        {cols.length ? (
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
            {cols.map((s) => (
              <View key={s.label} style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} adjustsFontSizeToFit style={[{ color: OnScene.text, fontSize: 24, fontWeight: '700' }, sceneShadow]}>
                  {s.value}
                </Text>
                <Text numberOfLines={2} style={[{ color: OnScene.faint, fontSize: 13 }, sceneShadow]}>
                  {s.label}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </FadeIn>
  );
}

/** Dark text colors for use inside a ReportCard. */
export const OnCard = { text: '#0E1020', soft: 'rgba(14,16,32,0.72)', line: 'rgba(14,16,32,0.10)' } as const;

/** A white card with dark text that slides up under the hero. */
export function ReportCard({ children, title, index = 1, style, testID }: PropsWithChildren<{ title?: string; index?: number; style?: StyleProp<ViewStyle>; testID?: string }>) {
  return (
    <FadeIn index={index}>
      <View
        testID={testID}
        style={[
          { backgroundColor: '#FFFFFF', borderRadius: 28, padding: 20, gap: 12, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 4 },
          style,
        ]}>
        {title ? (
          <Text accessibilityRole="header" style={{ color: OnCard.text, fontSize: 18, fontWeight: '700' }}>
            {title}
          </Text>
        ) : null}
        {children}
      </View>
    </FadeIn>
  );
}
